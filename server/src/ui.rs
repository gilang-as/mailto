//! API dan web inbox, di port terpisah dari penerima email.

use std::{path::PathBuf, sync::Arc};

use axum::{
    Extension, Json, Router,
    extract::{Path, Query, Request, State},
    http::{HeaderValue, Method, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::json;

use crate::{account, auth::Limiter, config, connections::{self, Vault}, db::{self, Db, Filter, Row}, mail, store::Store, tunnel::Tunnels, users::{Role, User}};

#[derive(RustEmbed)]
#[folder = "../web/dist"]
struct Assets;

pub struct Ui {
    pub db: Db,
    pub store: Store,
    pub config: config::Ui,
    pub tunnels: Tunnels,
    pub vault: Vault,
    pub instance: String,
    pub limiter: Limiter,
    /// File berisi kode untuk wizard, dihapus setelah admin pertama dibuat.
    pub setup_code: PathBuf,
}

pub struct Error(pub StatusCode, pub String);
impl IntoResponse for Error {
    fn into_response(self) -> Response {
        (self.0, Json(json!({ "error": self.1 }))).into_response()
    }
}
impl<E: Into<anyhow::Error>> From<E> for Error {
    fn from(e: E) -> Self {
        let e = e.into();
        tracing::error!("{e:#}");
        Self(StatusCode::INTERNAL_SERVER_ERROR, "Terjadi kesalahan di server, lihat log".into())
    }
}
pub type Result<T> = std::result::Result<T, Error>;
pub type App = State<Arc<Ui>>;

pub fn router(state: Arc<Ui>) -> Router {
    let admin = account::admin().layer(middleware::from_fn(require_admin));
    let owner = account::owner().merge(connections::routes()).layer(middleware::from_fn(require_super));
    let private = Router::new()
        .route("/api/domains", get(domains))
        .route("/api/status", get(status))
        .route("/api/messages", get(list))
        .route("/api/messages/{seq}", get(message))
        .route("/api/messages/{seq}/read", post(set_read))
        .route("/api/messages/{seq}/spam", post(set_spam))
        .route("/api/messages/{seq}/block", post(block))
        .route("/api/rules", get(rules).post(add_rule))
        .route("/api/rules/remove", post(remove_rule))
        .route("/api/messages/{seq}/raw", get(raw))
        .route("/api/messages/{seq}/attachments/{index}", get(attachment))
        .merge(account::member())
        .merge(admin)
        .merge(owner)
        .layer(middleware::from_fn_with_state(state.clone(), require_user));
    Router::new()
        .merge(private)
        .merge(account::public())
        .fallback(asset)
        .layer(middleware::from_fn_with_state(state.clone(), guard))
        .with_state(state)
}

fn host_allowed(host: &str, allowed: &[String]) -> bool {
    let name = match host.strip_prefix('[') {
        Some(v6) => v6.split(']').next().unwrap_or_default(),
        None => host.split(':').next().unwrap_or_default(),
    };
    matches!(name, "localhost" | "127.0.0.1" | "::1") || allowed.iter().any(|a| a.eq_ignore_ascii_case(name))
}

async fn require_user(State(ui): App, mut req: Request, next: Next) -> Result<Response> {
    let user = account::current_user(&ui, req.headers())
        .await?
        .ok_or_else(|| Error(StatusCode::UNAUTHORIZED, "Silakan masuk dulu".into()))?;
    if user.must_change && req.uri().path() != "/api/password" {
        return Err(Error(StatusCode::FORBIDDEN, "Ganti password sementaramu dulu".into()));
    }
    req.extensions_mut().insert(user);
    Ok(next.run(req).await)
}

async fn require_admin(Extension(user): Extension<User>, req: Request, next: Next) -> Result<Response> {
    if user.role == Role::User {
        return Err(Error(StatusCode::FORBIDDEN, "Hanya untuk admin".into()));
    }
    Ok(next.run(req).await)
}

async fn require_super(Extension(user): Extension<User>, req: Request, next: Next) -> Result<Response> {
    if user.role != Role::Super {
        return Err(Error(StatusCode::FORBIDDEN, "Hanya untuk super admin".into()));
    }
    Ok(next.run(req).await)
}

/// Berlaku untuk semua halaman, termasuk sebelum login.
async fn guard(State(ui): App, req: Request, next: Next) -> Response {
    // Cek Host mencegah DNS rebinding dari situs lain.
    let host = req.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or_default();
    if !host_allowed(host, &ui.config.allowed_hosts) {
        return (StatusCode::FORBIDDEN, "Host tidak diizinkan. Tambahkan ke ui.allowed_hosts.").into_response();
    }
    // Subdomain lain dianggap satu situs oleh cookie SameSite, jadi asal permintaan diperiksa juga.
    let foreign = req.headers().get("sec-fetch-site").is_some_and(|v| v != "same-origin" && v != "none");
    if foreign && req.method() != Method::GET {
        return (StatusCode::FORBIDDEN, "Permintaan dari situs lain ditolak").into_response();
    }
    let api = req.uri().path().starts_with("/api/");
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    // img-src longgar karena iframe email mewarisi aturan ini; iframe punya CSP sendiri yang lebih ketat.
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; object-src 'none'; form-action 'none'; base-uri 'self'; frame-ancestors 'none'"),
    );
    if api {
        h.insert(header::CACHE_CONTROL, HeaderValue::from_static("no-store"));
    }
    res
}

async fn domains(State(ui): App, Extension(user): Extension<User>) -> Result<Response> {
    Ok(Json(ui.db.domains(user.id).await?).into_response())
}

async fn status(State(ui): App, Extension(user): Extension<User>) -> Result<Response> {
    let spam_unread = ui.db.spam_unread(user.id).await?;
    if user.role != Role::Super {
        return Ok(Json(json!({ "spam_unread": spam_unread })).into_response());
    }
    let (storage, tunnels, sources) = tokio::join!(ui.store.healthy(), ui.db.tunnels(&ui.vault), ui.db.sources());
    let tunnels: Vec<_> = tunnels?
        .into_iter()
        .map(|t| json!({ "id": t.id, "name": t.name, "hostname": t.hostname, "readable": t.token.is_some(), "status": ui.tunnels.status(t.id) }))
        .collect();
    Ok(Json(json!({ "spam_unread": spam_unread, "storage": storage, "tunnels": tunnels, "sources": sources? })).into_response())
}

#[derive(Deserialize)]
struct ListParams {
    domain: Option<String>,
    q: Option<String>,
    #[serde(default)]
    unread: bool,
    #[serde(default)]
    spam: bool,
    before_at: Option<String>,
    before_seq: Option<i64>,
}

async fn list(State(ui): App, Extension(user): Extension<User>, Query(p): Query<ListParams>) -> Result<Response> {
    let filter = Filter { user: user.id, domain: p.domain, query: p.q, unread: p.unread, spam: p.spam, before: p.before_at.zip(p.before_seq) };
    Ok(Json(ui.db.list(filter).await?).into_response())
}

async fn load(ui: &Ui, user: i64, seq: i64) -> Result<(Row, Vec<u8>)> {
    let row = ui.db.get(user, seq).await?.ok_or_else(|| Error(StatusCode::NOT_FOUND, "Email tidak ditemukan".into()))?;
    let raw = ui.store.get(&row.s3_key).await.map_err(|e| {
        tracing::error!("{e:#}");
        Error(StatusCode::BAD_GATEWAY, "File email tidak bisa diambil dari penyimpanan S3".into())
    })?;
    Ok((row, raw))
}

async fn message(State(ui): App, Extension(user): Extension<User>, Path(seq): Path<i64>) -> Result<Response> {
    let (row, raw) = load(&ui, user.id, seq).await?;
    let content = tokio::task::spawn_blocking(move || mail::content(&raw)).await?;
    Ok(Json(json!({ "message": row, "content": content })).into_response())
}

#[derive(Deserialize)]
struct ReadBody {
    read: bool,
}

async fn set_read(State(ui): App, Extension(user): Extension<User>, Path(seq): Path<i64>, Json(b): Json<ReadBody>) -> Result<StatusCode> {
    find(&ui, user.id, seq).await?;
    ui.db.set_read(user.id, seq, b.read).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn find(ui: &Ui, user: i64, seq: i64) -> Result<Row> {
    ui.db.get(user, seq).await?.ok_or_else(|| Error(StatusCode::NOT_FOUND, "Email tidak ditemukan".into()))
}

fn sender(row: &Row) -> &str {
    if row.from_addr.is_empty() { &row.mail_from } else { &row.from_addr }
}

/// Blokir dari super admin berlaku untuk semua dan ditolak di Cloudflare; dari yang lain hanya memindahkan ke Spam miliknya.
async fn save_block(ui: &Ui, user: &User, value: String) -> Result<()> {
    if !db::valid_rule(&value) {
        return Err(Error(StatusCode::BAD_REQUEST, "Alamat tidak valid".into()));
    }
    if user.role == Role::Super {
        ui.db.set_rule(value.clone(), "block").await?;
        ui.db.note(user.login.clone(), "rule.add", value).await?;
    } else {
        ui.db.set_user_rule(user.id, value, Some("spam")).await?;
    }
    Ok(())
}

#[derive(Deserialize)]
struct SpamBody {
    spam: bool,
}

/// Memindahkan email sekaligus mengingat pengirimnya untuk email berikutnya.
async fn set_spam(State(ui): App, Extension(user): Extension<User>, Path(seq): Path<i64>, Json(b): Json<SpamBody>) -> Result<StatusCode> {
    let row = find(&ui, user.id, seq).await?;
    let (folder, action) = if b.spam { ("spam", "spam") } else { ("inbox", "allow") };
    ui.db.move_to(seq, folder).await?;
    let value = format!("from:{}", sender(&row));
    if db::valid_rule(&value) {
        ui.db.set_user_rule(user.id, value, Some(action)).await?;
    }
    Ok(StatusCode::NO_CONTENT)
}

#[derive(Deserialize)]
#[serde(rename_all = "snake_case")]
enum Scope {
    Sender,
    Domain,
    Recipient,
}

#[derive(Deserialize)]
struct BlockBody {
    scope: Scope,
}

async fn block(State(ui): App, Extension(user): Extension<User>, Path(seq): Path<i64>, Json(b): Json<BlockBody>) -> Result<StatusCode> {
    let row = find(&ui, user.id, seq).await?;
    let value = match b.scope {
        Scope::Sender => format!("from:{}", sender(&row)),
        Scope::Domain => format!("from:@{}", sender(&row).rsplit_once('@').map(|(_, d)| d).unwrap_or_default()),
        Scope::Recipient if user.role != Role::Super => return Err(Error(StatusCode::FORBIDDEN, "Hanya super admin yang bisa menutup alamat".into())),
        Scope::Recipient => format!("to:{}", row.address),
    };
    save_block(&ui, &user, value).await?;
    ui.db.move_to(seq, "spam").await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn rules(State(ui): App, Extension(user): Extension<User>) -> Result<Response> {
    Ok(Json(ui.db.rules(user.id, user.role == Role::Super).await?).into_response())
}

#[derive(Deserialize)]
struct RuleBody {
    value: String,
}

#[derive(Deserialize)]
struct RemoveBody {
    value: String,
    global: bool,
}

async fn add_rule(State(ui): App, Extension(user): Extension<User>, Json(b): Json<RuleBody>) -> Result<StatusCode> {
    save_block(&ui, &user, b.value).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_rule(State(ui): App, Extension(user): Extension<User>, Json(b): Json<RemoveBody>) -> Result<StatusCode> {
    if !b.global {
        ui.db.set_user_rule(user.id, b.value, None).await?;
    } else if user.role == Role::Super && db::valid_rule(&b.value) {
        ui.db.set_rule(b.value.clone(), "none").await?;
        ui.db.note(user.login, "rule.delete", b.value).await?;
    } else {
        return Err(Error(StatusCode::FORBIDDEN, "Hanya super admin yang bisa menghapus aturan ini".into()));
    }
    Ok(StatusCode::NO_CONTENT)
}

/// Selalu diunduh sebagai file biner, supaya lampiran HTML/SVG tidak pernah dijalankan browser.
fn download(name: &str, body: Vec<u8>) -> Response {
    let disposition = format!("attachment; filename*=UTF-8''{}", utf8_percent_encode(name, NON_ALPHANUMERIC));
    ([(header::CONTENT_TYPE, "application/octet-stream".to_owned()), (header::CONTENT_DISPOSITION, disposition)], body)
        .into_response()
}

async fn raw(State(ui): App, Extension(user): Extension<User>, Path(seq): Path<i64>) -> Result<Response> {
    let (_, raw) = load(&ui, user.id, seq).await?;
    Ok(download(&format!("email-{seq}.eml"), raw))
}

async fn attachment(State(ui): App, Extension(user): Extension<User>, Path((seq, index)): Path<(i64, usize)>) -> Result<Response> {
    let (_, raw) = load(&ui, user.id, seq).await?;
    let (name, body) = tokio::task::spawn_blocking(move || mail::attachment(&raw, index))
        .await?
        .ok_or_else(|| Error(StatusCode::NOT_FOUND, "Lampiran tidak ditemukan".into()))?;
    Ok(download(&name, body))
}

async fn asset(uri: Uri) -> Response {
    let path = uri.path().trim_start_matches('/');
    let path = if path.is_empty() { "index.html" } else { path };
    match Assets::get(path) {
        Some(file) => {
            let mime = mime_guess::from_path(path).first_or_octet_stream();
            ([(header::CONTENT_TYPE, mime.as_ref().to_owned())], file.data).into_response()
        }
        None => StatusCode::NOT_FOUND.into_response(),
    }
}

#[cfg(test)]
mod tests {
    use super::host_allowed;

    #[test]
    fn checks_host() {
        for ok in ["localhost:8788", "127.0.0.1:8788", "[::1]:8788", "mail.lan"] {
            assert!(host_allowed(ok, &["mail.lan".into()]), "{ok}");
        }
        for bad in ["", "jahat.com:8788", "localhost.jahat.com"] {
            assert!(!host_allowed(bad, &[]), "{bad}");
        }
    }
}
