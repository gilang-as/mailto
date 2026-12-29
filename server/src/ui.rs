//! API dan web inbox. Berjalan di port terpisah yang tidak dibuka ke tunnel.

use std::sync::Arc;

use axum::{
    Json, Router,
    extract::{Path, Query, Request, State},
    http::{HeaderValue, StatusCode, Uri, header},
    middleware::{self, Next},
    response::{IntoResponse, Response},
    routing::{get, post},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use percent_encoding::{NON_ALPHANUMERIC, utf8_percent_encode};
use rust_embed::RustEmbed;
use serde::Deserialize;
use serde_json::json;
use subtle::ConstantTimeEq;

use crate::{config, db::{self, Db, Filter, Row}, mail, store::Store, tunnel::Statuses};

#[derive(RustEmbed)]
#[folder = "../web/dist"]
struct Assets;

pub struct Ui {
    pub db: Db,
    pub store: Store,
    pub config: config::Ui,
    pub sources: Vec<String>,
    pub tunnels: Statuses,
}

struct Error(StatusCode, String);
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
type Result<T> = std::result::Result<T, Error>;
type App = State<Arc<Ui>>;

pub fn router(state: Arc<Ui>) -> Router {
    Router::new()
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

/// Cek Host mencegah DNS rebinding dari situs lain; password opsional memakai Basic Auth.
async fn guard(State(ui): App, req: Request, next: Next) -> Response {
    let host = req.headers().get(header::HOST).and_then(|h| h.to_str().ok()).unwrap_or_default();
    if !host_allowed(host, &ui.config.allowed_hosts) {
        return (StatusCode::FORBIDDEN, "Host tidak diizinkan. Tambahkan ke ui.allowed_hosts.").into_response();
    }
    // Browser mengambil ikon dan manifest PWA tanpa login; isinya hanya logo dan nama aplikasi.
    let path = req.uri().path();
    let public = matches!(path, "/manifest.webmanifest" | "/favicon.ico") || path.starts_with("/icons/");
    if public {
        return next.run(req).await;
    }
    if let Some(password) = ui.config.password.as_deref().filter(|p| !p.is_empty()) {
        let ok = req
            .headers()
            .get(header::AUTHORIZATION)
            .and_then(|h| h.to_str().ok()?.strip_prefix("Basic "))
            .and_then(|b| String::from_utf8(BASE64_STANDARD.decode(b).ok()?).ok())
            .and_then(|c| c.split_once(':').map(|(_, p)| bool::from(p.as_bytes().ct_eq(password.as_bytes()))))
            .unwrap_or(false);
        if !ok {
            // Memperlambat tebak-tebakan password.
            tokio::time::sleep(std::time::Duration::from_millis(500)).await;
            return (StatusCode::UNAUTHORIZED, [(header::WWW_AUTHENTICATE, "Basic realm=\"mailto\"")]).into_response();
        }
    }
    let mut res = next.run(req).await;
    let h = res.headers_mut();
    h.insert(header::X_CONTENT_TYPE_OPTIONS, HeaderValue::from_static("nosniff"));
    h.insert(header::REFERRER_POLICY, HeaderValue::from_static("no-referrer"));
    // img-src longgar karena iframe email mewarisi aturan ini; iframe punya CSP sendiri yang lebih ketat.
    h.insert(
        header::CONTENT_SECURITY_POLICY,
        HeaderValue::from_static("default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; object-src 'none'; form-action 'none'; base-uri 'self'; frame-ancestors 'none'"),
    );
    res
}

async fn domains(State(ui): App) -> Result<Response> {
    Ok(Json(ui.db.domains().await?).into_response())
}

async fn status(State(ui): App) -> Result<Response> {
    let storage = ui.store.healthy().await;
    let tunnels = ui.tunnels.lock().unwrap().clone();
    let spam_unread = ui.db.spam_unread().await?;
    Ok(Json(json!({ "spam_unread": spam_unread, "storage": storage, "tunnels": tunnels, "sources": ui.sources })).into_response())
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

async fn list(State(ui): App, Query(p): Query<ListParams>) -> Result<Response> {
    let filter = Filter { domain: p.domain, query: p.q, unread: p.unread, spam: p.spam, before: p.before_at.zip(p.before_seq) };
    Ok(Json(ui.db.list(filter).await?).into_response())
}

async fn load(ui: &Ui, seq: i64) -> Result<(Row, Vec<u8>)> {
    let row = ui.db.get(seq).await?.ok_or_else(|| Error(StatusCode::NOT_FOUND, "Email tidak ditemukan".into()))?;
    let raw = ui.store.get(&row.s3_key).await.map_err(|e| {
        tracing::error!("{e:#}");
        Error(StatusCode::BAD_GATEWAY, "File email tidak bisa diambil dari penyimpanan S3".into())
    })?;
    Ok((row, raw))
}

async fn message(State(ui): App, Path(seq): Path<i64>) -> Result<Response> {
    let (row, raw) = load(&ui, seq).await?;
    let content = tokio::task::spawn_blocking(move || mail::content(&raw)).await?;
    Ok(Json(json!({ "message": row, "content": content })).into_response())
}

#[derive(Deserialize)]
struct ReadBody {
    read: bool,
}

async fn set_read(State(ui): App, Path(seq): Path<i64>, Json(b): Json<ReadBody>) -> Result<StatusCode> {
    Ok(if ui.db.set_read(seq, b.read).await? { StatusCode::NO_CONTENT } else { StatusCode::NOT_FOUND })
}

async fn find(ui: &Ui, seq: i64) -> Result<Row> {
    ui.db.get(seq).await?.ok_or_else(|| Error(StatusCode::NOT_FOUND, "Email tidak ditemukan".into()))
}

fn sender(row: &Row) -> &str {
    if row.from_addr.is_empty() { &row.mail_from } else { &row.from_addr }
}

async fn save_rule(ui: &Ui, value: String, action: &'static str) -> Result<()> {
    if !db::valid_rule(&value) {
        return Err(Error(StatusCode::BAD_REQUEST, "Alamat tidak valid".into()));
    }
    Ok(ui.db.set_rule(value, action).await?)
}

#[derive(Deserialize)]
struct SpamBody {
    spam: bool,
}

/// Memindahkan email sekaligus mengingat pengirimnya untuk email berikutnya.
async fn set_spam(State(ui): App, Path(seq): Path<i64>, Json(b): Json<SpamBody>) -> Result<StatusCode> {
    let row = find(&ui, seq).await?;
    let (folder, action) = if b.spam { ("spam", "spam") } else { ("inbox", "allow") };
    ui.db.move_to(seq, folder).await?;
    let value = format!("from:{}", sender(&row));
    if db::valid_rule(&value) {
        ui.db.set_rule(value, action).await?;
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

async fn block(State(ui): App, Path(seq): Path<i64>, Json(b): Json<BlockBody>) -> Result<StatusCode> {
    let row = find(&ui, seq).await?;
    let value = match b.scope {
        Scope::Sender => format!("from:{}", sender(&row)),
        Scope::Domain => format!("from:@{}", sender(&row).rsplit_once('@').map(|(_, d)| d).unwrap_or_default()),
        Scope::Recipient => format!("to:{}", row.rcpt_to),
    };
    save_rule(&ui, value, "block").await?;
    ui.db.move_to(seq, "spam").await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn rules(State(ui): App) -> Result<Response> {
    Ok(Json(ui.db.rules().await?).into_response())
}

#[derive(Deserialize)]
struct RuleBody {
    value: String,
}

async fn add_rule(State(ui): App, Json(b): Json<RuleBody>) -> Result<StatusCode> {
    save_rule(&ui, b.value, "block").await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_rule(State(ui): App, Json(b): Json<RuleBody>) -> Result<StatusCode> {
    save_rule(&ui, b.value, "none").await?;
    Ok(StatusCode::NO_CONTENT)
}

/// Selalu diunduh sebagai file biner, supaya lampiran HTML/SVG tidak pernah dijalankan browser.
fn download(name: &str, body: Vec<u8>) -> Response {
    let disposition = format!("attachment; filename*=UTF-8''{}", utf8_percent_encode(name, NON_ALPHANUMERIC));
    ([(header::CONTENT_TYPE, "application/octet-stream".to_owned()), (header::CONTENT_DISPOSITION, disposition)], body)
        .into_response()
}

async fn raw(State(ui): App, Path(seq): Path<i64>) -> Result<Response> {
    let (_, raw) = load(&ui, seq).await?;
    Ok(download(&format!("email-{seq}.eml"), raw))
}

async fn attachment(State(ui): App, Path((seq, index)): Path<(i64, usize)>) -> Result<Response> {
    let (_, raw) = load(&ui, seq).await?;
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
