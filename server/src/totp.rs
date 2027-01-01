//! Two-step verification (TOTP, RFC 6238).

use std::sync::Arc;

use anyhow::{Result, anyhow};
use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{delete, post},
};
use hmac::{Hmac, KeyInit, Mac};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use crate::sql::{self, OptionalExtension, Transaction, params};
use serde::Deserialize;
use serde_json::json;
use sha1::Sha1;
use subtle::ConstantTimeEq;

use crate::{
    account::{MAX_FAILS, bad, done, too_many},
    auth,
    connections::Vault,
    db::Db,
    ui::{self, App, Error, Ui},
    users::{Checked, User, actor, find_member, log, now},
};

pub const SCHEMA_6: &str = "
    BEGIN;
    ALTER TABLE users ADD COLUMN totp BLOB; -- encrypted; NULL means it is not on
    ALTER TABLE users ADD COLUMN totp_new BLOB; -- waiting for the first code
    ALTER TABLE users ADD COLUMN totp_step INTEGER NOT NULL DEFAULT 0; -- the last code that was used
    CREATE TABLE recovery_codes (
        user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
        code TEXT NOT NULL,
        PRIMARY KEY (user_id, code)
    ) WITHOUT ROWID;
    PRAGMA user_version = 6;
    COMMIT;";

const STEP: i64 = 30;
const RECOVERY_CODES: usize = 8;
pub const WRONG_CODE: &str = "Wrong or already used code. Wait for the next code, then try again.";

fn code_at(key: &[u8], step: i64) -> String {
    let mut mac = Hmac::<Sha1>::new_from_slice(key).expect("any key length works");
    mac.update(&step.to_be_bytes());
    let h = mac.finalize().into_bytes();
    let at = (h[19] & 15) as usize;
    let n = u32::from_be_bytes([h[at], h[at + 1], h[at + 2], h[at + 3]]) & 0x7fff_ffff;
    format!("{:06}", n % 1_000_000)
}

/// The phone's clock may be off by one step. Codes that were already used, or older ones, are refused.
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

/// Backup codes may be typed without the hyphen.
fn plain(code: &str) -> String {
    code.chars().filter(char::is_ascii_alphanumeric).collect::<String>().to_lowercase()
}

fn use_code(tx: &Transaction, vault: &Vault, id: i64, code: &str) -> sql::Result<bool> {
    let (sealed, last): (Option<Vec<u8>>, i64) = tx.query_row("SELECT totp, totp_step FROM users WHERE id = ?", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
    let code = plain(code);
    if code.len() != 6 {
        return Ok(tx.execute("DELETE FROM recovery_codes WHERE user_id = ? AND code = ?", params![id, auth::digest(&code)])? == 1);
    }
    // If the S3 keys were ever replaced, the secret cannot be opened and only backup codes work.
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

impl Db {
    /// Checks the code and uses it up right away.
    pub async fn use_code(&self, vault: &Vault, id: i64, code: String) -> Result<bool> {
        let vault = vault.clone();
        Ok(self.write(move |tx| use_code(tx, &vault, id, &code).map(Ok)).await?.unwrap_or(false))
    }

    async fn start_totp(&self, id: i64, sealed: Vec<u8>) -> Result<Checked<()>> {
        self.write(move |tx| {
            let n = tx.execute("UPDATE users SET totp_new = ? WHERE id = ? AND totp IS NULL", params![sealed, id])?;
            Ok(if n == 1 { Ok(()) } else { Err("Two-step verification is already on") })
        })
        .await
    }

    /// Turns on after the first correct code. Other devices are signed out.
    async fn enable_totp(&self, vault: &Vault, id: i64, code: String, codes: Vec<String>, session: String) -> Result<Checked<()>> {
        let vault = vault.clone();
        self.write(move |tx| {
            let user = actor(tx, id)?;
            let sealed: Option<Vec<u8>> = tx.query_row("SELECT totp_new FROM users WHERE id = ? AND totp IS NULL", [id], |r| r.get(0)).optional()?.flatten();
            let Some(key) = sealed.and_then(|s| vault.open(&s)).and_then(|s| unhex(&s)) else { return Ok(Err("Start again from the beginning")) };
            let Some(step) = matching_step(&key, &plain(&code), now(), 0) else {
                return Ok(Err("Wrong code. Make sure your phone sets its clock automatically, then try the next code."));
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

    /// For people who lost their phone and their backup codes.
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

    /// The last resort for a super admin, run on the server.
    pub async fn reset_totp_by_login(&self, login: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let Some(id) = tx.query_row("SELECT id FROM users WHERE login = ?", [&login], |r| r.get(0)).optional()? else {
                return Ok(Err("Account not found"));
            };
            turn_off(tx, id)?;
            log(tx, "server", "totp.reset", &login, "")?;
            Ok(Ok(()))
        })
        .await
    }
}

/// May be used before two-step verification is on, because it is what turns it on.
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

pub async fn check_password(ui: &Ui, user: &User, password: String) -> ui::Result<()> {
    let key = format!("password {}", user.id);
    if !ui.limiter.take(&key, MAX_FAILS) {
        return Err(too_many());
    }
    let stored = ui.db.credentials(user.login.clone()).await?.map(|c| c.password);
    if !auth::verify(password, stored).await? {
        return Err(bad("Wrong password"));
    }
    ui.limiter.clear(&key);
    Ok(())
}

/// Attempts are counted before checking, and not separated by IP address: there are only a million possible codes.
pub async fn check_code(ui: &Ui, id: i64, code: String) -> ui::Result<()> {
    let key = format!("code {id}");
    if !ui.limiter.take(&key, MAX_FAILS) {
        tracing::warn!(user = id, "too many wrong two-step codes, although the password is correct");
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
    let secret = base32(&unhex(&hex).ok_or_else(|| anyhow!("the token is not hex"))?);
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
    let key = format!("code {}", user.id);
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
        return Err(bad("Turn off your own in My account"));
    }
    done(ui.db.reset_totp(me.id, id).await?)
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
        assert_eq!(matching_step(key, "287082", 89, 0), Some(1)); // clock off by one step
        assert_eq!(matching_step(key, "287082", 59, 1), None); // already used
        assert_eq!(matching_step(key, "287082", 120, 0), None);
        assert_eq!(matching_step(key, "", 59, 0), None);
    }
}
