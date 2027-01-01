import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import worker from "../src/index";
import { handleEmail, prepareDatabase, requeueOrphans, retryDue, targetList } from "../src/relay";

const realFetch = globalThis.fetch;
let db: Database;
let objects: Map<string, { data: ArrayBuffer; meta: any; uploaded: Date }>;
let env: any;
let failInsert = false;
let calls: string[];
let onCheck: (url: string, init: any) => Response;

// Tabel di akun yang dipasang sebelum Worker membuat tabelnya sendiri.
const OLD_SCHEMA = `
CREATE TABLE queue (id TEXT PRIMARY KEY, r2_key TEXT NOT NULL, mail_from TEXT NOT NULL, rcpt_to TEXT NOT NULL, size INTEGER NOT NULL, received_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0, next_attempt_at INTEGER NOT NULL, last_error TEXT);
CREATE INDEX queue_due ON queue (next_attempt_at);
CREATE TABLE usage (key TEXT PRIMARY KEY, value INTEGER NOT NULL);
ALTER TABLE usage ADD COLUMN count INTEGER NOT NULL DEFAULT 0;
CREATE TABLE counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID;
CREATE TABLE blocks (value TEXT PRIMARY KEY) WITHOUT ROWID;`;

const row = () => db.query("SELECT * FROM queue").get() as any;
const pendingBytes = () => (db.query("SELECT value FROM usage WHERE key = 'pending_bytes'").get() as any)?.value;
const makeDue = () => db.run("UPDATE queue SET next_attempt_at = 0");
const BODY = "Subject: hai\r\n\r\nisi";
let rejected: string | undefined;
const mail = (o: { from?: string; to?: string; header?: string; size?: number } = {}) =>
  ({
    from: o.from ?? "a@luar.com",
    to: o.to ?? "rahasia@domainku.com",
    headers: new Headers({ from: o.header ?? "" }),
    rawSize: o.size ?? BODY.length,
    raw: new Response(BODY).body,
    setReject: (reason: string) => void (rejected = reason),
  }) as any;
const receive = async (m = mail()) => (await handleEmail(m, env))!();
const ack = (init: any) => {
  const m = JSON.parse(decodeURIComponent(init.headers["x-mail-meta"]));
  return Response.json({ ok: true, id: m.id, size: m.size });
};
const onFetch = (fn: (url: string, init: any) => Response | Promise<Response>) => {
  globalThis.fetch = (async (url: any, init: any) => {
    if (String(url).endsWith("/check")) return onCheck(String(url), init);
    calls.push(String(url));
    return fn(String(url), init);
  }) as any;
};

beforeEach(() => {
  calls = [];
  onCheck = () => new Response("", { status: 530 });
  onFetch(() => new Response("", { status: 530 }));
  failInsert = false;
  rejected = undefined;
  db = new Database(":memory:");
  db.exec(OLD_SCHEMA);
  objects = new Map();
  env = {
    TARGETS: JSON.stringify([
      { url: "https://satu.test/ingest", secret: "s1" },
      { url: "https://dua.test/ingest", secret: "s2" },
    ]),
    DB: {
      // Transaksi, seperti batch() di D1
      batch: async (list: any[]) => {
        db.exec("BEGIN");
        try {
          const out = list.map((s) => s.sync());
          db.exec("COMMIT");
          return out;
        } catch (e) {
          db.exec("ROLLBACK");
          throw e;
        }
      },
      prepare: (sql: string) => ({
        sync: () => ({ results: db.query(sql).all() }),
        first: async (col: string) => (db.query(sql).get() as any)?.[col] ?? null,
        bind: (...args: any[]) => ({
          sync: () => {
            if (failInsert && sql.startsWith("INSERT INTO queue")) throw new Error("D1 mati");
            return { results: db.query(sql).all(...args) };
          },
          first: async () => db.query(sql).get(...args),
          run: async () => {
            return { meta: { changes: db.query(sql).run(...args).changes } };
          },
          all: async () => ({ results: db.query(sql).all(...args) }),
        }),
      }),
    },
    BUCKET: {
      put: async (k: string, data: ArrayBuffer, o: any) =>
        void objects.set(k, { data, meta: o.customMetadata, uploaded: new Date() }),
      get: async (k: string) => (objects.has(k) ? { arrayBuffer: async () => objects.get(k)!.data } : null),
      head: async (k: string) => objects.get(k) ?? null,
      delete: async (k: string) => void objects.delete(k),
      list: async () => ({
        truncated: false,
        objects: [...objects].map(([key, o]) => ({
          key, size: o.data.byteLength, uploaded: o.uploaded, customMetadata: o.meta,
        })),
      }),
    },
  };
});
afterEach(() => void (globalThis.fetch = realFetch));

test("terkirim: R2 dan D1 bersih", async () => {
  onFetch((_, init) => ack(init));
  await receive();
  expect(calls).toEqual(["https://satu.test/ingest"]);
  expect(objects.size).toBe(0);
  expect(row()).toBeNull();
});

test("tunnel pertama mati: pindah ke tunnel kedua dengan secret-nya", async () => {
  onFetch((url, init) => {
    if (url.includes("satu")) return new Response("error 1033", { status: 530 });
    expect(init.headers.authorization).toBe("Bearer s2");
    return ack(init);
  });
  await receive();
  expect(calls.length).toBe(2);
  expect(row()).toBeNull();
});

test("semua tunnel mati: disimpan, lalu cron mengirim dan membersihkan", async () => {
  onFetch(() => { throw new Error("putus"); });
  await receive();
  expect(objects.size).toBe(1);
  expect(row()).toMatchObject({ status: "pending", attempts: 1, rcpt_to: "rahasia@domainku.com" });

  onFetch((_, init) => ack(init));
  await retryDue(env);
  expect(objects.size).toBe(1); // belum jatuh tempo
  makeDue();
  await retryDue(env);
  expect(objects.size).toBe(0);
  expect(row()).toBeNull();
});

test("HTTP 200 tanpa ACK yang cocok tidak menghapus apa pun", async () => {
  for (const reply of [() => new Response("<html>Login</html>"), () => Response.json({ ok: true, id: "lain", size: 1 })]) {
    onFetch(reply);
    await receive();
  }
  expect(objects.size).toBe(2);
});

test("cron berhenti di email pertama saat tunnel mati", async () => {
  onFetch(() => new Response("", { status: 530 }));
  for (let i = 0; i < 3; i++) await handleEmail(mail(), env);
  makeDue();
  await retryDue(env);
  expect(calls.length).toBe(2); // satu email, dua tunnel
});

test("email yang ditolak server tidak menahan email lain", async () => {
  for (let i = 0; i < 2; i++) await handleEmail(mail(), env);
  makeDue();
  let first: string | undefined;
  onFetch((_, init) => {
    const id = JSON.parse(decodeURIComponent(init.headers["x-mail-meta"])).id;
    first ??= id;
    return id === first ? Response.json({ ok: false, error: "x" }, { status: 503 }) : ack(init);
  });
  await retryDue(env);
  expect(db.query("SELECT count(*) n FROM queue").get()).toEqual({ n: 1 });
});

test("D1 gagal: error diteruskan ke pengirim dan R2 dibersihkan", async () => {
  failInsert = true;
  await expect(handleEmail(mail(), env)).rejects.toThrow("D1 mati");
  expect(objects.size).toBe(0);
});

test("TARGETS rusak tidak menghilangkan email", async () => {
  env.TARGETS = "bukan json";
  await receive();
  expect(objects.size).toBe(1);
  expect(row().attempts).toBe(1);
});

test("status delivered hanya dibersihkan, tidak dikirim ulang", async () => {
  await handleEmail(mail(), env);
  db.run("UPDATE queue SET status = 'delivered', next_attempt_at = 0");
  onFetch(() => { throw new Error("tidak boleh dipanggil"); });
  await retryDue(env);
  expect(calls.length).toBe(0);
  expect(objects.size).toBe(0);
  expect(row()).toBeNull();
});

test("file R2 lama tanpa baris D1 masuk antrean lagi", async () => {
  await handleEmail(mail(), env);
  const before = row();
  db.run("DELETE FROM queue");
  await requeueOrphans(env);
  expect(row()).toBeNull(); // masih baru
  for (const o of objects.values()) o.uploaded = new Date(0);
  await requeueOrphans(env);
  expect(row()).toMatchObject({ id: before.id, rcpt_to: before.rcpt_to, received_at: before.received_at });
});

test("antrean penuh ditolak sementara sebelum menulis ke R2, lalu menerima lagi setelah kosong", async () => {
  env.MAX_PENDING_MB = "0.00003"; // 30 byte, satu email = 19 byte
  await handleEmail(mail(), env);
  await expect(handleEmail(mail(), env)).rejects.toThrow("ukuran antrean");
  expect(objects.size).toBe(1);
  expect(pendingBytes()).toBe(19);

  onFetch((_, init) => ack(init));
  makeDue();
  await retryDue(env);
  expect(db.query("SELECT value, count FROM usage WHERE key = 'pending_bytes'").get()).toEqual({ value: 0, count: 0 });
  env.MAX_PENDING_MB = "";
  env.MAX_PENDING_EMAILS = "1";
  await handleEmail(mail(), env);
  await expect(handleEmail(mail(), env)).rejects.toThrow("jumlah antrean");
  expect(objects.size).toBe(1);
});

test("batas harian: total, per domain, per pengirim, dan tidak menulis setelah tercapai", async () => {
  env.MAX_PER_SENDER_PER_DAY = "1";
  env.MAX_PER_DOMAIN_PER_DAY = "2";
  env.MAX_EMAILS_PER_DAY = "3";
  const from = (n: number, to = "x@satu.com") => handleEmail(mail({ from: `p${n}@luar.com`, to }), env);
  await from(1);
  await expect(from(1)).rejects.toThrow("per pengirim");
  await from(2);
  await expect(from(3)).rejects.toThrow("per domain");
  await from(3, "x@DUA.com"); // domain lain tidak ikut terkena
  const before = db.query("SELECT * FROM counters").all();
  await expect(from(4, "x@tiga.com")).rejects.toThrow("harian tercapai");
  expect(db.query("SELECT * FROM counters").all()).toEqual(before);
  expect(objects.size).toBe(3);
});

test("terlalu besar dan diblokir: ditolak permanen, tidak disimpan", async () => {
  expect(await handleEmail(mail({ size: 26 * 1024 * 1024 }), env)).toBeNull();
  expect(rejected).toBe("Message too large");
  db.run("INSERT INTO blocks VALUES ('from:jahat@x.com'), ('from:@spam.net'), ('to:info@domainku.com')");
  for (const m of [
    { from: "JAHAT@x.com" },
    { from: "bounce@mailer.com", header: '"Bank" <jahat@X.com>' },
    { from: "siapa@spam.net" },
    { to: "Info@domainku.com" },
  ]) {
    rejected = undefined;
    expect(await handleEmail(mail(m), env)).toBeNull();
    expect(rejected as any).toBe("Message refused");
  }
  expect(objects.size).toBe(0);
  expect(db.query("SELECT count(*) n FROM counters").get()).toEqual({ n: 0 });
  expect(await handleEmail(mail({ from: "baik@x.com" }), env)).not.toBeNull();
});

test("daftar blokir dari ACK diterapkan, dan versinya dikirim pada email berikutnya", async () => {
  const versions: number[] = [];
  let rules: any = { version: 5, block: ["from:a@luar.com", "bukan aturan", 7], unblock: [] };
  onFetch((_, init) => {
    const m = JSON.parse(decodeURIComponent(init.headers["x-mail-meta"]));
    versions.push(m.rules_version);
    return Response.json({ ok: true, id: m.id, size: m.size, rules });
  });
  await receive();
  expect(db.query("SELECT value FROM blocks").all()).toEqual([{ value: "from:a@luar.com" }]);
  expect(await handleEmail(mail(), env)).toBeNull();
  rules = { version: 6, block: [], unblock: ["from:a@luar.com"] };
  await receive(mail({ from: "b@luar.com" }));
  await receive();
  expect(versions).toEqual([0, 5, 6]);
});

test("jumlah byte tertunda tidak berubah kalau D1 gagal menyimpan", async () => {
  await handleEmail(mail(), env);
  failInsert = true;
  await expect(handleEmail(mail(), env)).rejects.toThrow();
  expect(pendingBytes()).toBe(19);
});

test("alamat tidak terdaftar ditolak tanpa menulis apa pun", async () => {
  const asked: string[] = [];
  onCheck = (url, init) => {
    asked.push(`${url} ${init.headers.authorization} ${init.body}`);
    return Response.json({ ok: true, known: false });
  };
  expect(await handleEmail(mail({ to: "Asal@domainku.com" }), env)).toBeNull();
  expect(rejected).toBe("Address not found");
  expect(asked).toEqual(['https://satu.test/check Bearer s1 {"to":"asal@domainku.com"}']);
  expect(objects.size).toBe(0);
  expect(db.query("SELECT count(*) n FROM counters").get()).toEqual({ n: 0 });
});

test("alamat tetap diterima kalau terdaftar atau server tidak menjawab dengan jelas", async () => {
  const replies = [
    () => Response.json({ ok: true, known: true }),
    () => Response.json({ ok: false, error: "secret salah" }, { status: 401 }),
    () => Response.json({ known: false }),
    () => new Response("<html>Login</html>"),
    () => { throw new Error("putus"); },
  ];
  for (const reply of replies) {
    onCheck = reply;
    expect(await handleEmail(mail(), env)).toBeFunction();
  }
  expect(rejected).toBeUndefined();
  expect(objects.size).toBe(replies.length);
});

test("tunnel pertama mati: alamat ditanyakan lewat tunnel kedua", async () => {
  onCheck = (url) => (url.includes("satu") ? new Response("", { status: 530 }) : Response.json({ ok: true, known: false }));
  expect(await handleEmail(mail(), env)).toBeNull();
  expect(rejected).toBe("Address not found");
});

test("database kosong: tabel dibuat sendiri, gagal sekali dicoba lagi, dan aman untuk tabel lama", async () => {
  const columns = () =>
    ["queue", "usage", "counters", "blocks"].map((t) => db.query(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info('${t}')`).all());
  const old = columns();
  db = new Database(":memory:");
  const batch = env.DB.batch;
  env.DB.batch = async () => {
    throw new Error("D1 mati");
  };
  await expect(worker.email!(mail(), env, {} as any)).rejects.toThrow("D1 mati");
  env.DB.batch = batch;
  onFetch((_, init) => ack(init));
  let sent: Promise<unknown> | undefined;
  await worker.email!(mail(), env, { waitUntil: (p: Promise<unknown>) => void (sent = p) } as any);
  await sent;
  expect(calls).toHaveLength(1);
  expect(objects.size).toBe(0);
  expect(columns()).toEqual(old);
  await prepareDatabase(env);
});

test("tujuan di dalam kode didahulukan, TARGETS tetap dipakai", () => {
  const a = JSON.stringify([{ url: "https://kode.test/ingest", secret: "s1" }]);
  const b = JSON.stringify([{ url: "https://env.test/ingest", secret: "s2" }]);
  const hosts = (code: string, env?: string) => targetList(code, env).map((t) => new URL(t.url).host);
  expect(hosts("__MAILTO_TARGETS__", b)).toEqual(["env.test"]);
  expect(hosts(a)).toEqual(["kode.test"]);
  expect(hosts(a, b)).toEqual(["kode.test", "env.test"]);
  expect(hosts(a, "rusak")).toEqual(["kode.test"]);
  expect(() => hosts("__MAILTO_TARGETS__")).toThrow("TARGETS kosong");
  expect(() => hosts("__MAILTO_TARGETS__", "rusak")).toThrow();
});
