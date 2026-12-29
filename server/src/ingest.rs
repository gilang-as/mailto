//! Endpoint yang dibuka ke tunnel.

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
use subtle::ConstantTimeEq;
use tokio::{sync::Semaphore, time::timeout};

use crate::{config::Source, db::{Db, NewMessage}, mail, spam, store::Store};

/// Batas email masuk Cloudflare 25 MiB, ditambah sedikit ruang.
const MAX_BODY: usize = 30 * 1024 * 1024;
/// Membatasi memori: paling banyak sekian email diproses bersamaan.
const MAX_CONCURRENT: usize = 6;
const BODY_TIMEOUT: Duration = Duration::from_secs(45);

pub struct Ingest {
    pub db: Db,
    pub store: Store,
    pub sources: Vec<Source>,
    pub slots: Semaphore,
}

impl Ingest {
    pub fn new(db: Db, store: Store, sources: Vec<Source>) -> Self {
        Self { db, store, sources, slots: Semaphore::new(MAX_CONCURRENT) }
    }
}

#[derive(Deserialize)]
struct Meta {
    id: String,
    from: String,
    to: String,
    received_at: String,
    size: u64,
    /// Versi daftar blokir yang dimiliki Worker.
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
        .route("/health", get(|| async { Json(json!({ "ok": true })) }))
        .with_state(state)
}

fn authenticate<'a>(sources: &'a [Source], headers: &HeaderMap) -> Option<&'a Source> {
    let token = headers.get("authorization")?.to_str().ok()?.strip_prefix("Bearer ")?;
    sources.iter().find(|s| bool::from(s.secret.as_bytes().ct_eq(token.as_bytes())))
}

fn parse_meta(headers: &HeaderMap) -> Option<Meta> {
    let raw = headers.get("x-mail-meta")?.to_str().ok()?;
    let meta: Meta = serde_json::from_str(&percent_decode_str(raw).decode_utf8().ok()?).ok()?;
    // id dan tanggal menjadi bagian dari key S3, jadi bentuknya diperiksa ketat.
    let id_ok = meta.id.len() == 36 && meta.id.bytes().all(|b| b.is_ascii_hexdigit() || b == b'-');
    let d = meta.received_at.as_bytes();
    let date_ok = d.len() >= 10
        && d[..10].iter().enumerate().all(|(i, b)| if i == 4 || i == 7 { *b == b'-' } else { b.is_ascii_digit() });
    (id_ok && date_ok).then_some(meta)
}

#[derive(Deserialize)]
struct Check {
    to: String,
}

/// Ditanya Worker sebelum menerima email, supaya alamat yang tidak terdaftar ditolak saat itu juga.
async fn check(State(state): State<Arc<Ingest>>, headers: HeaderMap, body: Body) -> Reply {
    if authenticate(&state.sources, &headers).is_none() {
        return fail(StatusCode::UNAUTHORIZED, "secret salah");
    }
    let Some(b) = to_bytes(body, 4096).await.ok().and_then(|b| serde_json::from_slice::<Check>(&b).ok()) else {
        return fail(StatusCode::BAD_REQUEST, "permintaan tidak valid");
    };
    match state.db.accepts(b.to).await {
        Ok(known) => (StatusCode::OK, Json(json!({ "ok": true, "known": known }))),
        Err(e) => {
            tracing::error!("gagal memeriksa alamat: {e:#}");
            fail(StatusCode::SERVICE_UNAVAILABLE, "database lokal gagal")
        }
    }
}

async fn receive(State(state): State<Arc<Ingest>>, headers: HeaderMap, body: Body) -> Reply {
    // Secret dan ukuran diperiksa sebelum satu byte pun isi email dibaca ke memori.
    let Some(source) = authenticate(&state.sources, &headers) else {
        return fail(StatusCode::UNAUTHORIZED, "secret salah");
    };
    let Some(meta) = parse_meta(&headers) else {
        return fail(StatusCode::BAD_REQUEST, "x-mail-meta tidak valid");
    };
    if meta.size > MAX_BODY as u64 {
        return fail(StatusCode::PAYLOAD_TOO_LARGE, "email terlalu besar");
    }
    let Ok(_slot) = state.slots.acquire().await else {
        return fail(StatusCode::SERVICE_UNAVAILABLE, "server berhenti");
    };
    let Ok(Ok(body)) = timeout(BODY_TIMEOUT, to_bytes(body, meta.size as usize)).await else {
        return fail(StatusCode::BAD_REQUEST, "isi email tidak lengkap atau melebihi ukuran");
    };
    if body.len() as u64 != meta.size {
        return fail(StatusCode::BAD_REQUEST, "ukuran tidak cocok");
    }
    let (id, size, rules_version) = (meta.id.clone(), meta.size, meta.rules_version);
    match save(&state, source, meta, body).await {
        // ACK: mulai titik ini Worker boleh menghapus salinannya.
        Ok(true) => {
            let mut ack = json!({ "ok": true, "id": id, "size": size });
            if let Some(since) = rules_version
                && let Ok(Some(changes)) = state.db.rule_changes(since).await
            {
                ack["rules"] = json!(changes);
            }
            (StatusCode::OK, Json(ack))
        }
        Ok(false) => fail(StatusCode::CONFLICT, "id sudah dipakai email lain"),
        Err(e) => {
            tracing::error!(source = source.id, id, "gagal menyimpan: {e:#}");
            fail(StatusCode::SERVICE_UNAVAILABLE, "penyimpanan lokal gagal")
        }
    }
}

/// `false` kalau id sudah ada dengan ukuran berbeda.
async fn save(state: &Ingest, source: &Source, meta: Meta, body: Bytes) -> Result<bool> {
    if let Some(size) = state.db.stored_size(source.id.clone(), meta.id.clone()).await? {
        return Ok(size == meta.size);
    }
    // Diterima Worker selagi server mati: sudah terlambat untuk ditolak, jadi dibuang tanpa disimpan.
    if !state.db.accepts(meta.to.clone()).await? {
        tracing::info!(source = source.id, id = meta.id, "dibuang, alamat tujuan tidak terdaftar");
        return Ok(true);
    }
    let key = format!("mail/{}/{}/{}/{}.eml", source.id, &meta.received_at[..4], &meta.received_at[5..7], meta.id);
    state.store.put(&key, body.to_vec()).await?;
    // Email yang gagal diparse tetap disimpan, hanya ringkasannya kosong.
    let (summary, report) =
        tokio::task::spawn_blocking(move || (mail::summarize(&body), spam::check(&body))).await.unwrap_or_default();
    tracing::info!(source = source.id, id = meta.id, size = meta.size, "email diterima");
    state
        .db
        .insert(NewMessage {
            id: meta.id,
            source: source.id.clone(),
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
