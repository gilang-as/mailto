//! Menjalankan satu proses cloudflared per tunnel dan menghidupkannya lagi kalau berhenti.

use std::{
    collections::{BTreeMap, HashMap, VecDeque},
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde::Serialize;
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    sync::{Mutex as AsyncMutex, watch},
    task::JoinHandle,
};

use crate::users::now;

#[derive(Clone, Copy, Serialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Starting,
    Connected,
    Stopped,
}

#[derive(Clone, Serialize)]
pub struct Status {
    pub state: State,
    /// Sejak kapan `state` seperti sekarang.
    pub since: i64,
    pub restarts: u32,
    pub last_error: Option<String>,
    /// Pusat data Cloudflare yang sedang tersambung, satu per koneksi.
    pub locations: Vec<String>,
    /// Baris terakhir dari cloudflared, untuk mencari masalah.
    #[serde(skip)]
    pub log: VecDeque<String>,
}

const LOG_LINES: usize = 200;

impl Status {
    fn set(&mut self, state: State) {
        if self.state != state {
            self.state = state;
            self.since = now();
        }
    }
}

struct Running {
    status: Arc<Mutex<Status>>,
    stop: watch::Sender<bool>,
    task: JoinHandle<()>,
}

/// Semua tunnel yang sedang dijalankan, menurut ID di database.
#[derive(Clone)]
pub struct Tunnels {
    program: Arc<str>,
    shutdown: watch::Receiver<bool>,
    running: Arc<Mutex<HashMap<i64, Running>>>,
    /// Satu perubahan pada satu waktu, supaya satu tunnel tidak pernah punya dua proses.
    changing: Arc<AsyncMutex<()>>,
}

impl Tunnels {
    pub fn new(program: String, shutdown: watch::Receiver<bool>) -> Self {
        Self { program: program.into(), shutdown, running: Default::default(), changing: Default::default() }
    }

    /// Menjalankan tunnel, atau menggantinya kalau ID-nya sudah jalan.
    pub async fn start(&self, id: i64, name: String, token: String) {
        let _guard = self.changing.lock().await;
        self.halt(id).await;
        let status = Arc::new(Mutex::new(Status { state: State::Starting, since: now(), restarts: 0, last_error: None, locations: vec![], log: VecDeque::new() }));
        let (stop, stopped) = watch::channel(false);
        let task = tokio::spawn(supervise(name, token, self.program.clone(), status.clone(), stopped, self.shutdown.clone()));
        self.running.lock().unwrap().insert(id, Running { status, stop, task });
    }

    pub async fn stop(&self, id: i64) {
        let _guard = self.changing.lock().await;
        self.halt(id).await;
    }

    async fn halt(&self, id: i64) {
        let old = self.running.lock().unwrap().remove(&id);
        if let Some(r) = old {
            let _ = r.stop.send(true);
            let _ = r.task.await;
        }
    }

    /// `None` kalau tunnel ini tidak dijalankan.
    pub fn status(&self, id: i64) -> Option<Status> {
        self.running.lock().unwrap().get(&id).map(|r| r.status.lock().unwrap().clone())
    }

    /// Menunggu semua proses berhenti setelah sinyal shutdown.
    pub async fn join(&self) {
        let all: Vec<_> = self.running.lock().unwrap().drain().collect();
        for (_, r) in all {
            let _ = r.task.await;
        }
    }
}

async fn supervise(
    name: String,
    token: String,
    program: Arc<str>,
    status: Arc<Mutex<Status>>,
    mut stop: watch::Receiver<bool>,
    mut shutdown: watch::Receiver<bool>,
) {
    let update = |f: &dyn Fn(&mut Status)| f(&mut status.lock().unwrap());
    let mut backoff = 1;
    loop {
        // Selama dicoba lagi statusnya tetap Stopped sampai benar-benar tersambung, supaya masalahnya tidak berkedip di UI.
        let started = Instant::now();
        let error = tokio::select! {
            e = run(&name, &token, &program, &update) => e,
            _ = stop.wait_for(|stop| *stop) => return, // kill_on_drop menghentikan prosesnya
            _ = shutdown.wait_for(|stop| *stop) => return,
        };
        tracing::warn!(tunnel = name, error, "tunnel berhenti, dicoba lagi dalam {backoff} detik");
        update(&|s| {
            s.set(State::Stopped);
            s.restarts += 1;
            s.locations.clear();
            s.last_error = Some(error.clone());
        });
        if started.elapsed() > Duration::from_secs(60) {
            backoff = 1;
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(backoff)) => {}
            _ = stop.wait_for(|stop| *stop) => return,
            _ = shutdown.wait_for(|stop| *stop) => return,
        }
        backoff = (backoff * 2).min(60);
    }
}

/// cloudflared memakai beberapa koneksi sekaligus dan tetap hidup saat semuanya putus, jadi tiap koneksi dihitung.
/// `Some(jumlah)` kalau baris log ini mengubahnya.
fn track(open: &mut BTreeMap<String, String>, line: &str) -> Option<usize> {
    let index = line.split_once("connIndex=")?.1.split_whitespace().next()?.to_owned();
    if line.contains("Registered tunnel connection") {
        let place = line.split_once("location=").and_then(|(_, r)| r.split_whitespace().next()).unwrap_or_default();
        open.insert(index, place.to_owned());
    } else if ["Unregistered tunnel connection", "Connection terminated", "Lost connection", "Serve tunnel error", "Retrying connection"]
        .iter()
        .any(|t| line.contains(t))
    {
        open.remove(&index);
    } else {
        return None;
    }
    Some(open.len())
}

async fn run(name: &str, token: &str, program: &str, update: &(impl Fn(&dyn Fn(&mut Status)) + Sync)) -> String {
    let child = Command::new(program)
        .args(["tunnel", "--no-autoupdate", "run"])
        .env("TUNNEL_TOKEN", token) // lewat env agar tidak terlihat di daftar proses
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped())
        .kill_on_drop(true)
        .spawn();
    let mut child = match child {
        Ok(c) => c,
        Err(e) => return format!("tidak bisa menjalankan {program}: {e}"),
    };
    let mut lines = BufReader::new(child.stderr.take().expect("stderr dipipe")).lines();
    let mut last = String::new();
    let mut open = BTreeMap::new();
    while let Ok(Some(line)) = lines.next_line().await {
        tracing::debug!(tunnel = name, "{line}");
        let line = line.replace(token, "***");
        let changed = track(&mut open, &line);
        update(&|s| {
            s.locations = open.values().cloned().collect();
            if s.log.len() == LOG_LINES {
                s.log.pop_front();
            }
            s.log.push_back(line.chars().take(500).collect());
        });
        match changed {
            Some(0) => update(&|s| s.set(State::Starting)),
            Some(n) => {
                if n == 1 && line.contains("Registered tunnel connection") {
                    tracing::info!(tunnel = name, "tunnel tersambung");
                }
                update(&|s| {
                    s.set(State::Connected);
                    s.last_error = None;
                })
            }
            None => {}
        }
        if line.contains(" ERR ") || last.is_empty() {
            last = line.chars().take(300).collect();
        }
    }
    match child.wait().await {
        Ok(status) => format!("{status}: {last}"),
        Err(e) => e.to_string(),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts_connections() {
        let mut open = BTreeMap::new();
        let steps = [
            ("INF Registered tunnel connection connIndex=0 connection=x ip=1.2.3.4 location=sin06 protocol=quic", Some(1)),
            ("INF Registered tunnel connection connIndex=1 connection=y", Some(2)),
            ("ERR Unable to reach the origin service connIndex=1 dest=z", None),
            ("ERR Serve tunnel error error=\"timeout\" connIndex=0", Some(1)),
            ("INF Retrying connection in up to 1s connIndex=0", Some(1)),
            ("WRN Connection terminated error=\"x\" connIndex=1", Some(0)),
            ("INF Starting metrics server", None),
        ];
        for (line, want) in steps {
            assert_eq!(track(&mut open, line), want, "{line}");
            assert!(open.get("0").is_none_or(|p| p == "sin06"));
        }
    }

    #[tokio::test]
    async fn starts_replaces_and_stops() {
        let (_tx, rx) = watch::channel(false);
        let tunnels = Tunnels::new("/tidak/ada".into(), rx);
        tunnels.start(1, "a".into(), "x".into()).await;
        tunnels.start(1, "a".into(), "y".into()).await;
        tokio::time::timeout(Duration::from_secs(5), async {
            while tunnels.status(1).unwrap().last_error.is_none() {
                tokio::time::sleep(Duration::from_millis(10)).await;
            }
        })
        .await
        .unwrap();
        tunnels.stop(1).await;
        assert!(tunnels.status(1).is_none());
    }
}
