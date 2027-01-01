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
    /// Kosong berarti SQLite di data_dir.
    #[serde(default)]
    pub database: Database,
    pub s3: S3,
    /// Cara lama. Sekali diimpor ke database, setelah itu diatur dari Pengaturan.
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
    /// postgres://user:password@host:5432/nama
    pub url: Option<String>,
    /// Sertifikat CA tambahan (PEM), untuk Postgres yang memakai CA sendiri.
    pub ca: Option<PathBuf>,
}

/// Port yang dituju tunnel. Hanya menerima email, tidak pernah menampilkan inbox.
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
    /// Sisa versi lama, diabaikan. Login sekarang memakai akun user.
    #[serde(default, rename = "password")]
    pub _password: Option<String>,
    #[serde(default)]
    pub allowed_hosts: Vec<String>,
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

/// Satu Worker pengirim, biasanya satu per akun Cloudflare.
#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Source {
    pub id: String,
    pub secret: String,
}

/// Tunnel yang dijalankan oleh server ini lewat cloudflared.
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
        Self { listen: default_ui(), _password: None, allowed_hosts: vec![] }
    }
}

/// Variabel lingkungan menggantikan isi file. Yang kosong diabaikan.
const ENV: [(&str, &str, &str); 12] = [
    ("MAILTO_DATA_DIR", "", "data_dir"),
    ("MAILTO_CLOUDFLARED", "", "cloudflared"),
    ("MAILTO_INGEST_LISTEN", "ingest", "listen"),
    ("MAILTO_UI_LISTEN", "ui", "listen"),
    ("MAILTO_ALLOWED_HOSTS", "ui", "allowed_hosts"),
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
        // Tanpa file, semuanya dari variabel lingkungan.
        let text = match std::fs::read_to_string(path) {
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => String::new(),
            text => text.with_context(|| format!("tidak bisa membaca {path}"))?,
        };
        Self::parse(&text, |name| std::env::var(name).ok()).with_context(|| format!("konfigurasi {path} atau variabel MAILTO_ tidak valid"))
    }

    pub fn parse(text: &str, env: impl Fn(&str) -> Option<String>) -> Result<Self> {
        let mut table: toml::Table = toml::from_str(text)?;
        for (name, section, key) in ENV {
            let Some(value) = env(name).map(|v| v.trim().to_owned()).filter(|v| !v.is_empty()) else { continue };
            let value = if key == "allowed_hosts" {
                toml::Value::Array(value.split(',').map(|h| h.trim().into()).collect())
            } else {
                value.into()
            };
            let target = if section.is_empty() {
                &mut table
            } else {
                let entry = table.entry(section).or_insert_with(|| toml::Table::new().into());
                entry.as_table_mut().with_context(|| format!("{section} harus berupa tabel"))?
            };
            target.insert(key.into(), value);
        }
        ensure!(table.contains_key("s3"), "penyimpanan S3 belum diisi. Isi [s3] di file konfigurasi, atau MAILTO_S3_ENDPOINT dan teman-temannya");
        let config: Self = table.try_into()?;
        ensure!(config.ui.listen != config.ingest.listen, "port ui dan ingest harus berbeda");
        let (mut ids, mut secrets, mut names) = (HashSet::new(), HashSet::new(), HashSet::new());
        for s in &config.sources {
            ensure!(
                !s.id.is_empty() && s.id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_'),
                "sources.id hanya boleh huruf, angka, - dan _"
            );
            ensure!(s.secret.len() >= 32, "secret source {} minimal 32 karakter", s.id);
            ensure!(ids.insert(&s.id), "sources.id {} dobel", s.id);
            ensure!(secrets.insert(&s.secret), "secret source {} sama dengan source lain", s.id);
        }
        for t in &config.tunnels {
            ensure!(names.insert(&t.name), "nama tunnel {} dobel", t.name);
            ensure!(!t.token.is_empty(), "token tunnel {} kosong", t.name);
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
                "MAILTO_S3_ENDPOINT" => "https://s3.contoh.com",
                "MAILTO_S3_BUCKET" | "MAILTO_S3_ACCESS_KEY" | "MAILTO_S3_SECRET_KEY" => "x",
                "MAILTO_ALLOWED_HOSTS" => "a.lan, b.lan",
                "MAILTO_S3_REGION" => " ",
                _ => return None,
            }
            .to_owned())
        };
        let c = super::Config::parse("", env).unwrap();
        assert_eq!((c.ui.listen.port(), c.ui.allowed_hosts.len(), c.s3.region.as_str()), (8788, 2, "us-east-1"));
        let c = super::Config::parse("[ui]\nlisten = \"0.0.0.0:1\"\n[s3]\nendpoint = \"lama\"", env).unwrap();
        assert_eq!((c.ui.listen.port(), c.s3.endpoint.as_str(), c.database.url.as_deref()), (1, "https://s3.contoh.com", Some("postgres://a@b/c")));
        assert!(super::Config::parse("", |_| None).is_err());
    }
}
