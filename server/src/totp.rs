//! Verifikasi dua langkah (TOTP, RFC 6238) dan alamat inbox di internet.

use std::sync::Arc;

use anyhow::{Result, anyhow};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, post, put},
};
use hmac::{Hmac, KeyInit, Mac};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use crate::sql::{self, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha1::Sha1;
use subtle::ConstantTimeEq;

use crate::{
    account::{MAX_FAILS, bad, done, too_many},
    auth,
    connections::{self, Vault},
    db::Db,
    ui::{self, App, Error, Ui},
    users::{Checked, DENIED, Role, User, actor, find_member, log, now},
};

pub const SCHEMA_6: &str = "
    BEGIN;
    ALTER TABLE users ADD COLUMN totp BLOB; -- terenkripsi; NULL berarti belum menyala
    ALTER TABLE users ADD COLUMN totp_new BLOB; -- menunggu kode pertama
    ALTER TABLE users ADD COLUMN totp_step INTEGER NOT NULL DEFAULT 0; -- kode terakhir yang dipakai
    CREATE TABLE recovery_codes (
        user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
        code TEXT NOT NULL,
        PRIMARY KEY (user_id, code)
    ) WITHOUT ROWID;
    PRAGMA user_version = 6;
    COMMIT;";

const STEP: i64 = 30;
const RECOVERY_CODES: usize = 8;
pub const WRONG_CODE: &str = "Kode salah atau sudah dipakai. Tunggu kode berikutnya, lalu coba lagi.";

fn code_at(key: &[u8], step: i64) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("panjang kunci bebas");
    mac.update(&step.to_be_bytes());
    let h = mac.finalize().into_bytes();
    let at = (h[19] & 15) as usize;
    let n = u32::from_be_bytes([h[at], h[at + 1], h[at + 2], h[at + 3]]) & 0x7fff_ffff;
    format!("{:06}", n % 1_000_000)
}

/// Jam HP boleh meleset satu langkah. Kode yang sudah dipakai, atau yang lebih lama, ditolak.
fn matching_step(key: &[u8], code: &str, time: i64, last: i64) -> Option<i64> {
    let current = time / STEP;
    (current - 1..=current + 1).filter(|s| *s > last).find(|s| bool::from(code_at(key, *s).as_bytes().ct_eq(code.as_bytes())))
}

fn base32(bytes: &[u8]) -> String {
    const ABC: &[u8; 32] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
    bytes
        .chunks(5)
        .flat_map(|c| {
            let n = c.iter().fold(0u64, |n, b| n << 8 | u64::from(*b)) << (8 * (5 - c.len()));
            (0..(c.len() * 8).div_ceil(5)).map(move |i| ABC[(n >> (35 - 5 * i) & 31) as usize] as char)
        })
        .collect()
}

fn unhex(text: &str) -> Option<Vec<u8>> {
    (0..text.len()).step_by(2).map(|i| u8::from_str_radix(text.get(i..i + 2)?, 16).ok()).collect()
}

/// Kode pemulihan boleh diketik tanpa tanda hubung.
fn plain(code: &str) -> String {
    code.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase()
}

fn use_code(tx: &Transaction, vault: &Vault, id: i64, code: &str) -> sql::Result<bool> {
    let (sealed, last): (Option<Vec<u8>>, i64) = tx.query_row("SELECT totp, totp_step FROM users WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    let code = plain(code);
    if code.len() != 6 {
        return Ok(tx.execute("DELETE FROM recovery_codes WHERE user_id = ? AND code = ?", params![id, auth::digest(&code)])? == 1);
    }
    // Kalau kunci S3 pernah diganti, rahasianya tidak terbuka dan hanya kode pemulihan yang berlaku.
    let key = sealed.and_then(|s| vault.open(&s)).and_then(|s| unhex(&s));
    let Some(step) = key.and_then(|k| matching_step(&k, &code, now(), last)) else { return Ok(false) };
    tx.execute("UPDATE users SET totp_step = ? WHERE id = ?", [step, id])?;
    Ok(true)
}

fn new_codes(tx: &Transaction, id: i64, codes: &[String]) -> sql::Result<()> {
    tx.execute("DELETE FROM recovery_codes WHERE user_id = ?", [id])?;
    for c in codes {
        tx.execute("INSERT INTO recovery_codes (user_id, code) VALUES (?, ?)", params![id, auth::digest(&plain(c))])?;
    }
    Ok(())
}

fn turn_off(tx: &Transaction, id: i64) -> sql::Result<()> {
    tx.execute("UPDATE users SET totp = NULL, totp_new = NULL WHERE id = ?", [id])?;
    new_codes(tx, id, &[])
}

/// Alamat inbox di internet, lewat tunnel yang sama dengan email.
#[derive(Clone, Default, Serialize, Deserialize)]
pub struct Inbox {
    /// Kosong berarti inbox hanya bisa dibuka dari jaringan sendiri.
    pub host: String,
    /// Dua langkah wajib untuk semua orang, bukan hanya admin.
    pub require_all: bool,
}

impl Inbox {
    /// Dari internet, password saja tidak cukup untuk admin.
    pub fn must_enroll(&self, user: &User) -> bool {
        !user.totp && (user.role != Role::User || self.require_all)
    }
}

impl Db {
    /// Memeriksa dan langsung menghanguskan kodenya.
    pub async fn use_code(&self, vault: &Vault, id: i64, code: String) -> Result<bool> {
        let vault = vault.clone();
        Ok(self.write(move |tx| use_code(tx, &vault, id, &code).map(Ok)).await?.unwrap_or(false))
    }

    async fn start_totp(&self, id: i64, sealed: Vec<u8>) -> Result<Checked<()>> {
        self.write(move |tx| {
            let n = tx.execute("UPDATE users SET totp_new = ? WHERE id = ? AND totp IS NULL", params![sealed, id])?;
            Ok(if n == 1 { Ok(()) } else { Err("Verifikasi dua langkah sudah menyala") })
        })
        .await
    }

    /// Menyala setelah kode pertama benar. Perangkat lain dikeluarkan.
    async fn enable_totp(&self, vault: &Vault, id: i64, code: String, codes: Vec<String>, session: String) -> Result<Checked<()>> {
        let vault = vault.clone();
        self.write(move |tx| {
            let user = actor(tx, id)?;
            let sealed: Option<Vec<u8>> = tx.query_row("SELECT totp_new FROM users WHERE id = ? AND totp IS NULL", [id], |r| r.get(0)).optional()?.flatten();
            let Some(key) = sealed.and_then(|s| vault.open(&s)).and_then(|s| unhex(&s)) else { return Ok(Err("Mulai lagi dari awal")) };
            let Some(step) = matching_step(&key, &plain(&code), now(), 0) else {
                return Ok(Err("Kode salah. Pastikan jam di HP diatur otomatis, lalu coba kode berikutnya."));
            };
            tx.execute("UPDATE users SET totp = totp_new, totp_new = NULL, totp_step = ? WHERE id = ?", [step, id])?;
            new_codes(tx, id, &codes)?;
            tx.execute("DELETE FROM sessions WHERE user_id = ? AND token <> ?", params![id, session])?;
            log(tx, &user.login, "totp.on", &user.login, "")?;
            Ok(Ok(()))
        })
        .await
    }

    async fn renew_codes(&self, id: i64, codes: Vec<String>) -> Result<Checked<()>> {
        self.write(move |tx| {
            let user = actor(tx, id)?;
            new_codes(tx, id, &codes)?;
            log(tx, &user.login, "totp.codes", &user.login, "")?;
            Ok(Ok(()))
        })
        .await
    }

    async fn disable_totp(&self, id: i64) -> Result<Checked<()>> {
        self.write(move |tx| {
            let user = actor(tx, id)?;
            turn_off(tx, id)?;
            log(tx, &user.login, "totp.off", &user.login, "")?;
            Ok(Ok(()))
        })
        .await
    }

    /// Untuk orang yang kehilangan HP dan kode pemulihannya.
    pub async fn reset_totp(&self, by: i64, id: i64) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = actor(tx, by)?;
            let m = match find_member(tx, &by, id)? {
                Ok(m) => m,
                Err(e) => return Ok(Err(e)),
            };
            turn_off(tx, id)?;
            log(tx, &by.login, "totp.reset", &m.user.login, "")?;
            Ok(Ok(()))
        })
        .await
    }

    /// Jalan terakhir untuk super admin, dijalankan di server.
    pub async fn reset_totp_by_login(&self, login: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let Some(id) = tx.query_row("SELECT id FROM users WHERE login = ?", [&login], |r| r.get(0)).optional()? else {
                return Ok(Err("Akun tidak ditemukan"));
            };
            turn_off(tx, id)?;
            log(tx, "server", "totp.reset", &login, "")?;
            Ok(Ok(()))
        })
        .await
    }

    pub async fn inbox(&self) -> Result<Inbox> {
        let text: Option<String> = self.call(|c| c.query_row("SELECT value FROM settings WHERE name = 'inbox'", (), |r| r.get(0)).optional()).await?;
        Ok(text.map(|t| serde_json::from_str(&t)).transpose()?.unwrap_or_default())
    }

    async fn save_inbox(&self, by: i64, next: Inbox) -> Result<Checked<()>> {
        let text = serde_json::to_string(&next)?;
        self.write(move |tx| {
            let by = actor(tx, by)?;
            if by.role != Role::Super {
                return Ok(Err(DENIED));
            }
            if !next.host.is_empty() {
                if !by.totp {
                    return Ok(Err("Nyalakan dulu verifikasi dua langkah di akunmu"));
                }
                if !connections::valid_host(&next.host) {
                    return Ok(Err("Alamat tidak valid. Contoh: inbox.domainku.com"));
                }
                if tx.query_row("SELECT EXISTS (SELECT 1 FROM tunnels WHERE hostname = ?)", [&next.host], |r| r.get(0))? {
                    return Ok(Err("Alamat ini sudah dipakai untuk jalur email. Pakai yang lain, misalnya inbox.domainku.com"));
                }
            }
            tx.execute("INSERT INTO settings (name, value) VALUES ('inbox', ?) ON CONFLICT (name) DO UPDATE SET value = excluded.value", [text])?;
            let detail = if next.require_all { "dua langkah untuk semua orang" } else { "dua langkah untuk admin" };
            let (action, detail) = if next.host.is_empty() { ("inbox.close", "") } else { ("inbox.open", detail) };
            log(tx, &by.login, action, &next.host, detail)?;
            Ok(Ok(()))
        })
        .await
    }
}

/// Boleh dipakai sebelum dua langkah menyala, karena untuk menyalakannya.
pub const ENROLL: [&str; 2] = ["/api/totp/start", "/api/totp/enable"];

pub fn member() -> Router<Arc<Ui>> {
    Router::new()
        .route(ENROLL[0], post(start))
        .route(ENROLL[1], post(enable))
        .route("/api/totp/codes", post(codes))
        .route("/api/totp/disable", post(disable))
}

pub fn admin() -> Router<Arc<Ui>> {
    Router::new().route("/api/admin/users/{id}/totp", delete(reset))
}

pub fn owner() -> Router<Arc<Ui>> {
    Router::new().route("/api/admin/inbox", put(set_inbox)).route("/api/admin/inbox/test", post(test_inbox))
}

#[derive(Deserialize)]
struct PasswordBody {
    password: String,
}

#[derive(Deserialize)]
struct CodeBody {
    code: String,
}

#[derive(Deserialize)]
struct BothBody {
    password: String,
    code: String,
}

async fn check_password(ui: &Ui, user: &User, password: String) -> ui::Result<()> {
    let key = format!("password {}", user.id);
    if !ui.limiter.take(&key, MAX_FAILS) {
        return Err(too_many());
    }
    let stored = ui.db.credentials(user.login.clone()).await?.map(|c| c.password);
    if !auth::verify(password, stored).await? {
        return Err(bad("Password salah"));
    }
    ui.limiter.clear(&key);
    Ok(())
}

/// Percobaan dihitung sebelum diperiksa, dan tidak dibedakan per alamat IP: hanya ada sejuta kemungkinan kode.
pub async fn check_code(ui: &Ui, id: i64, code: String) -> ui::Result<()> {
    let key = format!("kode {id}");
    if !ui.limiter.take(&key, MAX_FAILS) {
        tracing::warn!(user = id, "terlalu banyak kode dua langkah yang salah, padahal passwordnya benar");
        return Err(too_many());
    }
    if !ui.db.use_code(&ui.vault, id, code).await? {
        return Err(Error(StatusCode::UNPROCESSABLE_ENTITY, WRONG_CODE.into()));
    }
    ui.limiter.clear(&key);
    Ok(())
}

async fn start(State(ui): App, Extension(user): Extension<User>, Json(b): Json<PasswordBody>) -> ui::Result<Response> {
    check_password(&ui, &user, b.password).await?;
    let hex = auth::token()?[..40].to_owned();
    let secret = base32(&unhex(&hex).ok_or_else(|| anyhow!("token bukan hex"))?);
    ui.db.start_totp(user.id, ui.vault.seal(&hex)?).await?.map_err(bad)?;
    let uri = format!("otpauth://totp/Mailto:{}?secret={secret}&issuer=Mailto", utf8_percent_encode(&user.login, NON_ALPHANUMERIC));
    let qr = qrcodegen::QrCode::encode_text(&uri, qrcodegen::QrCodeEcc::Medium).map_err(|e| anyhow!("qr: {e}"))?;
    let path: String = (0..qr.size())
        .flat_map(|y| (0..qr.size()).map(move |x| (x, y)))
        .filter(|(x, y)| qr.get_module(*x, *y))
        .map(|(x, y)| format!("M{x} {y}h1v1h-1z"))
        .collect();
    Ok(Json(json!({ "secret": secret, "uri": uri, "qr": { "size": qr.size(), "path": path } })).into_response())
}

fn recovery_codes() -> Result<Vec<String>> {
    (0..RECOVERY_CODES).map(|_| auth::readable_code()).collect()
}

async fn enable(State(ui): App, Extension(user): Extension<User>, Extension(session): Extension<ui::SessionId>, Json(b): Json<CodeBody>) -> ui::Result<Response> {
    let key = format!("kode {}", user.id);
    if !ui.limiter.take(&key, MAX_FAILS) {
        return Err(too_many());
    }
    let codes = recovery_codes()?;
    ui.db.enable_totp(&ui.vault, user.id, b.code, codes.clone(), session.0).await?.map_err(bad)?;
    ui.limiter.clear(&key);
    Ok(Json(json!({ "codes": codes })).into_response())
}

async fn codes(State(ui): App, Extension(user): Extension<User>, Json(b): Json<BothBody>) -> ui::Result<Response> {
    check_password(&ui, &user, b.password).await?;
    check_code(&ui, user.id, b.code).await?;
    let codes = recovery_codes()?;
    ui.db.renew_codes(user.id, codes.clone()).await?.map_err(bad)?;
    Ok(Json(json!({ "codes": codes })).into_response())
}

async fn disable(State(ui): App, Extension(user): Extension<User>, Json(b): Json<BothBody>) -> ui::Result<StatusCode> {
    check_password(&ui, &user, b.password).await?;
    check_code(&ui, user.id, b.code).await?;
    done(ui.db.disable_totp(user.id).await?)
}

async fn reset(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>) -> ui::Result<StatusCode> {
    if me.id == id {
        return Err(bad("Matikan punyamu sendiri lewat Akun saya"));
    }
    done(ui.db.reset_totp(me.id, id).await?)
}

async fn set_inbox(State(ui): App, Extension(me): Extension<User>, Json(b): Json<Inbox>) -> ui::Result<StatusCode> {
    let next = Inbox { host: b.host.trim().to_lowercase(), ..b };
    ui.db.save_inbox(me.id, next.clone()).await?.map_err(bad)?;
    *ui.inbox.write().unwrap() = next;
    Ok(StatusCode::NO_CONTENT)
}

async fn test_inbox(State(ui): App) -> ui::Result<Response> {
    let host = ui.inbox.read().unwrap().host.clone();
    if host.is_empty() {
        return Err(bad("Isi dulu alamat inboxnya"));
    }
    let problem = connections::probe(&format!("https://{host}/api/health"), &ui.instance, 8788).await.err();
    Ok(Json(json!({ "ok": problem.is_none(), "problem": problem })).into_response())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn matches_rfc_vectors() {
        let key = b"12345678901234567890";
        for (time, code) in [(59, "287082"), (1111111109, "081804"), (1234567890, "005924"), (20000000000, "353130")] {
            assert_eq!(code_at(key, time / STEP), code);
        }
        assert_eq!(base32(key), "GEZDGNBVGY3TQOJQGEZDGNBVGY3TQOJQ");
        assert_eq!(base32(b"fo"), "MZXQ");
        assert_eq!(unhex("00ff"), Some(vec![0, 255]));
    }

    #[test]
    fn code_works_once_and_expires() {
        let key = b"12345678901234567890";
        assert_eq!(matching_step(key, "287082", 59, 0), Some(1));
        assert_eq!(matching_step(key, "287082", 89, 0), Some(1)); // jam meleset satu langkah
        assert_eq!(matching_step(key, "287082", 59, 1), None); // sudah dipakai
        assert_eq!(matching_step(key, "287082", 120, 0), None);
        assert_eq!(matching_step(key, "", 59, 0), None);
    }
}
