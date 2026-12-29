use std::{path::Path, sync::{Arc, Mutex}};

use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, named_params, params};
use serde::Serialize;

use crate::{mail::Summary, spam::{self, Report, Verdict}, users};

#[derive(Clone)]
pub struct Db(Arc<Mutex<Connection>>);

pub struct NewMessage {
    pub id: String,
    pub source: String,
    pub s3_key: String,
    pub mail_from: String,
    pub rcpt_to: String,
    pub size: u64,
    pub received_at: String,
    pub summary: Summary,
    pub report: Report,
}

#[derive(Serialize)]
pub struct Row {
    pub seq: i64,
    pub source: String,
    pub mail_from: String,
    pub rcpt_to: String,
    pub domain: String,
    pub from_name: String,
    pub from_addr: String,
    pub subject: String,
    pub snippet: String,
    pub size: i64,
    pub received_at: String,
    pub attachments: i64,
    pub is_read: bool,
    pub folder: String,
    pub spam_score: i64,
    /// Dipisah baris baru.
    pub spam_reasons: String,
    pub verified: String,
    #[serde(skip)]
    pub s3_key: String,
    #[serde(skip)]
    pub address: String,
}

#[derive(Serialize)]
pub struct Domain {
    pub domain: String,
    pub total: i64,
    pub unread: i64,
}

#[derive(Serialize)]
pub struct Rule {
    pub value: String,
    pub action: String,
    /// Aturan admin untuk semua user, juga berlaku di Cloudflare.
    pub global: bool,
}

/// Perubahan daftar blokir untuk Worker, sejak versi yang sudah dimilikinya.
#[derive(Serialize, Debug, PartialEq)]
pub struct RuleChanges {
    pub version: i64,
    pub block: Vec<String>,
    pub unblock: Vec<String>,
}

#[derive(Default)]
pub struct Filter {
    pub user: i64,
    pub spam: bool,
    pub domain: Option<String>,
    pub query: Option<String>,
    pub unread: bool,
    /// Email terakhir dari halaman sebelumnya.
    pub before: Option<(String, i64)>,
}

const PAGE: i64 = 50;
/// Email yang boleh dilihat user: hanya yang masuk ke alamat miliknya.
const VISIBLE: &str = "m.address IN (SELECT address FROM address_users WHERE user_id = :user)";
const COLUMNS: &str = "m.seq, m.source, m.mail_from, m.rcpt_to, m.domain, m.from_name, m.from_addr, m.subject, m.snippet, m.size, m.received_at, m.attachments, EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq) AS is_read, m.s3_key, m.folder, m.spam_score, m.spam_reasons, m.verified, m.address";

fn row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Row> {
    Ok(Row {
        seq: r.get(0)?,
        source: r.get(1)?,
        mail_from: r.get(2)?,
        rcpt_to: r.get(3)?,
        domain: r.get(4)?,
        from_name: r.get(5)?,
        from_addr: r.get(6)?,
        subject: r.get(7)?,
        snippet: r.get(8)?,
        size: r.get(9)?,
        received_at: r.get(10)?,
        attachments: r.get(11)?,
        is_read: r.get(12)?,
        s3_key: r.get(13)?,
        folder: r.get(14)?,
        spam_score: r.get(15)?,
        spam_reasons: r.get(16)?,
        verified: r.get(17)?,
        address: r.get(18)?,
    })
}

/// Setiap kata menjadi pencarian awalan; tanda kutip di-escape agar bukan sintaks FTS.
fn fts_query(input: &str) -> String {
    input.split_whitespace().map(|w| format!("\"{}\"*", w.replace('"', "\"\""))).collect::<Vec<_>>().join(" ")
}

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        Self::init(Connection::open(path)?)
    }

    fn init(conn: Connection) -> Result<Self> {
        // FULL: transaksi sudah di disk sebelum ACK dikirim ke Worker.
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA synchronous = FULL;
             CREATE TABLE IF NOT EXISTS messages (
               seq INTEGER PRIMARY KEY,
               id TEXT NOT NULL,
               source TEXT NOT NULL,
               s3_key TEXT NOT NULL,
               mail_from TEXT NOT NULL,
               rcpt_to TEXT NOT NULL,
               domain TEXT NOT NULL,
               from_name TEXT NOT NULL,
               from_addr TEXT NOT NULL,
               subject TEXT NOT NULL,
               snippet TEXT NOT NULL,
               size INTEGER NOT NULL,
               received_at TEXT NOT NULL,
               attachments INTEGER NOT NULL,
               is_read INTEGER NOT NULL DEFAULT 0,
               UNIQUE (source, id)
             );
             CREATE INDEX IF NOT EXISTS messages_time ON messages (received_at DESC, seq DESC);
             CREATE INDEX IF NOT EXISTS messages_domain ON messages (domain, received_at DESC, seq DESC);
             CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(subject, sender, recipient, body);",
        )?;
        let version: i64 = conn.query_row("PRAGMA user_version", [], |r| r.get(0))?;
        if version < 1 {
            conn.execute_batch(
                "BEGIN;
                 ALTER TABLE messages ADD COLUMN folder TEXT NOT NULL DEFAULT 'inbox';
                 ALTER TABLE messages ADD COLUMN spam_score INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE messages ADD COLUMN spam_reasons TEXT NOT NULL DEFAULT '';
                 ALTER TABLE messages ADD COLUMN verified TEXT NOT NULL DEFAULT 'unknown';
                 ALTER TABLE messages ADD COLUMN cf_score TEXT;
                 CREATE INDEX messages_folder ON messages (folder, received_at DESC, seq DESC);
                 -- action: block (juga ditolak di Worker), spam, allow, atau none (sudah dihapus)
                 CREATE TABLE rules (value TEXT PRIMARY KEY, action TEXT NOT NULL, version INTEGER NOT NULL);
                 CREATE INDEX rules_version ON rules (version);
                 PRAGMA user_version = 1;
                 COMMIT;",
            )?;
        }
        if version < 2 {
            conn.execute_batch(users::SCHEMA)?;
        }
        Ok(Self(Arc::new(Mutex::new(conn))))
    }

    /// SQLite bersifat blocking, jadi dijalankan di luar thread async.
    pub async fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> rusqlite::Result<T> + Send + 'static,
    ) -> Result<T> {
        let db = self.0.clone();
        Ok(tokio::task::spawn_blocking(move || f(&mut db.lock().unwrap_or_else(|e| e.into_inner()))).await??)
    }

    /// Ukuran email yang sudah tersimpan, untuk mengenali kiriman ulang.
    pub async fn stored_size(&self, source: String, id: String) -> Result<Option<u64>> {
        self.call(move |c| {
            c.query_row("SELECT size FROM messages WHERE source = ? AND id = ?", [source, id], |r| r.get::<_, i64>(0))
                .optional()
                .map(|s| s.map(|s| s as u64))
        })
        .await
    }

    pub async fn insert(&self, m: NewMessage) -> Result<()> {
        self.call(move |c| {
            let domain = m.rcpt_to.rsplit_once('@').map(|(_, d)| d.to_lowercase()).unwrap_or_default();
            let s = &m.summary;
            let tx = c.transaction()?;
            let report = &m.report;
            let sender = if s.from_addr.is_empty() { &m.mail_from } else { &s.from_addr };
            let mut reasons = report.reasons.clone();
            let address = users::resolve(&tx, &m.rcpt_to)?.unwrap_or_else(|| m.rcpt_to.to_lowercase());
            let folder = match rule_for(&tx, &[sender, &m.mail_from], &address)?.as_deref() {
                Some("block") => {
                    reasons.insert(0, "Pengirim atau alamat ini diblokir");
                    "spam"
                }
                Some("spam") => {
                    reasons.insert(0, "Pengirim ini pernah ditandai spam");
                    "spam"
                }
                // Alamat palsu tidak boleh menumpang pada pengirim yang dipercaya.
                Some("allow") if report.verified != Verdict::Fail => "inbox",
                _ if report.score >= spam::THRESHOLD => "spam",
                _ => "inbox",
            };
            let inserted = tx.execute(
                "INSERT INTO messages (id, source, s3_key, mail_from, rcpt_to, domain, from_name, from_addr, subject, snippet, size, received_at, attachments, folder, spam_score, spam_reasons, verified, cf_score, address)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source, id) DO NOTHING",
                params![m.id, m.source, m.s3_key, m.mail_from, m.rcpt_to, domain, s.from_name, s.from_addr, s.subject, s.snippet, m.size as i64, m.received_at, s.attachments as i64, folder, report.score, reasons.join("\n"), report.verified.as_str(), report.cf_score, address],
            )?;
            if inserted == 1 {
                let seq = tx.last_insert_rowid();
                tx.execute(
                    "INSERT INTO messages_fts (rowid, subject, sender, recipient, body) VALUES (?, ?, ?, ?, ?)",
                    params![seq, s.subject, format!("{} {} {}", s.from_name, s.from_addr, m.mail_from), m.rcpt_to, s.text],
                )?;
            }
            tx.commit()
        })
        .await
    }

    pub async fn domains(&self, user: i64) -> Result<Vec<Domain>> {
        self.call(move |c| {
            c.prepare(&format!(
                "SELECT m.domain, count(*), sum(NOT EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq))
                 FROM messages m WHERE m.folder = 'inbox' AND {VISIBLE} GROUP BY m.domain ORDER BY m.domain"
            ))?
            .query_map(named_params! { ":user": user }, |r| Ok(Domain { domain: r.get(0)?, total: r.get(1)?, unread: r.get(2)? }))?
            .collect()
        })
        .await
    }

    pub async fn list(&self, f: Filter) -> Result<Vec<Row>> {
        self.call(move |c| {
            let query = f.query.as_deref().map(fts_query).filter(|q| !q.is_empty());
            let (before_at, before_seq) = f.before.unzip();
            let sql = format!(
                "SELECT {COLUMNS} FROM messages m
                 WHERE m.folder = :folder AND {VISIBLE}
                   AND (:domain IS NULL OR m.domain = :domain)
                   AND (:query IS NULL OR m.seq IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH :query))
                   AND (:unread = 0 OR NOT EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq))
                   AND (:at IS NULL OR (m.received_at, m.seq) < (:at, :seq))
                 ORDER BY m.received_at DESC, m.seq DESC LIMIT {PAGE}"
            );
            c.prepare(&sql)?
                .query_map(
                    named_params! {
                        ":folder": if f.spam { "spam" } else { "inbox" }, ":user": f.user, ":domain": f.domain,
                        ":query": query, ":unread": f.unread, ":at": before_at, ":seq": before_seq,
                    },
                    row,
                )?
                .collect()
        })
        .await
    }

    /// `None` juga kalau emailnya ada tetapi bukan milik user ini.
    pub async fn get(&self, user: i64, seq: i64) -> Result<Option<Row>> {
        self.call(move |c| {
            c.query_row(
                &format!("SELECT {COLUMNS} FROM messages m WHERE m.seq = :seq AND {VISIBLE}"),
                named_params! { ":seq": seq, ":user": user },
                row,
            )
            .optional()
        })
        .await
    }

    pub async fn set_read(&self, user: i64, seq: i64, read: bool) -> Result<()> {
        self.call(move |c| {
            let sql = if read {
                "INSERT OR IGNORE INTO reads (user_id, seq) VALUES (?, ?)"
            } else {
                "DELETE FROM reads WHERE user_id = ? AND seq = ?"
            };
            c.execute(sql, [user, seq])
        })
        .await?;
        Ok(())
    }
}

/// Aturan paling spesifik: alamat pengirim, lalu domain pengirim, lalu alamat tujuan.
fn rule_for(c: &Connection, senders: &[&str], rcpt: &str) -> rusqlite::Result<Option<String>> {
    let mut values: Vec<String> = senders.iter().map(|s| format!("from:{}", s.to_lowercase())).collect();
    values.extend(senders.iter().filter_map(|s| Some(format!("from:@{}", s.rsplit_once('@')?.1.to_lowercase()))));
    values.push(format!("to:{}", rcpt.to_lowercase()));
    for value in values {
        // Aturan pemilik alamat didahulukan dari aturan admin untuk semua.
        let action = c
            .query_row(
                "SELECT action FROM (
                   SELECT action, 0 AS rank FROM user_rules
                   WHERE value = ?1 AND user_id IN (SELECT user_id FROM address_users WHERE address = ?2)
                   UNION ALL SELECT action, 1 FROM rules WHERE value = ?1 AND action <> 'none'
                 ) ORDER BY rank, action = 'allow' DESC LIMIT 1",
                [&value, rcpt],
                |r| r.get(0),
            )
            .optional()?;
        if action.is_some() {
            return Ok(action);
        }
    }
    Ok(None)
}

pub fn valid_rule(value: &str) -> bool {
    let address = value.strip_prefix("from:").or_else(|| value.strip_prefix("to:"));
    address.is_some_and(|a| a.len() <= 320 && a.contains('@') && !a.ends_with('@') && !a.contains(char::is_whitespace))
}

impl Db {
    pub async fn spam_unread(&self, user: i64) -> Result<i64> {
        self.call(move |c| {
            c.query_row(
                &format!(
                    "SELECT count(*) FROM messages m WHERE m.folder = 'spam' AND {VISIBLE}
                     AND NOT EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq)"
                ),
                named_params! { ":user": user },
                |r| r.get(0),
            )
        })
        .await
    }

    pub async fn move_to(&self, seq: i64, folder: &'static str) -> Result<()> {
        self.call(move |c| c.execute("UPDATE messages SET folder = ? WHERE seq = ?", params![folder, seq])).await?;
        Ok(())
    }

    /// Aturan milik user; admin juga mendapat aturan untuk semua.
    pub async fn rules(&self, user: i64, admin: bool) -> Result<Vec<Rule>> {
        self.call(move |c| {
            c.prepare(
                "SELECT value, action, 1 FROM rules WHERE action <> 'none' AND ?2
                 UNION ALL SELECT value, action, 0 FROM user_rules WHERE user_id = ?1 ORDER BY 3 DESC, 1",
            )?
            .query_map(params![user, admin], |r| Ok(Rule { value: r.get(0)?, action: r.get(1)?, global: r.get(2)? }))?
            .collect()
        })
        .await
    }

    /// `None` menghapus aturan.
    pub async fn set_user_rule(&self, user: i64, value: String, action: Option<&'static str>) -> Result<()> {
        self.call(move |c| {
            let value = value.to_lowercase();
            match action {
                Some(a) => c.execute("INSERT OR REPLACE INTO user_rules (user_id, value, action) VALUES (?, ?, ?)", params![user, value, a]),
                None => c.execute("DELETE FROM user_rules WHERE user_id = ? AND value = ?", params![user, value]),
            }
        })
        .await?;
        Ok(())
    }

    /// `action` "none" menghapus aturan, tetapi barisnya disimpan supaya Worker ikut membuka blokir.
    pub async fn set_rule(&self, value: String, action: &'static str) -> Result<()> {
        // Berbasis waktu, supaya tetap naik walaupun database lokal dibuat ulang.
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
        self.call(move |c| {
            c.execute(
                "INSERT INTO rules (value, action, version)
                 VALUES (?1, ?2, max(?3, (SELECT coalesce(max(version), 0) + 1 FROM rules)))
                 ON CONFLICT (value) DO UPDATE SET action = excluded.action, version = excluded.version",
                params![value.to_lowercase(), action, now],
            )
        })
        .await?;
        Ok(())
    }

    pub async fn rule_changes(&self, since: i64) -> Result<Option<RuleChanges>> {
        self.call(move |c| {
            let mut changes = RuleChanges { version: since, block: vec![], unblock: vec![] };
            let mut query = c.prepare("SELECT value, action, version FROM rules WHERE version > ? ORDER BY version LIMIT 200")?;
            let mut rows = query.query([since])?;
            while let Some(r) = rows.next()? {
                let action: String = r.get(1)?;
                if action == "block" { &mut changes.block } else { &mut changes.unblock }.push(r.get(0)?);
                changes.version = r.get(2)?;
            }
            Ok((changes.version > since).then_some(changes))
        })
        .await
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn message(id: &str, rcpt: &str, at: &str) -> NewMessage {
        NewMessage {
            id: id.into(),
            source: "a".into(),
            s3_key: id.into(),
            mail_from: "bounce@luar.com".into(),
            rcpt_to: rcpt.into(),
            size: 10,
            received_at: at.into(),
            summary: crate::mail::summarize(crate::mail::SAMPLE.as_bytes()),
            report: Report::default(),
        }
    }

    /// Admin dengan id 1.
    async fn setup() -> Db {
        let db = Db::init(Connection::open_in_memory().unwrap()).unwrap();
        db.create_first_admin("admin".into(), "Admin".into(), "x".into(), "sesi".into()).await.unwrap().unwrap();
        for (d, a) in [("satu.com", "x@satu.com"), ("dua.com", "y@dua.com")] {
            db.add_domain(d.into()).await.unwrap().unwrap();
            let admin = db.session_user("sesi".into()).await.unwrap().unwrap();
            db.create_own_address(admin, a.into()).await.unwrap().unwrap();
        }
        db
    }

    fn input(username: &str, domains: &[&str], max: i64, addresses: &[&str]) -> users::UserInput {
        users::UserInput {
            username: username.into(),
            name: username.into(),
            admin: false,
            disabled: false,
            create_domains: domains.iter().map(|d| d.to_string()).collect(),
            max_addresses: max,
            addresses: addresses.iter().map(|a| a.to_string()).collect(),
        }
    }

    async fn join(db: &Db, i: users::UserInput) -> users::User {
        let name = i.username.clone();
        db.create_user(i, format!("link-{name}")).await.unwrap().unwrap();
        db.accept_link(format!("link-{name}"), "x".into(), name.clone()).await.unwrap().unwrap();
        db.session_user(name).await.unwrap().unwrap()
    }

    #[tokio::test]
    async fn setup_runs_once_and_inherits_old_mail() {
        let conn = Connection::open_in_memory().unwrap();
        let db = Db::init(conn).unwrap();
        assert!(db.accepts("siapa@saja.com".into()).await.unwrap());
        db.insert(message("1", "Lama@Satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.call(|c| c.execute("UPDATE messages SET is_read = 1", [])).await.unwrap();
        db.create_first_admin("a1".into(), "A".into(), "x".into(), "s".into()).await.unwrap().unwrap();
        assert!(db.create_first_admin("b1".into(), "B".into(), "x".into(), "t".into()).await.unwrap().is_err());
        let list = db.list(Filter { user: 1, ..Default::default() }).await.unwrap();
        assert!(list.len() == 1 && list[0].is_read);
        assert!(db.accepts("LAMA+toko@satu.com".into()).await.unwrap());
        assert!(!db.accepts("siapa@saja.com".into()).await.unwrap());
    }

    #[tokio::test]
    async fn users_only_see_their_addresses() {
        let db = setup().await;
        db.insert(message("1", "x@satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(message("2", "y+promo@dua.com", "2026-12-02T00:00:00Z")).await.unwrap();
        let budi = join(&db, input("budi", &[], 0, &["y@dua.com"])).await;
        let of = |user| db.list(Filter { user, ..Default::default() });
        assert_eq!(of(1).await.unwrap().len(), 2);
        let mine = of(budi.id).await.unwrap();
        assert_eq!(mine.iter().map(|m| m.rcpt_to.as_str()).collect::<Vec<_>>(), ["y+promo@dua.com"]);
        assert!(db.get(budi.id, 1).await.unwrap().is_none() && db.get(budi.id, 2).await.unwrap().is_some());
        let found = db.list(Filter { user: budi.id, query: Some("x@satu.com".into()), ..Default::default() }).await.unwrap();
        assert!(found.is_empty());
        assert_eq!(db.domains(budi.id).await.unwrap().len(), 1);

        // Status baca milik masing-masing.
        db.set_read(budi.id, 2, true).await.unwrap();
        assert!(db.get(budi.id, 2).await.unwrap().unwrap().is_read && !db.get(1, 2).await.unwrap().unwrap().is_read);

        // Aturan user hanya untuk alamatnya sendiri.
        db.set_user_rule(budi.id, "from:@luar.com".into(), Some("spam")).await.unwrap();
        db.insert(message("3", "x@satu.com", "2026-12-03T00:00:00Z")).await.unwrap();
        db.insert(message("4", "y@dua.com", "2026-12-03T00:00:00Z")).await.unwrap();
        assert_eq!(db.get(1, 3).await.unwrap().unwrap().folder, "inbox");
        assert_eq!(db.get(1, 4).await.unwrap().unwrap().folder, "spam");
        assert_eq!(db.rules(1, true).await.unwrap().len(), 0);

        // Akses dicabut dan akun dinonaktifkan.
        db.update_user(budi.id, users::UserInput { disabled: true, ..input("budi", &[], 0, &[]) }).await.unwrap().unwrap();
        assert!(of(budi.id).await.unwrap().is_empty());
        assert!(db.session_user("budi".into()).await.unwrap().is_none());
        assert!(db.credentials("budi".into()).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn address_creation_and_admin_limits() {
        let db = setup().await;
        let siti = join(&db, input("siti", &["satu.com"], 1, &[])).await;
        let make = |u: &users::User, a: &str| db.create_own_address(u.clone(), a.into());
        for bad in ["a@dua.com", "a@lain.com", "admin@satu.com", "x@satu.com", "a+b@satu.com", "@satu.com", "satu.com"] {
            assert!(make(&siti, bad).await.unwrap().is_err(), "{bad}");
        }
        db.insert(message("1", "bekas@satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        assert!(make(&siti, "bekas@satu.com").await.unwrap().is_err());
        make(&siti, "toko@satu.com").await.unwrap().unwrap();
        assert!(make(&siti, "kedua@satu.com").await.unwrap().is_err()); // batas 1
        assert!(db.accepts("toko@satu.com".into()).await.unwrap());

        assert!(db.accept_link("link-siti".into(), "x".into(), "z".into()).await.unwrap().is_err()); // sekali pakai
        assert!(db.delete_user(1).await.unwrap().is_err()); // admin terakhir
        assert!(db.update_user(1, input("admin", &[], 0, &[])).await.unwrap().is_err());
        assert!(db.session_user("sesi".into()).await.unwrap().unwrap().admin);
        assert!(db.delete_domain("satu.com".into()).await.unwrap().is_err());
        db.delete_user(siti.id).await.unwrap().unwrap();
        db.delete_address("toko@satu.com".into()).await.unwrap().unwrap();
        assert!(!db.accepts("toko@satu.com".into()).await.unwrap());
    }

    #[tokio::test]
    async fn stores_filters_and_searches() {
        let db = setup().await;
        db.insert(message("1", "x@Satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(message("1", "x@Satu.com", "2026-12-01T00:00:00Z")).await.unwrap(); // kiriman ulang
        db.insert(message("2", "y@dua.com", "2026-12-02T00:00:00Z")).await.unwrap();
        assert_eq!(db.stored_size("a".into(), "1".into()).await.unwrap(), Some(10));

        let all = db.list(Filter { user: 1, ..Default::default() }).await.unwrap();
        assert_eq!(all.iter().map(|r| r.domain.as_str()).collect::<Vec<_>>(), ["dua.com", "satu.com"]);
        let next = db.list(Filter { user: 1, before: Some((all[0].received_at.clone(), all[0].seq)), ..Default::default() }).await.unwrap();
        assert_eq!(next.len(), 1);

        let search = |q: &str| db.list(Filter { user: 1, query: Some(q.into()), ..Default::default() });
        assert_eq!(search("tagih pelang").await.unwrap().len(), 2);
        assert_eq!(search("y@dua.com").await.unwrap().len(), 1);
        assert_eq!(search("\" OR * (").await.unwrap().len(), 0);

        db.set_read(1, all[0].seq, true).await.unwrap();
        assert_eq!(db.list(Filter { user: 1, unread: true, ..Default::default() }).await.unwrap().len(), 1);
        assert_eq!(db.domains(1).await.unwrap()[0].unread, 0);
    }

    #[tokio::test]
    async fn applies_rules_and_reports_changes() {
        let db = setup().await;
        let folder = |seq| {
            let db = db.clone();
            async move { db.get(1, seq).await.unwrap().unwrap().folder }
        };
        let forged = |id: &str| NewMessage {
            report: Report { score: 5, verified: Verdict::Fail, ..Default::default() },
            ..message(id, "x@satu.com", "2026-12-01T00:00:00Z")
        };
        db.insert(message("1", "x@satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(forged("2")).await.unwrap();
        assert_eq!((folder(1).await.as_str(), folder(2).await.as_str()), ("inbox", "spam"));

        db.set_rule("from:budi@luar.com".into(), "allow").await.unwrap();
        db.insert(forged("3")).await.unwrap(); // tetap spam walau diizinkan, karena palsu
        db.set_rule("from:@LUAR.com".into(), "block").await.unwrap();
        db.insert(message("4", "x@satu.com", "2026-12-01T00:00:00Z")).await.unwrap(); // alamat menang atas domain
        db.set_rule("from:budi@luar.com".into(), "none").await.unwrap();
        db.insert(message("5", "x@satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        assert_eq!((folder(3).await.as_str(), folder(4).await.as_str(), folder(5).await.as_str()), ("spam", "inbox", "spam"));
        assert_eq!(db.list(Filter { user: 1, spam: true, ..Default::default() }).await.unwrap().len(), 3);
        assert_eq!(db.domains(1).await.unwrap()[0].total, 2);

        let all = db.rule_changes(0).await.unwrap().unwrap();
        assert_eq!((all.block, all.unblock), (vec!["from:@luar.com".to_owned()], vec!["from:budi@luar.com".to_owned()]));
        assert_eq!(db.rule_changes(all.version).await.unwrap(), None);
        assert!(valid_rule("from:@x.com") && !valid_rule("from:x") && !valid_rule("a@b.c") && !valid_rule("to:a @b.c"));
    }
}
