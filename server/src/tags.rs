//! Tag dan filter otomatis. Keduanya milik tiap user: orang lain yang membaca alamat yang sama tidak melihatnya.

use axum::{
    Extension, Json, Router,
    extract::{Path, State},
    http::StatusCode,
    response::{IntoResponse, Response},
    routing::{get, post, put},
};
use crate::sql::{self, Connection, OptionalExtension, named_params, params};
use serde::{Deserialize, Serialize};
use serde_json::json;
use std::{collections::HashMap, sync::Arc};

use crate::{
    account::{bad, done},
    db::{Db, VISIBLE},
    ui::{App, Result, Ui, find},
    users::{Checked, User},
};

pub const SCHEMA_7: &str = "
    BEGIN;
    CREATE TABLE tags (
        id INTEGER PRIMARY KEY AUTOINCREMENT, -- id lama tidak dipakai ulang
        user_id INTEGER NOT NULL REFERENCES users ON DELETE CASCADE,
        name TEXT NOT NULL COLLATE NOCASE,
        color TEXT NOT NULL,
        UNIQUE (user_id, name)
    );
    CREATE TABLE message_tags (
        tag_id INTEGER NOT NULL REFERENCES tags ON DELETE CASCADE,
        seq INTEGER NOT NULL,
        PRIMARY KEY (tag_id, seq)
    ) WITHOUT ROWID;
    CREATE INDEX message_tags_seq ON message_tags (seq);
    -- Isian kosong berarti bebas; yang diisi harus cocok semuanya.
    CREATE TABLE tag_filters (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        tag_id INTEGER NOT NULL REFERENCES tags ON DELETE CASCADE,
        sender TEXT NOT NULL,
        recipient TEXT NOT NULL,
        words TEXT NOT NULL,
        UNIQUE (tag_id, sender, recipient, words)
    );
    PRAGMA user_version = 7;
    COMMIT;";

/// Tag bisa berada di bawah tag lain. Menghapus induknya menaikkan anaknya, bukan ikut menghapus.
pub const SCHEMA_8: &str = "
    BEGIN;
    ALTER TABLE tags ADD COLUMN parent INTEGER REFERENCES tags ON DELETE SET NULL;
    CREATE INDEX tags_parent ON tags (parent);
    PRAGMA user_version = 8;
    COMMIT;";

const COLORS: [&str; 8] = ["red", "orange", "yellow", "green", "teal", "blue", "purple", "pink"];
const MAX_TAGS: i64 = 50;
/// Induk, anak, cucu.
const MAX_DEPTH: usize = 3;
const MAX_FILTERS: i64 = 50;
const GONE: &str = "Tag tidak ditemukan";

#[derive(Serialize)]
pub struct Tag {
    pub id: i64,
    pub name: String,
    pub color: String,
    pub parent: Option<i64>,
    /// Termasuk email di tag-tag di bawahnya, masing-masing dihitung sekali.
    pub unread: i64,
    pub filters: Vec<TagFilter>,
}

#[derive(Serialize)]
pub struct TagFilter {
    pub id: i64,
    pub sender: String,
    pub recipient: String,
    pub words: String,
}

/// Memasang tag sesuai filter: satu email baru untuk semua filter, atau satu filter baru untuk semua email.
/// Hanya email di alamat yang dibaca pemilik tag.
pub fn apply(c: &Connection, seq: Option<i64>, filter: Option<i64>) -> sql::Result<usize> {
    c.execute(
        "INSERT INTO message_tags (tag_id, seq)
         SELECT f.tag_id, m.seq
         FROM tag_filters f
         JOIN tags t ON t.id = f.tag_id
         JOIN address_users au ON au.user_id = t.user_id
         JOIN messages m ON m.address = au.address
         JOIN messages_fts x ON x.rowid = m.seq
         WHERE (:seq IS NULL OR m.seq = :seq) AND (:filter IS NULL OR f.id = :filter)
           AND (f.recipient = '' OR m.address = f.recipient)
           AND (f.sender = '' OR instr(lower(m.from_name || ' ' || m.from_addr || ' ' || m.mail_from), lower(f.sender)) > 0)
           AND (f.words = '' OR instr(lower(x.subject || ' ' || x.body), lower(f.words)) > 0)
         ON CONFLICT DO NOTHING",
        named_params! { ":seq": seq, ":filter": filter },
    )
}

fn owns(c: &Connection, user: i64, tag: i64) -> sql::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM tags WHERE id = ? AND user_id = ?)", [tag, user], |r| r.get(0))
}

fn name_taken(c: &Connection, user: i64, name: &str, except: i64) -> sql::Result<bool> {
    c.query_row("SELECT EXISTS (SELECT 1 FROM tags WHERE user_id = ? AND lower(name) = lower(?) AND id <> ?)", params![user, name, except], |r| r.get(0))
}

/// Induk harus milik orang yang sama, bukan turunannya sendiri, dan susunannya tidak terlalu dalam.
fn check_parent(c: &Connection, user: i64, id: Option<i64>, parent: Option<i64>) -> sql::Result<Checked<()>> {
    let Some(parent) = parent else { return Ok(Ok(())) };
    let parents: HashMap<i64, Option<i64>> = c
        .prepare("SELECT id, parent FROM tags WHERE user_id = ?")?
        .query_map([user], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<sql::Result<_>>()?;
    if !parents.contains_key(&parent) {
        return Ok(Err(GONE));
    }
    // Dari sebuah tag ke atas, termasuk dirinya. Dibatasi, jadi selalu berhenti.
    let up = |from: i64| std::iter::successors(Some(from), |t| parents.get(t).copied().flatten()).take(MAX_TAGS as usize);
    if id.is_some_and(|id| up(parent).any(|t| t == id)) {
        return Ok(Err("Tag tidak bisa berada di bawah dirinya sendiri"));
    }
    let below = id.map_or(1, |id| parents.keys().filter_map(|t| up(*t).position(|x| x == id)).max().unwrap_or(0) + 1);
    Ok(if up(parent).count() + below > MAX_DEPTH { Err("Tag hanya bisa sampai tiga tingkat") } else { Ok(()) })
}

impl Db {
    pub async fn tags(&self, user: i64) -> anyhow::Result<Vec<Tag>> {
        self.call(move |c| {
            let mut tags = c
                .prepare(&format!(
                    "WITH RECURSIVE tree (root, id) AS (
                       SELECT id, id FROM tags WHERE user_id = :user
                       UNION ALL SELECT tree.root, c.id FROM tree JOIN tags c ON c.parent = tree.id)
                     SELECT t.id, t.name, t.color, t.parent,
                       (SELECT count(DISTINCT m.seq) FROM tree JOIN message_tags mt ON mt.tag_id = tree.id JOIN messages m ON m.seq = mt.seq
                        WHERE tree.root = t.id AND m.folder = 'inbox' AND {VISIBLE}
                          AND NOT EXISTS (SELECT 1 FROM reads r WHERE r.user_id = :user AND r.seq = m.seq))
                     FROM tags t WHERE t.user_id = :user ORDER BY t.name"
                ))?
                .query_map(named_params! { ":user": user }, |r| {
                    Ok(Tag { id: r.get(0)?, name: r.get(1)?, color: r.get(2)?, parent: r.get(3)?, unread: r.get(4)?, filters: vec![] })
                })?
                .collect::<sql::Result<Vec<_>>>()?;
            let query = c.prepare("SELECT id, sender, recipient, words FROM tag_filters WHERE tag_id = ? ORDER BY id")?;
            for t in &mut tags {
                t.filters = query
                    .query_map([t.id], |r| Ok(TagFilter { id: r.get(0)?, sender: r.get(1)?, recipient: r.get(2)?, words: r.get(3)? }))?
                    .collect::<sql::Result<_>>()?;
            }
            Ok(tags)
        })
        .await
    }

    /// `id` kosong membuat tag baru.
    pub async fn save_tag(&self, user: i64, id: Option<i64>, name: String, color: String, parent: Option<i64>) -> anyhow::Result<Checked<i64>> {
        self.call(move |c| {
            let tx = c.transaction()?;
            if name_taken(&tx, user, &name, id.unwrap_or(0))? {
                return Ok(Err("Nama tag ini sudah dipakai"));
            }
            if let Err(e) = check_parent(&tx, user, id, parent)? {
                return Ok(Err(e));
            }
            let id = match id {
                Some(id) => {
                    if tx.execute("UPDATE tags SET name = ?, color = ?, parent = ? WHERE id = ? AND user_id = ?", params![name, color, parent, id, user])? == 0 {
                        return Ok(Err(GONE));
                    }
                    id
                }
                None => {
                    let count: i64 = tx.query_row("SELECT count(*) FROM tags WHERE user_id = ?", [user], |r| r.get(0))?;
                    if count >= MAX_TAGS {
                        return Ok(Err("Tag sudah terlalu banyak. Hapus yang tidak dipakai dulu."));
                    }
                    tx.execute("INSERT INTO tags (user_id, name, color, parent) VALUES (?, ?, ?, ?)", params![user, name, color, parent])?;
                    tx.last_id()?
                }
            };
            tx.commit()?;
            Ok(Ok(id))
        })
        .await
    }

    pub async fn delete_tag(&self, user: i64, id: i64) -> anyhow::Result<()> {
        self.call(move |c| c.execute("DELETE FROM tags WHERE id = ? AND user_id = ?", [id, user])).await?;
        Ok(())
    }

    /// Emailnya sudah dipastikan boleh dilihat user ini oleh pemanggil.
    pub async fn set_tag(&self, user: i64, seq: i64, tag: i64, on: bool) -> anyhow::Result<Checked<()>> {
        self.call(move |c| {
            if !owns(c, user, tag)? {
                return Ok(Err(GONE));
            }
            let sql = if on { "INSERT INTO message_tags (tag_id, seq) VALUES (?, ?) ON CONFLICT DO NOTHING" } else { "DELETE FROM message_tags WHERE tag_id = ? AND seq = ?" };
            c.execute(sql, [tag, seq])?;
            Ok(Ok(()))
        })
        .await
    }

    /// `id` kosong membuat filter baru. Mengembalikan jumlah email lama yang ikut diberi tag.
    /// Tag yang sudah terpasang dari syarat lama dibiarkan.
    pub async fn save_tag_filter(&self, user: i64, id: Option<i64>, tag: i64, f: FilterBody) -> anyhow::Result<Checked<usize>> {
        self.call(move |c| {
            let tx = c.transaction()?;
            if !owns(&tx, user, tag)? {
                return Ok(Err(GONE));
            }
            if let Some(id) = id {
                let old: Option<i64> = tx.query_row("SELECT tag_id FROM tag_filters WHERE id = ?", [id], |r| r.get(0)).optional()?;
                if !old.map_or(Ok(false), |t| owns(&tx, user, t))? {
                    return Ok(Err("Filter tidak ditemukan"));
                }
            }
            let (count, same): (i64, bool) = tx.query_row(
                "SELECT count(*), coalesce(max(CASE WHEN sender = ?3 AND recipient = ?4 AND words = ?5 THEN 1 ELSE 0 END), 0) FROM tag_filters WHERE tag_id = ?1 AND id <> ?2",
                params![tag, id.unwrap_or(0), f.sender, f.recipient, f.words],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )?;
            if same {
                return Ok(Err("Filter ini sudah ada"));
            }
            if count >= MAX_FILTERS {
                return Ok(Err("Filter tag ini sudah terlalu banyak"));
            }
            let id = match id {
                Some(id) => {
                    tx.execute("UPDATE tag_filters SET tag_id = ?, sender = ?, recipient = ?, words = ? WHERE id = ?", params![tag, f.sender, f.recipient, f.words, id])?;
                    id
                }
                None => {
                    tx.execute("INSERT INTO tag_filters (tag_id, sender, recipient, words) VALUES (?, ?, ?, ?)", params![tag, f.sender, f.recipient, f.words])?;
                    tx.last_id()?
                }
            };
            let tagged = if f.existing { apply(&tx, None, Some(id))? } else { 0 };
            tx.commit()?;
            Ok(Ok(tagged))
        })
        .await
    }

    pub async fn delete_tag_filter(&self, user: i64, id: i64) -> anyhow::Result<()> {
        self.call(move |c| c.execute("DELETE FROM tag_filters WHERE id = ? AND tag_id IN (SELECT id FROM tags WHERE user_id = ?)", [id, user])).await?;
        Ok(())
    }
}

pub fn routes() -> Router<Arc<Ui>> {
    Router::new()
        .route("/api/tags", get(list).post(create))
        .route("/api/tags/{id}", put(update).delete(remove))
        .route("/api/tags/{id}/filters", post(add_filter))
        .route("/api/tag-filters/{id}", put(update_filter).delete(remove_filter))
        .route("/api/messages/{seq}/tags", post(set))
}

#[derive(Deserialize)]
struct TagBody {
    name: String,
    color: String,
    #[serde(default)]
    parent: Option<i64>,
}

impl TagBody {
    fn check(self) -> Result<(String, String, Option<i64>)> {
        let name = self.name.trim().to_owned();
        if name.is_empty() || name.chars().count() > 30 || name.chars().any(char::is_control) {
            return Err(bad("Nama tag harus 1 sampai 30 huruf"));
        }
        if !COLORS.contains(&self.color.as_str()) {
            return Err(bad("Warna tag tidak dikenal"));
        }
        Ok((name, self.color, self.parent))
    }
}

#[derive(Deserialize)]
pub struct FilterBody {
    pub sender: String,
    pub recipient: String,
    pub words: String,
    /// Berlaku juga untuk email yang sudah ada.
    pub existing: bool,
}

#[derive(Deserialize)]
struct FilterUpdate {
    tag: i64,
    #[serde(flatten)]
    filter: FilterBody,
}

#[derive(Deserialize)]
struct SetBody {
    tag: i64,
    on: bool,
}

async fn list(State(ui): App, Extension(user): Extension<User>) -> Result<Response> {
    Ok(Json(ui.db.tags(user.id).await?).into_response())
}

async fn create(State(ui): App, Extension(user): Extension<User>, Json(b): Json<TagBody>) -> Result<Response> {
    let (name, color, parent) = b.check()?;
    let id = ui.db.save_tag(user.id, None, name, color, parent).await?.map_err(bad)?;
    Ok(Json(json!({ "id": id })).into_response())
}

async fn update(State(ui): App, Extension(user): Extension<User>, Path(id): Path<i64>, Json(b): Json<TagBody>) -> Result<StatusCode> {
    let (name, color, parent) = b.check()?;
    done(ui.db.save_tag(user.id, Some(id), name, color, parent).await?.map(|_| ()))
}

async fn remove(State(ui): App, Extension(user): Extension<User>, Path(id): Path<i64>) -> Result<StatusCode> {
    ui.db.delete_tag(user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn add_filter(State(ui): App, Extension(user): Extension<User>, Path(tag): Path<i64>, Json(b): Json<FilterBody>) -> Result<Response> {
    save_filter(&ui, user.id, None, tag, b).await
}

async fn update_filter(State(ui): App, Extension(user): Extension<User>, Path(id): Path<i64>, Json(b): Json<FilterUpdate>) -> Result<Response> {
    save_filter(&ui, user.id, Some(id), b.tag, b.filter).await
}

async fn save_filter(ui: &Ui, user: i64, id: Option<i64>, tag: i64, mut b: FilterBody) -> Result<Response> {
    for field in [&mut b.sender, &mut b.recipient, &mut b.words] {
        *field = field.trim().to_lowercase();
        if field.chars().count() > 200 {
            return Err(bad("Isi filter terlalu panjang"));
        }
    }
    if b.sender.is_empty() && b.recipient.is_empty() && b.words.is_empty() {
        return Err(bad("Isi paling sedikit satu syarat"));
    }
    let tagged = ui.db.save_tag_filter(user, id, tag, b).await?.map_err(bad)?;
    Ok(Json(json!({ "tagged": tagged })).into_response())
}

async fn remove_filter(State(ui): App, Extension(user): Extension<User>, Path(id): Path<i64>) -> Result<StatusCode> {
    ui.db.delete_tag_filter(user.id, id).await?;
    Ok(StatusCode::NO_CONTENT)
}

async fn set(State(ui): App, Extension(user): Extension<User>, Path(seq): Path<i64>, Json(b): Json<SetBody>) -> Result<StatusCode> {
    find(&ui, user.id, seq).await?;
    done(ui.db.set_tag(user.id, seq, b.tag, b.on).await?)
}
