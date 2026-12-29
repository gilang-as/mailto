use std::{path::Path, sync::{Arc, Mutex}};

use anyhow::Result;
use rusqlite::{Connection, OptionalExtension, params};
use serde::Serialize;

use crate::{mail::Summary, spam::{self, Report, Verdict}};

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
    pub spam: bool,
    pub domain: Option<String>,
    pub query: Option<String>,
    pub unread: bool,
    /// Email terakhir dari halaman sebelumnya.
    pub before: Option<(String, i64)>,
}

const PAGE: i64 = 50;
const COLUMNS: &str = "m.seq, m.source, m.mail_from, m.rcpt_to, m.domain, m.from_name, m.from_addr, m.subject, m.snippet, m.size, m.received_at, m.attachments, m.is_read, m.s3_key, m.folder, m.spam_score, m.spam_reasons, m.verified";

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
            let folder = match rule_for(&tx, &[sender, &m.mail_from], &m.rcpt_to)?.as_deref() {
                Some("block") => {
                    reasons.insert(0, "Diblokir olehmu");
                    "spam"
                }
                Some("spam") => {
                    reasons.insert(0, "Pengirim ini pernah kamu tandai spam");
                    "spam"
                }
                // Alamat palsu tidak boleh menumpang pada pengirim yang dipercaya.
                Some("allow") if report.verified != Verdict::Fail => "inbox",
                _ if report.score >= spam::THRESHOLD => "spam",
                _ => "inbox",
            };
            let inserted = tx.execute(
                "INSERT INTO messages (id, source, s3_key, mail_from, rcpt_to, domain, from_name, from_addr, subject, snippet, size, received_at, attachments, folder, spam_score, spam_reasons, verified, cf_score)
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (source, id) DO NOTHING",
                params![m.id, m.source, m.s3_key, m.mail_from, m.rcpt_to, domain, s.from_name, s.from_addr, s.subject, s.snippet, m.size as i64, m.received_at, s.attachments as i64, folder, report.score, reasons.join("\n"), report.verified.as_str(), report.cf_score],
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

    pub async fn domains(&self) -> Result<Vec<Domain>> {
        self.call(|c| {
            c.prepare("SELECT domain, count(*), sum(is_read = 0) FROM messages WHERE folder = 'inbox' GROUP BY domain ORDER BY domain")?
                .query_map([], |r| Ok(Domain { domain: r.get(0)?, total: r.get(1)?, unread: r.get(2)? }))?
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
                 WHERE m.folder = ?6
                   AND (?1 IS NULL OR m.domain = ?1)
                   AND (?2 IS NULL OR m.seq IN (SELECT rowid FROM messages_fts WHERE messages_fts MATCH ?2))
                   AND (?3 = 0 OR m.is_read = 0)
                   AND (?4 IS NULL OR (m.received_at, m.seq) < (?4, ?5))
                 ORDER BY m.received_at DESC, m.seq DESC LIMIT {PAGE}"
            );
            c.prepare(&sql)?.query_map(params![f.domain, query, f.unread, before_at, before_seq, if f.spam { "spam" } else { "inbox" }], row)?.collect()
        })
        .await
    }

    pub async fn get(&self, seq: i64) -> Result<Option<Row>> {
        self.call(move |c| {
            c.query_row(&format!("SELECT {COLUMNS} FROM messages m WHERE m.seq = ?"), [seq], row).optional()
        })
        .await
    }

    pub async fn set_read(&self, seq: i64, read: bool) -> Result<bool> {
        self.call(move |c| Ok(c.execute("UPDATE messages SET is_read = ? WHERE seq = ?", params![read, seq])? == 1)).await
    }
}

/// Aturan paling spesifik: alamat pengirim, lalu domain pengirim, lalu alamat tujuan.
fn rule_for(c: &Connection, senders: &[&str], rcpt: &str) -> rusqlite::Result<Option<String>> {
    let mut values: Vec<String> = senders.iter().map(|s| format!("from:{}", s.to_lowercase())).collect();
    values.extend(senders.iter().filter_map(|s| Some(format!("from:@{}", s.rsplit_once('@')?.1.to_lowercase()))));
    values.push(format!("to:{}", rcpt.to_lowercase()));
    for value in values {
        let action = c
            .query_row("SELECT action FROM rules WHERE value = ? AND action <> 'none'", [value], |r| r.get(0))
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
    pub async fn spam_unread(&self) -> Result<i64> {
        self.call(|c| c.query_row("SELECT count(*) FROM messages WHERE folder = 'spam' AND is_read = 0", [], |r| r.get(0))).await
    }

    pub async fn move_to(&self, seq: i64, folder: &'static str) -> Result<()> {
        self.call(move |c| c.execute("UPDATE messages SET folder = ? WHERE seq = ?", params![folder, seq])).await?;
        Ok(())
    }

    pub async fn rules(&self) -> Result<Vec<Rule>> {
        self.call(|c| {
            c.prepare("SELECT value, action FROM rules WHERE action <> 'none' ORDER BY version DESC")?
                .query_map([], |r| Ok(Rule { value: r.get(0)?, action: r.get(1)? }))?
                .collect()
        })
        .await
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

    #[tokio::test]
    async fn stores_filters_and_searches() {
        let db = Db::init(Connection::open_in_memory().unwrap()).unwrap();
        db.insert(message("1", "x@Satu.com", "2026-12-01T00:00:00Z")).await.unwrap();
        db.insert(message("1", "x@Satu.com", "2026-12-01T00:00:00Z")).await.unwrap(); // kiriman ulang
        db.insert(message("2", "y@dua.com", "2026-12-02T00:00:00Z")).await.unwrap();
        assert_eq!(db.stored_size("a".into(), "1".into()).await.unwrap(), Some(10));

        let all = db.list(Filter::default()).await.unwrap();
        assert_eq!(all.iter().map(|r| r.domain.as_str()).collect::<Vec<_>>(), ["dua.com", "satu.com"]);
        let next = db.list(Filter { before: Some((all[0].received_at.clone(), all[0].seq)), ..Default::default() }).await.unwrap();
        assert_eq!(next.len(), 1);

        let search = |q: &str| db.list(Filter { query: Some(q.into()), ..Default::default() });
        assert_eq!(search("tagih pelang").await.unwrap().len(), 2);
        assert_eq!(search("y@dua.com").await.unwrap().len(), 1);
        assert_eq!(search("\" OR * (").await.unwrap().len(), 0);

        assert!(db.set_read(all[0].seq, true).await.unwrap());
        assert_eq!(db.list(Filter { unread: true, ..Default::default() }).await.unwrap().len(), 1);
        assert_eq!(db.domains().await.unwrap()[0].unread, 0);
    }

    #[tokio::test]
    async fn applies_rules_and_reports_changes() {
        let db = Db::init(Connection::open_in_memory().unwrap()).unwrap();
        let folder = |seq| {
            let db = db.clone();
            async move { db.get(seq).await.unwrap().unwrap().folder }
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
        assert_eq!(db.list(Filter { spam: true, ..Default::default() }).await.unwrap().len(), 3);
        assert_eq!(db.domains().await.unwrap()[0].total, 2);

        let all = db.rule_changes(0).await.unwrap().unwrap();
        assert_eq!((all.block, all.unblock), (vec!["from:@luar.com".to_owned()], vec!["from:budi@luar.com".to_owned()]));
        assert_eq!(db.rule_changes(all.version).await.unwrap(), None);
        assert!(valid_rule("from:@x.com") && !valid_rule("from:x") && !valid_rule("a@b.c") && !valid_rule("to:a @b.c"));
    }
}
