//! Passwords, random tokens and the limit on login attempts.

use std::{collections::HashMap, sync::Mutex, time::{Duration, Instant}};

use anyhow::{Result, anyhow};
use argon2::{Argon2, PasswordHash, PasswordHasher, PasswordVerifier};
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;

pub const MIN_PASSWORD: usize = 10;
const MAX_PASSWORD: usize = 256;
/// Every hash uses about 19 MB of memory, so the number running at the same time is limited.
static HASHING: Semaphore = Semaphore::const_new(4);

pub fn valid_password(p: &str) -> bool {
    p.chars().count() >= MIN_PASSWORD && p.len() <= MAX_PASSWORD
}

fn hex(bytes: &[u8]) -> String {
    bytes.iter().map(|b| format!("{b:02x}")).collect()
}

/// 256-bit token for sessions and invitations.
pub fn token() -> Result<String> {
    let mut b = [0u8; 32];
    getrandom::fill(&mut b).map_err(|e| anyhow!("random: {e}"))?;
    Ok(hex(&b))
}

/// Setup code or temporary password that is easy to type, 80 bits.
pub fn readable_code() -> Result<String> {
    let t = token()?;
    Ok([&t[..5], &t[5..10], &t[10..15], &t[15..20]].join("-"))
}

/// The database only stores hashes, so a copy of the database cannot be used to sign in.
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

/// `None` (no such user) still computes a hash, so the response time does not reveal usernames.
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

/// Slows down guessing: a number of failures per key within one time window.
#[derive(Default)]
pub struct Limiter(Mutex<HashMap<String, (u32, Instant)>>);

const WINDOW: Duration = Duration::from_secs(15 * 60);

impl Limiter {
    /// Records one attempt, or returns `false` if none are left. Counted before checking, so many
    /// guesses sent at the same time do not all get through.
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

    /// That attempt turned out to be correct.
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
        let h = hash("very-secret".into()).await.unwrap();
        assert!(verify("very-secret".into(), Some(h.clone())).await.unwrap());
        assert!(!verify("very-wrong".into(), Some(h)).await.unwrap());
        assert!(!verify("very-secret".into(), None).await.unwrap());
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
