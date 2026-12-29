CREATE TABLE queue (
  id              TEXT PRIMARY KEY,
  r2_key          TEXT NOT NULL,
  mail_from       TEXT NOT NULL,
  rcpt_to         TEXT NOT NULL,
  size            INTEGER NOT NULL,
  received_at     TEXT NOT NULL,
  status          TEXT NOT NULL DEFAULT 'pending', -- pending | delivered (tinggal dihapus)
  attempts        INTEGER NOT NULL DEFAULT 0,
  next_attempt_at INTEGER NOT NULL,                -- epoch ms, sekaligus kunci agar tidak diproses ganda
  last_error      TEXT
);
CREATE INDEX queue_due ON queue (next_attempt_at);
