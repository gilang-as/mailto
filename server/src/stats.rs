//! Angka pemantauan per domain. Hanya jumlah, tanpa pengirim, judul, atau isi email.

use std::{collections::{BTreeMap, HashMap}, sync::Arc};

use axum::{Extension, Json, Router, extract::{Path, Query, State}, http::StatusCode, response::{IntoResponse, Response}, routing::get};
use serde::{Deserialize, Serialize};

use crate::{
    db::Db,
    sql::{self, named_params, params},
    ui::{self, App, Error, Ui},
    users::{Role, User, domain_of, now},
};

pub const SCHEMA_8: &str = "
    BEGIN;
    ALTER TABLE tunnels ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1;
    ALTER TABLE addresses ADD COLUMN name TEXT NOT NULL DEFAULT '';
    -- Wajah untuk avatar, sebagai JSON. Kosong: dibuatkan dari email utamanya
    ALTER TABLE users ADD COLUMN face TEXT NOT NULL DEFAULT '';
    -- Detik dari diterima Cloudflare sampai tersimpan di sini
    ALTER TABLE messages ADD COLUMN delay INTEGER;
    -- Email yang ditolak karena alamatnya tidak terdaftar. hour: jam sejak 1970
    CREATE TABLE rejected (
      domain TEXT NOT NULL REFERENCES domains ON DELETE CASCADE,
      hour INTEGER NOT NULL,
      count INTEGER NOT NULL,
      PRIMARY KEY (domain, hour)
    );
    -- Kunci untuk program lain, misalnya AI lewat MCP. Hanya hash-nya yang disimpan
    CREATE TABLE api_keys (
      id INTEGER PRIMARY KEY,
      user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
      name TEXT NOT NULL,
      key TEXT NOT NULL UNIQUE,
      created_at INTEGER NOT NULL,
      last_used INTEGER
    );
    CREATE INDEX api_keys_user ON api_keys (user_id);
    PRAGMA user_version = 8;
    COMMIT;";

/// Lebih lama dari ini berarti email sempat menunggu di Cloudflare.
const LATE: i64 = 60;
const CARD_DAYS: i64 = 14;

/// Tanggal dari jumlah hari sejak 1970 (algoritma Howard Hinnant).
fn date(days: i64) -> String {
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z.rem_euclid(146_097);
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let (d, m) = (doy - (153 * mp + 2) / 5 + 1, if mp < 10 { mp + 3 } else { mp - 9 });
    format!("{:04}-{m:02}-{d:02}", yoe + era * 400 + i64::from(m <= 2))
}

/// Detik sejak 1970 dari tanggal Worker, misalnya 2026-12-01T10:20:30.123Z. Boleh hanya sampai jamnya.
pub fn seconds(iso: &str) -> Option<i64> {
    let part = |from: usize, to: usize| iso.get(from..to)?.parse::<i64>().ok();
    let (y, m, d, h) = (part(0, 4)?, part(5, 7)?, part(8, 10)?, part(11, 13)?);
    if !(1..=12).contains(&m) || !(1..=31).contains(&d) || !(0..24).contains(&h) {
        return None;
    }
    let y = if m <= 2 { y - 1 } else { y };
    let (era, yoe) = (y.div_euclid(400), y.rem_euclid(400));
    let doy = (153 * (if m > 2 { m - 3 } else { m + 9 }) + 2) / 5 + d - 1;
    let days = era * 146_097 + yoe * 365 + yoe / 4 - yoe / 100 + doy - 719_468;
    Some(days * 86_400 + h * 3600 + part(14, 16).unwrap_or(0) * 60 + part(17, 19).unwrap_or(0))
}

/// Batas bawah untuk kolom received_at, yang urut sebagai teks.
fn since(day: i64, offset: i64) -> String {
    let at = day * 86_400 - offset * 60;
    format!("{}T{:02}", date(at.div_euclid(86_400)), at.rem_euclid(86_400) / 3600)
}

#[derive(Serialize)]
struct Card {
    name: String,
    source: Option<String>,
    mails: i64,
    bytes: i64,
    last_mail: Option<String>,
    /// 14 hari sampai hari ini: email, termasuk spam, dan yang ditolak.
    days: Vec<Day>,
}

#[derive(Serialize, Clone, Default)]
struct Day {
    day: String,
    mails: i64,
    spam: i64,
    rejected: i64,
    bytes: i64,
}

fn empty_days(first: i64, n: i64) -> Vec<Day> {
    (first..first + n).map(|d| Day { day: date(d), ..Day::default() }).collect()
}

#[derive(Serialize, Default)]
struct Total {
    mails: i64,
    spam: i64,
    bytes: i64,
    files: i64,
    rejected: i64,
    /// Rata-rata dan paling lama, dalam detik. Kosong kalau belum pernah dicatat.
    delay: Option<i64>,
    slowest: Option<i64>,
    late: i64,
}

#[derive(Serialize)]
struct AddressStats {
    address: String,
    mails: i64,
    spam: i64,
    last_mail: Option<String>,
    /// Semua email yang pernah masuk, bukan hanya di masa yang dipilih.
    stored: i64,
    bytes: i64,
}

#[derive(Serialize)]
struct Count {
    name: String,
    count: i64,
}

#[derive(Serialize)]
struct Stats {
    days: Vec<Day>,
    /// Email per jam dalam sehari, menurut zona waktu yang bertanya.
    hours: Vec<i64>,
    total: Total,
    previous: Total,
    addresses: Vec<AddressStats>,
    verified: Vec<Count>,
    reasons: Vec<Count>,
    last_mail: Option<String>,
    storage: Storage,
}

/// Isi penyimpanan domain ini sejak awal.
#[derive(Serialize)]
struct Storage {
    mails: i64,
    bytes: i64,
    spam_bytes: i64,
    /// Email yang membawa lampiran, termasuk teksnya.
    file_bytes: i64,
    largest: i64,
    /// Semua domain, sebagai pembanding. Hanya untuk super admin.
    all_bytes: Option<i64>,
}

impl Db {
    /// Kegagalan mencatat tidak boleh mengganggu jalur email.
    pub async fn count_rejected(&self, rcpt: &str) {
        let domain = domain_of(rcpt).to_lowercase();
        let done = self
            .call(move |c| {
                c.execute(
                    "INSERT INTO rejected (domain, hour, count) SELECT name, ?, 1 FROM domains WHERE name = ?
                     ON CONFLICT (domain, hour) DO UPDATE SET count = rejected.count + 1",
                    params![now() / 3600, domain],
                )
            })
            .await;
        if let Err(e) = done {
            tracing::warn!("gagal mencatat penolakan: {e:#}");
        }
    }

    async fn cards(&self, user: User, offset: i64) -> anyhow::Result<Vec<Card>> {
        let first = (now() + offset * 60).div_euclid(86_400) - CARD_DAYS + 1;
        self.call(move |c| {
            let mut out: Vec<Card> = c
                .prepare("SELECT d.name, d.source, count(m.seq), max(m.received_at), CAST(coalesce(sum(m.size), 0) AS BIGINT) FROM domains d LEFT JOIN messages m ON m.domain = d.name GROUP BY d.name, d.source ORDER BY d.name")?
                .query_map((), |r| Ok(Card { name: r.get(0)?, source: r.get(1)?, mails: r.get(2)?, last_mail: r.get(3)?, bytes: r.get(4)?, days: empty_days(first, CARD_DAYS) }))?
                .collect::<sql::Result<_>>()?;
            out.retain(|d| user.manages(&d.name));
            let mut index: HashMap<String, &mut Card> = out.iter_mut().map(|d| (d.name.clone(), d)).collect();
            let rows = c.query(
                "SELECT domain, substr(received_at, 1, 13), count(*), sum(CASE WHEN folder = 'spam' THEN 1 ELSE 0 END) FROM messages WHERE received_at >= ? GROUP BY 1, 2",
                [since(first, offset)],
            )?;
            for r in rows {
                let Some(at) = seconds(&r.get::<String>(1)?) else { continue };
                let day = (at + offset * 60).div_euclid(86_400) - first;
                if let Some(d) = index.get_mut(&r.get::<String>(0)?).and_then(|c| c.days.get_mut(day.max(0) as usize)) {
                    d.mails += r.get::<i64>(2)?;
                    d.spam += r.get::<i64>(3)?;
                }
            }
            for r in c.query("SELECT domain, hour, count FROM rejected WHERE hour >= ?", [(first * 1440 - offset) / 60])? {
                let day = (r.get::<i64>(1)? * 60 + offset).div_euclid(1440) - first;
                if let Some(d) = index.get_mut(&r.get::<String>(0)?).and_then(|c| c.days.get_mut(day.max(0) as usize)) {
                    d.rejected += r.get::<i64>(2)?;
                }
            }
            drop(index);
            Ok(out)
        })
        .await
    }

    async fn domain_stats(&self, domain: String, offset: i64, days: i64, owner: bool) -> anyhow::Result<Stats> {
        let first = (now() + offset * 60).div_euclid(86_400) - days + 1;
        // Masa sebelumnya ikut diambil sebagai pembanding.
        let start = first - days;
        self.call(move |c| {
            let (mut list, mut hours) = (empty_days(first, days), vec![0; 24]);
            let (mut total, mut previous) = (Total::default(), Total::default());
            let mut delays = [(0, 0), (0, 0)];
            let mut verified: BTreeMap<String, i64> = BTreeMap::new();
            let mut addresses: HashMap<String, (i64, i64)> = HashMap::new();
            let rows = c.query(
                "SELECT substr(received_at, 1, 13), folder, verified, address, count(*), CAST(sum(size) AS BIGINT), sum(CASE WHEN attachments > 0 THEN 1 ELSE 0 END),
                   CAST(coalesce(sum(delay), 0) AS BIGINT), count(delay), coalesce(max(delay), 0), sum(CASE WHEN delay > :late THEN 1 ELSE 0 END)
                 FROM messages WHERE domain = :domain AND received_at >= :since GROUP BY 1, 2, 3, 4",
                named_params! { ":domain": domain, ":since": since(start, offset), ":late": LATE },
            )?;
            for r in rows {
                let Some(at) = seconds(&r.get::<String>(0)?) else { continue };
                let local = at + offset * 60;
                let day = local.div_euclid(86_400) - first;
                let (spam, n): (bool, i64) = (r.get::<String>(1)? == "spam", r.get(4)?);
                let current = day >= 0;
                let t = if current { &mut total } else { &mut previous };
                t.mails += n;
                t.spam += if spam { n } else { 0 };
                t.bytes += r.get::<i64>(5)?;
                t.files += r.get::<i64>(6)?;
                t.late += r.get::<i64>(10)?;
                let (sum, known) = &mut delays[usize::from(!current)];
                *sum += r.get::<i64>(7)?;
                *known += r.get::<i64>(8)?;
                if r.get::<i64>(8)? > 0 {
                    t.slowest = t.slowest.max(Some(r.get(9)?));
                }
                if !current {
                    continue;
                }
                if let Some(d) = list.get_mut(day as usize) {
                    d.mails += n;
                    d.bytes += r.get::<i64>(5)?;
                    d.spam += if spam { n } else { 0 };
                }
                hours[(local.rem_euclid(86_400) / 3600) as usize] += n;
                *verified.entry(r.get(2)?).or_default() += n;
                let a = addresses.entry(r.get(3)?).or_default();
                a.0 += n;
                a.1 += if spam { n } else { 0 };
            }
            for (t, (sum, known)) in [&mut total, &mut previous].into_iter().zip(delays) {
                t.delay = (known > 0).then(|| sum / known);
            }
            for r in c.query("SELECT hour, count FROM rejected WHERE domain = ? AND hour >= ?", params![domain, (start * 1440 - offset) / 60])? {
                let (day, n) = ((r.get::<i64>(0)? * 60 + offset).div_euclid(1440) - first, r.get::<i64>(1)?);
                if day < 0 {
                    previous.rejected += n;
                } else {
                    total.rejected += n;
                    if let Some(d) = list.get_mut(day as usize) {
                        d.rejected += n;
                    }
                }
            }
            let mut reasons: HashMap<String, i64> = HashMap::new();
            for r in c.query(
                "SELECT spam_reasons, count(*) FROM messages WHERE domain = ? AND folder = 'spam' AND received_at >= ? GROUP BY spam_reasons",
                [&domain, &since(first, offset)],
            )? {
                for reason in r.get::<String>(0)?.lines() {
                    *reasons.entry(reason.to_owned()).or_default() += r.get::<i64>(1)?;
                }
            }
            let mut reasons: Vec<Count> = reasons.into_iter().map(|(name, count)| Count { name, count }).collect();
            reasons.sort_by(|a, b| b.count.cmp(&a.count).then_with(|| a.name.cmp(&b.name)));
            let addresses = c
                .prepare("SELECT a.address, max(m.received_at), count(m.seq), CAST(coalesce(sum(m.size), 0) AS BIGINT) FROM addresses a LEFT JOIN messages m ON m.address = a.address WHERE a.domain = ? GROUP BY a.address ORDER BY a.address")?
                .query_map([&domain], |r| {
                    let address: String = r.get(0)?;
                    let (mails, spam) = addresses.get(&address).copied().unwrap_or_default();
                    Ok(AddressStats { address, mails, spam, last_mail: r.get(1)?, stored: r.get(2)?, bytes: r.get(3)? })
                })?
                .collect::<sql::Result<_>>()?;
            let all_bytes = if owner { Some(c.query_row("SELECT CAST(coalesce(sum(size), 0) AS BIGINT) FROM messages", (), |r| r.get(0))?) } else { None };
            let (storage, last_mail) = c.query_row(
                "SELECT count(*), CAST(coalesce(sum(size), 0) AS BIGINT), CAST(coalesce(sum(CASE WHEN folder = 'spam' THEN size ELSE 0 END), 0) AS BIGINT),
                   CAST(coalesce(sum(CASE WHEN attachments > 0 THEN size ELSE 0 END), 0) AS BIGINT), coalesce(max(size), 0), max(received_at)
                 FROM messages WHERE domain = ?",
                [&domain],
                |r| {
                    Ok((Storage { mails: r.get(0)?, bytes: r.get(1)?, spam_bytes: r.get(2)?, file_bytes: r.get(3)?, largest: r.get(4)?, all_bytes }, r.get(5)?))
                },
            )?;
            let verified = verified.into_iter().map(|(name, count)| Count { name, count }).collect();
            Ok(Stats { days: list, hours, total, previous, addresses, verified, reasons, last_mail, storage })
        })
        .await
    }
}

#[derive(Deserialize)]
struct Params {
    #[serde(default)]
    offset: i64,
    #[serde(default)]
    days: i64,
}

impl Params {
    fn offset(&self) -> i64 {
        self.offset.clamp(-900, 900)
    }
}

/// Super admin dan admin domain, masing-masing hanya domain yang dikelolanya.
pub fn routes() -> Router<Arc<Ui>> {
    Router::new().route("/api/admin/workspaces", get(workspaces)).route("/api/admin/workspaces/{domain}", get(workspace))
}

async fn workspaces(State(ui): App, Extension(me): Extension<User>, Query(p): Query<Params>) -> ui::Result<Response> {
    Ok(Json(ui.db.cards(me, p.offset()).await?).into_response())
}

async fn workspace(State(ui): App, Extension(me): Extension<User>, Path(domain): Path<String>, Query(p): Query<Params>) -> ui::Result<Response> {
    if !me.manages(&domain) {
        return Err(Error(StatusCode::NOT_FOUND, "Domain tidak ditemukan".into()));
    }
    let days = if [7, 30, 90].contains(&p.days) { p.days } else { 30 };
    Ok(Json(ui.db.domain_stats(domain, p.offset(), days, me.role == Role::Super).await?).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn converts_dates() {
        for (iso, at) in [("1970-01-01T00:00:00Z", 0), ("2000-02-29T12:00:00.5Z", 951_825_600), ("2026-12-31T23", 1_798_758_000)] {
            assert_eq!(seconds(iso), Some(at), "{iso}");
            assert_eq!(date(at / 86_400), iso[..10]);
        }
        assert_eq!(seconds("2026-13-01T00:00:00Z"), None);
        assert_eq!(seconds("2026-12-01"), None);
        // Tengah malam di Jakarta masih jam 17 hari sebelumnya di UTC.
        assert_eq!(since(seconds("2026-12-02T00").unwrap() / 86_400, 420), "2026-12-01T17");
    }
}
