//! Which version runs here, whether there is a newer release, and asking the system to install it.
//!
//! The server has no rights to replace itself. On a VM it only creates a file, which systemd answers by running the
//! updater as root (see install.sh). Nothing in that file is read, so all it can ask for is the latest official release.

use std::{path::PathBuf, sync::Mutex, time::Duration};

use axum::{Extension, Json, Router, extract::{Query, State}, http::StatusCode, response::{IntoResponse, Response}, routing::get};
use serde::Deserialize;
use serde_json::{Value, json};

use crate::{account::bad, connections::owner, db::Db, sql, ui::{self, App, Ui}, users::{self, Checked, User, log}};

/// Set by the release build from the tag. A build from source uses the version in Cargo.toml.
pub const VERSION: &str = match option_env!("MAILTO_VERSION") {
    Some(v) if !v.is_empty() => v,
    _ => env!("CARGO_PKG_VERSION"),
};

const RELEASES: &str = "https://github.com/gilang-as/mailto/releases";
const LATEST: &str = "https://api.github.com/repos/gilang-as/mailto/releases/latest";
const CHECK_SECS: i64 = 6 * 3600;
/// After a failed check, and the least time between two checks by hand.
const RETRY_SECS: i64 = 1800;
const AGAIN_SECS: i64 = 15;
/// The updater starts within seconds. After this long without an answer, something is wrong.
const START_SECS: i64 = 60;
/// An update that runs longer was interrupted, for example by a reboot.
const RUN_SECS: i64 = 3600;

#[derive(Clone, Default)]
struct Seen {
    at: i64,
    ok: bool,
    /// `None` if there is no release yet.
    latest: Option<String>,
}

pub struct Updater {
    url: String,
    /// "docker", "systemd", or empty when built from source.
    install: String,
    request: PathBuf,
    /// Written by the updater, outside the folder this server may write to.
    status: PathBuf,
    seen: Mutex<Seen>,
    checking: tokio::sync::Mutex<()>,
}

/// `1.2.3` or `1.2.3-rc.1`, with or without "v". A test release comes before the release itself.
fn parse(version: &str) -> Option<([u64; 3], bool)> {
    let version = version.strip_prefix('v').unwrap_or(version);
    let (numbers, test) = version.split_once('-').map_or((version, false), |(n, _)| (n, true));
    let parts: Vec<u64> = numbers.split('.').map(|p| p.parse().ok()).collect::<Option<_>>()?;
    Some((parts.try_into().ok()?, !test))
}

fn newer(latest: &str, current: &str) -> bool {
    matches!((parse(latest), parse(current)), (Some(a), Some(b)) if a > b)
}

impl Updater {
    pub fn new(data_dir: &std::path::Path) -> Self {
        let env = |name: &str| std::env::var(name).unwrap_or_default();
        let or = |value: String, default: &str| if value.is_empty() { default.to_owned() } else { value };
        Self {
            url: or(env("MAILTO_UPDATE_URL"), LATEST),
            install: env("MAILTO_INSTALL"),
            request: data_dir.join("update-request"),
            status: or(env("MAILTO_UPDATE_STATUS"), "/var/lib/mailto-update/status").into(),
            seen: Mutex::default(),
            checking: tokio::sync::Mutex::default(),
        }
    }

    fn seen(&self) -> Seen {
        self.seen.lock().unwrap().clone()
    }

    async fn fetch(&self) -> anyhow::Result<Option<String>> {
        let client = reqwest::Client::builder().timeout(Duration::from_secs(10)).user_agent("mailto").build()?;
        let res = client.get(&self.url).header("accept", "application/vnd.github+json").send().await?;
        if res.status().as_u16() == 404 {
            return Ok(None);
        }
        let body: Value = serde_json::from_slice(&res.error_for_status()?.bytes().await?)?;
        let tag = body["tag_name"].as_str().unwrap_or_default();
        anyhow::ensure!(parse(tag).is_some(), "the release has no version");
        Ok(Some(tag.trim_start_matches('v').to_owned()))
    }

    /// Asks GitHub, unless the last answer is younger than `max_age`.
    async fn check(&self, max_age: i64) {
        let _one = self.checking.lock().await;
        let old = self.seen();
        if users::now() - old.at < max_age {
            return;
        }
        let (ok, latest) = match self.fetch().await {
            Ok(latest) => (true, latest),
            Err(e) => {
                tracing::info!("could not check for updates: {e:#}");
                (false, old.latest)
            }
        };
        *self.seen.lock().unwrap() = Seen { at: users::now(), ok, latest };
    }

    /// The newer version, if one is known.
    fn available(&self) -> Option<String> {
        self.seen().latest.filter(|v| newer(v, VERSION))
    }

    /// `None`, or requested, running, done, failed and since when.
    fn progress(&self) -> Option<(String, i64)> {
        let modified = |p: &PathBuf| {
            let at = std::fs::metadata(p).ok()?.modified().ok()?;
            i64::try_from(at.duration_since(std::time::UNIX_EPOCH).ok()?.as_secs()).ok()
        };
        if let Some(at) = modified(&self.request) {
            return Some((if users::now() - at > START_SECS { "stuck" } else { "requested" }.into(), at));
        }
        let state = std::fs::read_to_string(&self.status).ok()?;
        let state = ["running", "done", "failed"].into_iter().find(|s| *s == state.trim())?;
        let at = modified(&self.status)?;
        Some((if state == "running" && users::now() - at > RUN_SECS { "failed" } else { state }.into(), at))
    }
}

/// For /api/status, which super admins ask regularly. Never waits: a check runs in the background.
pub fn available(ui: &std::sync::Arc<Ui>) -> Option<String> {
    let seen = ui.updater.seen();
    let max_age = if seen.ok { CHECK_SECS } else { RETRY_SECS };
    if users::now() - seen.at >= max_age {
        let ui = ui.clone();
        tokio::spawn(async move { ui.updater.check(max_age).await });
    }
    ui.updater.available()
}

impl Db {
    async fn log_update(&self, by: i64, version: String) -> anyhow::Result<Checked<()>> {
        self.write(move |tx| {
            let user = match owner(tx, by)? {
                Ok(user) => user,
                Err(e) => return Ok(Err(e)),
            };
            log(tx, &user.login, "app.update", &version, "")?;
            sql::Result::Ok(Ok(()))
        })
        .await
    }
}

/// Super admins only.
pub fn routes() -> Router<std::sync::Arc<Ui>> {
    Router::new().route("/api/admin/update", get(info).post(start))
}

#[derive(Deserialize)]
struct InfoParams {
    #[serde(default)]
    check: bool,
}

async fn info(State(ui): App, Query(p): Query<InfoParams>) -> Response {
    let u = &ui.updater;
    u.check(if p.check { AGAIN_SECS } else if u.seen().ok { CHECK_SECS } else { RETRY_SECS }).await;
    let (seen, progress) = (u.seen(), u.progress());
    Json(json!({
        "version": VERSION,
        "latest": seen.latest,
        "available": u.available().is_some(),
        "checked": seen.ok,
        "checked_at": seen.at,
        "notes": seen.latest.map(|v| format!("{RELEASES}/tag/v{v}")),
        "install": u.install,
        "state": progress.as_ref().map(|p| &p.0),
        "state_at": progress.as_ref().map(|p| p.1),
    }))
    .into_response()
}

async fn start(State(ui): App, Extension(me): Extension<User>) -> ui::Result<StatusCode> {
    let u = &ui.updater;
    if u.install != "systemd" {
        return Err(bad("This installation cannot update itself"));
    }
    let Some(version) = u.available() else { return Err(bad("There is no newer version")) };
    if u.progress().is_some_and(|(state, _)| state == "requested" || state == "running") {
        return Err(bad("An update is already running"));
    }
    ui.db.log_update(me.id, version).await?.map_err(bad)?;
    std::fs::write(&u.request, "")?;
    Ok(StatusCode::NO_CONTENT)
}

#[cfg(test)]
mod tests {
    use super::newer;

    #[test]
    fn compares_versions() {
        for (latest, current, expected) in [
            ("v0.2.0", "0.1.9", true),
            ("0.10.0", "0.9.0", true),
            ("0.1.0", "0.1.0", false),
            ("0.1.0", "0.2.0", false),
            ("0.1.0", "0.1.0-rc.1", true),
            ("0.1.0-rc.2", "0.1.0", false),
            ("nonsense", "0.1.0", false),
            ("1.0", "0.1.0", false),
        ] {
            assert_eq!(newer(latest, current), expected, "{latest} {current}");
        }
    }
}
