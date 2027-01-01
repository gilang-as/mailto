//! Satu cara memakai SQLite dan Postgres. Query ditulis sekali dengan `?`, `?1`, atau `:nama`; bedanya diurus di sini.

use std::{cell::RefCell, ops::Deref, path::Path, time::{Duration, Instant}};

use postgres::types::{IsNull, ToSql, Type, private::BytesMut, to_sql_checked};
use rusqlite::types::ValueRef;

#[derive(Debug)]
pub enum Error {
    NoRows,
    Sqlite(rusqlite::Error),
    Postgres(postgres::Error),
    /// Tipe kolom tidak sesuai dengan yang diminta kode.
    Column(usize),
    Other(String),
}
pub type Result<T> = std::result::Result<T, Error>;

impl std::fmt::Display for Error {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        match self {
            Self::NoRows => f.write_str("tidak ada baris"),
            Self::Sqlite(e) => write!(f, "SQLite: {e}"),
            Self::Postgres(e) => match e.as_db_error() {
                Some(d) => write!(f, "Postgres: {} ({})", d.message(), d.code().code()),
                None => write!(f, "Postgres: {e}"),
            },
            Self::Column(i) => write!(f, "isi kolom {i} tidak terduga"),
            Self::Other(e) => f.write_str(e),
        }
    }
}
impl std::error::Error for Error {
    fn source(&self) -> Option<&(dyn std::error::Error + 'static)> {
        match self {
            Self::Postgres(e) => std::error::Error::source(e),
            _ => None,
        }
    }
}
impl From<rusqlite::Error> for Error {
    fn from(e: rusqlite::Error) -> Self {
        Self::Sqlite(e)
    }
}
impl From<postgres::Error> for Error {
    fn from(e: postgres::Error) -> Self {
        Self::Postgres(e)
    }
}

pub trait OptionalExtension<T> {
    fn optional(self) -> Result<Option<T>>;
}
impl<T> OptionalExtension<T> for Result<T> {
    fn optional(self) -> Result<Option<T>> {
        match self {
            Ok(v) => Ok(Some(v)),
            Err(Error::NoRows) => Ok(None),
            Err(e) => Err(e),
        }
    }
}

/// `Null` menyimpan tipenya, karena Postgres perlu tahu tipe setiap isian.
#[derive(Clone, Debug)]
pub enum Value {
    Null(Type),
    Int(i64),
    Text(String),
    Blob(Vec<u8>),
}

impl Value {
    fn kind(&self) -> Type {
        match self {
            Self::Null(t) => t.clone(),
            Self::Int(_) => Type::INT8,
            Self::Text(_) => Type::TEXT,
            Self::Blob(_) => Type::BYTEA,
        }
    }
}

impl ToSql for Value {
    fn to_sql(&self, ty: &Type, out: &mut BytesMut) -> std::result::Result<IsNull, Box<dyn std::error::Error + Sync + Send>> {
        match self {
            Self::Null(_) => Ok(IsNull::Yes),
            Self::Int(n) => n.to_sql(ty, out),
            // Postgres menolak karakter nol. Email boleh berisi apa saja, dan satu karakter tidak boleh menahannya.
            Self::Text(s) if s.contains('\0') => s.replace('\0', "").to_sql(ty, out),
            Self::Text(s) => s.to_sql(ty, out),
            Self::Blob(b) => b.to_sql(ty, out),
        }
    }
    fn accepts(_: &Type) -> bool {
        true
    }
    to_sql_checked!();
}

impl Value {
    fn into_sqlite(self) -> rusqlite::types::Value {
        match self {
            Self::Null(_) => rusqlite::types::Value::Null,
            Self::Int(n) => rusqlite::types::Value::Integer(n),
            Self::Text(s) => rusqlite::types::Value::Text(s),
            Self::Blob(b) => rusqlite::types::Value::Blob(b),
        }
    }
}

pub trait ToValue {
    const KIND: Type;
    fn to_value(&self) -> Value;
}
macro_rules! to_value {
    ($($t:ty, $kind:ident, |$v:ident| $e:expr;)*) => { $(impl ToValue for $t {
        const KIND: Type = Type::$kind;
        fn to_value(&self) -> Value { let $v = self; $e }
    })* };
}
to_value! {
    i64, INT8, |v| Value::Int(*v);
    bool, INT8, |v| Value::Int((*v).into());
    str, TEXT, |v| Value::Text(v.to_owned());
    String, TEXT, |v| Value::Text(v.clone());
    Vec<u8>, BYTEA, |v| Value::Blob(v.clone());
}
impl<T: ToValue + ?Sized> ToValue for &T {
    const KIND: Type = T::KIND;
    fn to_value(&self) -> Value {
        (**self).to_value()
    }
}
impl<T: ToValue> ToValue for Option<T> {
    const KIND: Type = T::KIND;
    fn to_value(&self) -> Value {
        self.as_ref().map_or(Value::Null(T::KIND), ToValue::to_value)
    }
}

#[derive(Default)]
pub struct Params {
    names: Vec<&'static str>,
    values: Vec<Value>,
}
impl Params {
    pub fn named(items: Vec<(&'static str, Value)>) -> Self {
        let (names, values) = items.into_iter().unzip();
        Self { names, values }
    }
}
impl From<Vec<Value>> for Params {
    fn from(values: Vec<Value>) -> Self {
        Self { names: vec![], values }
    }
}
impl<T: ToValue, const N: usize> From<[T; N]> for Params {
    fn from(items: [T; N]) -> Self {
        items.iter().map(ToValue::to_value).collect::<Vec<_>>().into()
    }
}
impl From<()> for Params {
    fn from((): ()) -> Self {
        Self::default()
    }
}

#[macro_export]
macro_rules! params {
    ($($v:expr),* $(,)?) => { vec![$($crate::sql::ToValue::to_value(&$v)),*] };
}
#[macro_export]
macro_rules! named_params {
    ($($n:literal : $v:expr),* $(,)?) => { $crate::sql::Params::named(vec![$(($n, $crate::sql::ToValue::to_value(&$v))),*]) };
}
pub use crate::{named_params, params};

pub struct Row(Vec<Value>);
impl Row {
    pub fn values(&self) -> &[Value] {
        &self.0
    }

    pub fn get<T: FromValue>(&self, i: usize) -> Result<T> {
        self.0.get(i).and_then(T::from_value).ok_or(Error::Column(i))
    }
}

pub trait FromValue: Sized {
    fn from_value(v: &Value) -> Option<Self>;
}
macro_rules! from_value {
    ($($t:ty, $p:pat => $e:expr;)*) => { $(impl FromValue for $t {
        fn from_value(v: &Value) -> Option<Self> { match v { $p => Some($e), _ => None } }
    })* };
}
from_value! {
    i64, Value::Int(n) => *n;
    bool, Value::Int(n) => *n != 0;
    String, Value::Text(s) => s.clone();
    Vec<u8>, Value::Blob(b) => b.clone();
}
impl<T: FromValue> FromValue for Option<T> {
    fn from_value(v: &Value) -> Option<Self> {
        if matches!(v, Value::Null(_)) { Some(None) } else { T::from_value(v).map(Some) }
    }
}

/// Menyeragamkan penanda isian menjadi `{mark}1`, `{mark}2`, dan seterusnya. Teks di dalam kutip tidak disentuh.
fn number_params(sql: &str, names: &[&str], mark: char) -> String {
    let mut out = String::with_capacity(sql.len() + 16);
    let (mut rest, mut next, mut quoted) = (sql, 0, false);
    while let Some(c) = rest.chars().next() {
        rest = &rest[c.len_utf8()..];
        let word = |ok: fn(&char) -> bool| rest.chars().take_while(ok).map(char::len_utf8).sum::<usize>();
        match c {
            '\'' => {
                quoted = !quoted;
                out.push(c);
            }
            '?' if !quoted => {
                let digits = word(char::is_ascii_digit);
                let n = rest[..digits].parse().unwrap_or_else(|_| {
                    next += 1;
                    next
                });
                out.push_str(&format!("{mark}{n}"));
                rest = &rest[digits..];
            }
            ':' if !quoted => {
                let len = word(|c| c.is_ascii_alphanumeric() || *c == '_');
                match names.iter().position(|n| n[1..] == rest[..len]) {
                    Some(i) => out.push_str(&format!("{mark}{}", i + 1)),
                    None => out.push_str(&format!(":{}", &rest[..len])),
                }
                rest = &rest[len..];
            }
            _ => out.push(c),
        }
    }
    out
}

pub struct PgOptions {
    config: postgres::Config,
    tls: tokio_postgres_rustls::MakeRustlsConnect,
    /// Hanya satu server Mailto per database. Perintah sekali jalan seperti reset-2fa tidak perlu mengunci.
    exclusive: bool,
}

impl PgOptions {
    pub fn new(url: &str, ca: Option<&Path>, exclusive: bool) -> anyhow::Result<Self> {
        use anyhow::Context;
        // Pesan kesalahannya tidak menyertakan URL, karena di dalamnya ada password.
        let mut config: postgres::Config = url.parse().map_err(|_| anyhow::anyhow!("alamat Postgres tidak valid. Contoh: postgres://user:password@host:5432/mailto"))?;
        config.application_name("mailto").connect_timeout(Duration::from_secs(10)).keepalives_idle(Duration::from_secs(30)).tcp_user_timeout(Duration::from_secs(30));
        let mut roots = rustls::RootCertStore::empty();
        roots.add_parsable_certificates(rustls_native_certs::load_native_certs().certs);
        if let Some(path) = ca {
            use rustls::pki_types::{CertificateDer, pem::PemObject};
            for cert in CertificateDer::pem_file_iter(path).context("tidak bisa membaca sertifikat Postgres")? {
                roots.add(cert.context("sertifikat Postgres tidak valid")?)?;
            }
        }
        let tls = rustls::ClientConfig::builder_with_provider(rustls::crypto::aws_lc_rs::default_provider().into())
            .with_safe_default_protocol_versions()?
            .with_root_certificates(roots)
            .with_no_client_auth();
        Ok(Self { config, tls: tokio_postgres_rustls::MakeRustlsConnect::new(tls), exclusive })
    }

    fn connect(&self) -> Result<postgres::Client> {
        let mut client = self.config.connect(self.tls.clone())?;
        // ACK ke Worker hanya boleh dikirim setelah transaksi benar-benar di disk.
        client.batch_execute("SET synchronous_commit = on; SET TIME ZONE 'UTC'; SET client_min_messages = warning")?;
        if self.exclusive {
            let free: bool = client.query_one("SELECT pg_try_advisory_lock(72617, hashtext(current_schema()))", &[])?.get(0);
            if !free {
                return Err(Error::Other("database Postgres ini sedang dipakai server Mailto lain".into()));
            }
        }
        Ok(client)
    }
}

pub struct Postgres {
    options: PgOptions,
    client: RefCell<Option<postgres::Client>>,
    used: Instant,
}

impl Drop for Postgres {
    /// Klien Postgres punya runtime sendiri, yang tidak boleh ditutup dari dalam tokio.
    fn drop(&mut self) {
        let client = self.client.get_mut().take();
        let _ = std::thread::spawn(move || drop(client)).join();
    }
}

pub enum Connection {
    Sqlite(rusqlite::Connection),
    Postgres(Box<Postgres>),
}

impl Connection {
    pub fn sqlite(conn: rusqlite::Connection) -> Self {
        Self::Sqlite(conn)
    }

    /// Harus dipanggil dari thread yang boleh menunggu.
    pub fn postgres(options: PgOptions) -> Result<Self> {
        let client = options.connect()?;
        Ok(Self::Postgres(Box::new(Postgres { options, client: RefCell::new(Some(client)), used: Instant::now() })))
    }

    pub fn is_postgres(&self) -> bool {
        matches!(self, Self::Postgres(_))
    }

    /// Menyambung ulang setelah Postgres dimulai ulang atau jaringannya putus.
    pub fn ready(&mut self) -> Result<()> {
        let Self::Postgres(pg) = self else { return Ok(()) };
        let idle = pg.used.elapsed() > Duration::from_secs(5);
        let client = pg.client.get_mut();
        let alive = client.as_mut().is_some_and(|c| !c.is_closed() && (!idle || c.is_valid(Duration::from_secs(5)).is_ok()));
        if !alive {
            // Yang lama dilepas dulu, karena ia memegang kuncinya.
            *client = None;
            *client = Some(pg.options.connect()?);
            tracing::info!("tersambung lagi ke Postgres");
        }
        pg.used = Instant::now();
        Ok(())
    }

    pub fn execute_batch(&self, sql: &str) -> Result<()> {
        match self {
            Self::Sqlite(c) => c.execute_batch(sql)?,
            Self::Postgres(p) => client(&mut p.client.borrow_mut())?.batch_execute(sql)?,
        }
        Ok(())
    }

    pub fn execute(&self, sql: &str, params: impl Into<Params>) -> Result<usize> {
        let p = params.into();
        match self {
            Self::Sqlite(c) => Ok(c.prepare_cached(&for_sqlite(sql, &p))?.execute(rusqlite::params_from_iter(p.values.into_iter().map(Value::into_sqlite)))?),
            Self::Postgres(pg) => Ok(client(&mut pg.client.borrow_mut())?.execute_typed(&for_postgres(sql, &p), &typed(&p.values))? as usize),
        }
    }

    pub fn query(&self, sql: &str, params: impl Into<Params>) -> Result<Vec<Row>> {
        let p = params.into();
        match self {
            Self::Sqlite(c) => {
                let mut statement = c.prepare_cached(&for_sqlite(sql, &p))?;
                let width = statement.column_count();
                let mut rows = statement.query(rusqlite::params_from_iter(p.values.into_iter().map(Value::into_sqlite)))?;
                let mut out = vec![];
                while let Some(r) = rows.next()? {
                    out.push(Row((0..width).map(|i| from_sqlite(r.get_ref(i)?)).collect::<rusqlite::Result<_>>()?));
                }
                Ok(out)
            }
            Self::Postgres(pg) => client(&mut pg.client.borrow_mut())?
                .query_typed(&for_postgres(sql, &p), &typed(&p.values))?
                .iter()
                .map(|r| Ok(Row((0..r.len()).map(|i| from_postgres(r, i)).collect::<Result<_>>()?)))
                .collect(),
        }
    }

    pub fn query_row<T>(&self, sql: &str, params: impl Into<Params>, f: impl FnOnce(&Row) -> Result<T>) -> Result<T> {
        f(self.query(sql, params)?.first().ok_or(Error::NoRows)?)
    }

    pub fn prepare<'a>(&'a self, sql: &'a str) -> Result<Statement<'a>> {
        Ok(Statement { conn: self, sql })
    }

    /// Nomor baris yang baru saja ditambahkan.
    pub fn last_id(&self) -> Result<i64> {
        match self {
            Self::Sqlite(c) => Ok(c.last_insert_rowid()),
            Self::Postgres(_) => self.query_row("SELECT lastval()", (), |r| r.get(0)),
        }
    }

    pub fn transaction(&mut self) -> Result<Transaction<'_>> {
        // Di SQLite kunci tulis diambil sejak awal.
        self.execute_batch(if self.is_postgres() { "BEGIN" } else { "BEGIN IMMEDIATE" })?;
        Ok(Transaction { conn: self, open: true })
    }
}

pub struct Statement<'a> {
    conn: &'a Connection,
    sql: &'a str,
}
impl Statement<'_> {
    /// Semua baris diambil sekaligus, jadi daftar panjang harus dibatasi di query-nya.
    pub fn query_map<T>(&self, params: impl Into<Params>, f: impl FnMut(&Row) -> Result<T>) -> Result<std::vec::IntoIter<Result<T>>> {
        Ok(self.conn.query(self.sql, params)?.iter().map(f).collect::<Vec<_>>().into_iter())
    }
}

pub struct Transaction<'a> {
    conn: &'a Connection,
    open: bool,
}
impl Transaction<'_> {
    pub fn commit(mut self) -> Result<()> {
        self.conn.execute_batch("COMMIT")?;
        self.open = false;
        Ok(())
    }

    /// Bagian yang boleh gagal tanpa membatalkan seluruh transaksi.
    pub fn attempt<T>(&self, f: impl FnOnce(&Connection) -> Result<T>) -> Result<T> {
        self.conn.execute_batch("SAVEPOINT attempt")?;
        let out = f(self.conn);
        self.conn.execute_batch(if out.is_ok() { "RELEASE attempt" } else { "ROLLBACK TO attempt; RELEASE attempt" })?;
        out
    }
}
impl Deref for Transaction<'_> {
    type Target = Connection;
    fn deref(&self) -> &Connection {
        self.conn
    }
}
impl Drop for Transaction<'_> {
    fn drop(&mut self) {
        if !self.open {
            return;
        }
        let done = self.conn.execute_batch("ROLLBACK");
        if let Err(e) = done {
            tracing::warn!("transaksi tidak bisa dibatalkan: {e}");
        }
    }
}

fn client(c: &mut Option<postgres::Client>) -> Result<&mut postgres::Client> {
    c.as_mut().ok_or_else(|| Error::Other("Postgres tidak tersambung".into()))
}

fn typed(values: &[Value]) -> Vec<(&(dyn ToSql + Sync), Type)> {
    values.iter().map(|v| (v as &(dyn ToSql + Sync), v.kind())).collect()
}

fn for_sqlite(sql: &str, p: &Params) -> String {
    if p.names.is_empty() { sql.to_owned() } else { number_params(sql, &p.names, '?') }
}

fn for_postgres(sql: &str, p: &Params) -> String {
    number_params(sql, &p.names, '$').replace("instr(", "strpos(")
}

fn from_sqlite(v: ValueRef<'_>) -> rusqlite::Result<Value> {
    Ok(match v {
        ValueRef::Null => Value::Null(Type::TEXT),
        ValueRef::Integer(n) => Value::Int(n),
        ValueRef::Real(n) => Value::Int(n as i64),
        ValueRef::Text(t) => Value::Text(String::from_utf8_lossy(t).into_owned()),
        ValueRef::Blob(b) => Value::Blob(b.to_vec()),
    })
}

fn from_postgres(r: &postgres::Row, i: usize) -> Result<Value> {
    let t = r.columns()[i].type_();
    let v = if *t == Type::INT8 {
        r.try_get::<_, Option<i64>>(i)?.map(Value::Int)
    } else if *t == Type::INT4 {
        r.try_get::<_, Option<i32>>(i)?.map(|n| Value::Int(n.into()))
    } else if *t == Type::BOOL {
        r.try_get::<_, Option<bool>>(i)?.map(|b| Value::Int(b.into()))
    } else if *t == Type::BYTEA {
        r.try_get::<_, Option<Vec<u8>>>(i)?.map(Value::Blob)
    } else {
        r.try_get::<_, Option<String>>(i)?.map(Value::Text)
    };
    Ok(v.unwrap_or(Value::Null(Type::TEXT)))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn numbers_params() {
        assert_eq!(number_params("a = ? AND b = '?:x' AND c = ?", &[], '$'), "a = $1 AND b = '?:x' AND c = $2");
        assert_eq!(number_params("?2 ?1 ?2", &[], '$'), "$2 $1 $2");
        assert_eq!(number_params(":user, :unread, :user", &[":user", ":unread"], '?'), "?1, ?2, ?1");
    }
}
