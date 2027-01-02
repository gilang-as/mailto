mod account;
mod auth;
mod config;
mod connections;
mod db;
mod import;
mod ingest;
mod mail;
mod mcp;
mod spam;
mod sql;
mod stats;
mod store;
mod tags;
mod totp;
mod tunnel;
mod ui;
mod update;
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
    // Postgres can come up later, for example after the server restarts.
    for attempt in 1.. {
        match db::Db::open_postgres(sql::PgOptions::new(url, config.database.ca.as_deref(), exclusive)?).await {
            Err(e) if attempt < 10 => tracing::warn!("Postgres is not ready yet: {e:#}"),
            result => return result.context("cannot use Postgres"),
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
    std::fs::create_dir_all(&config.data_dir).context("cannot create data_dir")?;
    let sqlite = config.data_dir.join("mail.db");
    let command = std::env::args().nth(2);
    let db = open_db(&config, &sqlite, command.as_deref() != Some("reset-2fa")).await?;
    match command.as_deref() {
        None => {}
        // The last resort if the only super admin loses their phone and their backup codes.
        Some("reset-2fa") => {
            let login = std::env::args().nth(3).context("add the email: mailto-server <config> reset-2fa <email>")?;
            db.reset_totp_by_login(login.to_lowercase()).await?.map_err(anyhow::Error::msg)?;
            println!("Two-step verification for {login} is now off.");
            return Ok(());
        }
        Some("import-sqlite") => {
            anyhow::ensure!(config.database.url.is_some(), "first set the address of the target Postgres in MAILTO_DATABASE_URL");
            let mails = import::run(&sqlite, &db).await?;
            println!("Done. {mails} emails and all accounts are now in Postgres. {} was kept.", sqlite.display());
            return Ok(());
        }
        Some(other) => anyhow::bail!("unknown command: {other}"),
    }
    let store = store::Store::new(&config.s3);
    let setup_code = config.data_dir.join("setup-code.txt");
    if !db.setup_done().await? {
        if config.database.url.is_some() && sqlite.exists() {
            tracing::warn!("Postgres is still empty, but there is {} from an earlier installation. To move its content, run the import-sqlite command", sqlite.display());
        }
        if !setup_code.exists() {
            write_private(&setup_code, &auth::readable_code()?).context("cannot write the setup code")?;
        }
        let code = std::fs::read_to_string(&setup_code)?;
        tracing::info!("there is no admin yet. Open the inbox, then enter the setup code: {}", code.trim());
    }

    // Ports open before the tunnels, so a tunnel never points to an empty port.
    let ingest_listener = TcpListener::bind(config.ingest.listen).await.context("port ingest")?;
    let ui_listener = TcpListener::bind(config.ui.listen).await.context("port ui")?;

    // RustFS may come later: until it is ready, ingest refuses and the mail stays in Cloudflare.
    let bucket = store.clone();
    tokio::spawn(async move {
        while let Err(e) = bucket.ensure_bucket().await {
            tracing::warn!("S3 storage is not ready yet: {e:#}");
            tokio::time::sleep(Duration::from_secs(5)).await;
        }
        tracing::info!("S3 storage is ready");
    });

    let (stop, stopped) = watch::channel(false);
    let vault = connections::Vault::new(&config.s3.secret_key);
    if db.import_config(&vault, &config).await? {
        tracing::info!("the tunnels and accounts from config.toml were moved to Manage workspace > Cloudflare");
    }
    db.link_old_domains().await?;
    let tunnels = tunnel::Tunnels::new(config.cloudflared.clone(), stopped.clone());
    let saved = db.tunnels(&vault).await?;
    for name in connections::ignored(&config, &saved, &db.sources().await?) {
        tracing::warn!("{name} in config.toml is ignored. Manage it in Manage workspace > Cloudflare");
    }
    for t in saved.into_iter().filter(|t| t.enabled) {
        match t.token {
            Some(token) => tunnels.start(t.id, t.name, token).await,
            None => tracing::error!("the token of tunnel {} cannot be opened because the S3 keys changed. Paste it again in Manage workspace > Cloudflare", t.name),
        }
    }

    let instance = auth::token()?;
    let ingest_app = ingest::router(Arc::new(ingest::Ingest::new(db.clone(), store.clone(), instance.clone())));
    tracing::info!("Mailto {}", update::VERSION);
    tracing::info!("inbox: http://{}", config.ui.listen);
    tracing::info!("ingest for the tunnel: http://{}", config.ingest.listen);
    let ui_app = ui::router(Arc::new(ui::Ui { db, store, started: users::now(), tunnels: tunnels.clone(), vault, instance, limiter: Default::default(), updater: update::Updater::new(&config.data_dir), setup_code }));

    tokio::spawn(async move {
        let mut term = signal(SignalKind::terminate()).expect("handler SIGTERM");
        tokio::select! { _ = tokio::signal::ctrl_c() => {}, _ = term.recv() => {} }
        tracing::info!("stopped");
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
    // Hanging connections must not keep the process from stopping.
    let deadline = async {
        wait(stopped.clone()).await;
        tokio::time::sleep(Duration::from_secs(10)).await;
    };
    tokio::select! { r = serve => { r?; }, _ = deadline => {} }
    tunnels.join().await;
    Ok(())
}
