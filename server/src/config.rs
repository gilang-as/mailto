use std::{collections::HashSet, net::SocketAddr, path::PathBuf};

use anyhow::{Context, Result, ensure};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(default = "default_data_dir")]
    pub data_dir: PathBuf,
    #[serde(default)]
    pub ingest: Ingest,
    #[serde(default)]
    pub ui: Ui,
    /// Empty means SQLite in data_dir.
    #[serde(default)]
    pub database: Database,
    pub s3: S3,
    /// The old way. Imported into the database once, and managed in Settings after that.
    #[serde(default)]
    pub sources: Vec<Source>,
    #[serde(default)]
    pub tunnels: Vec<Tunnel>,
    #[serde(default = "default_cloudflared")]
    pub cloudflared: String,
}

#[derive(Default, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Database {
    /// postgres://user:password@host:5432/name
    pub url: Option<String>,
    /// Extra CA certificate (PEM), for a Postgres that uses its own CA.
    pub ca: Option<PathBuf>,
}

/// The port the tunnel points to. It only receives mail and never shows the inbox.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ingest {
    pub listen: SocketAddr,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Ui {
    #[serde(default = "default_ui")]
    pub listen: SocketAddr,
    /// Left over from an old version, ignored. Sign-in now uses user accounts.
    #[serde(default, rename = "password")]
    pub _password: Option<String>,
    #[serde(default, rename = "allowed_hosts")]
    _allowed_hosts: Option<Vec<String>>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct S3 {
    pub endpoint: String,
    pub bucket: String,
    #[serde(default = "default_region")]
    pub region: String,
    pub access_key: String,
    pub secret_key: String,
}

/// One sending Worker, usually one per Cloudflare account.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub id: String,
    pub secret: String,
}

/// A tunnel this server runs through cloudflared.
#[derive(Clone, Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Tunnel {
    pub name: String,
    pub token: String,
}

impl Default for Ingest {
    fn default() -> Self {
        Self { listen: ([127, 0, 0, 1], 8787).into() }
    }
}

impl Default for Ui {
    fn default() -> Self {
        Self { listen: default_ui(), _password: None, _allowed_hosts: None }
    }
}

/// Environment variables replace the content of the file. Empty ones are ignored.
const ENV: [(&str, &str, &str); 11] = [
    ("MAILTO_DATA_DIR", "", "data_dir"),
    ("MAILTO_CLOUDFLARED", "", "cloudflared"),
    ("MAILTO_INGEST_LISTEN", "ingest", "listen"),
    ("MAILTO_UI_LISTEN", "ui", "listen"),
    ("MAILTO_DATABASE_URL", "database", "url"),
    ("MAILTO_DATABASE_CA", "database", "ca"),
    ("MAILTO_S3_ENDPOINT", "s3", "endpoint"),
    ("MAILTO_S3_REGION", "s3", "region"),
    ("MAILTO_S3_BUCKET", "s3", "bucket"),
    ("MAILTO_S3_ACCESS_KEY", "s3", "access_key"),
    ("MAILTO_S3_SECRET_KEY", "s3", "secret_key"),
];

fn default_ui() -> SocketAddr {
    ([127, 0, 0, 1], 8788).into()
}
fn default_data_dir() -> PathBuf {
    "data".into()
}
fn default_cloudflared() -> String {
    "cloudflared".into()
}
fn default_region() -> String {
    "us-east-1".into()
}

impl Config {
    pub fn load(path: &str) -> Result<Self> {
        // Without a file, everything comes from environment variables.
        let text = match std::fs::read_to_string(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
            text => text.with_context(|| format!("cannot read {path}"))?,
        };
        Self::parse(&text, |name| std::env::var(name).ok()).with_context(|| format!("the configuration {path} or a MAILTO_ variable is not valid"))
    }

    pub fn parse(text: &str, env: impl Fn(&str) -> Option<String>) -> Result<Self> {
        let mut table: toml::Table = toml::from_str(text)?;
        for (name, section, key) in ENV {
            let Some(value) = env(name).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) else { continue };
            let target = if section.is_empty() {
                &mut table
            } else {
                let entry = table.entry(section).or_insert_with(|| toml::Table::new().into());
                entry.as_table_mut().with_context(|| format!("{section} must be a table"))?
            };
            target.insert(key.into(), value.into());
        }
        ensure!(table.contains_key("s3"), "S3 storage is not set. Fill in [s3] in the configuration file, or MAILTO_S3_ENDPOINT and the other MAILTO_S3_ variables");
        let config: Self = table.try_into()?;
        ensure!(config.ui.listen != config.ingest.listen, "the ui and ingest ports must be different");
        let (mut ids, mut secrets, mut names) = (HashSet::new(), HashSet::new(), HashSet::new());
        for s in &config.sources {
            ensure!(
                !s.id.is_empty() && s.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
                "sources.id may only contain letters, digits, - and _"
            );
            ensure!(s.secret.len() >= 32, "secret source {} needs at least 32 characters", s.id);
            ensure!(ids.insert(&s.id), "sources.id {} is used twice", s.id);
            ensure!(secrets.insert(&s.secret), "the secret of source {} is the same as another source's", s.id);
        }
        for t in &config.tunnels {
            ensure!(names.insert(&t.name), "the tunnel name {} is used twice", t.name);
            ensure!(!t.token.is_empty(), "the token of tunnel {} is empty", t.name);
        }
        Ok(config)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    struct Config;
    impl Config {
        fn parse(text: &str) -> Result<super::Config> {
            super::Config::parse(text, |_| None)
        }
    }

    fn toml(ui: &str, secret_b: &str) -> String {
        format!(
            r#"
            ingest = {{ listen = "127.0.0.1:1" }}
            ui = {ui}
            s3 = {{ endpoint = "http://x", bucket = "b", access_key = "a", secret_key = "s" }}
            sources = [
              {{ id = "a", secret = "{a}" }},
              {{ id = "b", secret = "{secret_b}" }},
            ]
            tunnels = [{{ name = "t1", token = "x" }}, {{ name = "t2", token = "y" }}]
            "#,
            a = "a".repeat(32)
        )
    }

    #[test]
    fn validates() {
        let b = "b".repeat(32);
        assert_eq!(Config::parse(&toml(r#"{ listen = "127.0.0.1:2" }"#, &b)).unwrap().tunnels.len(), 2);
        assert!(Config::parse(&toml(r#"{ listen = "0.0.0.0:2", password = "p" }"#, &b)).is_ok());
        assert!(Config::parse(&toml(r#"{ listen = "127.0.0.1:2" }"#, &"a".repeat(32))).is_err());
    }

    #[test]
    fn env_replaces_file() {
        let env = |name: &str| {
            Some(match name {
                "MAILTO_DATABASE_URL" => "postgres://a@b/c",
                "MAILTO_S3_ENDPOINT" => "https://s3.example.com",
                "MAILTO_S3_BUCKET" | "MAILTO_S3_ACCESS_KEY" | "MAILTO_S3_SECRET_KEY" => "x",
                "MAILTO_S3_REGION" => " ",
                _ => return None,
            }
            .to_owned())
        };
        let c = super::Config::parse("", env).unwrap();
        assert_eq!((c.ui.listen.port(), c.s3.region.as_str()), (8788, "us-east-1"));
        let c = super::Config::parse("[ui]\nlisten = \"0.0.0.0:1\"\n[s3]\nendpoint = \"old\"", env).unwrap();
        assert_eq!((c.ui.listen.port(), c.s3.endpoint.as_str(), c.database.url.as_deref()), (1, "https://s3.example.com", Some("postgres://a@b/c")));
        assert!(super::Config::parse("", |_| None).is_err());
    }
}
