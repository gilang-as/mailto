//! Setup wizard, login, invitations and the admin console.

use std::sync::Arc;

use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::{HeaderMap, HeaderValue, StatusCode, header},
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use serde::Deserialize;
use serde_json::json;
use subtle::ConstantTimeEq;

use crate::{
    auth,
    totp,
    ui::{App, Error, Origin, Result, SessionId, Ui},
    users::{Face, Access, Checked, SESSION_SECS, User, UserInput, valid_email},
};

const COOKIE: &str = "mailto_session";
/// Browsers protect this prefix: HTTPS only, and other subdomains cannot overwrite it.
const SECURE_COOKIE: &str = "__Host-mailto_session";
pub const MAX_FAILS: u32 = 10;
/// The limit across all IP addresses, in case a guesser keeps changing IPs.
const MAX_FAILS_TOTAL: u32 = 200;

/// Can be opened without signing in.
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
        .route("/api/face", put(set_face))
        .route("/api/addresses", get(my_addresses).post(create_address))
}

pub fn admin() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/admin", get(overview))
        .route("/api/admin/users", post(create_user))
        .route("/api/admin/users/{id}", put(update_user).delete(delete_user))
        .route("/api/admin/users/{id}/access", post(renew_access))
        .route("/api/admin/addresses", post(add_address))
        .route("/api/admin/addresses/{address}", put(set_readers).delete(delete_address))
}

/// Super admins only.
pub fn owner() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/admin/domains", post(add_domain))
        .route("/api/admin/domains/{name}", put(move_domain).delete(delete_domain))
        .route("/api/admin/activity", get(activity))
}

pub fn bad(message: &str) -> Error {
    Error(StatusCode::BAD_REQUEST, message.into())
}

pub fn done(r: Checked<()>) -> Result<StatusCode> {
    r.map(|()| StatusCode::NO_CONTENT).map_err(bad)
}

fn cookie_name(origin: Origin) -> &'static str {
    if origin.https { SECURE_COOKIE } else { COOKIE }
}

fn cookie_token(headers: &HeaderMap, origin: Origin) -> Option<&str> {
    headers
        .get_all(header::COOKIE)
        .iter()
        .filter_map(|h| h.to_str().ok())
        .flat_map(|h| h.split(';'))
        .find_map(|c| c.trim().strip_prefix(cookie_name(origin))?.strip_prefix('='))
}

pub async fn current_user(ui: &Ui, headers: &HeaderMap, origin: Origin) -> anyhow::Result<Option<(User, SessionId)>> {
    let Some(token) = cookie_token(headers, origin) else { return Ok(None) };
    let id = auth::digest(token);
    Ok(ui.db.session_user(id.clone()).await?.map(|u| (u, SessionId(id))))
}

fn cookie(origin: Origin, token: &str, age: i64) -> Response {
    let secure = if origin.https { "; Secure" } else { "" };
    let value = format!("{}={token}; Path=/; HttpOnly; SameSite=Strict; Max-Age={age}{secure}", cookie_name(origin));
    let mut res = StatusCode::NO_CONTENT.into_response();
    res.headers_mut().insert(header::SET_COOKIE, HeaderValue::from_str(&value).expect("the token is hex"));
    res
}

fn check_password(p: &str) -> Result<()> {
    if auth::valid_password(p) { Ok(()) } else { Err(bad("The password must have 10 to 256 characters")) }
}

/// The rate limit key for one sender. Through Cloudflare, visitors cannot forge this header.
pub fn client(headers: &HeaderMap) -> &str {
    headers.get("cf-connecting-ip").and_then(|h| h.to_str().ok()).unwrap_or("lokal")
}

async fn session(State(ui): App, Extension(origin): Extension<Origin>, headers: HeaderMap) -> Result<Response> {
    let user = current_user(&ui, &headers, origin).await?.map(|(u, _)| u);
    // The version is only for people who are signed in, so outsiders do not learn which weaknesses there may be.
    let version = user.as_ref().map(|_| env!("CARGO_PKG_VERSION"));
    let must_totp = user.as_ref().is_some_and(|u| origin.must_enroll(u));
    let setup = user.is_none() && !ui.db.setup_done().await?;
    Ok(Json(json!({ "setup": setup, "user": user, "must_totp": must_totp, "version": version })).into_response())
}

#[derive(Deserialize)]
struct SetupBody {
    code: String,
    email: String,
    name: String,
    password: String,
}

async fn setup(State(ui): App, Extension(origin): Extension<Origin>, Json(b): Json<SetupBody>) -> Result<Response> {
    if ui.db.setup_done().await? {
        return Err(Error(StatusCode::FORBIDDEN, "Setup is already finished".into()));
    }
    if !ui.limiter.take("setup", 30) {
        return Err(too_many());
    }
    let code = tokio::fs::read_to_string(&ui.setup_code).await?;
    if !bool::from(code.trim().as_bytes().ct_eq(b.code.trim().to_lowercase().as_bytes())) {
        return Err(bad("Wrong setup code"));
    }
    let (email, name) = (b.email.trim().to_lowercase(), b.name.trim().to_owned());
    if !valid_email(&email) {
        return Err(bad("This email is not valid"));
    }
    if name.is_empty() || name.len() > 100 {
        return Err(bad("Enter a name"));
    }
    check_password(&b.password)?;
    let token = auth::token()?;
    let hash = auth::hash(b.password).await?;
    ui.db.create_first_admin(email, name, hash, auth::digest(&token)).await?.map_err(bad)?;
    let _ = tokio::fs::remove_file(&ui.setup_code).await;
    Ok(cookie(origin, &token, SESSION_SECS))
}

pub fn too_many() -> Error {
    Error(StatusCode::TOO_MANY_REQUESTS, "Too many attempts. Try again in 15 minutes.".into())
}

#[derive(Deserialize)]
struct LoginBody {
    login: String,
    password: String,
    /// From an authenticator app, or a backup code.
    #[serde(default)]
    code: Option<String>,
}

async fn login(State(ui): App, Extension(origin): Extension<Origin>, headers: HeaderMap, Json(b): Json<LoginBody>) -> Result<Response> {
    let name: String = b.login.trim().to_lowercase().chars().take(254).collect();
    let (one, all) = (format!("{name} {}", client(&headers)), format!("{name} *"));
    if !ui.limiter.take(&one, MAX_FAILS) || !ui.limiter.take(&all, MAX_FAILS_TOTAL) {
        return Err(too_many());
    }
    let (found, stored) = ui.db.credentials(name).await?.map(|c| ((c.id, c.totp), c.password)).unzip();
    let correct = auth::verify(b.password, stored).await?;
    let Some((id, totp)) = found.filter(|_| correct) else {
        return Err(Error(StatusCode::UNAUTHORIZED, "Wrong email or password".into()));
    };
    ui.limiter.refund(&one);
    ui.limiter.refund(&all);
    if totp {
        match b.code {
            Some(code) => totp::check_code(&ui, id, code).await?,
            None => return Ok(Json(json!({ "code_needed": true })).into_response()),
        }
    }
    ui.limiter.clear(&one);
    let token = auth::token()?;
    ui.db.add_session(id, auth::digest(&token)).await?.map_err(bad)?;
    Ok(cookie(origin, &token, SESSION_SECS))
}

async fn logout(State(ui): App, Extension(origin): Extension<Origin>, headers: HeaderMap) -> Result<Response> {
    if let Some(t) = cookie_token(&headers, origin) {
        ui.db.remove_session(auth::digest(t)).await?;
    }
    Ok(cookie(origin, "", 0))
}

#[derive(Deserialize)]
struct LinkBody {
    token: String,
}

const DEAD_LINK: &str = "This link was already used or has expired. Ask your admin for a new one.";

async fn link_info(State(ui): App, Json(b): Json<LinkBody>) -> Result<Response> {
    let (_, login) = ui.db.link_user(auth::digest(&b.token)).await?.ok_or_else(|| bad(DEAD_LINK))?;
    Ok(Json(json!({ "login": login })).into_response())
}

#[derive(Deserialize)]
struct AcceptBody {
    token: String,
    password: String,
}

async fn accept_link(State(ui): App, Extension(origin): Extension<Origin>, Json(b): Json<AcceptBody>) -> Result<Response> {
    check_password(&b.password)?;
    let link = auth::digest(&b.token);
    // Checked first, so a fake link cannot be used to load the server with hashing.
    ui.db.link_user(link.clone()).await?.ok_or_else(|| bad(DEAD_LINK))?;
    let token = auth::token()?;
    let hash = auth::hash(b.password).await?;
    if !ui.db.accept_link(link, hash, auth::digest(&token)).await?.map_err(bad)? {
        return Ok(StatusCode::NO_CONTENT.into_response());
    }
    Ok(cookie(origin, &token, SESSION_SECS))
}

#[derive(Deserialize)]
struct PasswordBody {
    current: String,
    password: String,
}

async fn change_password(State(ui): App, Extension(user): Extension<User>, Extension(origin): Extension<Origin>, Json(b): Json<PasswordBody>) -> Result<Response> {
    check_password(&b.password)?;
    let key = format!("password {}", user.id);
    if !ui.limiter.take(&key, MAX_FAILS) {
        return Err(too_many());
    }
    let same = b.current == b.password;
    let stored = ui.db.credentials(user.login).await?.map(|c| c.password);
    if !auth::verify(b.current, stored).await? {
        return Err(bad("Your current password is wrong"));
    }
    ui.limiter.clear(&key);
    if same {
        return Err(bad("The new password must be different"));
    }
    let token = auth::token()?;
    let hash = auth::hash(b.password).await?;
    ui.db.change_password(user.id, hash, auth::digest(&token)).await?.map_err(bad)?;
    Ok(cookie(origin, &token, SESSION_SECS))
}

/// `null` goes back to the default face. Everyone changes only their own face.
async fn set_face(State(ui): App, Extension(user): Extension<User>, Json(face): Json<Option<Face>>) -> Result<StatusCode> {
    if face.as_ref().is_some_and(|f| !f.valid()) {
        return Err(bad("This face is not recognized"));
    }
    done(ui.db.set_face(user.id, face).await?)
}

async fn my_addresses(State(ui): App, Extension(user): Extension<User>) -> Result<Response> {
    Ok(Json(ui.db.my_addresses(user.id).await?).into_response())
}

#[derive(Deserialize)]
struct AddressBody {
    address: String,
    /// Who reads it. Only used by the admin routes.
    #[serde(default)]
    users: Vec<i64>,
    #[serde(default)]
    name: String,
}

async fn create_address(State(ui): App, Extension(user): Extension<User>, Json(b): Json<AddressBody>) -> Result<StatusCode> {
    done(ui.db.create_own_address(user.id, b.address.trim().to_lowercase()).await?)
}

async fn overview(State(ui): App, Extension(me): Extension<User>) -> Result<Response> {
    Ok(Json(ui.db.overview(me.id).await?).into_response())
}

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Mode {
    Link,
    Password,
}

/// The secret is sent only once, and only its hash is stored. The browser builds the link from the address that is
/// open in the admin's browser.
async fn new_access(mode: Mode) -> anyhow::Result<(Access, Response)> {
    Ok(match mode {
        Mode::Link => {
            let token = auth::token()?;
            (Access::Link(auth::digest(&token)), Json(json!({ "token": token })).into_response())
        }
        Mode::Password => {
            let password = auth::readable_code()?;
            (Access::Temporary(auth::hash(password.clone()).await?), Json(json!({ "password": password })).into_response())
        }
    })
}

fn clean(b: UserInput) -> UserInput {
    let addresses = b.addresses.iter().map(|a| a.trim().to_lowercase()).collect();
    UserInput { login: b.login.trim().to_lowercase(), addresses, ..b }
}

#[derive(Deserialize)]
struct CreateBody {
    access: Mode,
    user: UserInput,
}

async fn create_user(State(ui): App, Extension(me): Extension<User>, Json(b): Json<CreateBody>) -> Result<Response> {
    let (access, reply) = new_access(b.access).await?;
    ui.db.create_user(me.id, clean(b.user), access).await?.map_err(bad)?;
    Ok(reply)
}

async fn update_user(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>, Json(b): Json<UserInput>) -> Result<StatusCode> {
    done(ui.db.update_user(me.id, id, clean(b)).await?)
}

async fn delete_user(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>) -> Result<StatusCode> {
    done(ui.db.delete_user(me.id, id).await?)
}

#[derive(Deserialize)]
struct AccessBody {
    access: Mode,
}

async fn renew_access(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>, Json(b): Json<AccessBody>) -> Result<Response> {
    let (access, reply) = new_access(b.access).await?;
    ui.db.renew_access(me.id, id, access).await?.map_err(bad)?;
    Ok(reply)
}

#[derive(Deserialize)]
struct ActivityParams {
    before: Option<i64>,
}

async fn activity(State(ui): App, Query(p): Query<ActivityParams>) -> Result<Response> {
    Ok(Json(ui.db.activity(p.before).await?).into_response())
}

#[derive(Deserialize)]
struct DomainBody {
    name: String,
    /// The Cloudflare account this domain is in.
    #[serde(default)]
    source: Option<String>,
}

#[derive(Deserialize)]
struct MoveBody {
    source: Option<String>,
}

#[derive(Deserialize)]
struct ReadersBody {
    users: Vec<i64>,
    /// New address and name. Empty if only the readers change.
    address: Option<String>,
    name: Option<String>,
}

async fn add_domain(State(ui): App, Extension(me): Extension<User>, Json(b): Json<DomainBody>) -> Result<StatusCode> {
    done(ui.db.put_domain(me.id, b.name.trim().to_lowercase(), b.source, true).await?)
}

async fn move_domain(State(ui): App, Extension(me): Extension<User>, Path(name): Path<String>, Json(b): Json<MoveBody>) -> Result<StatusCode> {
    done(ui.db.put_domain(me.id, name, b.source, false).await?)
}

async fn delete_domain(State(ui): App, Extension(me): Extension<User>, Path(name): Path<String>) -> Result<StatusCode> {
    done(ui.db.delete_domain(me.id, name).await?)
}

async fn add_address(State(ui): App, Extension(me): Extension<User>, Json(b): Json<AddressBody>) -> Result<StatusCode> {
    done(ui.db.add_address(me.id, b.address.trim().to_lowercase(), b.name.trim().to_owned(), b.users).await?)
}

async fn set_readers(State(ui): App, Extension(me): Extension<User>, Path(address): Path<String>, Json(b): Json<ReadersBody>) -> Result<StatusCode> {
    let next = b.address.map_or_else(|| address.clone(), |a| a.trim().to_lowercase());
    if let Some(name) = b.name {
        ui.db.edit_address(me.id, address, next.clone(), name.trim().to_owned()).await?.map_err(bad)?;
    }
    done(ui.db.set_readers(me.id, next, b.users).await?)
}

async fn delete_address(State(ui): App, Extension(me): Extension<User>, Path(address): Path<String>) -> Result<StatusCode> {
    done(ui.db.delete_address(me.id, address).await?)
}
