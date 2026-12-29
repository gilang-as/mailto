//! User, sesi, undangan, domain, dan alamat email.

use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

use crate::db::Db;

/// Kesalahan yang boleh dibaca user, terpisah dari kesalahan database.
pub type Checked<T> = std::result::Result<T, &'static str>;

pub const SESSION_SECS: i64 = 30 * 86_400;
pub const LINK_SECS: i64 = 7 * 86_400;

#[derive(Clone, Serialize)]
pub struct User {
    pub id: i64,
    pub username: String,
    pub name: String,
    pub admin: bool,
    /// Domain tempat user boleh membuat alamat sendiri.
    pub create_domains: Vec<String>,
    /// Batas alamat yang dibuat sendiri.
    pub max_addresses: i64,
    pub created_addresses: i64,
}

#[derive(Serialize)]
pub struct Member {
    #[serde(flatten)]
    pub user: User,
    pub disabled: bool,
    /// Belum pernah membuat password.
    pub pending: bool,
    pub addresses: Vec<String>,
}

#[derive(Serialize)]
pub struct Address {
    pub address: String,
    pub domain: String,
    pub users: Vec<String>,
}

#[derive(Serialize)]
pub struct Overview {
    pub users: Vec<Member>,
    pub domains: Vec<String>,
    pub addresses: Vec<Address>,
}

#[derive(Deserialize)]
pub struct UserInput {
    pub username: String,
    pub name: String,
    pub admin: bool,
    #[serde(default)]
    pub disabled: bool,
    pub create_domains: Vec<String>,
    pub max_addresses: i64,
    pub addresses: Vec<String>,
}

pub const SCHEMA: &str = "
  BEGIN;
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, -- id lama tidak dipakai ulang
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password TEXT, -- NULL sampai undangan diterima
    admin INTEGER NOT NULL,
    disabled INTEGER NOT NULL DEFAULT 0,
    max_addresses INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE sessions (
    token TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );
  CREATE INDEX sessions_user ON sessions (user_id);
  -- Undangan atau reset password; satu per user, yang baru menggantikan yang lama.
  CREATE TABLE links (
    user_id INTEGER PRIMARY KEY REFERENCES users ON DELETE CASCADE,
    token TEXT NOT NULL UNIQUE,
    expires_at INTEGER NOT NULL
  );
  CREATE TABLE domains (name TEXT PRIMARY KEY);
  CREATE TABLE user_domains (
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    domain TEXT NOT NULL REFERENCES domains ON DELETE CASCADE,
    PRIMARY KEY (user_id, domain)
  );
  CREATE TABLE addresses (
    address TEXT PRIMARY KEY,
    domain TEXT NOT NULL REFERENCES domains,
    created_by INTEGER REFERENCES users ON DELETE SET NULL
  );
  CREATE TABLE address_users (
    address TEXT NOT NULL REFERENCES addresses ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    PRIMARY KEY (address, user_id)
  );
  CREATE INDEX address_users_user ON address_users (user_id);
  -- Satu alamat bisa dipakai beberapa user, jadi tanda sudah dibaca disimpan per user.
  CREATE TABLE reads (
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    PRIMARY KEY (user_id, seq)
  ) WITHOUT ROWID;
  -- Tabel rules yang lama menjadi aturan admin untuk semua; ini aturan milik tiap user.
  CREATE TABLE user_rules (
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    value TEXT NOT NULL,
    action TEXT NOT NULL,
    PRIMARY KEY (user_id, value)
  );
  -- Alamat terdaftar yang menerima email ini.
  ALTER TABLE messages ADD COLUMN address TEXT NOT NULL DEFAULT '';
  UPDATE messages SET address = lower(rcpt_to);
  CREATE INDEX messages_address ON messages (address, folder, received_at DESC, seq DESC);
  PRAGMA user_version = 2;
  COMMIT;";

pub fn valid_username(u: &str) -> bool {
    (2..=64).contains(&u.len()) && u.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-@".contains(&b))
}

pub fn valid_domain(d: &str) -> bool {
    d.len() <= 253
        && d.contains('.')
        && d.split('.').all(|l| {
            (1..=63).contains(&l.len())
                && !l.starts_with('-')
                && !l.ends_with('-')
                && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-')
        })
}

/// Tanpa "+", karena nama+apa-saja@ otomatis masuk ke nama@.
fn valid_local(l: &str) -> bool {
    (1..=64).contains(&l.len())
        && !l.starts_with('.')
        && !l.ends_with('.')
        && !l.contains("..")
        && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
}

/// Pemilik alamat ini bisa menerbitkan sertifikat TLS atau mengurus domain, jadi hanya admin yang boleh membuatnya.
const RESERVED: [&str; 9] =
    ["admin", "administrator", "webmaster", "hostmaster", "postmaster", "abuse", "security", "root", "noc"];

fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

fn column(c: &Connection, sql: &str, id: i64) -> rusqlite::Result<Vec<String>> {
    c.prepare_cached(sql)?.query_map([id], |r| r.get(0))?.collect()
}

fn load_user(c: &Connection, id: i64) -> rusqlite::Result<User> {
    let mut user = c.query_row(
        "SELECT id, username, name, admin, max_addresses, (SELECT count(*) FROM addresses WHERE created_by = users.id) FROM users WHERE id = ?",
        [id],
        |r| {
            Ok(User {
                id: r.get(0)?,
                username: r.get(1)?,
                name: r.get(2)?,
                admin: r.get(3)?,
                max_addresses: r.get(4)?,
                created_addresses: r.get(5)?,
                create_domains: vec![],
            })
        },
    )?;
    user.create_domains = if user.admin {
        c.prepare_cached("SELECT name FROM domains ORDER BY name")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?
    } else {
        column(c, "SELECT domain FROM user_domains WHERE user_id = ? ORDER BY domain", id)?
    };
    Ok(user)
}

fn add_address(tx: &Transaction, address: &str, by: Option<i64>) -> rusqlite::Result<Checked<()>> {
    let Some((local, domain)) = address.rsplit_once('@') else { return Ok(Err("Alamat email tidak valid")) };
    if !valid_local(local) {
        return Ok(Err("Alamat hanya boleh huruf kecil, angka, titik, - dan _"));
    }
    if !tx.query_row("SELECT EXISTS (SELECT 1 FROM domains WHERE name = ?)", [domain], |r| r.get(0))? {
        return Ok(Err("Domain belum terdaftar"));
    }
    let n = tx.execute(
        "INSERT INTO addresses (address, domain, created_by) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
        params![address, domain, by],
    )?;
    Ok(if n == 1 { Ok(()) } else { Err("Alamat ini sudah dipakai") })
}

/// Akses domain dan alamat diganti seluruhnya dengan isi formulir.
fn set_access(tx: &Transaction, id: i64, input: &UserInput) -> rusqlite::Result<Checked<()>> {
    tx.execute("DELETE FROM user_domains WHERE user_id = ?", [id])?;
    tx.execute("DELETE FROM address_users WHERE user_id = ?", [id])?;
    for d in &input.create_domains {
        if tx.execute("INSERT OR IGNORE INTO user_domains (user_id, domain) SELECT ?, name FROM domains WHERE name = ?", params![id, d])? == 0 {
            return Ok(Err("Domain belum terdaftar"));
        }
    }
    for a in &input.addresses {
        if tx.execute("INSERT OR IGNORE INTO address_users (address, user_id) SELECT address, ? FROM addresses WHERE address = ?", params![id, a])? == 0 {
            return Ok(Err("Alamat belum terdaftar"));
        }
    }
    Ok(Ok(()))
}

fn check_input(input: &UserInput) -> Checked<()> {
    if !valid_username(&input.username) {
        return Err("Username 2-64 karakter: huruf kecil, angka, titik, -, _ atau @");
    }
    if input.name.trim().is_empty() || input.name.len() > 100 {
        return Err("Nama wajib diisi");
    }
    if !(0..=10_000).contains(&input.max_addresses) {
        return Err("Batas alamat tidak valid");
    }
    Ok(())
}

fn save_link(tx: &Transaction, id: i64, digest: &str) -> rusqlite::Result<usize> {
    tx.execute("INSERT OR REPLACE INTO links (user_id, token, expires_at) VALUES (?, ?, ?)", params![id, digest, now() + LINK_SECS])
}

fn save_session(tx: &Transaction, id: i64, digest: &str) -> rusqlite::Result<usize> {
    tx.execute("DELETE FROM sessions WHERE expires_at < ?", [now()])?;
    tx.execute("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", params![digest, id, now() + SESSION_SECS])
}

const LAST_ADMIN: &str = "Harus ada minimal satu admin yang aktif";
fn has_admin(tx: &Transaction) -> rusqlite::Result<bool> {
    tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE admin = 1 AND disabled = 0 AND password IS NOT NULL)", [], |r| r.get(0))
}

/// Alamat terdaftar untuk penerima ini; `nama+tag@domain` dianggap `nama@domain`.
pub fn resolve(c: &Connection, rcpt: &str) -> rusqlite::Result<Option<String>> {
    let rcpt = rcpt.to_lowercase();
    let plain = rcpt.rsplit_once('@').and_then(|(l, d)| Some(format!("{}@{d}", l.split_once('+')?.0)));
    c.query_row(
        "SELECT address FROM addresses WHERE address IN (?1, ?2) ORDER BY address = ?1 DESC LIMIT 1",
        [&rcpt, plain.as_ref().unwrap_or(&rcpt)],
        |r| r.get(0),
    )
    .optional()
}

pub fn is_setup(c: &Connection) -> rusqlite::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM users)", [], |r| r.get(0))
}

impl Db {
    async fn write<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Transaction) -> rusqlite::Result<Checked<T>> + Send + 'static,
    ) -> Result<Checked<T>> {
        self.call(move |c| {
            let tx = c.transaction()?;
            let out = f(&tx)?;
            if out.is_ok() {
                tx.commit()?;
            } // selain itu dibatalkan saat tx dilepas
            Ok(out)
        })
        .await
    }

    pub async fn setup_done(&self) -> Result<bool> {
        self.call(|c| is_setup(c)).await
    }

    /// Sebelum wizard selesai semua alamat diterima, supaya email dari versi lama tidak hilang.
    pub async fn accepts(&self, rcpt: String) -> Result<bool> {
        self.call(move |c| Ok(!is_setup(c)? || resolve(c, &rcpt)?.is_some())).await
    }

    /// Admin pertama mewarisi email yang sudah ada sebelum ada user.
    pub async fn create_first_admin(&self, username: String, name: String, password: String, session: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            if is_setup(tx)? {
                return Ok(Err("Setup sudah selesai"));
            }
            tx.execute("INSERT INTO users (username, name, password, admin) VALUES (?, ?, ?, 1)", [&username, &name, &password])?;
            let id = tx.last_insert_rowid();
            let old: Vec<String> = tx
                .prepare("SELECT DISTINCT address FROM messages WHERE address LIKE '_%@_%'")?
                .query_map([], |r| r.get(0))?
                .collect::<rusqlite::Result<_>>()?;
            for a in old {
                let domain = a.rsplit_once('@').map(|(_, d)| d).unwrap_or_default();
                tx.execute("INSERT OR IGNORE INTO domains (name) VALUES (?)", [domain])?;
                tx.execute("INSERT OR IGNORE INTO addresses (address, domain) VALUES (?, ?)", [a.as_str(), domain])?;
                tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?)", params![a, id])?;
            }
            tx.execute("INSERT INTO reads (user_id, seq) SELECT ?, seq FROM messages WHERE is_read = 1", [id])?;
            save_session(tx, id, &session)?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn credentials(&self, username: String) -> Result<Option<(i64, String)>> {
        self.call(move |c| {
            c.query_row("SELECT id, password FROM users WHERE username = ? AND disabled = 0 AND password IS NOT NULL", [username], |r| {
                Ok((r.get(0)?, r.get(1)?))
            })
            .optional()
        })
        .await
    }

    pub async fn add_session(&self, id: i64, digest: String) -> Result<Checked<()>> {
        self.write(move |tx| save_session(tx, id, &digest).map(|_| Ok(()))).await
    }

    pub async fn remove_session(&self, digest: String) -> Result<()> {
        self.call(move |c| c.execute("DELETE FROM sessions WHERE token = ?", [digest])).await?;
        Ok(())
    }

    pub async fn session_user(&self, digest: String) -> Result<Option<User>> {
        self.call(move |c| {
            let id = c
                .query_row(
                    "SELECT u.id FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ? AND s.expires_at > ? AND u.disabled = 0",
                    params![digest, now()],
                    |r| r.get(0),
                )
                .optional()?;
            id.map(|id| load_user(c, id)).transpose()
        })
        .await
    }

    /// Semua sesi lain ditutup; pemanggil mendapat sesi baru.
    pub async fn change_password(&self, id: i64, password: String, session: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            tx.execute("UPDATE users SET password = ? WHERE id = ?", params![password, id])?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            tx.execute("DELETE FROM links WHERE user_id = ?", [id])?;
            save_session(tx, id, &session)?;
            Ok(Ok(()))
        })
        .await
    }

    /// Id dan username pemilik link yang masih berlaku.
    pub async fn link_user(&self, digest: String) -> Result<Option<(i64, String)>> {
        self.call(move |c| {
            c.query_row(
                "SELECT u.id, u.username FROM links l JOIN users u ON u.id = l.user_id WHERE l.token = ? AND l.expires_at > ? AND u.disabled = 0",
                params![digest, now()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
        })
        .await
    }

    pub async fn accept_link(&self, digest: String, password: String, session: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let id: Option<i64> = tx
                .query_row(
                    "DELETE FROM links WHERE token = ? AND expires_at > ? AND user_id IN (SELECT id FROM users WHERE disabled = 0) RETURNING user_id",
                    params![digest, now()],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(id) = id else { return Ok(Err("Link sudah dipakai atau kedaluwarsa. Minta link baru ke admin.")) };
            tx.execute("UPDATE users SET password = ? WHERE id = ?", params![password, id])?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            save_session(tx, id, &session)?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn my_addresses(&self, id: i64) -> Result<Vec<String>> {
        self.call(move |c| column(c, "SELECT address FROM address_users WHERE user_id = ? ORDER BY address", id)).await
    }

    pub async fn create_own_address(&self, user: User, address: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let (local, domain) = address.rsplit_once('@').unwrap_or_default();
            if !user.admin {
                if !user.create_domains.iter().any(|d| d == domain) {
                    return Ok(Err("Kamu tidak punya izin membuat alamat di domain ini"));
                }
                if RESERVED.contains(&local) {
                    return Ok(Err("Alamat ini hanya bisa dibuat admin"));
                }
                // Dihitung di dalam transaksi, supaya dua permintaan bersamaan tidak melewati batas.
                let used: i64 = tx.query_row("SELECT count(*) FROM addresses WHERE created_by = ?", [user.id], |r| r.get(0))?;
                if used >= user.max_addresses {
                    return Ok(Err("Batas jumlah alamatmu sudah tercapai"));
                }
                // Alamat bekas orang lain tidak boleh membuka email lamanya.
                if tx.query_row("SELECT EXISTS (SELECT 1 FROM messages WHERE address = ?)", [&address], |r| r.get(0))? {
                    return Ok(Err("Alamat ini pernah dipakai. Minta admin untuk membukanya."));
                }
            }
            if let Err(e) = add_address(tx, &address, Some(user.id))? {
                return Ok(Err(e));
            }
            tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?)", params![address, user.id])?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn overview(&self) -> Result<Overview> {
        self.call(|c| {
            let rows: Vec<(i64, bool, bool)> = c
                .prepare("SELECT id, disabled, password IS NULL FROM users ORDER BY username")?
                .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?
                .collect::<rusqlite::Result<_>>()?;
            let mut users = vec![];
            for (id, disabled, pending) in rows {
                let mut user = load_user(c, id)?;
                user.create_domains = column(c, "SELECT domain FROM user_domains WHERE user_id = ? ORDER BY domain", id)?;
                let addresses = column(c, "SELECT address FROM address_users WHERE user_id = ? ORDER BY address", id)?;
                users.push(Member { user, disabled, pending, addresses });
            }
            let domains = c.prepare("SELECT name FROM domains ORDER BY name")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            let addresses = c
                .prepare(
                    "SELECT a.address, a.domain, coalesce(group_concat(u.username, ' '), '') FROM addresses a
                     LEFT JOIN address_users au ON au.address = a.address LEFT JOIN users u ON u.id = au.user_id
                     GROUP BY a.address ORDER BY a.domain, a.address",
                )?
                .query_map([], |r| {
                    let names: String = r.get(2)?;
                    Ok(Address { address: r.get(0)?, domain: r.get(1)?, users: names.split_whitespace().map(Into::into).collect() })
                })?
                .collect::<rusqlite::Result<_>>()?;
            Ok(Overview { users, domains, addresses })
        })
        .await
    }

    pub async fn create_user(&self, input: UserInput, link: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            if let Err(e) = check_input(&input) {
                return Ok(Err(e));
            }
            let n = tx.execute(
                "INSERT INTO users (username, name, admin, disabled, max_addresses) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
                params![input.username, input.name.trim(), input.admin, input.disabled, input.max_addresses],
            )?;
            if n == 0 {
                return Ok(Err("Username sudah dipakai"));
            }
            let id = tx.last_insert_rowid();
            save_link(tx, id, &link)?;
            set_access(tx, id, &input)
        })
        .await
    }

    pub async fn update_user(&self, id: i64, input: UserInput) -> Result<Checked<()>> {
        self.write(move |tx| {
            if let Err(e) = check_input(&input) {
                return Ok(Err(e));
            }
            if tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE username = ? AND id <> ?)", params![input.username, id], |r| r.get(0))? {
                return Ok(Err("Username sudah dipakai"));
            }
            let n = tx.execute(
                "UPDATE users SET username = ?, name = ?, admin = ?, disabled = ?, max_addresses = ? WHERE id = ?",
                params![input.username, input.name.trim(), input.admin, input.disabled, input.max_addresses, id],
            )?;
            if n == 0 {
                return Ok(Err("User tidak ditemukan"));
            }
            if input.disabled {
                tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            }
            if !has_admin(tx)? {
                return Ok(Err(LAST_ADMIN));
            }
            set_access(tx, id, &input)
        })
        .await
    }

    /// Alamat dan emailnya tetap ada, bisa diberikan ke user lain.
    pub async fn delete_user(&self, id: i64) -> Result<Checked<()>> {
        self.write(move |tx| {
            tx.execute("DELETE FROM users WHERE id = ?", [id])?;
            Ok(if has_admin(tx)? { Ok(()) } else { Err(LAST_ADMIN) })
        })
        .await
    }

    pub async fn renew_link(&self, id: i64, link: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            if !tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE id = ? AND disabled = 0)", [id], |r| r.get(0))? {
                return Ok(Err("User tidak ditemukan atau nonaktif"));
            }
            save_link(tx, id, &link).map(|_| Ok(()))
        })
        .await
    }

    pub async fn add_domain(&self, name: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            if !valid_domain(&name) {
                return Ok(Err("Nama domain tidak valid"));
            }
            let n = tx.execute("INSERT INTO domains (name) VALUES (?) ON CONFLICT DO NOTHING", [name])?;
            Ok(if n == 1 { Ok(()) } else { Err("Domain sudah terdaftar") })
        })
        .await
    }

    pub async fn delete_domain(&self, name: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            if tx.query_row("SELECT EXISTS (SELECT 1 FROM addresses WHERE domain = ?)", [&name], |r| r.get(0))? {
                return Ok(Err("Hapus dulu semua alamat di domain ini"));
            }
            tx.execute("DELETE FROM domains WHERE name = ?", [name])?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn add_address(&self, address: String) -> Result<Checked<()>> {
        self.write(move |tx| add_address(tx, &address, None)).await
    }

    /// Email lamanya tidak ikut dihapus, tetapi tidak terlihat sampai alamatnya dibuat lagi oleh admin.
    pub async fn delete_address(&self, address: String) -> Result<Checked<()>> {
        self.write(move |tx| tx.execute("DELETE FROM addresses WHERE address = ?", [address]).map(|_| Ok(()))).await
    }
}
