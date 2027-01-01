//! Password, token acak, dan pembatas percobaan login.

use std::{collections::HashMap, sync::Mutex, time::{Duration, Instant}};

use anyhow::{Result, anyhow};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

pub const MIN_PASSWORD: usize = 10;
const MAX_PASSWORD: usize = 256;
/// Tiap hash memakai sekitar 19 MB memori, jadi jumlah yang berjalan bersamaan dibatasi.
static HASHING: Semaphore = Semaphore::const_new(4);

pub fn valid_password(p: &str) -> bool {
    p.chars().count() >= MIN_PASSWORD && p.len() <= MAX_PASSWORD
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// Token 256 bit untuk sesi dan undangan.
pub fn token() -> Result<String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| anyhow!("acak: {e}"))?;
    Ok(hex(&b))
}

/// Kode setup atau password sementara yang mudah diketik, 80 bit.
pub fn readable_code() -> Result<String> {
    let t = token()?;
    Ok([&t[..5], &t[5..10], &t[10..15], &t[15..20]].join("-"))
}

/// Database hanya menyimpan hash, supaya salinan database tidak bisa dipakai untuk masuk.
pub fn digest(token: &str) -> String {
    hex(&Sha256::digest(token.as_bytes()))
}

pub async fn hash(password: String) -> Result<String> {
    let _permit = HASHING.acquire().await?;
    tokio::task::spawn_blocking(move || {
        Argon2::default().hash_password(password.as_bytes()).map(|h| h.to_string()).map_err(|e| anyhow!("argon2: {e}"))
    })
    .await?
}

/// `None` (user tidak ada) tetap menghitung hash, supaya lamanya jawaban tidak membocorkan username.
pub async fn verify(password: String, stored: Option<String>) -> Result<bool> {
    if password.len() > MAX_PASSWORD {
        return Ok(false);
    }
    let Some(stored) = stored else {
        hash(password).await?;
        return Ok(false);
    };
    let _permit = HASHING.acquire().await?;
    Ok(tokio::task::spawn_blocking(move || {
        PasswordHash::new(&stored).is_ok_and(|h| Argon2::default().verify_password(password.as_bytes(), &h).is_ok())
    })
    .await?)
}

/// Menahan tebak-tebakan: sekian kegagalan per kunci dalam satu jendela waktu.
#[derive(Default)]
pub struct Limiter(Mutex<HashMap<String, (u32, Instant)>>);

const WINDOW: Duration = Duration::from_secs(15 * 60);

impl Limiter {
    /// Mencatat satu percobaan, atau `false` kalau jatahnya habis. Dihitung sebelum diperiksa, supaya banyak
    /// tebakan yang dikirim bersamaan tidak lolos semua.
    pub fn take(&self, key: &str, max: u32) -> bool {
        let mut map = self.0.lock().unwrap();
        if map.len() > 10_000 {
            map.retain(|_, (_, since)| since.elapsed() < WINDOW);
        }
        let entry = map.entry(key.to_owned()).or_insert((0, Instant::now()));
        if entry.1.elapsed() >= WINDOW {
            *entry = (0, Instant::now());
        }
        if entry.0 >= max {
            return false;
        }
        entry.0 += 1;
        true
    }

    /// Percobaan tadi ternyata benar.
    pub fn refund(&self, key: &str) {
        if let Some((n, _)) = self.0.lock().unwrap().get_mut(key) {
            *n = n.saturating_sub(1);
        }
    }

    pub fn clear(&self, key: &str) {
        self.0.lock().unwrap().remove(key);
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn hashes_and_limits() {
        let h = hash("rahasia-sekali".into()).await.unwrap();
        assert!(verify("rahasia-sekali".into(), Some(h.clone())).await.unwrap());
        assert!(!verify("salah-sekali".into(), Some(h)).await.unwrap());
        assert!(!verify("rahasia-sekali".into(), None).await.unwrap());
        assert_ne!(token().unwrap(), token().unwrap());
        assert_eq!(readable_code().unwrap().len(), 23);

        let l = Limiter::default();
        assert!(l.take("a", 2) && l.take("a", 2) && !l.take("a", 2) && l.take("b", 2));
        l.refund("a");
        assert!(l.take("a", 2) && !l.take("a", 2));
        l.clear("a");
        assert!(l.take("a", 2));
    }
}
