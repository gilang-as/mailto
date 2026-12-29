//! Wizard setup, login, undangan, dan console admin.

use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{delete, get, post, put},
};
use serde::Deserialize;
use serde_json::json;
use subtle::ConstantTimeEq;

use crate::{
    auth,
    ui::{App, Error, Result, Ui},
    users::{Checked, SESSION_SECS, User, UserInput, valid_username},
};

const COOKIE: &str = "mailto_session";
const MAX_FAILS: u32 = 10;
/// Batas dari semua alamat IP, kalau penebak berganti-ganti IP.
const MAX_FAILS_TOTAL: u32 = 200;

/// Bisa dibuka tanpa login.
pub fn public() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/session", get(session))
        .route("/api/setup", post(setup))
        .route("/api/login", post(login))
        .route("/api/logout", post(logout))
        .route("/api/link", post(link_info))
        .route("/api/link/accept", post(accept_link))
}

pub fn member() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/password", post(change_password))
        .route("/api/addresses", get(my_addresses).post(create_address))
}

pub fn admin() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/admin", get(overview))
        .route("/api/admin/users", post(create_user))
        .route("/api/admin/users/{id}", put(update_user).delete(delete_user))
        .route("/api/admin/users/{id}/link", post(renew_link))
        .route("/api/admin/domains", post(add_domain))
        .route("/api/admin/domains/{name}", delete(delete_domain))
        .route("/api/admin/addresses", post(add_address))
        .route("/api/admin/addresses/{address}", delete(delete_address))
}

fn bad(message: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, message.into())
}

fn done(r: Checked<()>) -> Result<StatusCode> {
    r.map(|()| StatusCode::NO_CONTENT).map_err(bad)
}

fn cookie_token(headers: &HeaderMap) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|h| h.split(';'))
        .find_map(|c| c.trim().strip_prefix(COOKIE)?.strip_prefix('='))
}

pub async fn current_user(ui: &Ui, headers: &HeaderMap) -> anyhow::Result<Option<User>> {
    match cookie_token(headers) {
        Some(t) => ui.db.session_user(auth::digest(t)).await,
        None => Ok(None),
    }
}

fn cookie(headers: &HeaderMap, token: &str, age: i64) -> Response {
    // Lewat tunnel selalu HTTPS; http://localhost tetap bisa dipakai.
    let secure = headers.get("x-forwarded-proto").is_some_and(|v| v == "https");
    let value = format!("{COOKIE}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{}", if secure { "; Secure" } else { "" });
    let mut res = StatusCode::NO_CONTENT.into_response();
    res.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_str(&value).expect("token berupa hex"));
    res
}

fn check_password(p: &str) -> Result<()> {
    if auth::valid_password(p) { Ok(()) } else { Err(bad("Password 10 sampai 256 karakter")) }
}

/// Kunci pembatas untuk satu pengirim. Lewat Cloudflare header ini tidak bisa dipalsukan pengunjung.
fn client(headers: &HeaderMap) -> &str {
    headers.get("cf-connecting-ip").and_then(|h| h.to_str().ok()).unwrap_or("lokal")
}

async fn session(State(ui): App, headers: HeaderMap) -> Result<Response> {
    let user = current_user(&ui, &headers).await?;
    let setup = user.is_none() && !ui.db.setup_done().await?;
    Ok(Json(json!({ "setup": setup, "user": user })).into_response())
}

#[derive(Deserialize)]
struct SetupBody {
    code: String,
    username: String,
    name: String,
    password: String,
}

async fn setup(State(ui): App, headers: HeaderMap, Json(b): Json<SetupBody>) -> Result<Response> {
    if ui.db.setup_done().await? {
        return Err(Error(StatusCode::FORBIDDEN, "Setup sudah selesai".into()));
    }
    if ui.limiter.blocked("setup", 30) {
        return Err(too_many());
    }
    let code = tokio::fs::read_to_string(&ui.setup_code).await?;
    if !bool::from(code.trim().as_bytes().ct_eq(b.code.trim().to_lowercase().as_bytes())) {
        ui.limiter.fail("setup");
        return Err(bad("Kode setup salah"));
    }
    let (username, name) = (b.username.trim().to_lowercase(), b.name.trim().to_owned());
    if !valid_username(&username) || name.is_empty() || name.len() > 100 {
        return Err(bad("Username 2-64 karakter: huruf kecil, angka, titik, -, _ atau @. Nama wajib diisi."));
    }
    check_password(&b.password)?;
    let token = auth::token()?;
    let hash = auth::hash(b.password).await?;
    ui.db.create_first_admin(username, name, hash, auth::digest(&token)).await?.map_err(bad)?;
    let _ = tokio::fs::remove_file(&ui.setup_code).await;
    Ok(cookie(&headers, &token, SESSION_SECS))
}

fn too_many() -> Error {
    Error(StatusCode::TOO_MANY_REQUESTS, "Terlalu banyak percobaan. Coba lagi 15 menit lagi.".into())
}

#[derive(Deserialize)]
struct LoginBody {
    username: String,
    password: String,
}

async fn login(State(ui): App, headers: HeaderMap, Json(b): Json<LoginBody>) -> Result<Response> {
    let username: String = b.username.trim().to_lowercase().chars().take(64).collect();
    let (one, all) = (format!("{username} {}", client(&headers)), format!("{username} *"));
    if ui.limiter.blocked(&one, MAX_FAILS) || ui.limiter.blocked(&all, MAX_FAILS_TOTAL) {
        return Err(too_many());
    }
    let (id, stored) = ui.db.credentials(username).await?.unzip();
    if !auth::verify(b.password, stored).await? {
        ui.limiter.fail(&one);
        ui.limiter.fail(&all);
        return Err(Error(StatusCode::UNAUTHORIZED, "Username atau password salah".into()));
    }
    ui.limiter.clear(&one);
    let token = auth::token()?;
    ui.db.add_session(id.unwrap_or_default(), auth::digest(&token)).await?.map_err(bad)?;
    Ok(cookie(&headers, &token, SESSION_SECS))
}

async fn logout(State(ui): App, headers: HeaderMap) -> Result<Response> {
    if let Some(t) = cookie_token(&headers) {
        ui.db.remove_session(auth::digest(t)).await?;
    }
    Ok(cookie(&headers, "", 0))
}

#[derive(Deserialize)]
struct LinkBody {
    token: String,
}

const DEAD_LINK: &str = "Link sudah dipakai atau kedaluwarsa. Minta link baru ke admin.";

async fn link_info(State(ui): App, Json(b): Json<LinkBody>) -> Result<Response> {
    let (_, username) = ui.db.link_user(auth::digest(&b.token)).await?.ok_or_else(|| bad(DEAD_LINK))?;
    Ok(Json(json!({ "username": username })).into_response())
}

#[derive(Deserialize)]
struct AcceptBody {
    token: String,
    password: String,
}

async fn accept_link(State(ui): App, headers: HeaderMap, Json(b): Json<AcceptBody>) -> Result<Response> {
    check_password(&b.password)?;
    let link = auth::digest(&b.token);
    // Dicek dulu supaya link palsu tidak bisa dipakai membebani server dengan hashing.
    ui.db.link_user(link.clone()).await?.ok_or_else(|| bad(DEAD_LINK))?;
    let token = auth::token()?;
    let hash = auth::hash(b.password).await?;
    ui.db.accept_link(link, hash, auth::digest(&token)).await?.map_err(bad)?;
    Ok(cookie(&headers, &token, SESSION_SECS))
}

#[derive(Deserialize)]
struct PasswordBody {
    current: String,
    password: String,
}

async fn change_password(State(ui): App, Extension(user): Extension<User>, headers: HeaderMap, Json(b): Json<PasswordBody>) -> Result<Response> {
    check_password(&b.password)?;
    let key = format!("password {}", user.id);
    if ui.limiter.blocked(&key, MAX_FAILS) {
        return Err(too_many());
    }
    let stored = ui.db.credentials(user.username).await?.map(|(_, h)| h);
    if !auth::verify(b.current, stored).await? {
        ui.limiter.fail(&key);
        return Err(bad("Password sekarang salah"));
    }
    let token = auth::token()?;
    let hash = auth::hash(b.password).await?;
    ui.db.change_password(user.id, hash, auth::digest(&token)).await?.map_err(bad)?;
    Ok(cookie(&headers, &token, SESSION_SECS))
}

async fn my_addresses(State(ui): App, Extension(user): Extension<User>) -> Result<Response> {
    Ok(Json(ui.db.my_addresses(user.id).await?).into_response())
}

#[derive(Deserialize)]
struct AddressBody {
    address: String,
}

async fn create_address(State(ui): App, Extension(user): Extension<User>, Json(b): Json<AddressBody>) -> Result<StatusCode> {
    done(ui.db.create_own_address(user, b.address.trim().to_lowercase()).await?)
}

async fn overview(State(ui): App) -> Result<Response> {
    Ok(Json(ui.db.overview().await?).into_response())
}

/// Token hanya dikirim sekali; browser menyusun link dari alamat yang sedang dibuka admin.
async fn create_user(State(ui): App, Json(b): Json<UserInput>) -> Result<Response> {
    let token = auth::token()?;
    let input = UserInput { username: b.username.trim().to_lowercase(), ..b };
    ui.db.create_user(input, auth::digest(&token)).await?.map_err(bad)?;
    Ok(Json(json!({ "token": token })).into_response())
}

async fn update_user(State(ui): App, Path(id): Path<i64>, Json(b): Json<UserInput>) -> Result<StatusCode> {
    let input = UserInput { username: b.username.trim().to_lowercase(), ..b };
    done(ui.db.update_user(id, input).await?)
}

async fn delete_user(State(ui): App, Path(id): Path<i64>) -> Result<StatusCode> {
    done(ui.db.delete_user(id).await?)
}

async fn renew_link(State(ui): App, Path(id): Path<i64>) -> Result<Response> {
    let token = auth::token()?;
    ui.db.renew_link(id, auth::digest(&token)).await?.map_err(bad)?;
    Ok(Json(json!({ "token": token })).into_response())
}

#[derive(Deserialize)]
struct DomainBody {
    name: String,
}

async fn add_domain(State(ui): App, Json(b): Json<DomainBody>) -> Result<StatusCode> {
    done(ui.db.add_domain(b.name.trim().to_lowercase()).await?)
}

async fn delete_domain(State(ui): App, Path(name): Path<String>) -> Result<StatusCode> {
    done(ui.db.delete_domain(name).await?)
}

async fn add_address(State(ui): App, Json(b): Json<AddressBody>) -> Result<StatusCode> {
    done(ui.db.add_address(b.address.trim().to_lowercase()).await?)
}

async fn delete_address(State(ui): App, Path(address): Path<String>) -> Result<StatusCode> {
    done(ui.db.delete_address(address).await?)
}
