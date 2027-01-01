//! Users, sessions, invitations, domains and email addresses.

use std::collections::BTreeMap;

use anyhow::Result;
use crate::sql::{self, Connection, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};

use crate::db::Db;

/// Mistakes the user may read, separate from database errors.
pub type Checked<T> = std::result::Result<T, &'static str>;

pub const SESSION_SECS: i64 = 30 * 86_400;
pub const LINK_SECS: i64 = 7 * 86_400;

/// A temporary password from an admin.
pub const TEMP_SECS: i64 = 7 * 86_400;

#[derive(Clone, Copy, PartialEq, Debug, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    /// Everything, including domains, tunnels and other people's roles.
    Super,
    /// Only users and addresses in the domains they manage.
    Admin,
    User,
}

impl Role {
    fn as_str(self) -> &'static str {
        match self {
            Role::Super => "super",
            Role::Admin => "admin",
            Role::User => "user",
        }
    }

    fn parse(s: &str) -> Self {
        match s {
            "super" => Role::Super,
            "admin" => Role::Admin,
            _ => Role::User,
        }
    }
}

#[derive(Clone, Serialize)]
pub struct User {
    pub id: i64,
    /// Primary email. Old accounts may still have a username without "@".
    pub login: String,
    pub name: String,
    pub role: Role,
    /// The domains they manage; for a super admin this means every domain.
    pub manage_domains: Vec<String>,
    /// Domains where the user may create their own addresses.
    pub create_domains: Vec<String>,
    /// Limit of self-created addresses.
    pub max_addresses: i64,
    pub created_addresses: i64,
    /// Still using a temporary password; they may only replace it.
    pub must_change: bool,
    /// Two-step verification is on.
    pub totp: bool,
    /// The face they chose. `None`: generated in the web app from the primary email.
    pub face: Option<Face>,
}

/// The face for the avatar. The browser uses its content as drawing settings, so its form is restricted in `valid`.
#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Face {
    /// Use the initial of the name, not a face.
    pub letter: bool,
    pub shape: String,
    pub skin: Option<u32>,
    pub color: String,
    pub eyes: String,
    pub depth: bool,
    pub follow: bool,
    pub react: bool,
    /// Events and their expressions, only those that differ from the defaults.
    pub reactions: BTreeMap<String, String>,
}

impl Face {
    pub fn valid(&self) -> bool {
        let word = |s: &str| (1..=20).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_lowercase() || b == b'-');
        let color = |s: &str| s.len() == 7 && s.starts_with('#') && s[1..].bytes().all(|b| b.is_ascii_hexdigit());
        word(&self.shape)
            && self.skin.is_none_or(|n| n < 10_000)
            && color(&self.color)
            && color(&self.eyes)
            && self.reactions.len() <= 30
            && self.reactions.iter().all(|(k, v)| word(k) && word(v))
    }
}

#[derive(Debug, PartialEq)]
pub struct Credentials {
    pub id: i64,
    pub password: String,
    pub totp: bool,
}

impl User {
    pub fn manages(&self, domain: &str) -> bool {
        self.role == Role::Super || (self.role == Role::Admin && self.manage_domains.iter().any(|d| d == domain))
    }
}

#[derive(Serialize)]
pub struct Member {
    #[serde(flatten)]
    pub user: User,
    pub disabled: bool,
    /// Has never made their own password.
    pub pending: bool,
    pub addresses: Vec<String>,
}

#[derive(Serialize)]
pub struct Address {
    pub address: String,
    pub domain: String,
    pub users: Vec<String>,
    /// Someone's primary email, so it cannot be shared or deleted.
    pub primary: bool,
    /// Group name, may be empty.
    pub name: String,
}

#[derive(Serialize)]
pub struct Overview {
    pub users: Vec<Member>,
    pub domains: Vec<String>,
    pub addresses: Vec<Address>,
}

#[derive(Clone, Deserialize)]
pub struct UserInput {
    pub login: String,
    pub name: String,
    pub role: Role,
    #[serde(default)]
    pub disabled: bool,
    #[serde(default)]
    pub manage_domains: Vec<String>,
    pub create_domains: Vec<String>,
    pub max_addresses: i64,
    /// Extra addresses. The primary email is always included.
    pub addresses: Vec<String>,
}

/// How a new user, or one who forgot their password, signs in the first time.
pub enum Access {
    /// Hash of the invitation token.
    Link(String),
    /// Hash of the temporary password.
    Temporary(String),
}

#[derive(Serialize)]
pub struct Activity {
    pub id: i64,
    pub at: i64,
    pub actor: String,
    pub action: String,
    pub target: String,
    pub detail: String,
}

pub const SCHEMA: &str = "
  BEGIN;
  CREATE TABLE users (
    id INTEGER PRIMARY KEY AUTOINCREMENT, -- old ids are not reused
    username TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    password TEXT, -- NULL until the invitation is accepted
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
  -- Invitation or password reset; one per user, a new one replaces the old one.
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
  -- One address can be used by several users, so the read mark is stored per user.
  CREATE TABLE reads (
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    seq INTEGER NOT NULL,
    PRIMARY KEY (user_id, seq)
  ) WITHOUT ROWID;
  -- The old rules table becomes the admin rules for everyone; these are each user's own rules.
  CREATE TABLE user_rules (
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    value TEXT NOT NULL,
    action TEXT NOT NULL,
    PRIMARY KEY (user_id, value)
  );
  -- The registered address that received this email.
  ALTER TABLE messages ADD COLUMN address TEXT NOT NULL DEFAULT '';
  UPDATE messages SET address = lower(rcpt_to);
  CREATE INDEX messages_address ON messages (address, folder, received_at DESC, seq DESC);
  PRAGMA user_version = 2;
  COMMIT;";

/// Roles, domain managers, temporary passwords and the activity log.
pub const SCHEMA_3: &str = "
  BEGIN;
  ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user';
  UPDATE users SET role = 'super' WHERE admin = 1;
  ALTER TABLE users DROP COLUMN admin;
  ALTER TABLE users RENAME COLUMN username TO login;
  -- Time limit of a temporary password; NULL if the password is their own.
  ALTER TABLE users ADD COLUMN temp_until INTEGER;
  CREATE TABLE admin_domains (
    user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
    domain TEXT NOT NULL REFERENCES domains ON DELETE CASCADE,
    PRIMARY KEY (user_id, domain)
  );
  -- Names are stored as text, so the log stays after a user is deleted.
  CREATE TABLE audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    at INTEGER NOT NULL,
    actor TEXT NOT NULL,
    action TEXT NOT NULL,
    target TEXT NOT NULL,
    detail TEXT NOT NULL
  );
  PRAGMA user_version = 3;
  COMMIT;";

pub fn valid_email(e: &str) -> bool {
    e.len() <= 254 && e.rsplit_once('@').is_some_and(|(l, d)| valid_local(l) && valid_domain(d))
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

/// Without "+", because name+anything@ automatically arrives at name@.
fn valid_local(l: &str) -> bool {
    (1..=64).contains(&l.len())
        && !l.starts_with('.')
        && !l.ends_with('.')
        && !l.contains("..")
        && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b"._-".contains(&b))
}

/// The owner of these addresses can issue TLS certificates or manage the domain, so only admins may create them.
const RESERVED: [&str; 9] =
    ["admin", "administrator", "webmaster", "hostmaster", "postmaster", "abuse", "security", "root", "noc"];

pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

fn column(c: &Connection, sql: &str, id: i64) -> sql::Result<Vec<String>> {
    c.prepare(sql)?.query_map([id], |r| r.get(0))?.collect()
}

pub fn load_user(c: &Connection, id: i64) -> sql::Result<User> {
    let mut user = c.query_row(
        "SELECT id, login, name, role, max_addresses, (SELECT count(*) FROM addresses WHERE created_by = users.id), temp_until IS NOT NULL, totp IS NOT NULL, face
         FROM users WHERE id = ?",
        [id],
        |r| {
            Ok(User {
                id: r.get(0)?,
                login: r.get(1)?,
                name: r.get(2)?,
                role: Role::parse(&r.get::<String>(3)?),
                max_addresses: r.get(4)?,
                created_addresses: r.get(5)?,
                must_change: r.get(6)?,
                totp: r.get(7)?,
                face: serde_json::from_str(&r.get::<String>(8)?).ok(),
                manage_domains: vec![],
                create_domains: vec![],
            })
        },
    )?;
    match user.role {
        Role::Super => {
            user.manage_domains = c.prepare("SELECT name FROM domains ORDER BY name")?.query_map((), |r| r.get(0))?.collect::<sql::Result<_>>()?;
        }
        Role::Admin => user.manage_domains = column(c, "SELECT domain FROM admin_domains WHERE user_id = ? ORDER BY domain", id)?,
        Role::User => user.create_domains = column(c, "SELECT domain FROM user_domains WHERE user_id = ? ORDER BY domain", id)?,
    }
    Ok(user)
}

fn load_member(c: &Connection, id: i64) -> sql::Result<Member> {
    let (disabled, pending) =
        c.query_row("SELECT disabled, password IS NULL OR temp_until IS NOT NULL FROM users WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    let addresses = column(c, "SELECT address FROM address_users WHERE user_id = ? ORDER BY address", id)?;
    Ok(Member { user: load_user(c, id)?, disabled, pending, addresses })
}

pub fn domain_of(address: &str) -> &str {
    address.rsplit_once('@').map_or("", |(_, d)| d)
}

pub const DENIED: &str = "You are not allowed to do this";

/// A domain admin may only manage ordinary users whose whole access lies in their domains. Otherwise, resetting
/// that user's password would open mail in other domains.
fn can_manage(actor: &User, m: &Member) -> bool {
    match actor.role {
        Role::Super => true,
        Role::Admin => {
            m.user.role == Role::User
                && actor.manages(domain_of(&m.user.login))
                && m.addresses.iter().all(|a| actor.manages(domain_of(a)))
                && m.user.create_domains.iter().all(|d| actor.manages(d))
        }
        Role::User => false,
    }
}

/// Read again inside the transaction, so a permission that was just removed takes effect at once.
pub fn actor(tx: &Transaction, id: i64) -> sql::Result<User> {
    tx.query_row("SELECT 1 FROM users WHERE id = ? AND disabled = 0", [id], |_| Ok(()))?;
    load_user(tx, id)
}

pub fn find_member(tx: &Transaction, actor: &User, id: i64) -> sql::Result<Checked<Member>> {
    Ok(match load_member(tx, id).optional()? {
        Some(m) if can_manage(actor, &m) => Ok(m),
        Some(_) => Err(DENIED),
        None => Err("Person not found"),
    })
}

pub fn log(tx: &Transaction, actor: &str, action: &str, target: &str, detail: &str) -> sql::Result<()> {
    tx.execute("INSERT INTO audit (at, actor, action, target, detail) VALUES (?, ?, ?, ?, ?)", params![now(), actor, action, target, detail])?;
    Ok(())
}

/// For a domain that already exists only its account changes. The caller makes sure `by` is a super admin.
pub fn put_domain(tx: &Transaction, by: &User, name: &str, source: Option<&str>) -> sql::Result<Checked<()>> {
    if !valid_domain(name) {
        return Ok(Err("This domain name is not valid"));
    }
    if source.is_some() && !tx.query_row("SELECT EXISTS (SELECT 1 FROM sources WHERE id = ?)", [source], |r| r.get(0))? {
        return Ok(Err("Account not found"));
    }
    if tx.execute("INSERT INTO domains (name, source) VALUES (?, ?) ON CONFLICT DO NOTHING", params![name, source])? == 0 {
        tx.execute("UPDATE domains SET source = ? WHERE name = ?", params![source, name])?;
        log(tx, &by.login, "domain.move", name, "")?;
        return Ok(Ok(()));
    }
    // A super admin whose primary email is in this domain can receive mail right away.
    let waiting: Vec<(i64, String)> = tx
        .prepare("SELECT id, login FROM users WHERE role = 'super' AND login LIKE '%@%'")?
        .query_map((), |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<sql::Result<_>>()?;
    for (id, login) in waiting.iter().filter(|(_, l)| domain_of(l) == name) {
        if let Err(e) = attach_primary(tx, *id, login, Role::Super)? {
            return Ok(Err(e));
        }
    }
    log(tx, &by.login, "domain.add", name, "")?;
    Ok(Ok(()))
}

/// Replaces who reads an address. Readers that `by` may not manage are left alone.
fn set_readers(tx: &Transaction, by: &User, address: &str, users: &[i64]) -> sql::Result<Checked<()>> {
    if tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE login = ?)", [address], |r| r.get(0))? {
        return Ok(Err("Someone's primary email cannot be shared"));
    }
    let old = tx.prepare("SELECT user_id FROM address_users WHERE address = ?")?.query_map([address], |r| r.get(0))?.collect::<sql::Result<Vec<i64>>>()?;
    for id in old.iter().filter(|id| !users.contains(id)) {
        if find_member(tx, by, *id)?.is_ok() {
            tx.execute("DELETE FROM address_users WHERE address = ? AND user_id = ?", params![address, id])?;
        }
    }
    for id in users.iter().filter(|id| !old.contains(id)) {
        if let Err(e) = find_member(tx, by, *id)? {
            return Ok(Err(e));
        }
        tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?)", params![address, id])?;
    }
    let names: Vec<String> = tx
        .prepare("SELECT u.login FROM address_users a JOIN users u ON u.id = a.user_id WHERE a.address = ? ORDER BY u.login")?
        .query_map([address], |r| r.get(0))?
        .collect::<sql::Result<_>>()?;
    log(tx, &by.login, "address.edit", address, &if names.is_empty() { "no readers".into() } else { format!("read by {}", names.join(" ")) })?;
    Ok(Ok(()))
}

fn name_address(tx: &Transaction, address: &str, name: &str) -> sql::Result<Checked<()>> {
    if name.chars().count() > 50 || name.chars().any(char::is_control) {
        return Ok(Err("Names can be up to 50 characters"));
    }
    tx.execute("UPDATE addresses SET name = ? WHERE address = ?", [name, address])?;
    Ok(Ok(()))
}

fn add_address(tx: &Transaction, address: &str, by: Option<i64>) -> sql::Result<Checked<()>> {
    let Some((local, domain)) = address.rsplit_once('@') else { return Ok(Err("This email address is not valid")) };
    if !valid_local(local) {
        return Ok(Err("Addresses can only use lowercase letters, numbers, dots, - and _"));
    }
    if !tx.query_row("SELECT EXISTS (SELECT 1 FROM domains WHERE name = ?)", [domain], |r| r.get(0))? {
        return Ok(Err("This domain is not registered"));
    }
    let n = tx.execute(
        "INSERT INTO addresses (address, domain, created_by) VALUES (?, ?, ?) ON CONFLICT DO NOTHING",
        params![address, domain, by],
    )?;
    Ok(if n == 1 { Ok(()) } else { Err("This address is already in use") })
}

/// The primary email is registered and attached. Outside Mailto's domains it is only for super admins, who must be able to sign in
/// even when there is no domain yet.
fn attach_primary(tx: &Transaction, id: i64, login: &str, role: Role) -> sql::Result<Checked<()>> {
    if !tx.query_row("SELECT EXISTS (SELECT 1 FROM domains WHERE name = ?)", [domain_of(login)], |r| r.get(0))? {
        return Ok(if role == Role::Super { Ok(()) } else { Err("The domain of the primary email is not registered") });
    }
    if tx.query_row("SELECT EXISTS (SELECT 1 FROM address_users WHERE address = ? AND user_id <> ?)", params![login, id], |r| r.get(0))? {
        return Ok(Err("A primary email cannot be shared. Remove this address from the other person first."));
    }
    tx.execute("INSERT INTO addresses (address, domain) VALUES (?, ?) ON CONFLICT DO NOTHING", [login, domain_of(login)])?;
    tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", params![login, id])?;
    Ok(Ok(()))
}

/// All access is replaced with the content of the form.
fn set_access(tx: &Transaction, id: i64, input: &UserInput) -> sql::Result<Checked<()>> {
    for table in ["user_domains", "admin_domains", "address_users"] {
        tx.execute(&format!("DELETE FROM {table} WHERE user_id = ?"), [id])?;
    }
    let (table, domains) = match input.role {
        Role::Super => ("admin_domains", &[][..]),
        Role::Admin => ("admin_domains", &input.manage_domains[..]),
        Role::User => ("user_domains", &input.create_domains[..]),
    };
    for d in domains {
        if tx.execute(&format!("INSERT INTO {table} (user_id, domain) SELECT ?, name FROM domains WHERE name = ? ON CONFLICT DO NOTHING"), params![id, d])? == 0
            && !tx.query_row("SELECT EXISTS (SELECT 1 FROM domains WHERE name = ?)", [d], |r| r.get(0))?
        {
            return Ok(Err("This domain is not registered"));
        }
    }
    for a in &input.addresses {
        if tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE login = ? AND id <> ?)", params![a, id], |r| r.get(0))? {
            return Ok(Err("One of the addresses is someone else's primary email"));
        }
        // New addresses are created along the way. The right to their domains was already checked in check_input.
        if !tx.query_row("SELECT EXISTS (SELECT 1 FROM addresses WHERE address = ?)", [a], |r| r.get(0))?
            && let Err(e) = add_address(tx, a, None)?
        {
            return Ok(Err(e));
        }
        tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?) ON CONFLICT DO NOTHING", params![a, id])?;
    }
    if input.login.contains('@') { attach_primary(tx, id, &input.login, input.role) } else { Ok(Ok(())) }
}

/// `old` holds the current login: a username from an old version may be kept, but a new one must be an email.
fn check_input(actor: &User, input: &UserInput, old: Option<&str>) -> Checked<()> {
    if old != Some(&input.login) && !valid_email(&input.login) {
        return Err("This primary email is not valid");
    }
    if input.name.trim().is_empty() || input.name.len() > 100 {
        return Err("Enter a name");
    }
    if !(0..=10_000).contains(&input.max_addresses) {
        return Err("This address limit is not valid");
    }
    if input.role == Role::Admin && input.manage_domains.is_empty() {
        return Err("Choose at least one domain to manage");
    }
    if actor.role != Role::Super
        && (input.role != Role::User
            || !actor.manages(domain_of(&input.login))
            || !input.addresses.iter().all(|a| actor.manages(domain_of(a)))
            || !input.create_domains.iter().all(|d| actor.manages(d)))
    {
        return Err(DENIED);
    }
    Ok(())
}

/// A summary of the changes for the activity log.
fn changes(old: &Member, new: &Member) -> String {
    let mut out = vec![];
    if old.user.login != new.user.login {
        out.push(format!("primary email {} to {}", old.user.login, new.user.login));
    }
    if old.user.role != new.user.role {
        out.push(format!("role {} to {}", old.user.role.as_str(), new.user.role.as_str()));
    }
    if old.disabled != new.disabled {
        out.push(if new.disabled { "disabled".into() } else { "enabled again".into() });
    }
    let mut list = |label: &str, a: &[String], b: &[String]| {
        out.extend(b.iter().filter(|x| !a.contains(x)).map(|x| format!("+{label} {x}")));
        out.extend(a.iter().filter(|x| !b.contains(x)).map(|x| format!("-{label} {x}")));
    };
    list("address", &old.addresses, &new.addresses);
    if new.user.role != Role::Super && old.user.role != Role::Super {
        list("manages", &old.user.manage_domains, &new.user.manage_domains);
    }
    list("may create in", &old.user.create_domains, &new.user.create_domains);
    out.join(", ")
}

/// An invitation or temporary password replaces every old way to sign in, except for a link: the old password keeps
/// working until the link is used.
fn give_access(tx: &Transaction, id: i64, access: &Access) -> sql::Result<()> {
    match access {
        Access::Link(digest) => save_link(tx, id, digest)?,
        Access::Temporary(hash) => {
            tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            // Usually because the account is in trouble, so its AI keys are revoked too.
            tx.execute("DELETE FROM api_keys WHERE user_id = ?", [id])?;
            tx.execute("DELETE FROM links WHERE user_id = ?", [id])?;
            tx.execute("UPDATE users SET password = ?, temp_until = ? WHERE id = ?", params![hash, now() + TEMP_SECS, id])?
        }
    };
    Ok(())
}

fn save_link(tx: &Transaction, id: i64, digest: &str) -> sql::Result<usize> {
    tx.execute("INSERT INTO links (user_id, token, expires_at) VALUES (?, ?, ?) ON CONFLICT (user_id) DO UPDATE SET token = excluded.token, expires_at = excluded.expires_at", params![id, digest, now() + LINK_SECS])
}

fn save_session(tx: &Transaction, id: i64, digest: &str) -> sql::Result<usize> {
    tx.execute("DELETE FROM sessions WHERE expires_at < ?", [now()])?;
    tx.execute("INSERT INTO sessions (token, user_id, expires_at) VALUES (?, ?, ?)", params![digest, id, now() + SESSION_SECS])
}

const LAST_SUPER: &str = "There must be at least one active super admin";
fn has_super(tx: &Transaction) -> sql::Result<bool> {
    tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE role = 'super' AND disabled = 0 AND password IS NOT NULL AND temp_until IS NULL)", (), |r| r.get(0))
}

/// The registered address for this recipient; `name+tag@domain` counts as `name@domain`.
pub fn resolve(c: &Connection, rcpt: &str) -> sql::Result<Option<String>> {
    let rcpt = rcpt.to_lowercase();
    let plain = rcpt.rsplit_once('@').and_then(|(l, d)| Some(format!("{}@{d}", l.split_once('+')?.0)));
    c.query_row(
        "SELECT address FROM addresses WHERE address IN (?1, ?2) ORDER BY address = ?1 DESC LIMIT 1",
        [&rcpt, plain.as_ref().unwrap_or(&rcpt)],
        |r| r.get(0),
    )
    .optional()
}

pub fn is_setup(c: &Connection) -> sql::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM users)", (), |r| r.get(0))
}

impl Db {
    pub async fn write<T: Send + 'static>(
        &self,
        f: impl FnOnce(&Transaction) -> sql::Result<Checked<T>> + Send + 'static,
    ) -> Result<Checked<T>> {
        self.call(move |c| {
            let tx = c.transaction()?;
            let out = f(&tx)?;
            if out.is_ok() {
                tx.commit()?;
            } // anything else is rolled back when tx is dropped
            Ok(out)
        })
        .await
    }

    pub async fn setup_done(&self) -> Result<bool> {
        self.call(|c| is_setup(c)).await
    }

    /// Until the wizard is finished every address is accepted, so mail from older versions is not lost.
    pub async fn accepts(&self, rcpt: String) -> Result<bool> {
        self.call(move |c| Ok(!is_setup(c)? || resolve(c, &rcpt)?.is_some())).await
    }

    /// The first admin inherits the mail that was there before there were users.
    pub async fn create_first_admin(&self, login: String, name: String, password: String, session: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            if is_setup(tx)? {
                return Ok(Err("Setup is already finished"));
            }
            tx.execute("INSERT INTO users (login, name, password, role) VALUES (?, ?, ?, 'super')", [&login, &name, &password])?;
            let id = tx.last_id()?;
            let old: Vec<String> = tx
                .prepare("SELECT DISTINCT address FROM messages WHERE address LIKE '_%@_%'")?
                .query_map((), |r| r.get(0))?
                .collect::<sql::Result<_>>()?;
            for a in old {
                let domain = a.rsplit_once('@').map(|(_, d)| d).unwrap_or_default();
                tx.execute("INSERT INTO domains (name) VALUES (?) ON CONFLICT DO NOTHING", [domain])?;
                tx.execute("INSERT INTO addresses (address, domain) VALUES (?, ?) ON CONFLICT DO NOTHING", [a.as_str(), domain])?;
                tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?)", params![a, id])?;
            }
            tx.execute("INSERT INTO reads (user_id, seq) SELECT ?, seq FROM messages WHERE is_read = 1", [id])?;
            if let Err(e) = attach_primary(tx, id, &login, Role::Super)? {
                return Ok(Err(e));
            }
            log(tx, &login, "setup", &login, "")?;
            save_session(tx, id, &session)?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn credentials(&self, login: String) -> Result<Option<Credentials>> {
        self.call(move |c| {
            c.query_row(
                "SELECT id, password, totp IS NOT NULL FROM users WHERE login = ? AND disabled = 0 AND password IS NOT NULL AND (temp_until IS NULL OR temp_until > ?)",
                params![login, now()],
                |r| Ok(Credentials { id: r.get(0)?, password: r.get(1)?, totp: r.get(2)? }),
            )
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

    /// All other sessions are closed; the caller gets a new one.
    pub async fn change_password(&self, id: i64, password: String, session: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            tx.execute("UPDATE users SET password = ?, temp_until = NULL WHERE id = ?", params![password, id])?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            tx.execute("DELETE FROM links WHERE user_id = ?", [id])?;
            save_session(tx, id, &session)?;
            Ok(Ok(()))
        })
        .await
    }

    /// `None` brings back the default face.
    pub async fn set_face(&self, id: i64, face: Option<Face>) -> Result<Checked<()>> {
        let face = face.map(|f| serde_json::to_string(&f)).transpose()?.unwrap_or_default();
        self.write(move |tx| tx.execute("UPDATE users SET face = ? WHERE id = ?", params![face, id]).map(|_| Ok(()))).await
    }

    /// Id and primary email of the owner of a link that is still valid.
    pub async fn link_user(&self, digest: String) -> Result<Option<(i64, String)>> {
        self.call(move |c| {
            c.query_row(
                "SELECT u.id, u.login FROM links l JOIN users u ON u.id = l.user_id WHERE l.token = ? AND l.expires_at > ? AND u.disabled = 0",
                params![digest, now()],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
        })
        .await
    }

    /// `false` if the account uses two-step verification: the password was replaced, but they still have to sign in with a code.
    pub async fn accept_link(&self, digest: String, password: String, session: String) -> Result<Checked<bool>> {
        self.write(move |tx| {
            let id: Option<i64> = tx
                .query_row(
                    "DELETE FROM links WHERE token = ? AND expires_at > ? AND user_id IN (SELECT id FROM users WHERE disabled = 0) RETURNING user_id",
                    params![digest, now()],
                    |r| r.get(0),
                )
                .optional()?;
            let Some(id) = id else { return Ok(Err("This link was already used or has expired. Ask your admin for a new one.")) };
            tx.execute("UPDATE users SET password = ?, temp_until = NULL WHERE id = ?", params![password, id])?;
            tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            // Usually because the account is in trouble, so its AI keys are revoked too.
            tx.execute("DELETE FROM api_keys WHERE user_id = ?", [id])?;
            let totp: bool = tx.query_row("SELECT totp IS NOT NULL FROM users WHERE id = ?", [id], |r| r.get(0))?;
            if !totp {
                save_session(tx, id, &session)?;
            }
            Ok(Ok(!totp))
        })
        .await
    }

    pub async fn my_addresses(&self, id: i64) -> Result<Vec<String>> {
        self.call(move |c| column(c, "SELECT address FROM address_users WHERE user_id = ? ORDER BY address", id)).await
    }

    pub async fn create_own_address(&self, by: i64, address: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let user = actor(tx, by)?;
            let (local, domain) = address.rsplit_once('@').unwrap_or_default();
            if !user.manages(domain) {
                if !user.create_domains.iter().any(|d| d == domain) {
                    return Ok(Err("You are not allowed to create addresses in this domain"));
                }
                if RESERVED.contains(&local) {
                    return Ok(Err("Only an admin can create this address"));
                }
                // Counted inside the transaction, so two requests at the same time cannot pass the limit.
                if user.created_addresses >= user.max_addresses {
                    return Ok(Err("You have reached your address limit"));
                }
                // Someone else's former address must not open its old mail.
                if tx.query_row("SELECT EXISTS (SELECT 1 FROM messages WHERE address = ?)", [&address], |r| r.get(0))? {
                    return Ok(Err("This address was used before. Ask an admin to open it."));
                }
            }
            if let Err(e) = add_address(tx, &address, Some(user.id))? {
                return Ok(Err(e));
            }
            tx.execute("INSERT INTO address_users (address, user_id) VALUES (?, ?)", params![address, user.id])?;
            log(tx, &user.login, "address.add", &address, "for themselves")?;
            Ok(Ok(()))
        })
        .await
    }

    /// A domain admin only sees the users, domains and addresses they may manage.
    pub async fn overview(&self, by: i64) -> Result<Overview> {
        self.call(move |c| {
            let me = load_user(c, by)?;
            let ids: Vec<i64> = c.prepare("SELECT id FROM users ORDER BY lower(name), id")?.query_map((), |r| r.get(0))?.collect::<sql::Result<_>>()?;
            let mut users = vec![];
            for id in ids {
                let m = load_member(c, id)?;
                if can_manage(&me, &m) {
                    users.push(m);
                }
            }
            let mut addresses: Vec<Address> = c
                .prepare(
                    "SELECT a.address, a.domain, coalesce(string_agg(u.login, ' '), ''), EXISTS (SELECT 1 FROM users p WHERE p.login = a.address), a.name
                     FROM addresses a LEFT JOIN address_users au ON au.address = a.address LEFT JOIN users u ON u.id = au.user_id
                     GROUP BY a.address ORDER BY a.domain, a.address",
                )?
                .query_map((), |r| {
                    let names: String = r.get(2)?;
                    Ok(Address { address: r.get(0)?, domain: r.get(1)?, users: names.split_whitespace().map(Into::into).collect(), primary: r.get(3)?, name: r.get(4)? })
                })?
                .collect::<sql::Result<_>>()?;
            addresses.retain(|a| me.manages(&a.domain));
            Ok(Overview { users, domains: me.manage_domains, addresses })
        })
        .await
    }

    pub async fn create_user(&self, by: i64, input: UserInput, access: Access) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if let Err(e) = check_input(&by, &input, None) {
                return Ok(Err(e));
            }
            let n = tx.execute(
                "INSERT INTO users (login, name, role, disabled, max_addresses) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING",
                params![input.login, input.name.trim(), input.role.as_str(), input.disabled, input.max_addresses],
            )?;
            if n == 0 {
                return Ok(Err("This primary email is already used by someone else"));
            }
            let id = tx.last_id()?;
            give_access(tx, id, &access)?;
            if let Err(e) = set_access(tx, id, &input)? {
                return Ok(Err(e));
            }
            let m = load_member(tx, id)?;
            log(tx, &by.login, "user.add", &m.user.login, &format!("role {}, addresses {}", m.user.role.as_str(), m.addresses.join(" ")))?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn update_user(&self, by: i64, id: i64, input: UserInput) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            let old = match find_member(tx, &by, id)? {
                Ok(m) => m,
                Err(e) => return Ok(Err(e)),
            };
            if let Err(e) = check_input(&by, &input, Some(&old.user.login)) {
                return Ok(Err(e));
            }
            if tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE login = ? AND id <> ?)", params![input.login, id], |r| r.get(0))? {
                return Ok(Err("This primary email is already used by someone else"));
            }
            tx.execute(
                "UPDATE users SET login = ?, name = ?, role = ?, disabled = ?, max_addresses = ? WHERE id = ?",
                params![input.login, input.name.trim(), input.role.as_str(), input.disabled, input.max_addresses, id],
            )?;
            if input.disabled {
                tx.execute("DELETE FROM sessions WHERE user_id = ?", [id])?;
            }
            if !has_super(tx)? {
                return Ok(Err(LAST_SUPER));
            }
            if let Err(e) = set_access(tx, id, &input)? {
                return Ok(Err(e));
            }
            let new = load_member(tx, id)?;
            log(tx, &by.login, "user.edit", &new.user.login, &changes(&old, &new))?;
            Ok(Ok(()))
        })
        .await
    }

    /// Their addresses and mail stay and can be given to another user.
    pub async fn delete_user(&self, by: i64, id: i64) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            let old = match find_member(tx, &by, id)? {
                Ok(m) => m,
                Err(e) => return Ok(Err(e)),
            };
            tx.execute("DELETE FROM users WHERE id = ?", [id])?;
            log(tx, &by.login, "user.delete", &old.user.login, "")?;
            Ok(if has_super(tx)? { Ok(()) } else { Err(LAST_SUPER) })
        })
        .await
    }

    /// A new invitation or a password reset.
    pub async fn renew_access(&self, by: i64, id: i64, access: Access) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            let m = match find_member(tx, &by, id)? {
                Ok(m) if m.disabled => return Ok(Err("This account is disabled")),
                Ok(m) => m,
                Err(e) => return Ok(Err(e)),
            };
            give_access(tx, id, &access)?;
            let detail = if matches!(access, Access::Link(_)) { "link" } else { "temporary password" };
            log(tx, &by.login, "user.reset", &m.user.login, detail)?;
            Ok(if has_super(tx)? { Ok(()) } else { Err(LAST_SUPER) })
        })
        .await
    }

    /// Registers a domain, or moves it to another Cloudflare account.
    pub async fn put_domain(&self, by: i64, name: String, source: Option<String>, new: bool) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if by.role != Role::Super {
                return Ok(Err(DENIED));
            }
            let exists: bool = tx.query_row("SELECT EXISTS (SELECT 1 FROM domains WHERE name = ?)", [&name], |r| r.get(0))?;
            if exists == new {
                return Ok(Err(if new { "This domain is already registered" } else { "Domain not found" }));
            }
            put_domain(tx, &by, &name, source.as_deref())
        })
        .await
    }

    pub async fn delete_domain(&self, by: i64, name: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if by.role != Role::Super {
                return Ok(Err(DENIED));
            }
            if tx.query_row("SELECT EXISTS (SELECT 1 FROM addresses WHERE domain = ?)", [&name], |r| r.get(0))? {
                return Ok(Err("Delete all addresses in this domain first"));
            }
            if tx.query_row(
                "SELECT EXISTS (SELECT 1 FROM admin_domains a WHERE a.domain = ?1 AND NOT EXISTS (SELECT 1 FROM admin_domains b WHERE b.user_id = a.user_id AND b.domain <> ?1))",
                [&name],
                |r| r.get(0),
            )? {
                return Ok(Err("An admin manages only this domain. Change their role first."));
            }
            tx.execute("DELETE FROM domains WHERE name = ?", [&name])?;
            log(tx, &by.login, "domain.delete", &name, "")?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn add_address(&self, by: i64, address: String, name: String, users: Vec<i64>) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if !by.manages(domain_of(&address)) {
                // A super admin manages every domain, so for them the "not registered" message comes from add_address.
                return Ok(Err(DENIED));
            }
            if let Err(e) = add_address(tx, &address, None)? {
                return Ok(Err(e));
            }
            if let Err(e) = name_address(tx, &address, &name)? {
                return Ok(Err(e));
            }
            log(tx, &by.login, "address.add", &address, &name)?;
            if users.is_empty() { Ok(Ok(())) } else { set_readers(tx, &by, &address, &users) }
        })
        .await
    }

    pub async fn set_readers(&self, by: i64, address: String, users: Vec<i64>) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if !by.manages(domain_of(&address)) {
                return Ok(Err(DENIED));
            }
            if !tx.query_row("SELECT EXISTS (SELECT 1 FROM addresses WHERE address = ?)", [&address], |r| r.get(0))? {
                return Ok(Err("Address not found"));
            }
            set_readers(tx, &by, &address, &users)
        })
        .await
    }

    /// Changes the name or address of a group. Its old mail moves to the new address.
    pub async fn edit_address(&self, by: i64, old: String, new: String, name: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if !by.manages(domain_of(&old)) || !by.manages(domain_of(&new)) {
                return Ok(Err(DENIED));
            }
            if tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE login = ?)", [&old], |r| r.get(0))? {
                return Ok(Err("This address is someone's primary email. Change their primary email first."));
            }
            let Some(owner) = tx.query_row("SELECT created_by FROM addresses WHERE address = ?", [&old], |r| r.get::<Option<i64>>(0)).optional()? else {
                return Ok(Err("Address not found"));
            };
            if old != new {
                if domain_of(&old) != domain_of(&new) {
                    return Ok(Err("An address can only be changed within the same domain"));
                }
                if let Err(e) = add_address(tx, &new, owner)? {
                    return Ok(Err(e));
                }
                tx.execute("UPDATE address_users SET address = ? WHERE address = ?", [&new, &old])?;
                tx.execute("UPDATE messages SET address = ? WHERE address = ?", [&new, &old])?;
                tx.execute("DELETE FROM addresses WHERE address = ?", [&old])?;
                log(tx, &by.login, "address.rename", &old, &new)?;
            }
            name_address(tx, &new, &name)
        })
        .await
    }

    /// The old mail is not deleted, but it is invisible until an admin creates the address again.
    pub async fn delete_address(&self, by: i64, address: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if !by.manages(domain_of(&address)) {
                return Ok(Err(DENIED));
            }
            if tx.query_row("SELECT EXISTS (SELECT 1 FROM users WHERE login = ?)", [&address], |r| r.get(0))? {
                return Ok(Err("This address is someone's primary email. Change their primary email first."));
            }
            if tx.execute("DELETE FROM addresses WHERE address = ?", [&address])? > 0 {
                log(tx, &by.login, "address.delete", &address, "")?;
            }
            Ok(Ok(()))
        })
        .await
    }

    /// Used for block rules that apply to everyone.
    pub async fn note(&self, by: String, action: &'static str, target: String) -> Result<()> {
        self.write(move |tx| log(tx, &by, action, &target, "").map(Ok)).await?.map_err(anyhow::Error::msg)
    }

    pub async fn activity(&self, before: Option<i64>) -> Result<Vec<Activity>> {
        self.call(move |c| {
            c.prepare("SELECT id, at, actor, action, target, detail FROM audit WHERE id < ? ORDER BY id DESC LIMIT 50")?
                .query_map([before.unwrap_or(i64::MAX)], |r| {
                    Ok(Activity { id: r.get(0)?, at: r.get(1)?, actor: r.get(2)?, action: r.get(3)?, target: r.get(4)?, detail: r.get(5)? })
                })?
                .collect()
        })
        .await
    }
}
