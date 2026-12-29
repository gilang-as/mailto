use std::{collections::HashSet, net::SocketAddr, path::PathBuf};

use anyhow::{Context, Result, ensure};
use serde::Deserialize;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Config {
    #[serde(default = "default_data_dir")]
    pub data_dir: PathBuf,
    pub ingest: Ingest,
    pub ui: Ui,
    pub s3: S3,
    pub sources: Vec<Source>,
    #[serde(default)]
    pub tunnels: Vec<Tunnel>,
    #[serde(default = "default_cloudflared")]
    pub cloudflared: String,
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
    pub listen: SocketAddr,
    pub password: Option<String>,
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
        let text = std::fs::read_to_string(path).with_context(|| format!("tidak bisa membaca {path}"))?;
        Self::parse(&text).with_context(|| format!("konfigurasi {path} tidak valid"))
    }

    fn parse(text: &str) -> Result<Self> {
        let config: Self = toml::from_str(text)?;
        ensure!(!config.sources.is_empty(), "minimal satu [[sources]]");
        ensure!(
            config.ui.listen.ip().is_loopback() || config.ui.password.as_ref().is_some_and(|p| !p.is_empty()),
            "ui.password wajib diisi kalau ui.listen bukan loopback"
        );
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
        assert!(Config::parse(&toml(r#"{ listen = "0.0.0.0:2" }"#, &b)).is_err());
        assert!(Config::parse(&toml(r#"{ listen = "0.0.0.0:2", password = "p" }"#, &b)).is_ok());
        assert!(Config::parse(&toml(r#"{ listen = "127.0.0.1:2" }"#, &"a".repeat(32))).is_err());
    }
}
