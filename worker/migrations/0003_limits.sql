-- Jumlah email tertunda, berdampingan dengan byte-nya di baris 'pending_bytes'.
ALTER TABLE usage ADD COLUMN count INTEGER NOT NULL DEFAULT 0;
DELETE FROM usage WHERE key LIKE 'day:%';
-- Penghitung harian: '<tanggal>:all', '<tanggal>:d:<domain>', '<tanggal>:s:<pengirim>'.
CREATE TABLE counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID;
-- 'from:a@x.com', 'from:@x.com', atau 'to:info@domainku.com'. Diisi otomatis dari inbox.
CREATE TABLE blocks (value TEXT PRIMARY KEY) WITHOUT ROWID;
