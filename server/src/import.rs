//! Memindahkan isi SQLite ke Postgres yang masih kosong, sekali jalan.

use std::path::Path;

use anyhow::{Result, ensure};

use crate::{db::{self, Db}, sql::{self, Connection, Value}};

/// Urut supaya yang dirujuk selalu masuk lebih dulu.
const TABLES: [&str; 22] = [
    "messages", "rules", "users", "sessions", "links", "recovery_codes", "tunnels", "sources", "settings", "domains", "user_domains", "admin_domains", "rejected", "api_keys",
    "addresses", "address_users", "reads", "user_rules", "audit", "tags", "message_tags", "tag_filters",
];
const PAGE: i64 = 500;

fn insert(to: &Connection, table: &str, columns: &[String], row: &sql::Row) -> sql::Result<()> {
    let (mut marks, mut values) = (vec![], vec![]);
    for v in row.values() {
        // NULL ditulis langsung, karena SQLite tidak tahu tipe kolom aslinya.
        if matches!(v, Value::Null(_)) {
            marks.push("NULL");
        } else {
            marks.push("?");
            values.push(v.clone());
        }
    }
    to.execute(&format!("INSERT INTO {table} ({}) VALUES ({})", columns.join(", "), marks.join(", ")), values)?;
    Ok(())
}

/// Mengembalikan jumlah email. Semuanya dalam satu transaksi: kalau gagal, Postgres tetap kosong.
pub fn copy(from: &Connection, to: &mut Connection) -> Result<i64> {
    let tx = to.transaction()?;
    for table in TABLES {
        let used: bool = tx.query_row(&format!("SELECT EXISTS (SELECT 1 FROM {table})"), (), |r| r.get(0))?;
        ensure!(!used, "Postgres sudah berisi data di tabel {table}. Pakai database yang kosong.");
    }
    for table in TABLES {
        let columns: Vec<String> = from.prepare(&format!("PRAGMA table_info({table})"))?.query_map((), |r| r.get(1))?.collect::<sql::Result<_>>()?;
        // message_tags dan reads tidak punya rowid; urutan kolomnya sudah unik.
        let order = if matches!(table, "message_tags" | "reads" | "recovery_codes") { "1, 2" } else { "rowid" };
        // Induk tag dipasang belakangan, karena anaknya bisa dibuat lebih dulu.
        let select = columns.iter().map(|c| if table == "tags" && c == "parent" { "NULL" } else { c }).collect::<Vec<_>>().join(", ");
        for page in 0.. {
            let rows = from.query(&format!("SELECT {select} FROM {table} ORDER BY {order} LIMIT {PAGE} OFFSET ?"), [page * PAGE])?;
            for r in &rows {
                insert(&tx, table, &columns, r)?;
            }
            if (rows.len() as i64) < PAGE {
                break;
            }
        }
        if columns.iter().any(|c| c == "id" || c == "seq") && !matches!(table, "sources" | "reads" | "message_tags") {
            let key = if table == "messages" { "seq" } else { "id" };
            tx.query(&format!("SELECT setval(pg_get_serial_sequence('{table}', '{key}'), coalesce(max({key}), 0) + 1, false) FROM {table}"), ())?;
        }
    }
    for r in from.query("SELECT id, parent FROM tags WHERE parent IS NOT NULL", ())? {
        tx.execute("UPDATE tags SET parent = ? WHERE id = ?", [r.get::<i64>(1)?, r.get(0)?])?;
    }
    for page in 0.. {
        let rows = from.query(&format!("SELECT rowid, subject, sender, recipient, body FROM messages_fts ORDER BY rowid LIMIT {PAGE} OFFSET ?"), [page * PAGE])?;
        for r in &rows {
            let text = |i| r.get::<Option<String>>(i).map(Option::unwrap_or_default);
            db::index(&tx, r.get(0)?, &text(1)?, &text(2)?, &text(3)?, &text(4)?)?;
        }
        if (rows.len() as i64) < PAGE {
            break;
        }
    }
    for table in TABLES {
        let count = |c: &Connection| c.query_row(&format!("SELECT count(*) FROM {table}"), (), |r| r.get::<i64>(0));
        let (a, b) = (count(from)?, count(&tx)?);
        ensure!(a == b, "tabel {table} tidak lengkap: {a} di SQLite, {b} di Postgres");
    }
    let mails = tx.query_row("SELECT count(*) FROM messages", (), |r| r.get(0))?;
    tx.commit()?;
    Ok(mails)
}

/// File SQLite tidak diubah isinya, selain dinaikkan ke skema terbaru, dan tetap bisa dipakai lagi.
pub async fn run(file: &Path, to: &Db) -> Result<i64> {
    ensure!(file.exists(), "{} tidak ada", file.display());
    let from = Db::open(file)?;
    let target = to.clone();
    tokio::task::spawn_blocking(move || from.with(|a| target.with(|b| copy(a, b)))).await?
}
