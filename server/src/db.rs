use std::{collections::HashSet, path::Path, sync::{Arc, Mutex}};

use anyhow::Result;
use crate::sql::{self, Connection, OptionalExtension, named_params, params};
use serde::Serialize;

use crate::{connections, mail::Summary, spam::{self, Report, Verdict}, stats, tags, totp, users};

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
    /// Separated by newlines.
    pub spam_reasons: String,
    pub verified: String,
    /// IDs of the tags that belong to the person asking.
    pub tags: Vec<i64>,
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
    pub addresses: Vec<Mailbox>,
}

#[derive(Serialize)]
pub struct Mailbox {
    pub address: String,
    pub unread: i64,
}

#[derive(Serialize)]
pub struct Rule {
    pub value: String,
    pub action: String,
    /// An admin rule for everyone, also applied in Cloudflare.
    pub global: bool,
}

/// Changes to the block list for the Worker, since the version it already has.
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
    /// A domain, or a single address if it contains "@".
    pub domain: Option<String>,
    pub query: Option<String>,
    pub unread: bool,
    pub tag: Option<i64>,
    /// The last email of the previous page.
    pub before: Option<(String, i64)>,
}

const PAGE: i64 = 50;
/// The mail a user may see: only what arrived at their own addresses.
pub const VISIBLE: &str = "m.address IN (SELECT address FROM address_users WHERE user_id = :user)";
const COLUMNS: &str = "m.seq, m.source, m.mail_from, m.rcpt_to, m.domain, m.from_name, m.from_addr, m.subject, m.snippet, m.size, m.received_at, m.attachments, EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq) AS is_read, m.s3_key, m.folder, m.spam_score, m.spam_reasons, m.verified, m.address, (SELECT string_agg(CAST(mt.tag_id AS TEXT), ',') FROM message_tags mt JOIN tags t ON t.id = mt.tag_id WHERE mt.seq = m.seq AND t.user_id = :user)";

fn row(r: &sql::Row) -> sql::Result<Row> {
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
        tags: r.get::<Option<String>>(19)?.unwrap_or_default().split(',').filter_map(|t| t.parse().ok()).collect(),
    })
}

/// Every word becomes a prefix search; quotes are escaped so they are not FTS syntax.
fn fts_query(input: &str) -> String {
    input.split_whitespace().map(|w| format!("\"{}\"*", w.replace('"', "\"\""))).collect::<Vec<_>>().join(" ")
}

/// Words for searching in Postgres: letters and digits only, lowercase. They are split here, not by Postgres, so
/// "store" finds ann@store.com and the results do not depend on the language of the database.
fn words(text: &str) -> impl Iterator<Item = String> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(|w| w.chars().take(60).collect::<String>().to_lowercase())
}

/// The Postgres index limit is 1 MB per email. Words past this limit cannot be searched, but the email is still stored.
const MAX_WORDS: usize = 500_000;

fn search_words(text: &str) -> String {
    let mut size = 0;
    let unique: HashSet<String> = words(text)
        .take_while(|w| {
            size += w.len() + 1;
            size < MAX_WORDS
        })
        .collect();
    unique.into_iter().collect::<Vec<_>>().join(" ")
}

fn ts_query(input: &str) -> String {
    words(input).map(|w| format!("'{w}':*")).collect::<Vec<_>>().join(" & ")
}

pub fn index(c: &Connection, seq: i64, subject: &str, sender: &str, recipient: &str, body: &str) -> sql::Result<()> {
    if c.is_postgres() {
        c.execute(
            "INSERT INTO messages_fts (rowid, subject, sender, recipient, body, words) VALUES (?, ?, ?, ?, ?, array_to_tsvector(string_to_array(?, ' ')))",
            params![seq, subject, sender, recipient, body, search_words(&format!("{subject} {sender} {recipient} {body}"))],
        )?;
    } else {
        c.execute("INSERT INTO messages_fts (rowid, subject, sender, recipient, body) VALUES (?, ?, ?, ?, ?)", params![seq, subject, sender, recipient, body])?;
    }
    Ok(())
}

/// The schema version this server knows, the same for both databases.
const VERSION: i64 = 8;

impl Db {
    pub fn open(path: &Path) -> Result<Self> {
        Self::init(Connection::sqlite(rusqlite::Connection::open(path)?))
    }

    /// Called from inside tokio, so the connection is made in a thread that may block.
    pub async fn open_postgres(options: sql::PgOptions) -> Result<Self> {
        tokio::task::spawn_blocking(move || Self::init_postgres(Connection::postgres(options)?)).await?
    }

    fn init_postgres(mut conn: Connection) -> Result<Self> {
        let tx = conn.transaction()?;
        tx.execute_batch("CREATE TABLE IF NOT EXISTS schema_version (version BIGINT NOT NULL)")?;
        let version: Option<i64> = tx.query_row("SELECT max(version) FROM schema_version", (), |r| r.get(0))?;
        anyhow::ensure!(version.is_none_or(|v| v <= VERSION), "this database was created by a newer Mailto");
        if version.is_none() {
            tx.execute_batch(&include_str!("postgres.sql").replace(" TEXT", " TEXT COLLATE \"C\""))?;
            tx.execute("INSERT INTO schema_version (version) VALUES (?)", [VERSION])?;
        }
        tx.commit()?;
        Ok(Self(Arc::new(Mutex::new(conn))))
    }

    fn init(conn: Connection) -> Result<Self> {
        // FULL: the transaction is on disk before the ACK is sent to the Worker.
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
        let version: i64 = conn.query_row("PRAGMA user_version", (), |r| r.get(0))?;
        anyhow::ensure!(version <= VERSION, "this database was created by a newer Mailto");
        if version < 1 {
            conn.execute_batch(
                "BEGIN;
                 ALTER TABLE messages ADD COLUMN folder TEXT NOT NULL DEFAULT 'inbox';
                 ALTER TABLE messages ADD COLUMN spam_score INTEGER NOT NULL DEFAULT 0;
                 ALTER TABLE messages ADD COLUMN spam_reasons TEXT NOT NULL DEFAULT '';
                 ALTER TABLE messages ADD COLUMN verified TEXT NOT NULL DEFAULT 'unknown';
                 ALTER TABLE messages ADD COLUMN cf_score TEXT;
                 CREATE INDEX messages_folder ON messages (folder, received_at DESC, seq DESC);
                 -- action: block (also rejected in the Worker), spam, allow, or none (deleted)
                 CREATE TABLE rules (value TEXT PRIMARY KEY, action TEXT NOT NULL, version INTEGER NOT NULL);
                 CREATE INDEX rules_version ON rules (version);
                 PRAGMA user_version = 1;
                 COMMIT;",
            )?;
        }
        if version < 2 {
            conn.execute_batch(users::SCHEMA)?;
        }
        if version < 3 {
            conn.execute_batch(users::SCHEMA_3)?;
        }
        if version < 4 {
            conn.execute_batch(connections::SCHEMA_4)?;
        }
        if version < 5 {
            conn.execute_batch(connections::SCHEMA_5)?;
        }
        if version < 6 {
            conn.execute_batch(totp::SCHEMA_6)?;
        }
        if version < 7 {
            conn.execute_batch(tags::SCHEMA_7)?;
        }
        if version < 8 {
            conn.execute_batch(&format!("{}{}", tags::SCHEMA_8.replace("COMMIT;", ""), stats::SCHEMA_8.replace("BEGIN;", "")))?;
        }
        Ok(Self(Arc::new(Mutex::new(conn))))
    }

    /// Direct access, only from a thread that may block.
    pub fn with<T>(&self, f: impl FnOnce(&mut Connection) -> T) -> T {
        f(&mut self.0.lock().unwrap_or_else(|e| e.into_inner()))
    }

    /// Both are blocking, so they run outside the async threads.
    pub async fn call<T: Send + 'static>(
        &self,
        f: impl FnOnce(&mut Connection) -> sql::Result<T> + Send + 'static,
    ) -> Result<T> {
        let db = self.0.clone();
        Ok(tokio::task::spawn_blocking(move || {
            let mut conn = db.lock().unwrap_or_else(|e| e.into_inner());
            conn.ready()?;
            f(&mut conn)
        }).await??)
    }

    /// The size of an email that is already stored, to recognize a redelivery.
    pub async fn stored_size(&self, source: String, id: String) -> Result<Option<u64>> {
        self.call(move |c| {
            c.query_row("SELECT size FROM messages WHERE source = ? AND id = ?", [source, id], |r| r.get::<i64>(0))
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
                    reasons.insert(0, "This sender or address is blocked");
                    "spam"
                }
                Some("spam") => {
                    reasons.insert(0, "This sender was marked as spam before");
                    "spam"
                }
                // A forged address must not benefit from a trusted sender.
                Some("allow") if report.verified != Verdict::Fail => "inbox",
                _ if report.score >= spam::THRESHOLD => "spam",
                _ => "inbox",
            };
            let delay = stats::seconds(&m.received_at).map(|t| (users::now() - t).max(0));
            let inserted = tx.execute(
                "INSERT INTO messages (id, source, s3_key, mail_from, rcpt_to, domain, from_name, from_addr, subject, snippet, size, received_at, attachments, folder, spam_score, spam_reasons, verified, cf_score, address, delay)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source, id) DO NOTHING",
                params![m.id, m.source, m.s3_key, m.mail_from, m.rcpt_to, domain, s.from_name, s.from_addr, s.subject, s.snippet, m.size as i64, m.received_at, s.attachments as i64, folder, report.score, reasons.join("\n"), report.verified.as_str(), report.cf_score, address, delay],
            )?;
            if inserted == 1 {
                let seq = tx.last_id()?;
                let sender = format!("{} {} {}", s.from_name, s.from_addr, m.mail_from);
                index(&tx, seq, &s.subject, &sender, &m.rcpt_to, &s.text)?;
                // Tags are only an extra: their failure must not hold up mail.
                if let Err(e) = tx.attempt(|c| tags::apply(c, Some(seq), None)) {
                    tracing::error!("tag filter failed: {e:#}");
                }
            }
            tx.commit()
        })
        .await
    }

    pub async fn domains(&self, user: i64) -> Result<Vec<Domain>> {
        self.call(move |c| {
            let rows = c.query(&format!(
                "SELECT m.domain, m.address, count(*), sum(CASE WHEN EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq) THEN 0 ELSE 1 END)
                 FROM messages m WHERE m.folder = 'inbox' AND {VISIBLE} GROUP BY m.domain, m.address ORDER BY m.domain, m.address"
            ), named_params! { ":user": user })?;
            let mut out: Vec<Domain> = vec![];
            for r in rows {
                let (domain, total, unread): (String, i64, i64) = (r.get(0)?, r.get(2)?, r.get(3)?);
                if out.last().is_none_or(|d| d.domain != domain) {
                    out.push(Domain { domain, total: 0, unread: 0, addresses: vec![] });
                }
                let d = out.last_mut().expect("just filled");
                d.total += total;
                d.unread += unread;
                d.addresses.push(Mailbox { address: r.get(1)?, unread });
            }
            Ok(out)
        })
        .await
    }

    pub async fn list(&self, f: Filter) -> Result<Vec<Row>> {
        self.call(move |c| {
            let postgres = c.is_postgres();
            let query = f.query.as_deref().map(if postgres { ts_query } else { fts_query }).filter(|q| !q.is_empty());
            let found = if postgres { "words @@ CAST(CAST(:query AS TEXT) AS tsquery)" } else { "messages_fts MATCH :query" };
            let (before_at, before_seq) = f.before.unzip();
            let sql = format!(
                "WITH RECURSIVE tree (id) AS (
                   SELECT id FROM tags WHERE id = :tag AND user_id = :user
                   UNION ALL SELECT c.id FROM tree JOIN tags c ON c.parent = tree.id)
                 SELECT {COLUMNS} FROM messages m
                 WHERE m.folder = :folder AND {VISIBLE}
                   AND (:domain IS NULL OR m.domain = :domain OR m.address = :domain)
                   AND (:query IS NULL OR m.seq IN (SELECT rowid FROM messages_fts WHERE {found}))
                   AND (:unread = 0 OR NOT EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq))
                   AND (:tag IS NULL OR EXISTS (SELECT 1 FROM message_tags mt JOIN tree ON tree.id = mt.tag_id WHERE mt.seq = m.seq))
                   AND (:at IS NULL OR (m.received_at, m.seq) < (:at, :seq))
                 ORDER BY m.received_at DESC, m.seq DESC LIMIT {PAGE}"
            );
            c.prepare(&sql)?
                .query_map(
                    named_params! {
                        ":folder": if f.spam { "spam" } else { "inbox" }, ":user": f.user, ":domain": f.domain,
                        ":query": query, ":unread": f.unread, ":tag": f.tag, ":at": before_at, ":seq": before_seq,
                    },
                    row,
                )?
                .collect()
        })
        .await
    }

    /// Also `None` if the email exists but does not belong to this user.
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
                "INSERT INTO reads (user_id, seq) VALUES (?, ?) ON CONFLICT DO NOTHING"
            } else {
                "DELETE FROM reads WHERE user_id = ? AND seq = ?"
            };
            c.execute(sql, [user, seq])
        })
        .await?;
        Ok(())
    }
}

/// The most specific rule: sender address, then sender domain, then recipient address.
fn rule_for(c: &Connection, senders: &[&str], rcpt: &str) -> sql::Result<Option<String>> {
    let mut values: Vec<String> = senders.iter().map(|s| format!("from:{}", s.to_lowercase())).collect();
    values.extend(senders.iter().filter_map(|s| Some(format!("from:@{}", s.rsplit_once('@')?.1.to_lowercase()))));
    values.push(format!("to:{}", rcpt.to_lowercase()));
    for value in values {
        // Rules of the address owner come before the admin rules for everyone.
        let action = c
            .query_row(
                "SELECT action FROM (
                   SELECT action, 0 AS rank FROM user_rules
                   WHERE value = ?1 AND user_id IN (SELECT user_id FROM address_users WHERE address = ?2)
                   UNION ALL SELECT action, 1 FROM rules WHERE value = ?1 AND action <> 'none'
                 ) AS found ORDER BY rank, action = 'allow' DESC LIMIT 1",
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

    /// The user's own rules; admins also get the rules for everyone.
    pub async fn rules(&self, user: i64, admin: bool) -> Result<Vec<Rule>> {
        self.call(move |c| {
            c.prepare(
                "SELECT value, action, 1 FROM rules WHERE action <> 'none' AND ?2 = 1
                 UNION ALL SELECT value, action, 0 FROM user_rules WHERE user_id = ?1 ORDER BY 3 DESC, 1",
            )?
            .query_map(params![user, admin], |r| Ok(Rule { value: r.get(0)?, action: r.get(1)?, global: r.get(2)? }))?
            .collect()
        })
        .await
    }

    /// `None` deletes the rule.
    pub async fn set_user_rule(&self, user: i64, value: String, action: Option<&'static str>) -> Result<()> {
        self.call(move |c| {
            let value = value.to_lowercase();
            match action {
                Some(a) => c.execute("INSERT INTO user_rules (user_id, value, action) VALUES (?, ?, ?) ON CONFLICT (user_id, value) DO UPDATE SET action = excluded.action", params![user, value, a]),
                None => c.execute("DELETE FROM user_rules WHERE user_id = ? AND value = ?", params![user, value]),
            }
        })
        .await?;
        Ok(())
    }

    /// `action` "none" deletes the rule, but its row is kept so the Worker unblocks it too.
    pub async fn set_rule(&self, value: String, action: &'static str) -> Result<()> {
        // Based on time, so it keeps rising even when the local database is created again.
        let now = std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH)?.as_millis() as i64;
        self.call(move |c| {
            let next: i64 = c.query_row("SELECT coalesce(max(version), 0) + 1 FROM rules", (), |r| r.get(0))?;
            c.execute(
                "INSERT INTO rules (value, action, version) VALUES (?, ?, ?)
                 ON CONFLICT (value) DO UPDATE SET action = excluded.action, version = excluded.version",
                params![value.to_lowercase(), action, now.max(next)],
            )
        })
        .await?;
        Ok(())
    }

    pub async fn rule_changes(&self, since: i64) -> Result<Option<RuleChanges>> {
        self.call(move |c| {
            let mut changes = RuleChanges { version: since, block: vec![], unblock: vec![] };
            for r in c.query("SELECT value, action, version FROM rules WHERE version > ? ORDER BY version LIMIT 200", [since])? {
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
    use crate::users::{Access, Credentials, Role, UserInput};

    fn message(id: &str, rcpt: &str, at: &str) -> NewMessage {
        NewMessage {
            id: id.into(),
            source: "a".into(),
            s3_key: id.into(),
            mail_from: "bounce@outside.com".into(),
            rcpt_to: rcpt.into(),
            size: 10,
            received_at: at.into(),
            summary: crate::mail::summarize(crate::mail::SAMPLE.as_bytes()),
            report: Report::default(),
        }
    }

    /// SQLite in memory, or an empty schema in Postgres if MAILTO_TEST_POSTGRES holds its address.
    async fn empty() -> Db {
        let Ok(url) = std::env::var("MAILTO_TEST_POSTGRES") else {
            return Db::init(Connection::sqlite(rusqlite::Connection::open_in_memory().unwrap())).unwrap();
        };
        let schema = format!("tes_{}", &crate::auth::token().unwrap()[..12]);
        let (u, name) = (url.clone(), schema.clone());
        tokio::task::spawn_blocking(move || Connection::postgres(sql::PgOptions::new(&u, None, false).unwrap()).unwrap().execute_batch(&format!("CREATE SCHEMA {name}")).unwrap()).await.unwrap();
        Db::open_postgres(sql::PgOptions::new(&format!("{url}?options=-csearch_path%3D{schema}"), None, true).unwrap()).await.unwrap()
    }

    /// Super admin with id 1, whose primary email is outside Mailto.
    async fn setup() -> Db {
        let db = empty().await;
        db.create_first_admin("boss@outside.net".into(), "Boss".into(), "x".into(), "session".into()).await.unwrap().unwrap();
        for (d, a) in [("shop.com", "x@shop.com"), ("cafe.com", "y@cafe.com")] {
            db.put_domain(1, d.into(), None, true).await.unwrap().unwrap();
            db.create_own_address(1, a.into()).await.unwrap().unwrap();
        }
        db
    }

    fn list(items: &[&str]) -> Vec<String> {
        items.iter().map(|d| d.to_string()).collect()
    }

    fn input(login: &str, domains: &[&str], max: i64, addresses: &[&str]) -> UserInput {
        UserInput {
            login: login.into(),
            name: login.into(),
            role: Role::User,
            disabled: false,
            manage_domains: vec![],
            create_domains: list(domains),
            max_addresses: max,
            addresses: list(addresses),
        }
    }

    fn admin_input(login: &str, domains: &[&str]) -> UserInput {
        UserInput { role: Role::Admin, manage_domains: list(domains), ..input(login, &[], 0, &[]) }
    }

    fn link(s: &str) -> Access {
        Access::Link(format!("link-{s}"))
    }

    /// The user's session uses their login as the token.
    async fn join(db: &Db, i: UserInput) -> users::User {
        let name = i.login.clone();
        db.create_user(1, i, link(&name)).await.unwrap().unwrap();
        db.accept_link(format!("link-{name}"), "x".into(), name.clone()).await.unwrap().unwrap();
        db.session_user(name).await.unwrap().unwrap()
    }

    #[tokio::test]
    async fn setup_runs_once_and_inherits_old_mail() {
        let db = empty().await;
        assert!(db.accepts("anyone@example.com".into()).await.unwrap());
        db.insert(message("1", "Old@Shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.call(|c| c.execute("UPDATE messages SET is_read = 1", ())).await.unwrap();
        db.create_first_admin("a@old.net".into(), "A".into(), "x".into(), "s".into()).await.unwrap().unwrap();
        assert!(db.create_first_admin("b@old.net".into(), "B".into(), "x".into(), "t".into()).await.unwrap().is_err());
        let list = db.list(Filter { user: 1, ..Default::default() }).await.unwrap();
        assert!(list.len() == 1 && list[0].is_read);
        assert!(db.accepts("OLD+store@shop.com".into()).await.unwrap());
        assert!(!db.accepts("anyone@example.com".into()).await.unwrap());
    }

    #[tokio::test]
    async fn users_only_see_their_addresses() {
        let db = setup().await;
        db.insert(message("1", "x@shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(message("2", "y+promo@cafe.com", "2026-12-02T00:00:00Z")).await.unwrap();
        let budi = join(&db, input("budi@cafe.com", &[], 0, &["y@cafe.com"])).await;
        let of = |user| db.list(Filter { user, ..Default::default() });
        assert_eq!(of(1).await.unwrap().len(), 2);
        let mine = of(budi.id).await.unwrap();
        assert_eq!(mine.iter().map(|m| m.rcpt_to.as_str()).collect::<Vec<_>>(), ["y+promo@cafe.com"]);
        assert!(db.get(budi.id, 1).await.unwrap().is_none() && db.get(budi.id, 2).await.unwrap().is_some());
        let found = db.list(Filter { user: budi.id, query: Some("x@shop.com".into()), ..Default::default() }).await.unwrap();
        assert!(found.is_empty());
        assert_eq!(db.domains(budi.id).await.unwrap().len(), 1);

        // Everyone has their own read status.
        db.set_read(budi.id, 2, true).await.unwrap();
        assert!(db.get(budi.id, 2).await.unwrap().unwrap().is_read && !db.get(1, 2).await.unwrap().unwrap().is_read);

        // User rules apply only to their own addresses.
        db.set_user_rule(budi.id, "from:@outside.com".into(), Some("spam")).await.unwrap();
        db.insert(message("3", "x@shop.com", "2026-12-03T00:00:00Z")).await.unwrap();
        db.insert(message("4", "y@cafe.com", "2026-12-03T00:00:00Z")).await.unwrap();
        assert_eq!(db.get(1, 3).await.unwrap().unwrap().folder, "inbox");
        assert_eq!(db.get(1, 4).await.unwrap().unwrap().folder, "spam");
        assert_eq!(db.rules(1, true).await.unwrap().len(), 0);

        // Access is removed and the account is disabled.
        db.update_user(1, budi.id, UserInput { disabled: true, ..input("budi@cafe.com", &[], 0, &[]) }).await.unwrap().unwrap();
        assert!(of(budi.id).await.unwrap().is_empty());
        assert!(db.session_user("budi@cafe.com".into()).await.unwrap().is_none());
        assert!(db.credentials("budi@cafe.com".into()).await.unwrap().is_none());
    }

    #[tokio::test]
    async fn address_creation_and_admin_limits() {
        let db = setup().await;
        let siti = join(&db, input("siti@cafe.com", &["shop.com"], 1, &[])).await;
        let make = |id: i64, a: &str| db.create_own_address(id, a.into());
        for bad in ["a@cafe.com", "a@other.com", "admin@shop.com", "x@shop.com", "a+b@shop.com", "@shop.com", "shop.com"] {
            assert!(make(siti.id, bad).await.unwrap().is_err(), "{bad}");
        }
        db.insert(message("1", "former@shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        assert!(make(siti.id, "former@shop.com").await.unwrap().is_err());
        make(siti.id, "store@shop.com").await.unwrap().unwrap();
        assert!(make(siti.id, "second@shop.com").await.unwrap().is_err()); // limit of 1
        assert!(db.accepts("store@shop.com".into()).await.unwrap());

        assert!(db.accept_link("link-siti@cafe.com".into(), "x".into(), "z".into()).await.unwrap().is_err()); // single use
        assert!(db.delete_user(1, 1).await.unwrap().is_err()); // the last super admin
        assert!(db.update_user(1, 1, input("boss@shop.com", &[], 0, &[])).await.unwrap().is_err());
        assert!(db.renew_access(1, 1, Access::Temporary("h".into())).await.unwrap().is_err());
        assert_eq!(db.session_user("session".into()).await.unwrap().unwrap().role, Role::Super);
        assert!(db.delete_domain(1, "shop.com".into()).await.unwrap().is_err());
        db.delete_user(1, siti.id).await.unwrap().unwrap();
        db.delete_address(1, "store@shop.com".into()).await.unwrap().unwrap();
        assert!(!db.accepts("store@shop.com".into()).await.unwrap());
    }

    #[tokio::test]
    async fn primary_email_is_registered_and_not_shared() {
        let db = setup().await;
        let make = |i: UserInput| db.create_user(1, i, link("z"));
        assert!(make(input("not-an-email", &[], 0, &[])).await.unwrap().is_err());
        assert!(make(input("budi@outside.net", &[], 0, &[])).await.unwrap().is_err()); // outside domains are only for super admins
        assert!(make(input("x@shop.com", &[], 0, &[])).await.unwrap().is_err()); // already used by the super admin
        assert!(!db.accepts("budi@shop.com".into()).await.unwrap());
        let budi = join(&db, input("budi@shop.com", &[], 0, &["y@cafe.com"])).await;
        assert!(db.accepts("budi@shop.com".into()).await.unwrap());
        assert_eq!(db.my_addresses(budi.id).await.unwrap(), ["budi@shop.com", "y@cafe.com"]);
        assert!(make(input("budi@shop.com", &[], 0, &[])).await.unwrap().is_err());
        assert!(make(input("ani@shop.com", &[], 0, &["budi@shop.com"])).await.unwrap().is_err()); // someone else's primary email
        assert!(!db.accepts("ani@shop.com".into()).await.unwrap()); // failing halfway leaves no address behind
        assert!(db.delete_address(1, "budi@shop.com".into()).await.unwrap().is_err());

        // The primary email changes: the old one becomes an ordinary address, and the login moves along.
        db.update_user(1, budi.id, input("budi@cafe.com", &[], 0, &["budi@shop.com"])).await.unwrap().unwrap();
        assert!(db.credentials("budi@shop.com".into()).await.unwrap().is_none() && db.credentials("budi@cafe.com".into()).await.unwrap().is_some());
        db.delete_address(1, "budi@shop.com".into()).await.unwrap().unwrap();

        // A super admin with an email in a newly added domain receives mail there right away.
        db.put_domain(1, "outside.net".into(), None, true).await.unwrap().unwrap();
        assert!(db.accepts("boss@outside.net".into()).await.unwrap());
        assert!(db.my_addresses(1).await.unwrap().contains(&"boss@outside.net".to_owned()));
    }

    #[tokio::test]
    async fn domain_admin_stays_in_own_domains() {
        let db = setup().await;
        assert!(db.create_user(1, admin_input("dina@shop.com", &[]), link("z")).await.unwrap().is_err());
        let dina = join(&db, admin_input("dina@shop.com", &["shop.com"])).await;
        let other = join(&db, admin_input("eko@shop.com", &["shop.com"])).await;
        let mixed = join(&db, input("mixed@shop.com", &[], 0, &["y@cafe.com"])).await;
        let creator = join(&db, input("creator@shop.com", &["cafe.com"], 3, &[])).await;
        let far = join(&db, input("far@cafe.com", &[], 0, &[])).await;
        let near = join(&db, input("near@shop.com", &[], 0, &[])).await;
        let id = dina.id;

        // Anything outside their reach is invisible and cannot be changed, deleted or reset.
        let seen = db.overview(id).await.unwrap();
        assert_eq!(seen.users.iter().map(|m| m.user.id).collect::<Vec<_>>(), [near.id]);
        assert_eq!(seen.domains, ["shop.com"]);
        assert!(seen.addresses.iter().all(|a| a.domain == "shop.com"));
        for target in [1, id, other.id, mixed.id, creator.id, far.id] {
            assert!(db.renew_access(id, target, link("steal")).await.unwrap().is_err(), "{target}");
            assert!(db.renew_access(id, target, Access::Temporary("h".into())).await.unwrap().is_err(), "{target}");
            assert!(db.delete_user(id, target).await.unwrap().is_err(), "{target}");
            assert!(db.update_user(id, target, input("new@shop.com", &[], 0, &[])).await.unwrap().is_err(), "{target}");
        }

        // They cannot give more than they have.
        for bad in [
            input("a@cafe.com", &[], 0, &[]),
            input("a@shop.com", &[], 0, &["y@cafe.com"]),
            input("a@shop.com", &["cafe.com"], 1, &[]),
            admin_input("a@shop.com", &["shop.com"]),
            UserInput { role: Role::Super, ..input("a@shop.com", &[], 0, &[]) },
        ] {
            assert!(db.create_user(id, bad.clone(), link("z")).await.unwrap().is_err());
            assert!(db.update_user(id, near.id, bad).await.unwrap().is_err());
        }
        assert!(db.put_domain(id, "third.com".into(), None, true).await.unwrap().is_err());
        assert!(db.delete_domain(id, "shop.com".into()).await.unwrap().is_err());
        assert!(db.add_address(id, "a@cafe.com".into(), "".into(), vec![]).await.unwrap().is_err());
        assert!(db.delete_address(id, "y@cafe.com".into()).await.unwrap().is_err());
        assert!(db.create_own_address(id, "a@cafe.com".into()).await.unwrap().is_err());

        // In their own domain they can.
        db.add_address(id, "sales@shop.com".into(), "".into(), vec![]).await.unwrap().unwrap();
        db.create_user(id, input("ani@shop.com", &["shop.com"], 2, &["sales@shop.com"]), link("ani")).await.unwrap().unwrap();
        db.update_user(id, near.id, input("near@shop.com", &[], 0, &["sales@shop.com"])).await.unwrap().unwrap();
        db.renew_access(id, near.id, link("near-again")).await.unwrap().unwrap();

        // Ordinary users and disabled admins cannot do anything.
        assert!(db.create_user(far.id, input("b@cafe.com", &[], 0, &[]), link("z")).await.unwrap().is_err());
        assert!(db.add_address(far.id, "b@cafe.com".into(), "".into(), vec![]).await.unwrap().is_err());
        db.update_user(1, id, UserInput { disabled: true, ..admin_input("dina@shop.com", &["shop.com"]) }).await.unwrap().unwrap();
        assert!(!matches!(db.add_address(id, "b@shop.com".into(), "".into(), vec![]).await, Ok(Ok(()))));
        assert!(db.delete_domain(1, "shop.com".into()).await.unwrap().is_err());

        let log = db.activity(None).await.unwrap();
        let ani = log.iter().find(|a| a.action == "user.add" && a.target == "ani@shop.com").unwrap();
        assert_eq!(ani.actor, "dina@shop.com");
        assert!(log.iter().any(|a| a.action == "user.edit" && a.detail == "+address sales@shop.com"));
        assert!(log.iter().all(|a| a.target != "a@shop.com")); // failed attempts are not recorded
    }

    #[tokio::test]
    async fn addresses_are_created_with_the_user_and_shared_safely() {
        let db = setup().await;
        let boss = join(&db, admin_input("dina@shop.com", &["shop.com"])).await.id;
        // The primary email and extra addresses are created along the way, but a domain admin still cannot create in other domains.
        db.create_user(boss, input("budi@shop.com", &[], 0, &["promo@shop.com"]), link("b")).await.unwrap().unwrap();
        assert!(db.create_user(boss, input("c@shop.com", &[], 0, &["promo@cafe.com"]), link("c")).await.unwrap().is_err());
        assert!(!db.accepts("promo@cafe.com".into()).await.unwrap() && !db.accepts("c@shop.com".into()).await.unwrap());
        let users = db.overview(1).await.unwrap().users;
        let id = |login: &str| users.iter().find(|u| u.user.login == login).unwrap().user.id;
        let budi = id("budi@shop.com");
        let readers = async |address: &str| db.overview(1).await.unwrap().addresses.into_iter().find(|a| a.address == address).unwrap().users;
        assert_eq!(readers("promo@shop.com").await, ["budi@shop.com"]);

        db.add_address(boss, "sales@shop.com".into(), "".into(), vec![budi]).await.unwrap().unwrap();
        assert_eq!(readers("sales@shop.com").await, ["budi@shop.com"]);
        // The super admin reads along; a domain admin can neither add nor remove them.
        db.set_readers(1, "sales@shop.com".into(), vec![1, budi]).await.unwrap().unwrap();
        db.set_readers(boss, "sales@shop.com".into(), vec![]).await.unwrap().unwrap();
        assert_eq!(readers("sales@shop.com").await, ["boss@outside.net"]);
        assert!(db.set_readers(boss, "promo@shop.com".into(), vec![1]).await.unwrap().is_err());
        assert!(db.set_readers(boss, "y@cafe.com".into(), vec![budi]).await.unwrap().is_err());
        assert!(db.set_readers(1, "budi@shop.com".into(), vec![1]).await.unwrap().is_err());
        assert!(db.set_readers(1, "missing@shop.com".into(), vec![1]).await.unwrap().is_err());
    }

    #[tokio::test]
    async fn temporary_password_must_be_replaced() {
        let db = setup().await;
        let budi = join(&db, input("budi@shop.com", &[], 0, &[])).await;
        db.renew_access(1, budi.id, link("old")).await.unwrap().unwrap();
        db.renew_access(1, budi.id, Access::Temporary("temporary".into())).await.unwrap().unwrap();
        assert!(db.session_user("budi@shop.com".into()).await.unwrap().is_none()); // old sessions are signed out
        assert!(db.link_user("link-old".into()).await.unwrap().is_none());
        assert_eq!(db.credentials("budi@shop.com".into()).await.unwrap(), Some(Credentials { id: budi.id, password: "temporary".into(), totp: false }));
        db.add_session(budi.id, "s".into()).await.unwrap().unwrap();
        assert!(db.session_user("s".into()).await.unwrap().unwrap().must_change);
        db.call(|c| c.execute("UPDATE users SET temp_until = 1 WHERE temp_until IS NOT NULL", ())).await.unwrap();
        assert!(db.credentials("budi@shop.com".into()).await.unwrap().is_none()); // expired
        db.change_password(budi.id, "new".into(), "t".into()).await.unwrap().unwrap();
        assert!(!db.session_user("t".into()).await.unwrap().unwrap().must_change);
        assert!(db.credentials("budi@shop.com".into()).await.unwrap().is_some());
    }

    #[tokio::test]
    async fn upgrades_accounts_from_version_2() {
        // Build a version 2 database with content, then open it with the current code.
        let conn = Connection::sqlite(rusqlite::Connection::open_in_memory().unwrap());
        conn.execute_batch("CREATE TABLE messages (seq INTEGER PRIMARY KEY, id TEXT, source TEXT, s3_key TEXT, mail_from TEXT, rcpt_to TEXT, domain TEXT, from_name TEXT, from_addr TEXT, subject TEXT, snippet TEXT, size INTEGER, received_at TEXT, attachments INTEGER, is_read INTEGER DEFAULT 0, folder TEXT DEFAULT 'inbox', spam_score INTEGER DEFAULT 0, spam_reasons TEXT DEFAULT '', verified TEXT DEFAULT 'unknown', cf_score TEXT, UNIQUE (source, id));").unwrap();
        conn.execute_batch("CREATE TABLE rules (value TEXT PRIMARY KEY, action TEXT NOT NULL, version INTEGER NOT NULL);").unwrap();
        conn.execute_batch(users::SCHEMA).unwrap();
        conn.execute_batch(
            "INSERT INTO users (username, name, password, admin) VALUES ('boss', 'G', 'h', 1), ('budi', 'B', 'h', 0);
             INSERT INTO sessions VALUES ('s', 1, 9999999999);
             INSERT INTO domains VALUES ('shop.com');
             INSERT INTO addresses (address, domain) VALUES ('g@shop.com', 'shop.com');
             INSERT INTO address_users VALUES ('g@shop.com', 1);",
        ).unwrap();
        let db = Db::init(conn).unwrap();
        let me = db.session_user("s".into()).await.unwrap().unwrap();
        assert!(me.role == Role::Super && me.login == "boss" && !me.must_change);
        assert!(db.credentials("boss".into()).await.unwrap().is_some()); // an old username can still sign in
        let edit = |login: &str| UserInput { role: Role::Super, ..input(login, &[], 0, &["g@shop.com"]) };
        db.update_user(1, 1, edit("boss")).await.unwrap().unwrap();
        assert!(db.update_user(1, 1, edit("other")).await.unwrap().is_err()); // a new username must be an email
        db.update_user(1, 1, edit("g@shop.com")).await.unwrap().unwrap();
        assert!(db.credentials("boss".into()).await.unwrap().is_none() && db.credentials("g@shop.com".into()).await.unwrap().is_some());
        assert_eq!(db.my_addresses(1).await.unwrap(), ["g@shop.com"]);
    }

    #[tokio::test]
    async fn connections_are_imported_once_and_secrets_rotate() {
        use crate::{auth::digest, config::{Config, Source, Tunnel}, connections::Vault};
        let db = setup().await;
        db.insert(message("1", "x@shop.com", "2026-01-02T00:00:00Z")).await.unwrap();
        let mut config = Config::parse(
            "ingest = { listen = '127.0.0.1:1' }\nui = { listen = '127.0.0.1:2' }\ns3 = { endpoint = 'x', bucket = 'b', access_key = 'a', secret_key = 's' }",
            |_| None,
        )
        .unwrap();
        config.tunnels = vec![Tunnel { name: "main".into(), token: "my-secret".into() }];
        config.sources = vec![Source { id: "a".into(), secret: "old".into() }, Source { id: "b".into(), secret: "other".into() }];
        let vault = Vault::new("s");
        assert!(db.import_config(&vault, &config).await.unwrap());
        assert!(!db.import_config(&vault, &config).await.unwrap());
        assert_eq!(db.tunnels(&vault).await.unwrap()[0].token.as_deref(), Some("my-secret"));
        assert!(db.tunnels(&Vault::new("other key")).await.unwrap()[0].token.is_none());
        let sources = db.sources().await.unwrap();
        assert_eq!((sources[0].last_seen, sources[1].last_seen), (Some(1_767_312_000), None));

        // The old secret works until the new one is used for the first time.
        db.write(|tx| tx.execute("UPDATE sources SET next_secret = ? WHERE id = 'a'", [digest("new")]).map(Ok)).await.unwrap().unwrap();
        for (secret, source) in [("old", Some("a")), ("new", Some("a")), ("old", None), ("new", Some("a")), ("other", Some("b")), ("", None)] {
            assert_eq!(db.source_by_secret(secret).await.unwrap().as_deref(), source, "{secret}");
        }
        assert!(db.sources().await.unwrap().iter().all(|s| s.last_seen.is_some() && !s.renewing));
    }

    #[tokio::test]
    async fn stores_filters_and_searches() {
        let db = setup().await;
        db.insert(message("1", "x@Shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(message("1", "x@Shop.com", "2026-12-01T00:00:00Z")).await.unwrap(); // redelivery
        db.insert(message("2", "y@cafe.com", "2026-12-02T00:00:00Z")).await.unwrap();
        assert_eq!(db.stored_size("a".into(), "1".into()).await.unwrap(), Some(10));

        let all = db.list(Filter { user: 1, ..Default::default() }).await.unwrap();
        assert_eq!(all.iter().map(|r| r.domain.as_str()).collect::<Vec<_>>(), ["cafe.com", "shop.com"]);
        let next = db.list(Filter { user: 1, before: Some((all[0].received_at.clone(), all[0].seq)), ..Default::default() }).await.unwrap();
        assert_eq!(next.len(), 1);

        let search = |q: &str| db.list(Filter { user: 1, query: Some(q.into()), ..Default::default() });
        assert_eq!(search("invoic custom").await.unwrap().len(), 2);
        assert_eq!(search("y@cafe.com").await.unwrap().len(), 1);
        assert_eq!(search("\" OR * (").await.unwrap().len(), 0);

        for (scope, n) in [("cafe.com", 1), ("y@cafe.com", 1), ("other@cafe.com", 0)] {
            assert_eq!(db.list(Filter { user: 1, domain: Some(scope.into()), ..Default::default() }).await.unwrap().len(), n, "{scope}");
        }
        assert_eq!(db.domains(1).await.unwrap()[0].addresses[0].address, "y@cafe.com");
        db.set_read(1, all[0].seq, true).await.unwrap();
        assert_eq!(db.list(Filter { user: 1, unread: true, ..Default::default() }).await.unwrap().len(), 1);
        assert_eq!(db.domains(1).await.unwrap()[0].unread, 0);
    }

    #[tokio::test]
    async fn tags_are_personal_and_filled_by_filters() {
        let db = setup().await;
        let ani = join(&db, input("ani@shop.com", &[], 0, &["x@shop.com"])).await;
        let filter = |sender: &str, recipient: &str, words: &str, existing| tags::FilterBody { sender: sender.into(), recipient: recipient.into(), words: words.into(), existing };
        let listed = |user, tag| db.list(Filter { user, tag: Some(tag), ..Default::default() });
        db.insert(message("1", "x@shop.com", "2026-01-01")).await.unwrap();
        db.insert(message("2", "y@cafe.com", "2026-01-02")).await.unwrap();

        let boss = db.save_tag(1, None, "Important".into(), "red".into(), None).await.unwrap().unwrap();
        assert!(db.save_tag(1, None, "important".into(), "red".into(), None).await.unwrap().is_err());
        let hers = db.save_tag(ani.id, None, "Important".into(), "blue".into(), None).await.unwrap().unwrap();

        // Old mail is included, but only at addresses the tag owner may read.
        assert_eq!(db.save_tag_filter(ani.id, None, hers, filter("OUTSIDE.com", "", "", true)).await.unwrap(), Ok(1));
        assert_eq!(db.save_tag_filter(1, None, boss, filter("", "y@cafe.com", "", false)).await.unwrap(), Ok(0));
        assert!(db.save_tag_filter(1, None, boss, filter("", "y@cafe.com", "", false)).await.unwrap().is_err());
        assert!(db.save_tag_filter(1, None, hers, filter("a", "", "", false)).await.unwrap().is_err());

        db.insert(message("3", "y@cafe.com", "2026-01-03")).await.unwrap();
        db.insert(message("4", "x@shop.com", "2026-01-04")).await.unwrap();
        assert_eq!(listed(1, boss).await.unwrap().iter().map(|m| m.seq).collect::<Vec<_>>(), [3]);
        assert_eq!(listed(ani.id, hers).await.unwrap().iter().map(|m| m.seq).collect::<Vec<_>>(), [4, 1]);
        // Other people's tags are invisible, even on the same email.
        assert!(listed(1, hers).await.unwrap().is_empty());
        assert!(db.get(1, 4).await.unwrap().unwrap().tags.is_empty());
        assert_eq!(db.get(ani.id, 4).await.unwrap().unwrap().tags, [hers]);
        assert!(db.set_tag(1, 4, hers, true).await.unwrap().is_err());
        assert_eq!(db.tags(ani.id).await.unwrap()[0].unread, 2);

        // All conditions must match.
        db.save_tag_filter(1, None, boss, filter("outside.com", "", "words that are missing", true)).await.unwrap().unwrap();
        assert_eq!(listed(1, boss).await.unwrap().len(), 1);

        // Changing a filter: moving the tag and conditions, old tags stay on their mail, and other people's filters are untouched.
        let work = db.save_tag(1, None, "Work".into(), "teal".into(), None).await.unwrap().unwrap();
        let first = db.tags(1).await.unwrap().iter().find(|t| t.id == boss).unwrap().filters[0].id;
        assert_eq!(db.save_tag_filter(1, Some(first), work, filter("", "x@shop.com", "", true)).await.unwrap(), Ok(2));
        assert_eq!(listed(1, boss).await.unwrap().len(), 1);
        assert_eq!(db.save_tag_filter(1, Some(first), work, filter("", "x@shop.com", "", false)).await.unwrap(), Ok(0));
        let foreign = db.tags(ani.id).await.unwrap()[0].filters[0].id;
        assert!(db.save_tag_filter(1, Some(foreign), work, filter("a", "", "", false)).await.unwrap().is_err());
        assert!(db.save_tag_filter(1, Some(first), hers, filter("a", "", "", false)).await.unwrap().is_err());

        // A parent shows its children's mail. Nesting that is circular, too deep, or uses someone else's tag is refused.
        let tag = |id, name: &str, parent| db.save_tag(1, id, name.into(), "red".into(), parent);
        let top = tag(None, "Parent", None).await.unwrap().unwrap();
        tag(Some(boss), "Important", Some(top)).await.unwrap().unwrap();
        tag(Some(work), "Work", Some(boss)).await.unwrap().unwrap();
        assert_eq!(listed(1, top).await.unwrap().len(), 3);
        assert_eq!(db.tags(1).await.unwrap().iter().find(|t| t.id == top).unwrap().unread, 3);
        assert!(tag(Some(top), "Parent", Some(work)).await.unwrap().is_err());
        assert!(tag(Some(top), "Parent", Some(top)).await.unwrap().is_err());
        assert!(tag(None, "Too deep", Some(work)).await.unwrap().is_err());
        assert!(tag(None, "Foreign", Some(hers)).await.unwrap().is_err());
        let upper = tag(None, "Atas", None).await.unwrap().unwrap();
        assert!(tag(Some(top), "Parent", Some(upper)).await.unwrap().is_err());
        db.delete_tag(1, top).await.unwrap();
        assert_eq!(db.tags(1).await.unwrap().iter().find(|t| t.id == boss).unwrap().parent, None);

        db.delete_tag(1, hers).await.unwrap();
        assert_eq!(db.tags(ani.id).await.unwrap().len(), 1);
        db.delete_tag(ani.id, hers).await.unwrap();
        assert!(db.get(ani.id, 4).await.unwrap().unwrap().tags.is_empty());
    }

    #[tokio::test]
    async fn moves_sqlite_to_postgres() {
        if std::env::var("MAILTO_TEST_POSTGRES").is_err() {
            return;
        }
        let old = Db::init(Connection::sqlite(rusqlite::Connection::open_in_memory().unwrap())).unwrap();
        old.create_first_admin("boss@outside.net".into(), "Boss".into(), "x".into(), "session".into()).await.unwrap().unwrap();
        old.put_domain(1, "shop.com".into(), None, true).await.unwrap().unwrap();
        old.create_own_address(1, "x@shop.com".into()).await.unwrap().unwrap();
        let child = old.save_tag(1, None, "Child".into(), "red".into(), None).await.unwrap().unwrap();
        let top = old.save_tag(1, None, "Parent".into(), "red".into(), None).await.unwrap().unwrap();
        old.save_tag(1, Some(child), "Child".into(), "red".into(), Some(top)).await.unwrap().unwrap();
        for i in 0..1203 {
            old.insert(message(&i.to_string(), "x@shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        }
        old.set_tag(1, 7, child, true).await.unwrap().unwrap();

        let new = empty().await;
        let (a, b) = (old.clone(), new.clone());
        let run = move || a.with(|a| b.with(|b| crate::import::copy(a, b)));
        assert_eq!(tokio::task::spawn_blocking(run.clone()).await.unwrap().unwrap(), 1203);
        assert!(tokio::task::spawn_blocking(run).await.unwrap().is_err()); // does not overwrite a database with content
        assert_eq!(new.list(Filter { user: 1, tag: Some(top), ..Default::default() }).await.unwrap()[0].seq, 7);
        assert_eq!(new.list(Filter { user: 1, query: Some("outside".into()), ..Default::default() }).await.unwrap().len(), PAGE as usize);
        // The next numbers do not collide with the ones that were moved.
        new.insert(message("new", "x@shop.com", "2026-12-02T00:00:00Z")).await.unwrap();
        assert_eq!(new.list(Filter { user: 1, ..Default::default() }).await.unwrap()[0].seq, 1204);
        assert!(new.session_user("session".into()).await.unwrap().is_some());
    }

    #[tokio::test]
    async fn stores_awkward_text() {
        let db = setup().await;
        let mut m = message("1", "x@shop.com", "2026-12-01T00:00:00Z");
        m.summary.subject = "Zero \0 in the middle, 'quotes' & naïve 東京".into();
        m.summary.text = (0..200_000).map(|i| format!("word{i} ")).collect();
        db.insert(m).await.unwrap();
        for (q, found) in [("naïve", 1), ("東京", 1), ("'quotes'", 1), ("word1999", 1), ("outside", 1), ("& | !", 0), ("notthere", 0)] {
            let n = db.list(Filter { user: 1, query: Some(q.into()), ..Default::default() }).await.unwrap().len();
            assert!(n == found || q == "& | !", "{q}: {n}");
        }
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
            ..message(id, "x@shop.com", "2026-12-01T00:00:00Z")
        };
        db.insert(message("1", "x@shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(forged("2")).await.unwrap();
        assert_eq!((folder(1).await.as_str(), folder(2).await.as_str()), ("inbox", "spam"));

        db.set_rule("from:budi@outside.com".into(), "allow").await.unwrap();
        db.insert(forged("3")).await.unwrap(); // still spam even though it is allowed, because it is forged
        db.set_rule("from:@OUTSIDE.com".into(), "block").await.unwrap();
        db.insert(message("4", "x@shop.com", "2026-12-01T00:00:00Z")).await.unwrap(); // the address wins over the domain
        db.set_rule("from:budi@outside.com".into(), "none").await.unwrap();
        db.insert(message("5", "x@shop.com", "2026-12-01T00:00:00Z")).await.unwrap();
        assert_eq!((folder(3).await.as_str(), folder(4).await.as_str(), folder(5).await.as_str()), ("spam", "inbox", "spam"));
        assert_eq!(db.list(Filter { user: 1, spam: true, ..Default::default() }).await.unwrap().len(), 3);
        assert_eq!(db.domains(1).await.unwrap()[0].total, 2);

        let all = db.rule_changes(0).await.unwrap().unwrap();
        assert_eq!((all.block, all.unblock), (vec!["from:@outside.com".to_owned()], vec!["from:budi@outside.com".to_owned()]));
        assert_eq!(db.rule_changes(all.version).await.unwrap(), None);
        assert!(valid_rule("from:@x.com") && !valid_rule("from:x") && !valid_rule("a@b.c") && !valid_rule("to:a @b.c"));
    }
}
