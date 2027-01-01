//! Tunnels and Cloudflare accounts (sources), managed by the super admin in Settings.

use std::{sync::Arc, time::Duration};

use anyhow::{Result, anyhow};
use axum::{
    Extension, Json, Router,
    extract::{Path, Query, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use base64::{Engine, prelude::BASE64_STANDARD};
use chacha20poly1305::{
    ChaCha20Poly1305, Nonce,
    aead::{Aead, Generate, KeyInit},
};
use crate::sql::{self, OptionalExtension, Transaction, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use sha2::{Digest, Sha256};

use crate::{account, 
    auth,
    config::{self, Config},
    db::Db,
    ui::{self, App, Error, Ui},
    users::{self, Checked, DENIED, Role, User, actor, log, now, valid_domain},
};

pub const SCHEMA_4: &str = "
    BEGIN;
    -- the token is encrypted, see Vault
    CREATE TABLE tunnels (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, hostname TEXT NOT NULL DEFAULT '', token BLOB NOT NULL);
    -- secret is only a hash. next_secret replaces secret the first time it is used.
    CREATE TABLE sources (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL UNIQUE,
      secret TEXT NOT NULL UNIQUE,
      next_secret TEXT UNIQUE,
      last_seen INTEGER
    );
    CREATE TABLE settings (name TEXT PRIMARY KEY, value TEXT NOT NULL);
    PRAGMA user_version = 4;
    COMMIT;";

/// A domain lives in one Cloudflare account, and an account uses one tunnel.
pub const SCHEMA_5: &str = "
    BEGIN;
    ALTER TABLE domains ADD COLUMN source TEXT REFERENCES sources ON DELETE SET NULL;
    ALTER TABLE sources ADD COLUMN tunnel INTEGER REFERENCES tunnels ON DELETE SET NULL;
    PRAGMA user_version = 5;
    COMMIT;";

/// Encrypts tunnel tokens. The key is derived from the S3 keys in config.toml, so a copy of the data/ folder alone
/// is not enough to read them.
#[derive(Clone)]
pub struct Vault(ChaCha20Poly1305);

impl Vault {
    pub fn new(s3_secret: &str) -> Self {
        let key = Sha256::new().chain_update(b"mailto token tunnel v1\0").chain_update(s3_secret).finalize();
        Self(ChaCha20Poly1305::new_from_slice(&key).expect("32-byte key"))
    }

    pub fn seal(&self, text: &str) -> Result<Vec<u8>> {
        let nonce = Nonce::generate();
        let mut out = nonce.to_vec();
        out.extend(self.0.encrypt(&nonce, text.as_bytes()).map_err(|_| anyhow!("encryption failed"))?);
        Ok(out)
    }

    /// `None` if the S3 keys were replaced or the data is damaged.
    pub fn open(&self, data: &[u8]) -> Option<String> {
        let (nonce, text) = data.split_at_checked(12)?;
        String::from_utf8(self.0.decrypt(&Nonce::try_from(nonce).ok()?, text).ok()?).ok()
    }
}

#[derive(Deserialize)]
struct Token {
    #[serde(rename = "a")]
    _account: String,
    #[serde(rename = "t")]
    _tunnel: String,
    #[serde(rename = "s")]
    _secret: String,
}

/// Accepts the token alone or the whole install command copied from Cloudflare.
fn find_token(text: &str) -> Option<&str> {
    text.split_whitespace()
        .map(|w| w.trim_matches(['"', '\'', '`']))
        .map(|w| w.strip_prefix("--token=").unwrap_or(w))
        .find(|w| BASE64_STANDARD.decode(w).is_ok_and(|b| serde_json::from_slice::<Token>(&b).is_ok()))
}

pub struct Tunnel {
    pub id: i64,
    pub name: String,
    pub hostname: String,
    /// `None` if it cannot be decrypted.
    pub token: Option<String>,
    /// Off when it was stopped on purpose.
    pub enabled: bool,
}

#[derive(Clone, Serialize)]
pub struct Source {
    pub id: String,
    pub name: String,
    /// When the Worker of this account last contacted the server.
    pub last_seen: Option<i64>,
    /// A new secret exists, but the Worker does not use it yet.
    pub renewing: bool,
    /// The tunnel this account uses. Empty means the first tunnel.
    pub tunnel: Option<i64>,
}

#[derive(Serialize)]
pub struct Day {
    pub day: String,
    pub mails: i64,
    pub spam: i64,
}

#[derive(Serialize)]
pub struct DomainInfo {
    pub name: String,
    /// The Cloudflare account this domain is in.
    pub source: Option<String>,
    pub mails: i64,
    pub last_mail: Option<String>,
}

#[derive(Serialize)]
pub struct Overview {
    pub mails: i64,
    pub bytes: i64,
    pub last_mail: Option<String>,
    /// Only the days that have mail.
    pub days: Vec<Day>,
    pub domains: Vec<DomainInfo>,
    pub users: i64,
    /// People who have never signed in.
    pub waiting: i64,
    pub server: Server,
}

#[derive(Serialize)]
pub struct Server {
    pub version: &'static str,
    /// Seconds since 1970 when this server was started.
    pub started: i64,
    pub database: &'static str,
    pub database_bytes: i64,
}

fn valid_name(name: &str) -> bool {
    !name.is_empty() && name.chars().count() <= 50 && !name.chars().any(char::is_control)
}

const BAD_NAME: &str = "The name must have 1 to 50 characters";
const BAD_HOST: &str = "This tunnel address is not valid. Example: mail-in.example.com";
const BAD_TOKEN: &str = "Token not recognized. Copy the command from the tunnel page in Cloudflare, then paste all of it here.";

pub fn valid_host(host: &str) -> bool {
    host.is_empty() || (valid_domain(host) && !host.rsplit('.').next().is_some_and(|t| t.bytes().all(|b| b.is_ascii_digit())))
}

pub fn owner(tx: &Transaction, by: i64) -> sql::Result<Checked<User>> {
    let user = actor(tx, by)?;
    Ok(if user.role == Role::Super { Ok(user) } else { Err(DENIED) })
}

fn taken(tx: &Transaction, table: &str, name: &str, id: impl sql::ToValue) -> sql::Result<bool> {
    tx.query_row(&format!("SELECT EXISTS (SELECT 1 FROM {table} WHERE name = ?1 AND id IS DISTINCT FROM ?2)"), params![name, id], |r| r.get(0))
}

fn tunnel_exists(tx: &Transaction, id: Option<i64>) -> sql::Result<bool> {
    Ok(id.is_none() || tx.query_row("SELECT EXISTS (SELECT 1 FROM tunnels WHERE id = ?)", [id], |r| r.get(0))?)
}

impl Db {
    /// Moves [[tunnels]] and [[sources]] out of config.toml, once only. After that the database is used, so
    /// anything deleted in Settings does not come back.
    pub async fn import_config(&self, vault: &Vault, config: &Config) -> Result<bool> {
        let tunnels = config.tunnels.iter().map(|t| Ok((t.name.clone(), vault.seal(&t.token)?))).collect::<Result<Vec<_>>>()?;
        let sources: Vec<_> = config.sources.iter().map(|s| (s.id.clone(), auth::digest(&s.secret))).collect();
        self.write(move |tx| {
            if tx.execute("INSERT INTO settings (name, value) VALUES ('config_imported', ?) ON CONFLICT DO NOTHING", [now().to_string()])? == 0 {
                return Ok(Ok(false));
            }
            for (name, token) in &tunnels {
                tx.execute("INSERT INTO tunnels (name, token) VALUES (?, ?)", params![name, token])?;
            }
            for (id, secret) in &sources {
                let seconds = if tx.is_postgres() { "extract(epoch FROM CAST(max(received_at) AS timestamptz))" } else { "strftime('%s', max(received_at))" };
                tx.execute(
                    &format!("INSERT INTO sources (id, name, secret, last_seen) VALUES (?1, ?1, ?2, (SELECT CAST({seconds} AS BIGINT) FROM messages WHERE source = ?1))"),
                    params![id, secret],
                )?;
            }
            Ok(Ok(!tunnels.is_empty() || !sources.is_empty()))
        })
        .await?
        .map_err(anyhow::Error::msg)
    }

    pub async fn tunnels(&self, vault: &Vault) -> Result<Vec<Tunnel>> {
        let vault = vault.clone();
        self.call(move |c| {
            c.prepare("SELECT id, name, hostname, token, enabled FROM tunnels ORDER BY id")?
                .query_map((), |r| {
                    Ok(Tunnel { id: r.get(0)?, name: r.get(1)?, hostname: r.get(2)?, token: vault.open(&r.get::<Vec<u8>>(3)?), enabled: r.get(4)? })
                })?
                .collect()
        })
        .await
    }

    /// An empty `id` means a new tunnel; an empty `token` means it is not replaced.
    async fn save_tunnel(&self, by: i64, id: Option<i64>, name: String, hostname: String, token: Option<Vec<u8>>) -> Result<Checked<i64>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            if !valid_name(&name) {
                return Ok(Err(BAD_NAME));
            }
            if !valid_host(&hostname) {
                return Ok(Err(BAD_HOST));
            }
            if taken(tx, "tunnels", &name, &id)? {
                return Ok(Err("This tunnel name is already in use"));
            }
            let Some(id) = id else {
                let Some(token) = token else { return Ok(Err(BAD_TOKEN)) };
                tx.execute("INSERT INTO tunnels (name, hostname, token) VALUES (?, ?, ?)", params![name, hostname, token])?;
                let id = tx.last_id()?;
                log(tx, &by.login, "tunnel.add", &name, "")?;
                return Ok(Ok(id));
            };
            if tx.execute("UPDATE tunnels SET name = ?, hostname = ?, enabled = CASE WHEN ? = 1 THEN 1 ELSE enabled END, token = coalesce(?, token) WHERE id = ?", params![name, hostname, token.is_some(), token, id])? == 0 {
                return Ok(Err("Tunnel not found"));
            }
            log(tx, &by.login, "tunnel.edit", &name, if token.is_some() { "token replaced" } else { "" })?;
            Ok(Ok(id))
        })
        .await
    }

    /// `action`: tunnel.start, tunnel.restart or tunnel.stop.
    async fn enable_tunnel(&self, by: i64, id: i64, action: &'static str) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            let name: Option<String> = tx
                .query_row("UPDATE tunnels SET enabled = ? WHERE id = ? RETURNING name", params![action != "tunnel.stop", id], |r| r.get(0))
                .optional()?;
            let Some(name) = name else { return Ok(Err("Tunnel not found")) };
            log(tx, &by.login, action, &name, "")?;
            Ok(Ok(()))
        })
        .await
    }

    async fn delete_tunnel(&self, by: i64, id: i64) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            let name: Option<String> = tx.query_row("DELETE FROM tunnels WHERE id = ? RETURNING name", [id], |r| r.get(0)).optional()?;
            if let Some(name) = name {
                log(tx, &by.login, "tunnel.delete", &name, "")?;
            }
            Ok(Ok(()))
        })
        .await
    }

    pub async fn sources(&self) -> Result<Vec<Source>> {
        self.call(|c| {
            c.prepare("SELECT id, name, last_seen, next_secret IS NOT NULL, tunnel FROM sources ORDER BY rowid")?
                .query_map((), |r| Ok(Source { id: r.get(0)?, name: r.get(1)?, last_seen: r.get(2)?, renewing: r.get(3)?, tunnel: r.get(4)? }))?
                .collect()
        })
        .await
    }

    /// Recognizes an account by its secret. The old secret works until the new one is used, so mail is not held up
    /// while TARGETS in Cloudflare has not been replaced yet.
    pub async fn source_by_secret(&self, secret: &str) -> Result<Option<String>> {
        let hash = auth::digest(secret);
        self.call(move |c| {
            let found: Option<(String, bool, Option<i64>)> = c
                .query_row(
                    "SELECT id, secret <> ?1, last_seen FROM sources WHERE secret = ?1 OR next_secret = ?1",
                    [&hash],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .optional()?;
            let Some((id, renewed, seen)) = found else { return Ok(None) };
            if renewed {
                c.execute("UPDATE sources SET secret = next_secret, next_secret = NULL, last_seen = ? WHERE id = ?", params![now(), id])?;
            } else if seen.is_none_or(|t| now() - t >= 60) {
                c.execute("UPDATE sources SET last_seen = ? WHERE id = ?", params![now(), id])?;
            }
            Ok(Some(id))
        })
        .await
    }

    /// The mail that really arrives decides the account of a domain, so old domains connect by themselves and those that
    /// change accounts follow along.
    pub async fn link_domain(&self, source: &str, rcpt: &str) -> Result<()> {
        let (source, domain) = (source.to_owned(), rcpt.rsplit_once('@').map_or("", |(_, d)| d).to_lowercase());
        self.call(move |c| c.execute("UPDATE domains SET source = ?1 WHERE name = ?2 AND source IS DISTINCT FROM ?1", [source, domain]).map(|_| ())).await
    }

    /// Domains without an account are linked according to their latest mail.
    pub async fn link_old_domains(&self) -> Result<()> {
        self.call(|c| {
            c.execute(
                "UPDATE domains SET source = (SELECT m.source FROM messages m JOIN sources s ON s.id = m.source
                 WHERE m.domain = domains.name ORDER BY m.received_at DESC LIMIT 1) WHERE source IS NULL",
                (),
            )
            .map(|_| ())
        })
        .await
    }

    async fn add_source(&self, by: i64, b: SourceBody, id: String, secret: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            if !valid_name(&b.name) {
                return Ok(Err(BAD_NAME));
            }
            if taken(tx, "sources", &b.name, None::<String>)? {
                return Ok(Err("This account name is already in use"));
            }
            if !tunnel_exists(tx, b.tunnel)? {
                return Ok(Err("Tunnel not found"));
            }
            tx.execute("INSERT INTO sources (id, name, secret, tunnel) VALUES (?, ?, ?, ?)", params![id, b.name, secret, b.tunnel])?;
            log(tx, &by.login, "source.add", &b.name, &b.domains.join(" "))?;
            for d in &b.domains {
                if let Err(e) = users::put_domain(tx, &by, d, Some(&id))? {
                    return Ok(Err(e));
                }
            }
            Ok(Ok(()))
        })
        .await
    }

    async fn edit_source(&self, by: i64, id: String, b: SourceBody) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            if !valid_name(&b.name) {
                return Ok(Err(BAD_NAME));
            }
            if taken(tx, "sources", &b.name, &id)? {
                return Ok(Err("This account name is already in use"));
            }
            if !tunnel_exists(tx, b.tunnel)? {
                return Ok(Err("Tunnel not found"));
            }
            if tx.execute("UPDATE sources SET name = ?, tunnel = ? WHERE id = ?", params![b.name, b.tunnel, id])? == 0 {
                return Ok(Err("Account not found"));
            }
            log(tx, &by.login, "source.edit", &b.name, "")?;
            Ok(Ok(()))
        })
        .await
    }

    async fn renew_source(&self, by: i64, id: String, secret: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            let name: Option<String> =
                tx.query_row("UPDATE sources SET next_secret = ? WHERE id = ? RETURNING name", [&secret, &id], |r| r.get(0)).optional()?;
            let Some(name) = name else { return Ok(Err("Account not found")) };
            log(tx, &by.login, "source.renew", &name, "")?;
            Ok(Ok(()))
        })
        .await
    }

    /// Mail already received from this account stays.
    async fn delete_source(&self, by: i64, id: String) -> Result<Checked<()>> {
        self.write(move |tx| {
            let by = match owner(tx, by)? {
                Ok(u) => u,
                Err(e) => return Ok(Err(e)),
            };
            let name: Option<String> = tx.query_row("DELETE FROM sources WHERE id = ? RETURNING name", [&id], |r| r.get(0)).optional()?;
            if let Some(name) = name {
                log(tx, &by.login, "source.delete", &name, "")?;
            }
            Ok(Ok(()))
        })
        .await
    }

    /// Figures for the Overview page, without the content or senders of mail. `offset`: minutes between the time zone and UTC.
    async fn summary(&self, offset: i32, started: i64) -> Result<Overview> {
        let offset = i64::from(offset.clamp(-900, 900));
        self.call(move |c| {
            let (mails, bytes, last_mail) =
                c.query_row("SELECT count(*), CAST(coalesce(sum(size), 0) AS BIGINT), max(received_at) FROM messages", (), |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
            // Dates from the Worker are always ISO 8601. Any other form is not counted, instead of failing the whole page.
            let (day, start) = if c.is_postgres() {
                (
                    r"CASE WHEN received_at ~ '^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(\.\d+)?Z$' THEN to_char(CAST(received_at AS timestamptz) AT TIME ZONE 'UTC' + make_interval(mins => CAST(?1 AS INT)), 'YYYY-MM-DD') END",
                    "to_char(now() - interval '15 days', 'YYYY-MM-DD')",
                )
            } else {
                ("date(received_at, ?1 || ' minutes')", "strftime('%Y-%m-%d', 'now', '-15 days')")
            };
            let days = c
                .prepare(&format!(
                    "SELECT day, count(*), sum(CASE WHEN folder = 'spam' THEN 1 ELSE 0 END)
                     FROM (SELECT {day} AS day, folder FROM messages WHERE received_at >= {start}) AS recent
                     WHERE day IS NOT NULL GROUP BY day ORDER BY day"
                ))?
                .query_map([offset], |r| Ok(Day { day: r.get(0)?, mails: r.get(1)?, spam: r.get(2)? }))?
                .collect::<sql::Result<_>>()?;
            let domains = c
                .prepare("SELECT d.name, d.source, count(m.seq), max(m.received_at) FROM domains d LEFT JOIN messages m ON m.domain = d.name GROUP BY d.name ORDER BY d.name")?
                .query_map((), |r| Ok(DomainInfo { name: r.get(0)?, source: r.get(1)?, mails: r.get(2)?, last_mail: r.get(3)? }))?
                .collect::<sql::Result<_>>()?;
            let (users, waiting) = c.query_row(
                "SELECT count(*), coalesce(sum(CASE WHEN password IS NULL OR temp_until IS NOT NULL THEN 1 ELSE 0 END), 0) FROM users WHERE disabled = 0",
                (),
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            let size = if c.is_postgres() { "SELECT pg_database_size(current_database())" } else { "SELECT page_count * page_size FROM pragma_page_count(), pragma_page_size()" };
            let server = Server {
                version: crate::update::VERSION,
                started,
                database: if c.is_postgres() { "postgres" } else { "sqlite" },
                database_bytes: c.query_row(size, (), |r| r.get(0))?,
            };
            Ok(Overview { mails, bytes, last_mail, days, domains, users, waiting, server })
        })
        .await
    }
}

/// Super admins only.
pub fn routes() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/admin/overview", get(overview))
        .route("/api/admin/tunnels", post(add_tunnel))
        .route("/api/admin/tunnels/{id}", put(edit_tunnel).delete(remove_tunnel))
        .route("/api/admin/tunnels/{id}/test", post(test_tunnel))
        .route("/api/admin/tunnels/{id}/restart", post(restart_tunnel))
        .route("/api/admin/tunnels/{id}/stop", post(stop_tunnel))
        .route("/api/admin/tunnels/{id}/log", get(tunnel_log))
        .route("/api/admin/sources", post(add_source))
        .route("/api/admin/sources/{id}", put(edit_source).delete(remove_source))
        .route("/api/admin/sources/{id}/secret", post(renew_source))
}

fn checked<T>(r: Checked<T>) -> ui::Result<T> {
    r.map_err(|e| Error(StatusCode::BAD_REQUEST, e.into()))
}

#[derive(Deserialize)]
struct OverviewParams {
    #[serde(default)]
    offset: i32,
}

async fn overview(State(ui): App, Query(p): Query<OverviewParams>) -> ui::Result<Response> {
    Ok(Json(ui.db.summary(p.offset, ui.started).await?).into_response())
}

#[derive(Deserialize)]
struct TunnelBody {
    name: String,
    #[serde(default)]
    hostname: String,
    #[serde(default)]
    token: String,
}

async fn save_tunnel(ui: &Ui, me: &User, id: Option<i64>, b: TunnelBody) -> ui::Result<Response> {
    let name = b.name.trim().to_owned();
    let hostname = b.hostname.trim().to_lowercase();
    let hostname = hostname.trim_start_matches("https://").split('/').next().unwrap_or_default().to_owned();
    let token = match b.token.trim() {
        "" => None,
        text => Some(find_token(text).ok_or_else(|| Error(StatusCode::BAD_REQUEST, BAD_TOKEN.into()))?.to_owned()),
    };
    let sealed = token.as_deref().map(|t| ui.vault.seal(t)).transpose()?;
    let id = checked(ui.db.save_tunnel(me.id, id, name.clone(), hostname, sealed).await?)?;
    if let Some(token) = token {
        ui.tunnels.start(id, name, token).await;
    }
    Ok(Json(json!({ "id": id })).into_response())
}

async fn add_tunnel(State(ui): App, Extension(me): Extension<User>, Json(b): Json<TunnelBody>) -> ui::Result<Response> {
    save_tunnel(&ui, &me, None, b).await
}

async fn edit_tunnel(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>, Json(b): Json<TunnelBody>) -> ui::Result<Response> {
    save_tunnel(&ui, &me, Some(id), b).await
}

async fn remove_tunnel(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>) -> ui::Result<StatusCode> {
    checked(ui.db.delete_tunnel(me.id, id).await?)?;
    ui.tunnels.stop(id).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Also starts a tunnel that is stopped.
async fn restart_tunnel(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>) -> ui::Result<StatusCode> {
    let tunnel = ui.db.tunnels(&ui.vault).await?.into_iter().find(|t| t.id == id).ok_or_else(|| account::bad("Tunnel not found"))?;
    let token = tunnel.token.ok_or_else(|| account::bad("This tunnel's token can no longer be opened. Paste the token again."))?;
    checked(ui.db.enable_tunnel(me.id, id, if tunnel.enabled { "tunnel.restart" } else { "tunnel.start" }).await?)?;
    ui.tunnels.start(id, tunnel.name, token).await;
    Ok(StatusCode::NO_CONTENT)
}

/// Stays stopped after the server restarts, until it is started again.
async fn stop_tunnel(State(ui): App, Extension(me): Extension<User>, Path(id): Path<i64>) -> ui::Result<StatusCode> {
    checked(ui.db.enable_tunnel(me.id, id, "tunnel.stop").await?)?;
    ui.tunnels.stop(id).await;
    Ok(StatusCode::NO_CONTENT)
}

async fn tunnel_log(State(ui): App, Path(id): Path<i64>) -> ui::Result<Response> {
    let lines = ui.tunnels.status(id).map(|s| s.log).unwrap_or_default();
    Ok(Json(json!({ "lines": lines })).into_response())
}

/// Calls this server over the internet, so DNS, Cloudflare and the tunnel are tested too.
async fn test_tunnel(State(ui): App, Path(id): Path<i64>) -> ui::Result<Response> {
    let host = ui.db.tunnels(&ui.vault).await?.into_iter().find(|t| t.id == id).map(|t| t.hostname).unwrap_or_default();
    if host.is_empty() {
        return Err(Error(StatusCode::BAD_REQUEST, "Enter the tunnel address first".into()));
    }
    let problem = match probe(&format!("https://{host}/health"), &ui.instance).await {
        Ok(()) => None,
        Err(text) => Some(text),
    };
    Ok(Json(json!({ "ok": problem.is_none(), "problem": problem })).into_response())
}

pub const INSTANCE_HEADER: &str = "x-mailto-instance";

async fn probe(url: &str, instance: &str) -> std::result::Result<(), String> {
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(10))
        .redirect(reqwest::redirect::Policy::none())
        .build()
        .map_err(|_| "The test cannot run on this server.".to_owned())?;
    let res = client.get(url).send().await.map_err(|e| {
        tracing::info!(url, "tunnel test failed: {e:#}");
        "This address cannot be reached. Check the spelling. If you just created it, wait a few minutes.".to_owned()
    })?;
    match res.headers().get(INSTANCE_HEADER) {
        Some(v) if v.as_bytes() == instance.as_bytes() => Ok(()),
        Some(_) => Err("This address leads to a different Mailto, not this one.".into()),
        None if res.status().as_u16() == 530 => Err("The address exists, but its tunnel is not connected.".into()),
        None if res.status().is_redirection() || res.status() == StatusCode::FORBIDDEN => {
            Err("This address is protected by Cloudflare Access, so it cannot be tested from here. Make sure TARGETS contains the Access token.".into())
        }
        None => Err("This address does not lead to Mailto. In Cloudflare, the Service URL must be http://127.0.0.1:8787.".into()),
    }
}

#[derive(Deserialize)]
struct SourceBody {
    name: String,
    #[serde(default)]
    tunnel: Option<i64>,
    /// Only when creating an account: the domains in it.
    #[serde(default)]
    domains: Vec<String>,
}

impl SourceBody {
    fn clean(mut self) -> Self {
        self.name = self.name.trim().to_owned();
        self.domains = self.domains.iter().map(|d| d.trim().to_lowercase()).collect();
        self
    }
}

/// The secret is returned only once; the database only stores its hash.
async fn add_source(State(ui): App, Extension(me): Extension<User>, Json(b): Json<SourceBody>) -> ui::Result<Response> {
    let (id, secret) = (format!("account-{}", &auth::token()?[..8]), auth::token()?);
    checked(ui.db.add_source(me.id, b.clean(), id.clone(), auth::digest(&secret)).await?)?;
    Ok(Json(json!({ "id": id, "secret": secret })).into_response())
}

async fn edit_source(State(ui): App, Extension(me): Extension<User>, Path(id): Path<String>, Json(b): Json<SourceBody>) -> ui::Result<StatusCode> {
    checked(ui.db.edit_source(me.id, id, b.clean()).await?)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn remove_source(State(ui): App, Extension(me): Extension<User>, Path(id): Path<String>) -> ui::Result<StatusCode> {
    checked(ui.db.delete_source(me.id, id).await?)?;
    Ok(StatusCode::NO_CONTENT)
}

async fn renew_source(State(ui): App, Extension(me): Extension<User>, Path(id): Path<String>) -> ui::Result<Response> {
    let secret = auth::token()?;
    checked(ui.db.renew_source(me.id, id.clone(), auth::digest(&secret)).await?)?;
    Ok(Json(json!({ "id": id, "secret": secret })).into_response())
}

/// What config.toml has and the database does not, for example added after the import.
pub fn ignored(config: &Config, tunnels: &[Tunnel], sources: &[Source]) -> Vec<String> {
    let t = config.tunnels.iter().filter(|c: &&config::Tunnel| !tunnels.iter().any(|t| t.name == c.name)).map(|c| format!("tunnel {}", c.name));
    let s = config.sources.iter().filter(|c| !sources.iter().any(|s| s.id == c.id)).map(|c| format!("source {}", c.id));
    t.chain(s).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn seals_and_finds_tokens() {
        let (a, b) = (Vault::new("one"), Vault::new("two"));
        let sealed = a.seal("my-secret").unwrap();
        assert_ne!(sealed, a.seal("my-secret").unwrap());
        assert!(!sealed.windows(9).any(|w| w == b"my-secret"));
        assert_eq!(a.open(&sealed).as_deref(), Some("my-secret"));
        assert_eq!(b.open(&sealed), None);
        assert_eq!(a.open(b"short"), None);

        let token = BASE64_STANDARD.encode(r#"{"a":"account","t":"id","s":"key"}"#);
        for text in [token.clone(), format!("sudo cloudflared service install {token}"), format!("cloudflared tunnel run --token={token}\n")] {
            assert_eq!(find_token(&text), Some(token.as_str()), "{text}");
        }
        assert_eq!(find_token("eyJhbal sudo"), None);
        for ok in ["", "mail-in.domainku.com"] {
            assert!(valid_host(ok));
        }
        for bad in ["localhost", "127.0.0.1", "a.com:80", "a.com/x"] {
            assert!(!valid_host(bad), "{bad}");
        }
    }
}
