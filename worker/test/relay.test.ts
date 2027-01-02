import { Database } from "bun:sqlite";
import { afterEach, beforeEach, expect, test } from "bun:test";
import worker from "../src/index";
import { handleEmail, ping, prepareDatabase, requeueOrphans, retryDue, targetList } from "../src/relay";

const realFetch = globalThis.fetch;
let db: Database;
let objects: Map<string, { data: ArrayBuffer; meta: any; uploaded: Date }>;
let env: any;
let failInsert = false;
let calls: string[];
let onCheck: (url: string, init: any) => Response;

// The tables in an account installed before the Worker created its own tables.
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
const BODY = "Subject: hi\r\n\r\nbody";
let rejected: string | undefined;
const mail = (o: { from?: string; to?: string; header?: string; size?: number } = {}) =>
  ({
    from: o.from ?? "a@outside.com",
    to: o.to ?? "me@domainku.com",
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
      { url: "https://one.test/ingest", secret: "s1" },
      { url: "https://two.test/ingest", secret: "s2" },
    ]),
    DB: {
      // A transaction, like batch() in D1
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
            if (failInsert && sql.startsWith("INSERT INTO queue")) throw new Error("D1 is down");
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

test("delivered: R2 and D1 are clean", async () => {
  onFetch((_, init) => ack(init));
  await receive();
  expect(calls).toEqual(["https://one.test/ingest"]);
  expect(objects.size).toBe(0);
  expect(row()).toBeNull();
});

test("first tunnel down: moves to the second tunnel with its secret", async () => {
  onFetch((url, init) => {
    if (url.includes("one")) return new Response("error 1033", { status: 530 });
    expect(init.headers.authorization).toBe("Bearer s2");
    return ack(init);
  });
  await receive();
  expect(calls.length).toBe(2);
  expect(row()).toBeNull();
});

test("all tunnels down: stored, then cron delivers and cleans up", async () => {
  onFetch(() => { throw new Error("dropped"); });
  await receive();
  expect(objects.size).toBe(1);
  expect(row()).toMatchObject({ status: "pending", attempts: 1, rcpt_to: "me@domainku.com" });

  onFetch((_, init) => ack(init));
  await retryDue(env);
  expect(objects.size).toBe(1); // not due yet
  makeDue();
  await retryDue(env);
  expect(objects.size).toBe(0);
  expect(row()).toBeNull();
});

test("HTTP 200 without a matching ACK deletes nothing", async () => {
  for (const reply of [() => new Response("<html>Login</html>"), () => Response.json({ ok: true, id: "other", size: 1 })]) {
    onFetch(reply);
    await receive();
  }
  expect(objects.size).toBe(2);
});

test("cron stops at the first email while the tunnel is down", async () => {
  onFetch(() => new Response("", { status: 530 }));
  for (let i = 0; i < 3; i++) await handleEmail(mail(), env);
  makeDue();
  await retryDue(env);
  expect(calls.length).toBe(2); // one email, two tunnels
});

test("an email the server refuses does not hold up others", async () => {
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

test("D1 fails: the error goes to the sender and R2 is cleaned", async () => {
  failInsert = true;
  await expect(handleEmail(mail(), env)).rejects.toThrow("D1 is down");
  expect(objects.size).toBe(0);
});

test("damaged TARGETS lose no mail", async () => {
  env.TARGETS = "not json";
  await receive();
  expect(objects.size).toBe(1);
  expect(row().attempts).toBe(1);
});

test("delivered status is only cleaned up, not sent again", async () => {
  await handleEmail(mail(), env);
  db.run("UPDATE queue SET status = 'delivered', next_attempt_at = 0");
  onFetch(() => { throw new Error("must not be called"); });
  await retryDue(env);
  expect(calls.length).toBe(0);
  expect(objects.size).toBe(0);
  expect(row()).toBeNull();
});

test("an old R2 file without a D1 row goes back into the queue", async () => {
  await handleEmail(mail(), env);
  const before = row();
  db.run("DELETE FROM queue");
  await requeueOrphans(env);
  expect(row()).toBeNull(); // still new
  for (const o of objects.values()) o.uploaded = new Date(0);
  await requeueOrphans(env);
  expect(row()).toMatchObject({ id: before.id, rcpt_to: before.rcpt_to, received_at: before.received_at });
});

test("a full queue rejects temporarily before writing to R2, then accepts again once empty", async () => {
  env.MAX_PENDING_MB = "0.00003"; // 30 bytes, one email = 19 bytes
  await handleEmail(mail(), env);
  await expect(handleEmail(mail(), env)).rejects.toThrow("queue is too large");
  expect(objects.size).toBe(1);
  expect(pendingBytes()).toBe(19);

  onFetch((_, init) => ack(init));
  makeDue();
  await retryDue(env);
  expect(db.query("SELECT value, count FROM usage WHERE key = 'pending_bytes'").get()).toEqual({ value: 0, count: 0 });
  env.MAX_PENDING_MB = "";
  env.MAX_PENDING_EMAILS = "1";
  await handleEmail(mail(), env);
  await expect(handleEmail(mail(), env)).rejects.toThrow("too many emails");
  expect(objects.size).toBe(1);
});

test("daily limits: total, per domain, per sender, and no writes once reached", async () => {
  env.MAX_PER_SENDER_PER_DAY = "1";
  env.MAX_PER_DOMAIN_PER_DAY = "2";
  env.MAX_EMAILS_PER_DAY = "3";
  const from = (n: number, to = "x@shop.com") => handleEmail(mail({ from: `p${n}@outside.com`, to }), env);
  await from(1);
  await expect(from(1)).rejects.toThrow("per sender");
  await from(2);
  await expect(from(3)).rejects.toThrow("per domain");
  await from(3, "x@CAFE.com"); // other domains are not affected
  const before = db.query("SELECT * FROM counters").all();
  await expect(from(4, "x@third.com")).rejects.toThrow("daily reached");
  expect(db.query("SELECT * FROM counters").all()).toEqual(before);
  expect(objects.size).toBe(3);
});

test("too large and blocked: rejected permanently, not stored", async () => {
  expect(await handleEmail(mail({ size: 26 * 1024 * 1024 }), env)).toBeNull();
  expect(rejected).toBe("Message too large");
  db.run("INSERT INTO blocks VALUES ('from:evil@x.com'), ('from:@spam.net'), ('to:info@domainku.com')");
  for (const m of [
    { from: "EVIL@x.com" },
    { from: "bounce@mailer.com", header: '"Bank" <evil@X.com>' },
    { from: "anyone@spam.net" },
    { to: "Info@domainku.com" },
  ]) {
    rejected = undefined;
    expect(await handleEmail(mail(m), env)).toBeNull();
    expect(rejected as any).toBe("Message refused");
  }
  expect(objects.size).toBe(0);
  expect(db.query("SELECT count(*) n FROM counters").get()).toEqual({ n: 0 });
  expect(await handleEmail(mail({ from: "good@x.com" }), env)).not.toBeNull();
});

test("the block list from the ACK is applied, and its version is sent with the next email", async () => {
  const versions: number[] = [];
  let rules: any = { version: 5, block: ["from:a@outside.com", "not a rule", 7], unblock: [] };
  onFetch((_, init) => {
    const m = JSON.parse(decodeURIComponent(init.headers["x-mail-meta"]));
    versions.push(m.rules_version);
    return Response.json({ ok: true, id: m.id, size: m.size, rules });
  });
  await receive();
  expect(db.query("SELECT value FROM blocks").all()).toEqual([{ value: "from:a@outside.com" }]);
  expect(await handleEmail(mail(), env)).toBeNull();
  rules = { version: 6, block: [], unblock: ["from:a@outside.com"] };
  await receive(mail({ from: "b@outside.com" }));
  await receive();
  expect(versions).toEqual([0, 5, 6]);
});

test("pending bytes do not change if D1 fails to store", async () => {
  await handleEmail(mail(), env);
  failInsert = true;
  await expect(handleEmail(mail(), env)).rejects.toThrow();
  expect(pendingBytes()).toBe(19);
});

test("an unregistered address is rejected without writing anything", async () => {
  const asked: string[] = [];
  onCheck = (url, init) => {
    asked.push(`${url} ${init.headers.authorization} ${init.body}`);
    return Response.json({ ok: true, known: false });
  };
  expect(await handleEmail(mail({ to: "Random@domainku.com" }), env)).toBeNull();
  expect(rejected).toBe("Address not found");
  expect(asked).toEqual(['https://one.test/check Bearer s1 {"to":"random@domainku.com"}']);
  expect(objects.size).toBe(0);
  expect(db.query("SELECT count(*) n FROM counters").get()).toEqual({ n: 0 });
});

test("an address is accepted if it is registered or the server gives no clear answer", async () => {
  const replies = [
    () => Response.json({ ok: true, known: true }),
    () => Response.json({ ok: false, error: "wrong secret" }, { status: 401 }),
    () => Response.json({ known: false }),
    () => new Response("<html>Login</html>"),
    () => { throw new Error("dropped"); },
  ];
  for (const reply of replies) {
    onCheck = reply;
    expect(await handleEmail(mail(), env)).toBeFunction();
  }
  expect(rejected).toBeUndefined();
  expect(objects.size).toBe(replies.length);
});

test("first tunnel down: the address is checked through the second tunnel", async () => {
  onCheck = (url) => (url.includes("one") ? new Response("", { status: 530 }) : Response.json({ ok: true, known: false }));
  expect(await handleEmail(mail(), env)).toBeNull();
  expect(rejected).toBe("Address not found");
});

test("empty database: tables create themselves, one failure is retried, and old tables are safe", async () => {
  const columns = () =>
    ["queue", "usage", "counters", "blocks"].map((t) => db.query(`SELECT name, type, "notnull", dflt_value, pk FROM pragma_table_info('${t}')`).all());
  const old = columns();
  db = new Database(":memory:");
  const batch = env.DB.batch;
  env.DB.batch = async () => {
    throw new Error("D1 is down");
  };
  await expect(worker.email!(mail(), env, {} as any)).rejects.toThrow("D1 is down");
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

test("the target in the code comes first, TARGETS is still used", () => {
  const a = JSON.stringify([{ url: "https://code.test/ingest", secret: "s1" }]);
  const b = JSON.stringify([{ url: "https://env.test/ingest", secret: "s2" }]);
  const hosts = (code: string, env?: string) => targetList(code, env).map((t) => new URL(t.url).host);
  expect(hosts("__MAILTO_TARGETS__", b)).toEqual(["env.test"]);
  expect(hosts(a)).toEqual(["code.test"]);
  expect(hosts(a, b)).toEqual(["code.test", "env.test"]);
  expect(hosts(a, "broken")).toEqual(["code.test"]);
  expect(() => hosts("__MAILTO_TARGETS__")).toThrow("TARGETS is empty");
  expect(() => hosts("__MAILTO_TARGETS__", "broken")).toThrow();
});

test("a private target goes through the MAILTO binding, also for the address check", async () => {
  env.TARGETS = JSON.stringify([{ url: "http://mailto.internal/ingest", vpc: true, secret: "s" }]);
  const seen: string[] = [];
  env.MAILTO = {
    fetch: async (url: string, init: any) => {
      seen.push(`${url} ${init.headers.authorization}`);
      return url.endsWith("/check") ? Response.json({ ok: true, known: !String(init.body).includes("random") }) : ack(init);
    },
  };
  await receive();
  expect([row(), objects.size]).toEqual([null, 0]);
  await handleEmail(mail({ to: "random@domainku.com" }), env);
  expect(rejected).toBe("Address not found");
  expect(seen).toEqual(["http://mailto.internal/check Bearer s", "http://mailto.internal/ingest Bearer s", "http://mailto.internal/check Bearer s"]);
  expect(calls).toEqual([]);
});

test("a private target without a working binding keeps the email and never uses the internet", async () => {
  env.TARGETS = JSON.stringify([{ url: "http://mailto.internal/ingest", vpc: true, secret: "s" }]);
  await receive();
  expect(row().last_error).toContain("binding MAILTO is missing");
  env.MAILTO = { fetch: async () => { throw new Error("ProxyError: destination_unavailable"); } };
  makeDue();
  await retryDue(env);
  expect(row().last_error).toContain("destination_unavailable");
  expect([objects.size, calls]).toEqual([1, []]);

  env.MAILTO = { fetch: async (_: string, init: any) => ack(init) };
  makeDue();
  await retryDue(env);
  expect([row(), objects.size]).toEqual([null, 0]);
});

test("plain http is refused unless the target is private", () => {
  expect(() => targetList("", JSON.stringify([{ url: "http://mailto.internal/ingest", secret: "s" }]))).toThrow();
});

test("the sign of life uses the first target, and a server that is down does not stop the queue", async () => {
  const seen: string[] = [];
  onCheck = (url, init) => (seen.push(`${url} ${init.headers.authorization} ${init.body}`), Response.json({ ok: true }));
  await ping(env);
  expect(seen).toEqual(['https://one.test/check Bearer s1 {"ping":true}']);

  await receive();
  onCheck = () => { throw new Error("down"); };
  onFetch((_, init) => ack(init));
  makeDue();
  await worker.scheduled!({ cron: "* * * * *" } as any, env, {} as any);
  expect([row(), objects.size]).toEqual([null, 0]);
});
