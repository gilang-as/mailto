export interface Env {
  DB: D1Database;
  BUCKET: R2Bucket;
  /** VPC Service that leads through the tunnel to the server, for targets with `vpc`. The tunnel then needs no public address. */
  MAILTO?: Fetcher;
  /** Secret JSON: Target[], for those who install with Wrangler. The code copied from Mailto already carries its own. */
  TARGETS?: string;
  BATCH_SIZE?: string;
  /** Limits, see LIMITS and admit(). */
  MAX_MESSAGE_MB?: string;
  MAX_PENDING_MB?: string;
  MAX_PENDING_EMAILS?: string;
  MAX_EMAILS_PER_DAY?: string;
  MAX_PER_DOMAIN_PER_DAY?: string;
  MAX_PER_SENDER_PER_DAY?: string;
}

export interface Target {
  /** The ingest URL through the tunnel, e.g. https://mail-in.example.com/ingest */
  url: string;
  /** Send through the MAILTO binding. Only the path of `url` matters then, the VPC Service decides where it goes. */
  vpc?: boolean;
  /** The same as `secret` under [[sources]] in the local server's config.toml */
  secret: string;
  accessClientId?: string;
  accessClientSecret?: string;
}

export interface QueueRow {
  id: string;
  r2_key: string;
  mail_from: string;
  rcpt_to: string;
  size: number;
  received_at: string;
  status: "pending" | "delivered";
  attempts: number;
  next_attempt_at: number;
}

/** Changes to the block list from the inbox, delivered with the ACK. */
interface Rules {
  version: number;
  block: string[];
  unblock: string[];
}

type Outcome =
  | { kind: "delivered"; rules?: Rules }
  /** No tunnel/server can be reached: trying other emails now is pointless. */
  | { kind: "unreachable"; error: string }
  /** The server answered, but refused this email. */
  | { kind: "rejected"; error: string };

const PREFIX = "pending/";
const TIMEOUT_MS = 60_000;
const CHECK_TIMEOUT_MS = 5_000;
const RETRY_MS = 55_000;
const MAX_BACKOFF_MS = 10 * 60_000;
const ORPHAN_AGE_MS = 60 * 60_000;
// Far below the free quota of R2 (10 GB, 1 million writes per month) and D1 (100 thousand rows written per day).
const LIMITS = {
  MAX_MESSAGE_MB: 25,
  MAX_PENDING_MB: 5_000,
  MAX_PENDING_EMAILS: 20_000,
  MAX_EMAILS_PER_DAY: 3_000,
  MAX_PER_DOMAIN_PER_DAY: 1_000,
  MAX_PER_SENDER_PER_DAY: 200,
};
const limit = (env: Env, name: keyof typeof LIMITS) => Number(env[name]) || LIMITS[name];

/** Mailto replaces this with the real content when the code is copied from the dashboard. */
const BUILT_IN = "__MAILTO_TARGETS__";

/** Tried in order, the first one that works is used. What is in the code is newer than the TARGETS secret, so it comes first. */
function targets(env: Env): Target[] {
  return targetList(BUILT_IN, env.TARGETS);
}

export function targetList(builtIn: string, secret: string | undefined): Target[] {
  const own = builtIn.startsWith("[") ? parseTargets(builtIn) : [];
  if (!secret && own.length) return own;
  try {
    return [...own, ...parseTargets(secret ?? "[]")];
  } catch (e) {
    if (own.length) return own;
    throw e;
  }
}

function parseTargets(text: string): Target[] {
  const list = JSON.parse(text) as Target[];
  if (!Array.isArray(list) || list.length === 0) throw new Error("TARGETS is empty");
  for (const t of list) {
    // http is only for local tests and for the VPC binding, which stays inside the encrypted tunnel;
    // the secret must not cross a network unencrypted
    const safe = t.vpc === true ? /^https?:\/\// : /^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/;
    if (!safe.test(t.url ?? "") || !t.secret) throw new Error("TARGETS: an https url and a secret are required");
  }
  return list;
}

/** Never falls back to the internet: a `vpc` target without its binding is an error, so the email waits in the queue. */
function send(env: Env, target: Target, url: string, init: RequestInit): Promise<Response> {
  if (!target.vpc) return fetch(url, init);
  if (!env.MAILTO) throw new Error("the VPC Service binding MAILTO is missing");
  return env.MAILTO.fetch(url, init);
}

function authHeaders(target: Target): Record<string, string> {
  const headers: Record<string, string> = { authorization: `Bearer ${target.secret}` };
  if (target.accessClientId && target.accessClientSecret) {
    headers["cf-access-client-id"] = target.accessClientId;
    headers["cf-access-client-secret"] = target.accessClientSecret;
  }
  return headers;
}

/**
 * Only `true` if the server clearly answers that the address is not registered. If the server is down or answers strangely,
 * the email is still accepted and queued; the server checks it again when the email is delivered.
 */
async function unregistered(env: Env, to: string): Promise<boolean> {
  let list: Target[];
  try {
    list = targets(env);
  } catch {
    return false;
  }
  for (const target of list) {
    try {
      const res = await send(env, target, new URL("check", target.url).href, {
        method: "POST",
        headers: { ...authHeaders(target), "content-type": "application/json" },
        body: JSON.stringify({ to }),
        redirect: "manual",
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
      });
      const reply = (await res.json()) as { ok?: boolean; known?: boolean } | null;
      if (res.status === 200 && reply?.ok === true && typeof reply.known === "boolean") return !reply.known;
    } catch {
      // try the next tunnel
    }
  }
  return false;
}

/**
 * Tells the server every minute that this Worker is installed, so the setup guide does not have to wait for the first email.
 * Older servers answer 400, which is just as good: they recognize the secret first.
 */
export async function ping(env: Env): Promise<void> {
  try {
    const target = targets(env)[0]!;
    const res = await send(env, target, new URL("check", target.url).href, {
      method: "POST",
      headers: { ...authHeaders(target), "content-type": "application/json" },
      body: JSON.stringify({ ping: true }),
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS),
    });
    await res.body?.cancel();
  } catch {
    // Mail has its own retries.
  }
}

/** During the lease, no other process takes the same row. */
function leaseMs(env: Env): number {
  let count = 1;
  try {
    count = targets(env).length;
  } catch {
    // A wrong TARGETS must not make receiving mail fail; it is logged on delivery.
  }
  return count * TIMEOUT_MS + 60_000;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e)).slice(0, 500);

const domainOf = (address: string) => address.slice(address.lastIndexOf("@") + 1);

/** The address in the From header; it can differ from the envelope sender, so both are matched against the block list. */
function headerFrom(message: ForwardableEmailMessage): string {
  const value = message.headers.get("from") ?? "";
  return (value.match(/<([^<>\s]+@[^<>\s]+)>\s*$/)?.[1] ?? value.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? "").toLowerCase();
}

/**
 * Checked before R2 is touched. Returns the reason for a permanent rejection (5xx), or throws an error
 * for a temporary one (4xx, the sender usually tries again). Rejected mail writes nothing to D1.
 */
async function admit(env: Env, message: ForwardableEmailMessage): Promise<string | null> {
  if (message.rawSize > limit(env, "MAX_MESSAGE_MB") * 1024 * 1024) return "Message too large";

  const envelope = message.from.toLowerCase();
  const header = headerFrom(message);
  const to = message.to.toLowerCase();
  const senders = [...new Set([envelope, header])].filter((a) => a.includes("@"));
  const blockable = [`to:${to}`, ...senders.flatMap((a) => [`from:${a}`, `from:@${domainOf(a)}`])];

  const day = new Date().toISOString().slice(0, 10);
  const counters: [key: string, max: number, name: string][] = [
    [`${day}:all`, limit(env, "MAX_EMAILS_PER_DAY"), "daily"],
    [`${day}:d:${domainOf(to)}`, limit(env, "MAX_PER_DOMAIN_PER_DAY"), "daily per domain"],
    [`${day}:s:${(envelope || header).slice(0, 320)}`, limit(env, "MAX_PER_SENDER_PER_DAY"), "daily per sender"],
  ];

  const [blocked, pending, used] = await env.DB.batch<any>([
    env.DB.prepare("SELECT value FROM blocks WHERE value IN (SELECT value FROM json_each(?))").bind(JSON.stringify(blockable)),
    env.DB.prepare("SELECT value, count FROM usage WHERE key = ?").bind("pending_bytes"),
    env.DB.prepare("SELECT key, value FROM counters WHERE key IN (?, ?, ?)").bind(...counters.map((c) => c[0])),
  ]);
  if (blocked.results.length) return "Message refused";

  const now = pending.results[0] ?? { value: 0, count: 0 };
  if (now.value + message.rawSize > limit(env, "MAX_PENDING_MB") * 1_000_000) throw new Error("limit: the queue is too large");
  if (now.count >= limit(env, "MAX_PENDING_EMAILS")) throw new Error("limit: too many emails in the queue");
  const values = new Map(used.results.map((u: { key: string; value: number }) => [u.key, u.value]));
  for (const [key, max, name] of counters) {
    if (((values.get(key) as number) ?? 0) >= max) throw new Error(`limit: ${name} reached`);
  }
  if (await unregistered(env, to)) return "Address not found";
  await env.DB.batch(
    counters.map(([key]) =>
      env.DB.prepare("INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1").bind(key),
    ),
  );
  return null;
}

// The tables create themselves, so an empty D1 database is enough. A new column later needs its own statement here.
const SCHEMA = [
  // next_attempt_at: epoch ms, also the lock that keeps a row from being processed twice. status: pending | delivered (only needs deleting)
  `CREATE TABLE IF NOT EXISTS queue (id TEXT PRIMARY KEY, r2_key TEXT NOT NULL, mail_from TEXT NOT NULL, rcpt_to TEXT NOT NULL,
   size INTEGER NOT NULL, received_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
   next_attempt_at INTEGER NOT NULL, last_error TEXT)`,
  "CREATE INDEX IF NOT EXISTS queue_due ON queue (next_attempt_at)",
  // 'pending_bytes' (count: the number of emails) and 'rules_version'
  "CREATE TABLE IF NOT EXISTS usage (key TEXT PRIMARY KEY, value INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0)",
  // '<date>:all', '<date>:d:<domain>', '<date>:s:<sender>'
  "CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID",
  // 'from:a@x.com', 'from:@x.com' or 'to:info@domainku.com'. Filled automatically from the inbox.
  "CREATE TABLE IF NOT EXISTS blocks (value TEXT PRIMARY KEY) WITHOUT ROWID",
];

let prepared: Promise<unknown> | undefined;
/** Once per isolate. If it fails, the next caller tries again. */
export function prepareDatabase(env: Env): Promise<unknown> {
  return (prepared ??= env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql))).catch((e) => {
    prepared = undefined;
    throw e;
  }));
}

/** Stores the email durably, then returns the function that delivers it. `null` if it was rejected permanently. */
export async function handleEmail(message: ForwardableEmailMessage, env: Env): Promise<(() => Promise<void>) | null> {
  const refused = await admit(env, message);
  if (refused) {
    message.setReject(refused);
    return null;
  }
  const id = crypto.randomUUID();
  const raw = await new Response(message.raw).arrayBuffer();
  const row: QueueRow = {
    id,
    r2_key: `${PREFIX}${id}.eml`,
    mail_from: message.from,
    rcpt_to: message.to, // the envelope recipient, not the To header, so BCC stays correct
    size: raw.byteLength,
    received_at: new Date().toISOString(),
    status: "pending",
    attempts: 0,
    next_attempt_at: Date.now() + leaseMs(env),
  };
  await env.BUCKET.put(row.r2_key, raw, {
    customMetadata: {
      from: encodeURIComponent(row.mail_from),
      to: encodeURIComponent(row.rcpt_to),
      receivedAt: row.received_at,
    },
  });
  try {
    await insert(env, row);
  } catch (e) {
    await env.BUCKET.delete(row.r2_key).catch(() => {});
    throw e;
  }
  return async () => {
    await process(env, row, raw);
  };
}

/** The queue row and the number of pending bytes change in one transaction. */
async function insert(env: Env, row: QueueRow): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `INSERT INTO usage (key, value, count) SELECT 'pending_bytes', ?, 1 WHERE NOT EXISTS (SELECT 1 FROM queue WHERE id = ?)
       ON CONFLICT (key) DO UPDATE SET value = value + excluded.value, count = count + 1`,
    ).bind(row.size, row.id),
    env.DB.prepare(
      `INSERT INTO queue (id, r2_key, mail_from, rcpt_to, size, received_at, next_attempt_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
    ).bind(row.id, row.r2_key, row.mail_from, row.rcpt_to, row.size, row.received_at, row.next_attempt_at),
  ]);
}

async function remove(env: Env, id: string): Promise<void> {
  await env.DB.batch([
    env.DB.prepare(
      `UPDATE usage SET value = max(0, value - (SELECT size FROM queue WHERE id = ?1)), count = max(0, count - 1)
       WHERE key = 'pending_bytes' AND EXISTS (SELECT 1 FROM queue WHERE id = ?1)`,
    ).bind(id),
    env.DB.prepare("DELETE FROM queue WHERE id = ?").bind(id),
  ]);
}

export async function retryDue(env: Env): Promise<void> {
  const limit = Math.max(1, Number(env.BATCH_SIZE) || 5);
  const { results } = await env.DB.prepare(
    "SELECT * FROM queue WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?",
  )
    .bind(Date.now(), limit)
    .all<QueueRow>();

  for (const row of results) {
    const claim = await env.DB.prepare("UPDATE queue SET next_attempt_at = ? WHERE id = ? AND next_attempt_at = ?")
      .bind(Date.now() + leaseMs(env), row.id, row.next_attempt_at)
      .run();
    if (!claim.meta.changes) continue; // already taken by another process
    if ((await process(env, row)) === "unreachable") return;
  }
}

async function process(env: Env, row: QueueRow, raw?: ArrayBuffer): Promise<Outcome["kind"]> {
  let rules: Rules | undefined;
  try {
    if (row.status !== "delivered") {
      const outcome = await deliver(env, row, raw);
      if (outcome.kind !== "delivered") {
        const wait =
          outcome.kind === "unreachable" ? RETRY_MS : Math.min(RETRY_MS * 2 ** Math.min(row.attempts, 10), MAX_BACKOFF_MS);
        await env.DB.prepare(
          "UPDATE queue SET attempts = attempts + 1, last_error = ?, next_attempt_at = ? WHERE id = ? AND status = 'pending'",
        )
          .bind(outcome.error, Date.now() + wait, row.id)
          .run();
        console.warn("delivery postponed", row.id, outcome.kind, outcome.error);
        return outcome.kind;
      }
      rules = outcome.rules;
      // Marked first, so an interrupted cleanup continues without sending again.
      await env.DB.prepare("UPDATE queue SET status = 'delivered' WHERE id = ?").bind(row.id).run();
    }
    await env.BUCKET.delete(row.r2_key);
    await remove(env, row.id);
    if (rules) await applyRules(env, rules).catch((e) => console.error("could not update the block list", errorText(e)));
    return "delivered";
  } catch (e) {
    // The row stays, and cron picks it up again when the lease expires.
    console.error("processing failed", row.id, errorText(e));
    return "rejected";
  }
}

async function applyRules(env: Env, rules: Rules): Promise<void> {
  const valid = (list: unknown) =>
    JSON.stringify((Array.isArray(list) ? list : []).filter((v) => typeof v === "string" && /^(from|to):\S{1,320}$/.test(v)));
  if (!Number.isSafeInteger(rules.version)) return;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO blocks (value) SELECT value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING").bind(valid(rules.block)),
    env.DB.prepare("DELETE FROM blocks WHERE value IN (SELECT value FROM json_each(?))").bind(valid(rules.unblock)),
    env.DB.prepare(
      "INSERT INTO usage (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = max(value, excluded.value)",
    ).bind("rules_version", rules.version),
  ]);
}

async function deliver(env: Env, row: QueueRow, raw?: ArrayBuffer): Promise<Outcome> {
  let list: Target[];
  try {
    list = targets(env);
  } catch (e) {
    return { kind: "unreachable", error: errorText(e) };
  }
  if (!raw) {
    const object = await env.BUCKET.get(row.r2_key);
    if (!object) return { kind: "rejected", error: "the file is not in R2" };
    raw = await object.arrayBuffer();
  }

  const rulesVersion = (await env.DB.prepare("SELECT value FROM usage WHERE key = 'rules_version'").first<number>("value")) ?? 0;
  const errors: string[] = [];
  let rejected = false;
  for (const target of list) {
    const result = await post(env, target, row, raw, rulesVersion);
    if (result.kind === "delivered") return result;
    rejected ||= result.kind === "rejected";
    errors.push(`${new URL(target.url).host}: ${result.error}`);
  }
  return { kind: rejected ? "rejected" : "unreachable", error: errors.join("; ").slice(0, 1000) };
}

async function post(env: Env, target: Target, row: QueueRow, raw: ArrayBuffer, rulesVersion: number): Promise<Outcome> {
  const headers: Record<string, string> = {
    ...authHeaders(target),
    "content-type": "message/rfc822",
    "x-mail-meta": encodeURIComponent(
      JSON.stringify({
        id: row.id,
        from: row.mail_from,
        to: row.rcpt_to,
        received_at: row.received_at,
        size: row.size,
        rules_version: rulesVersion,
      }),
    ),
  };

  let status: number;
  let reply: { ok?: boolean; id?: string; size?: number; error?: string; rules?: Rules };
  try {
    // redirect manual: the Access login page must not count as success
    const res = await send(env, target, target.url, {
      method: "POST",
      headers,
      body: raw,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    status = res.status;
    const text = await res.text();
    try {
      reply = JSON.parse(text);
    } catch {
      return { kind: "unreachable", error: `HTTP ${status}, not an answer from the local server` };
    }
  } catch (e) {
    return { kind: "unreachable", error: errorText(e) };
  }
  // The ACK must name exactly the same id and size.
  if (status === 200 && reply?.ok === true && reply.id === row.id && reply.size === row.size) {
    return { kind: "delivered", rules: reply.rules };
  }
  return { kind: "rejected", error: `HTTP ${status}: ${reply?.error ?? "invalid ACK"}` };
}

/** An R2 file without a D1 row (storing was interrupted halfway) goes back into the queue instead of being discarded. */
export async function requeueOrphans(env: Env): Promise<void> {
  const yesterday = new Date(Date.now() - 86_400_000).toISOString().slice(0, 10);
  await env.DB.prepare("DELETE FROM counters WHERE key < ?").bind(yesterday).run();

  let cursor: string | undefined;
  for (let page = 0; page < 10; page++) {
    const list = await env.BUCKET.list({ prefix: PREFIX, cursor, include: ["customMetadata"] });
    const old = list.objects.filter((o) => Date.now() - o.uploaded.getTime() > ORPHAN_AGE_MS);
    if (old.length) {
      const idOf = (key: string) => key.slice(PREFIX.length, -".eml".length);
      // Through the primary key, so a long queue is not read in full.
      const { results } = await env.DB.prepare("SELECT id FROM queue WHERE id IN (SELECT value FROM json_each(?))")
        .bind(JSON.stringify(old.map((o) => idOf(o.key))))
        .all<{ id: string }>();
      const known = new Set(results.map((r) => r.id));
      for (const o of old.filter((o) => !known.has(idOf(o.key))).slice(0, 20)) {
        // Read again: it may have been delivered and deleted since the list was fetched.
        if (!(await env.BUCKET.head(o.key))) continue;
        await insert(env, {
          id: idOf(o.key),
          r2_key: o.key,
          mail_from: decodeURIComponent(o.customMetadata?.from ?? ""),
          rcpt_to: decodeURIComponent(o.customMetadata?.to ?? ""),
          size: o.size,
          received_at: o.customMetadata?.receivedAt ?? o.uploaded.toISOString(),
          status: "pending",
          attempts: 0,
          next_attempt_at: Date.now(),
        });
      }
    }
    if (!list.truncated) return;
    cursor = list.cursor;
  }
}
