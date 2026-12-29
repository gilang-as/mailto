mod config;
mod db;
mod ingest;
mod mail;
mod spam;
mod store;
mod tunnel;
mod ui;

use std::{sync::Arc, time::Duration};

use anyhow::{Context, Result};
use tokio::{net::TcpListener, signal::unix::{SignalKind, signal}, sync::watch};

#[tokio::main]
async fn main() -> Result<()> {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env().unwrap_or_else(|_| "mailto_server=info".into()),
        )
        .init();

    let path = std::env::args().nth(1).unwrap_or_else(|| "config.toml".into());
    let config = config::Config::load(&path)?;
    std::fs::create_dir_all(&config.data_dir).context("tidak bisa membuat data_dir")?;
    let db = db::Db::open(&config.data_dir.join("mail.db"))?;
    let store = store::Store::new(&config.s3);

    // Port dibuka sebelum tunnel, supaya tunnel tidak pernah menunjuk ke port kosong.
    let ingest_listener = TcpListener::bind(config.ingest.listen).await.context("port ingest")?;
    let ui_listener = TcpListener::bind(config.ui.listen).await.context("port ui")?;

    // RustFS boleh menyusul: selama belum siap, ingest menolak dan email tetap di Cloudflare.
    let bucket = store.clone();
    tokio::spawn(async move {
        while let Err(e) = bucket.ensure_bucket().await {
            tracing::warn!("penyimpanan S3 belum siap: {e:#}");
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
        tracing::info!("penyimpanan S3 siap");
    });

    let (stop, stopped) = watch::channel(false);
    let (tunnels, tasks) = tunnel::start(&config.tunnels, &config.cloudflared, stopped.clone());

    let sources = config.sources.iter().map(|s| s.id.clone()).collect();
    let ingest_app = ingest::router(Arc::new(ingest::Ingest::new(db.clone(), store.clone(), config.sources)));
    tracing::info!("inbox: http://{}", config.ui.listen);
    tracing::info!("ingest untuk tunnel: http://{}", config.ingest.listen);
    let ui_app = ui::router(Arc::new(ui::Ui { db, store, config: config.ui, sources, tunnels }));

    tokio::spawn(async move {
        let mut term = signal(SignalKind::terminate()).expect("handler SIGTERM");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
        tracing::info!("berhenti");
        let _ = stop.send(true);
    });
    let wait = |mut rx: watch::Receiver<bool>| async move {
        let _ = rx.wait_for(|stop| *stop).await;
    };
    let serve = async {
        tokio::try_join!(
            axum::serve(ingest_listener, ingest_app).with_graceful_shutdown(wait(stopped.clone())).into_future(),
            axum::serve(ui_listener, ui_app).with_graceful_shutdown(wait(stopped.clone())).into_future(),
        )
    };
    // Koneksi yang menggantung tidak boleh menahan proses berhenti.
    let deadline = async {
        wait(stopped.clone()).await;
        tokio::time::sleep(Duration::from_secs(10)).await;
    };
    tokio::select! { r = serve => { r?; }, _ = deadline => {} }
    for t in tasks {
        let _ = t.await;
    }
    Ok(())
}
