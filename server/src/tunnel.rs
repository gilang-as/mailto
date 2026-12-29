//! Menjalankan satu proses cloudflared per tunnel dan menghidupkannya lagi kalau berhenti.

use std::{
    process::Stdio,
    sync::{Arc, Mutex},
    time::{Duration, Instant},
};

use serde::Serialize;
use tokio::{
    io::{AsyncBufReadExt, BufReader},
    process::Command,
    sync::watch,
    task::JoinHandle,
};

use crate::config::Tunnel;

#[derive(Clone, Copy, Serialize, PartialEq, Debug)]
#[serde(rename_all = "snake_case")]
pub enum State {
    Starting,
    Connected,
    Stopped,
}

#[derive(Clone, Serialize)]
pub struct Status {
    pub name: String,
    pub state: State,
    pub restarts: u32,
    pub last_error: Option<String>,
}

pub type Statuses = Arc<Mutex<Vec<Status>>>;

pub fn start(tunnels: &[Tunnel], program: &str, shutdown: watch::Receiver<bool>) -> (Statuses, Vec<JoinHandle<()>>) {
    let statuses: Statuses = Arc::new(Mutex::new(
        tunnels
            .iter()
            .map(|t| Status { name: t.name.clone(), state: State::Starting, restarts: 0, last_error: None })
            .collect(),
    ));
    let tasks = tunnels
        .iter()
        .cloned()
        .enumerate()
        .map(|(i, t)| tokio::spawn(supervise(i, t, program.to_owned(), statuses.clone(), shutdown.clone())))
        .collect();
    (statuses, tasks)
}

async fn supervise(index: usize, tunnel: Tunnel, program: String, statuses: Statuses, mut shutdown: watch::Receiver<bool>) {
    let update = |f: &dyn Fn(&mut Status)| f(&mut statuses.lock().unwrap()[index]);
    let mut backoff = 1;
    loop {
        update(&|s| s.state = State::Starting);
        let started = Instant::now();
        let error = tokio::select! {
            e = run(&tunnel, &program, &update) => e,
            _ = shutdown.wait_for(|stop| *stop) => return, // kill_on_drop menghentikan prosesnya
        };
        tracing::warn!(tunnel = tunnel.name, error, "tunnel berhenti, dicoba lagi dalam {backoff} detik");
        update(&|s| {
            s.state = State::Stopped;
            s.restarts += 1;
            s.last_error = Some(error.clone());
        });
        if started.elapsed() > Duration::from_secs(60) {
            backoff = 1;
        }
        tokio::select! {
            _ = tokio::time::sleep(Duration::from_secs(backoff)) => {}
            _ = shutdown.wait_for(|stop| *stop) => return,
        }
        backoff = (backoff * 2).min(60);
    }
}

async fn run(tunnel: &Tunnel, program: &str, update: &(impl Fn(&dyn Fn(&mut Status)) + Sync)) -> String {
    let child = Command::new(program)
        .args(["tunnel", "--no-autoupdate", "run"])
        .env("TUNNEL_TOKEN", &tunnel.token) // lewat env agar tidak terlihat di daftar proses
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
    while let Ok(Some(line)) = lines.next_line().await {
        tracing::debug!(tunnel = tunnel.name, "{line}");
        if line.contains("Registered tunnel connection") {
            tracing::info!(tunnel = tunnel.name, "tunnel tersambung");
            update(&|s| {
                s.state = State::Connected;
                s.last_error = None;
            });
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
