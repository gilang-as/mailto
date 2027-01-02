//! The endpoints open to the tunnel.

use std::{sync::Arc, time::Duration};

use anyhow::Result;
use axum::{
    Json, Router,
    body::{Body, Bytes, to_bytes},
    extract::State,
    http::{HeaderMap, StatusCode},
    routing::{get, post},
};
use percent_encoding::percent_decode_str;
use serde::Deserialize;
use serde_json::{Value, json};
use tokio::{sync::Semaphore, time::timeout};

use crate::{connections::INSTANCE_HEADER, db::{Db, NewMessage}, mail, spam, store::Store};

/// Cloudflare's limit for incoming mail is 25 MiB, plus a little room.
const MAX_BODY: usize = 30 * 1024 * 1024;
/// Limits memory: this many emails at most are processed at the same time.
const MAX_CONCURRENT: usize = 6;
const BODY_TIMEOUT: Duration = Duration::from_secs(45);

pub struct Ingest {
    pub db: Db,
    pub store: Store,
    /// Returned in /health, so the tunnel test knows it reached the right server.
    pub instance: String,
    pub slots: Semaphore,
}

impl Ingest {
    pub fn new(db: Db, store: Store, instance: String) -> Self {
        Self { db, store, instance, slots: Semaphore::new(MAX_CONCURRENT) }
    }
}

#[derive(Deserialize)]
struct Meta {
    id: String,
    from: String,
    to: String,
    received_at: String,
    size: u64,
    /// The version of the block list the Worker has.
    rules_version: Option<i64>,
}

type Reply = (StatusCode, Json<Value>);

fn fail(status: StatusCode, error: &str) -> Reply {
    (status, Json(json!({ "ok": false, "error": error })))
}

pub fn router(state: Arc<Ingest>) -> Router {
    Router::new()
        .route("/ingest", post(receive))
        .route("/check", post(check))
        .route("/health", get(health))
        .with_state(state)
}

async fn health(State(state): State<Arc<Ingest>>) -> impl axum::response::IntoResponse {
    ([(INSTANCE_HEADER, state.instance.clone())], Json(json!({ "ok": true })))
}

/// ID of the sending account. If the database fails the answer is 503, so the Worker tries again.
async fn authenticate(db: &Db, headers: &HeaderMap) -> std::result::Result<String, Reply> {
    let token = headers.get("authorization").and_then(|h| h.to_str().ok()).and_then(|h| h.strip_prefix("Bearer "));
    let source = match token {
        Some(t) => db.source_by_secret(t).await.map_err(|e| {
            tracing::error!("could not check the secret: {e:#}");
            fail(StatusCode::SERVICE_UNAVAILABLE, "local database failed")
        })?,
        None => None,
    };
    source.ok_or_else(|| fail(StatusCode::UNAUTHORIZED, "wrong secret"))
}

fn parse_meta(headers: &HeaderMap) -> Option<Meta> {
    let raw = headers.get("x-mail-meta")?.to_str().ok()?;
    let meta: Meta = serde_json::from_str(&percent_decode_str(raw).decode_utf8().ok()?).ok()?;
    // id and date become part of the S3 key, so their form is checked strictly.
    let id_ok = meta.id.len() == 36 && meta.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
    let d = meta.received_at.as_bytes();
    let date_ok = d.len() >= 10
        && d[..10].iter().enumerate().all(|(i, b)| if i == 4 || i == 7 { *b == b'-' } else { b.is_ascii_digit() });
    (id_ok && date_ok).then_some(meta)
}

#[derive(Deserialize)]
struct Check {
    /// Empty for the sign of life the Worker sends every minute. `authenticate` has recorded it by then.
    to: Option<String>,
}

/// The Worker asks this before accepting mail, so unregistered addresses are rejected on the spot.
async fn check(State(state): State<Arc<Ingest>>, headers: HeaderMap, body: Body) -> Reply {
    let source = match authenticate(&state.db, &headers).await {
        Ok(s) => s,
        Err(reply) => return reply,
    };
    let Some(b) = to_bytes(body, 4096).await.ok().and_then(|b| serde_json::from_slice::<Check>(&b).ok()) else {
        return fail(StatusCode::BAD_REQUEST, "invalid request");
    };
    let Some(to) = b.to else { return (StatusCode::OK, Json(json!({ "ok": true }))) };
    link(&state.db, &source, &to).await;
    match state.db.accepts(to.clone()).await {
        Ok(known) => {
            if !known {
                state.db.count_rejected(&to).await;
            }
            (StatusCode::OK, Json(json!({ "ok": true, "known": known })))
        }
        Err(e) => {
            tracing::error!("could not check the address: {e:#}");
            fail(StatusCode::SERVICE_UNAVAILABLE, "local database failed")
        }
    }
}

/// Only information for Settings, so its failure must not hold up mail.
async fn link(db: &Db, source: &str, rcpt: &str) {
    if let Err(e) = db.link_domain(source, rcpt).await {
        tracing::warn!("could not record the domain's account: {e:#}");
    }
}

async fn receive(State(state): State<Arc<Ingest>>, headers: HeaderMap, body: Body) -> Reply {
    // The secret and size are checked before a single byte of the email is read into memory.
    let source = match authenticate(&state.db, &headers).await {
        Ok(s) => s,
        Err(reply) => return reply,
    };
    let Some(meta) = parse_meta(&headers) else {
        return fail(StatusCode::BAD_REQUEST, "invalid x-mail-meta");
    };
    if meta.size > MAX_BODY as u64 {
        return fail(StatusCode::PAYLOAD_TOO_LARGE, "the email is too large");
    }
    let Ok(_slot) = state.slots.acquire().await else {
        return fail(StatusCode::SERVICE_UNAVAILABLE, "the server is stopping");
    };
    let Ok(Ok(body)) = timeout(BODY_TIMEOUT, to_bytes(body, meta.size as usize)).await else {
        return fail(StatusCode::BAD_REQUEST, "the email is incomplete or larger than its size");
    };
    if body.len() as u64 != meta.size {
        return fail(StatusCode::BAD_REQUEST, "size does not match");
    }
    link(&state.db, &source, &meta.to).await;
    let (id, size, rules_version) = (meta.id.clone(), meta.size, meta.rules_version);
    match save(&state, &source, meta, body).await {
        // ACK: from this point on the Worker may delete its copy.
        Ok(true) => {
            let mut ack = json!({ "ok": true, "id": id, "size": size });
            if let Some(since) = rules_version
                && let Ok(Some(changes)) = state.db.rule_changes(since).await
            {
                ack["rules"] = json!(changes);
            }
            (StatusCode::OK, Json(ack))
        }
        Ok(false) => fail(StatusCode::CONFLICT, "this id is already used by another email"),
        Err(e) => {
            tracing::error!(source, id, "could not store: {e:#}");
            fail(StatusCode::SERVICE_UNAVAILABLE, "local storage failed")
        }
    }
}

/// `false` if the id already exists with a different size.
async fn save(state: &Ingest, source: &str, meta: Meta, body: Bytes) -> Result<bool> {
    if let Some(size) = state.db.stored_size(source.to_owned(), meta.id.clone()).await? {
        return Ok(size == meta.size);
    }
    // Accepted by the Worker while the server was down: too late to reject, so it is discarded without being stored.
    if !state.db.accepts(meta.to.clone()).await? {
        state.db.count_rejected(&meta.to).await;
        tracing::info!(source, id = meta.id, "discarded, recipient address is not registered");
        return Ok(true);
    }
    let key = format!("mail/{}/{}/{}/{}.eml", source, &meta.received_at[..4], &meta.received_at[5..7], meta.id);
    state.store.put(&key, body.to_vec()).await?;
    // Email that fails to parse is still stored, only its summary is empty.
    let (summary, report) =
        tokio::task::spawn_blocking(move || (mail::summarize(&body), spam::check(&body))).await.unwrap_or_default();
    tracing::info!(source, id = meta.id, size = meta.size, "email received");
    state
        .db
        .insert(NewMessage {
            id: meta.id,
            source: source.to_owned(),
            s3_key: key,
            mail_from: meta.from,
            rcpt_to: meta.to,
            size: meta.size,
            received_at: meta.received_at,
            summary,
            report,
        })
        .await?;
    Ok(true)
}
