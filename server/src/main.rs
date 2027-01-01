mod account;
mod auth;
mod config;
mod connections;
mod db;
mod import;
mod ingest;
mod mail;
mod spam;
mod sql;
mod store;
mod tags;
mod totp;
mod tunnel;
mod ui;
mod users;

use std::{sync::Arc, time::Duration};

use anyhow::{Context, Result};
use tokio::{net::TcpListener, signal::unix::{SignalKind, signal}, sync::watch};

fn write_private(path: &std::path::Path, text: &str) -> std::io::Result<()> {
    use std::{io::Write, os::unix::fs::OpenOptionsExt};
    std::fs::OpenOptions::new().write(true).create_new(true).mode(0o600).open(path)?.write_all(text.as_bytes())
}

async fn open_db(config: &config::Config, sqlite: &std::path::Path, exclusive: bool) -> Result<db::Db> {
    let Some(url) = &config.database.url else { return db::Db::open(sqlite) };
    // Postgres bisa menyala belakangan, misalnya setelah server dimulai ulang.
    for attempt in 1.. {
        match db::Db::open_postgres(sql::PgOptions::new(url, config.database.ca.as_deref(), exclusive)?).await {
            Err(e) if attempt < 10 => tracing::warn!("Postgres belum siap: {e:#}"),
            result => return result.context("tidak bisa memakai Postgres"),
        }
        tokio::time::sleep(Duration::from_secs(3)).await;
    }
    unreachable!()
}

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
    let sqlite = config.data_dir.join("mail.db");
    let command = std::env::args().nth(2);
    let db = open_db(&config, &sqlite, command.as_deref() != Some("reset-2fa")).await?;
    match command.as_deref() {
        None => {}
        // Jalan terakhir kalau satu-satunya super admin kehilangan HP dan kode pemulihannya.
        Some("reset-2fa") => {
            let login = std::env::args().nth(3).context("tulis emailnya: mailto-server <config> reset-2fa <email>")?;
            db.reset_totp_by_login(login.to_lowercase()).await?.map_err(anyhow::Error::msg)?;
            println!("Verifikasi dua langkah untuk {login} sudah dimatikan.");
            return Ok(());
        }
        Some("import-sqlite") => {
            anyhow::ensure!(config.database.url.is_some(), "isi dulu alamat Postgres tujuannya di MAILTO_DATABASE_URL");
            let mails = import::run(&sqlite, &db).await?;
            println!("Selesai. {mails} email dan semua akun sudah ada di Postgres. {} tetap disimpan.", sqlite.display());
            return Ok(());
        }
        Some(other) => anyhow::bail!("perintah tidak dikenal: {other}"),
    }
    let store = store::Store::new(&config.s3);
    let setup_code = config.data_dir.join("setup-code.txt");
    if !db.setup_done().await? {
        if config.database.url.is_some() && sqlite.exists() {
            tracing::warn!("Postgres masih kosong, tetapi ada {} dari pemasangan sebelumnya. Untuk memindahkan isinya, jalankan perintah import-sqlite", sqlite.display());
        }
        if !setup_code.exists() {
            write_private(&setup_code, &auth::readable_code()?).context("tidak bisa menulis kode setup")?;
        }
        let code = std::fs::read_to_string(&setup_code)?;
        tracing::info!("belum ada admin. Buka inbox, lalu masukkan kode setup: {}", code.trim());
    }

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
    let vault = connections::Vault::new(&config.s3.secret_key);
    if db.import_config(&vault, &config).await? {
        tracing::info!("tunnel dan akun dari config.toml sudah dipindah ke Pengaturan");
    }
    db.link_old_domains().await?;
    let tunnels = tunnel::Tunnels::new(config.cloudflared.clone(), stopped.clone());
    let saved = db.tunnels(&vault).await?;
    for name in connections::ignored(&config, &saved, &db.sources().await?) {
        tracing::warn!("{name} di config.toml diabaikan. Atur dari Pengaturan > Koneksi");
    }
    for t in saved {
        match t.token {
            Some(token) => tunnels.start(t.id, t.name, token).await,
            None => tracing::error!("token tunnel {} tidak bisa dibuka karena kunci S3 berubah. Tempel ulang di Pengaturan", t.name),
        }
    }

    let instance = auth::token()?;
    let inbox = std::sync::RwLock::new(db.inbox().await?);
    let ingest_app = ingest::router(Arc::new(ingest::Ingest::new(db.clone(), store.clone(), instance.clone())));
    tracing::info!("inbox: http://{}", config.ui.listen);
    tracing::info!("ingest untuk tunnel: http://{}", config.ingest.listen);
    let ui_app = ui::router(Arc::new(ui::Ui { db, store, config: config.ui, tunnels: tunnels.clone(), vault, instance, limiter: Default::default(), setup_code, inbox }));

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
    tunnels.join().await;
    Ok(())
}
