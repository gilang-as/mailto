// src/relay.ts
var PREFIX = "pending/";
var TIMEOUT_MS = 60000;
var CHECK_TIMEOUT_MS = 5000;
var RETRY_MS = 55000;
var MAX_BACKOFF_MS = 10 * 60000;
var ORPHAN_AGE_MS = 60 * 60000;
var LIMITS = {
  MAX_MESSAGE_MB: 25,
  MAX_PENDING_MB: 5000,
  MAX_PENDING_EMAILS: 20000,
  MAX_EMAILS_PER_DAY: 3000,
  MAX_PER_DOMAIN_PER_DAY: 1000,
  MAX_PER_SENDER_PER_DAY: 200
};
var limit = (env, name) => Number(env[name]) || LIMITS[name];
var BUILT_IN = "__MAILTO_TARGETS__";
function targets(env) {
  return targetList(BUILT_IN, env.TARGETS);
}
function targetList(builtIn, secret) {
  const own = builtIn.startsWith("[") ? parseTargets(builtIn) : [];
  if (!secret && own.length)
    return own;
  try {
    return [...own, ...parseTargets(secret ?? "[]")];
  } catch (e) {
    if (own.length)
      return own;
    throw e;
  }
}
function parseTargets(text) {
  const list = JSON.parse(text);
  if (!Array.isArray(list) || list.length === 0)
    throw new Error("TARGETS is empty");
  for (const t of list) {
    const safe = t.vpc === true ? /^https?:\/\// : /^(https:\/\/|http:\/\/127\.0\.0\.1[:/])/;
    if (!safe.test(t.url ?? "") || !t.secret)
      throw new Error("TARGETS: an https url and a secret are required");
  }
  return list;
}
function send(env, target, url, init) {
  if (!target.vpc)
    return fetch(url, init);
  if (!env.MAILTO)
    throw new Error("the VPC Service binding MAILTO is missing");
  return env.MAILTO.fetch(url, init);
}
function authHeaders(target) {
  const headers = { authorization: `Bearer ${target.secret}` };
  if (target.accessClientId && target.accessClientSecret) {
    headers["cf-access-client-id"] = target.accessClientId;
    headers["cf-access-client-secret"] = target.accessClientSecret;
  }
  return headers;
}
async function unregistered(env, to) {
  let list;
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
        signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
      });
      const reply = await res.json();
      if (res.status === 200 && reply?.ok === true && typeof reply.known === "boolean")
        return !reply.known;
    } catch {}
  }
  return false;
}
async function ping(env) {
  try {
    const target = targets(env)[0];
    const res = await send(env, target, new URL("check", target.url).href, {
      method: "POST",
      headers: { ...authHeaders(target), "content-type": "application/json" },
      body: JSON.stringify({ ping: true }),
      redirect: "manual",
      signal: AbortSignal.timeout(CHECK_TIMEOUT_MS)
    });
    await res.body?.cancel();
  } catch {}
}
function leaseMs(env) {
  let count = 1;
  try {
    count = targets(env).length;
  } catch {}
  return count * TIMEOUT_MS + 60000;
}
var errorText = (e) => (e instanceof Error ? e.message : String(e)).slice(0, 500);
var domainOf = (address) => address.slice(address.lastIndexOf("@") + 1);
function headerFrom(message) {
  const value = message.headers.get("from") ?? "";
  return (value.match(/<([^<>\s]+@[^<>\s]+)>\s*$/)?.[1] ?? value.match(/[^\s<>"]+@[^\s<>"]+/)?.[0] ?? "").toLowerCase();
}
async function admit(env, message) {
  if (message.rawSize > limit(env, "MAX_MESSAGE_MB") * 1024 * 1024)
    return "Message too large";
  const envelope = message.from.toLowerCase();
  const header = headerFrom(message);
  const to = message.to.toLowerCase();
  const senders = [...new Set([envelope, header])].filter((a) => a.includes("@"));
  const blockable = [`to:${to}`, ...senders.flatMap((a) => [`from:${a}`, `from:@${domainOf(a)}`])];
  const day = new Date().toISOString().slice(0, 10);
  const counters = [
    [`${day}:all`, limit(env, "MAX_EMAILS_PER_DAY"), "daily"],
    [`${day}:d:${domainOf(to)}`, limit(env, "MAX_PER_DOMAIN_PER_DAY"), "daily per domain"],
    [`${day}:s:${(envelope || header).slice(0, 320)}`, limit(env, "MAX_PER_SENDER_PER_DAY"), "daily per sender"]
  ];
  const [blocked, pending, used] = await env.DB.batch([
    env.DB.prepare("SELECT value FROM blocks WHERE value IN (SELECT value FROM json_each(?))").bind(JSON.stringify(blockable)),
    env.DB.prepare("SELECT value, count FROM usage WHERE key = ?").bind("pending_bytes"),
    env.DB.prepare("SELECT key, value FROM counters WHERE key IN (?, ?, ?)").bind(...counters.map((c) => c[0]))
  ]);
  if (blocked.results.length)
    return "Message refused";
  const now = pending.results[0] ?? { value: 0, count: 0 };
  if (now.value + message.rawSize > limit(env, "MAX_PENDING_MB") * 1e6)
    throw new Error("limit: the queue is too large");
  if (now.count >= limit(env, "MAX_PENDING_EMAILS"))
    throw new Error("limit: too many emails in the queue");
  const values = new Map(used.results.map((u) => [u.key, u.value]));
  for (const [key, max, name] of counters) {
    if ((values.get(key) ?? 0) >= max)
      throw new Error(`limit: ${name} reached`);
  }
  if (await unregistered(env, to))
    return "Address not found";
  await env.DB.batch(counters.map(([key]) => env.DB.prepare("INSERT INTO counters (key, value) VALUES (?, 1) ON CONFLICT (key) DO UPDATE SET value = value + 1").bind(key)));
  return null;
}
var SCHEMA = [
  `CREATE TABLE IF NOT EXISTS queue (id TEXT PRIMARY KEY, r2_key TEXT NOT NULL, mail_from TEXT NOT NULL, rcpt_to TEXT NOT NULL,
   size INTEGER NOT NULL, received_at TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'pending', attempts INTEGER NOT NULL DEFAULT 0,
   next_attempt_at INTEGER NOT NULL, last_error TEXT)`,
  "CREATE INDEX IF NOT EXISTS queue_due ON queue (next_attempt_at)",
  "CREATE TABLE IF NOT EXISTS usage (key TEXT PRIMARY KEY, value INTEGER NOT NULL, count INTEGER NOT NULL DEFAULT 0)",
  "CREATE TABLE IF NOT EXISTS counters (key TEXT PRIMARY KEY, value INTEGER NOT NULL) WITHOUT ROWID",
  "CREATE TABLE IF NOT EXISTS blocks (value TEXT PRIMARY KEY) WITHOUT ROWID"
];
var prepared;
function prepareDatabase(env) {
  return prepared ??= env.DB.batch(SCHEMA.map((sql) => env.DB.prepare(sql))).catch((e) => {
    prepared = undefined;
    throw e;
  });
}
async function handleEmail(message, env) {
  const refused = await admit(env, message);
  if (refused) {
    message.setReject(refused);
    return null;
  }
  const id = crypto.randomUUID();
  const raw = await new Response(message.raw).arrayBuffer();
  const row = {
    id,
    r2_key: `${PREFIX}${id}.eml`,
    mail_from: message.from,
    rcpt_to: message.to,
    size: raw.byteLength,
    received_at: new Date().toISOString(),
    status: "pending",
    attempts: 0,
    next_attempt_at: Date.now() + leaseMs(env)
  };
  await env.BUCKET.put(row.r2_key, raw, {
    customMetadata: {
      from: encodeURIComponent(row.mail_from),
      to: encodeURIComponent(row.rcpt_to),
      receivedAt: row.received_at
    }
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
async function insert(env, row) {
  await env.DB.batch([
    env.DB.prepare(`INSERT INTO usage (key, value, count) SELECT 'pending_bytes', ?, 1 WHERE NOT EXISTS (SELECT 1 FROM queue WHERE id = ?)
       ON CONFLICT (key) DO UPDATE SET value = value + excluded.value, count = count + 1`).bind(row.size, row.id),
    env.DB.prepare(`INSERT INTO queue (id, r2_key, mail_from, rcpt_to, size, received_at, next_attempt_at)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`).bind(row.id, row.r2_key, row.mail_from, row.rcpt_to, row.size, row.received_at, row.next_attempt_at)
  ]);
}
async function remove(env, id) {
  await env.DB.batch([
    env.DB.prepare(`UPDATE usage SET value = max(0, value - (SELECT size FROM queue WHERE id = ?1)), count = max(0, count - 1)
       WHERE key = 'pending_bytes' AND EXISTS (SELECT 1 FROM queue WHERE id = ?1)`).bind(id),
    env.DB.prepare("DELETE FROM queue WHERE id = ?").bind(id)
  ]);
}
async function retryDue(env) {
  const limit = Math.max(1, Number(env.BATCH_SIZE) || 5);
  const { results } = await env.DB.prepare("SELECT * FROM queue WHERE next_attempt_at <= ? ORDER BY next_attempt_at LIMIT ?").bind(Date.now(), limit).all();
  for (const row of results) {
    const claim = await env.DB.prepare("UPDATE queue SET next_attempt_at = ? WHERE id = ? AND next_attempt_at = ?").bind(Date.now() + leaseMs(env), row.id, row.next_attempt_at).run();
    if (!claim.meta.changes)
      continue;
    if (await process(env, row) === "unreachable")
      return;
  }
}
async function process(env, row, raw) {
  let rules;
  try {
    if (row.status !== "delivered") {
      const outcome = await deliver(env, row, raw);
      if (outcome.kind !== "delivered") {
        const wait = outcome.kind === "unreachable" ? RETRY_MS : Math.min(RETRY_MS * 2 ** Math.min(row.attempts, 10), MAX_BACKOFF_MS);
        await env.DB.prepare("UPDATE queue SET attempts = attempts + 1, last_error = ?, next_attempt_at = ? WHERE id = ? AND status = 'pending'").bind(outcome.error, Date.now() + wait, row.id).run();
        console.warn("delivery postponed", row.id, outcome.kind, outcome.error);
        return outcome.kind;
      }
      rules = outcome.rules;
      await env.DB.prepare("UPDATE queue SET status = 'delivered' WHERE id = ?").bind(row.id).run();
    }
    await env.BUCKET.delete(row.r2_key);
    await remove(env, row.id);
    if (rules)
      await applyRules(env, rules).catch((e) => console.error("could not update the block list", errorText(e)));
    return "delivered";
  } catch (e) {
    console.error("processing failed", row.id, errorText(e));
    return "rejected";
  }
}
async function applyRules(env, rules) {
  const valid = (list) => JSON.stringify((Array.isArray(list) ? list : []).filter((v) => typeof v === "string" && /^(from|to):\S{1,320}$/.test(v)));
  if (!Number.isSafeInteger(rules.version))
    return;
  await env.DB.batch([
    env.DB.prepare("INSERT INTO blocks (value) SELECT value FROM json_each(?) WHERE true ON CONFLICT DO NOTHING").bind(valid(rules.block)),
    env.DB.prepare("DELETE FROM blocks WHERE value IN (SELECT value FROM json_each(?))").bind(valid(rules.unblock)),
    env.DB.prepare("INSERT INTO usage (key, value) VALUES (?, ?) ON CONFLICT (key) DO UPDATE SET value = max(value, excluded.value)").bind("rules_version", rules.version)
  ]);
}
async function deliver(env, row, raw) {
  let list;
  try {
    list = targets(env);
  } catch (e) {
    return { kind: "unreachable", error: errorText(e) };
  }
  if (!raw) {
    const object = await env.BUCKET.get(row.r2_key);
    if (!object)
      return { kind: "rejected", error: "the file is not in R2" };
    raw = await object.arrayBuffer();
  }
  const rulesVersion = await env.DB.prepare("SELECT value FROM usage WHERE key = 'rules_version'").first("value") ?? 0;
  const errors = [];
  let rejected = false;
  for (const target of list) {
    const result = await post(env, target, row, raw, rulesVersion);
    if (result.kind === "delivered")
      return result;
    rejected ||= result.kind === "rejected";
    errors.push(`${new URL(target.url).host}: ${result.error}`);
  }
  return { kind: rejected ? "rejected" : "unreachable", error: errors.join("; ").slice(0, 1000) };
}
async function post(env, target, row, raw, rulesVersion) {
  const headers = {
    ...authHeaders(target),
    "content-type": "message/rfc822",
    "x-mail-meta": encodeURIComponent(JSON.stringify({
      id: row.id,
      from: row.mail_from,
      to: row.rcpt_to,
      received_at: row.received_at,
      size: row.size,
      rules_version: rulesVersion
    }))
  };
  let status;
  let reply;
  try {
    const res = await send(env, target, target.url, {
      method: "POST",
      headers,
      body: raw,
      redirect: "manual",
      signal: AbortSignal.timeout(TIMEOUT_MS)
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
  if (status === 200 && reply?.ok === true && reply.id === row.id && reply.size === row.size) {
    return { kind: "delivered", rules: reply.rules };
  }
  return { kind: "rejected", error: `HTTP ${status}: ${reply?.error ?? "invalid ACK"}` };
}
async function requeueOrphans(env) {
  const yesterday = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  await env.DB.prepare("DELETE FROM counters WHERE key < ?").bind(yesterday).run();
  let cursor;
  for (let page = 0;page < 10; page++) {
    const list = await env.BUCKET.list({ prefix: PREFIX, cursor, include: ["customMetadata"] });
    const old = list.objects.filter((o) => Date.now() - o.uploaded.getTime() > ORPHAN_AGE_MS);
    if (old.length) {
      const idOf = (key) => key.slice(PREFIX.length, -".eml".length);
      const { results } = await env.DB.prepare("SELECT id FROM queue WHERE id IN (SELECT value FROM json_each(?))").bind(JSON.stringify(old.map((o) => idOf(o.key)))).all();
      const known = new Set(results.map((r) => r.id));
      for (const o of old.filter((o) => !known.has(idOf(o.key))).slice(0, 20)) {
        if (!await env.BUCKET.head(o.key))
          continue;
        await insert(env, {
          id: idOf(o.key),
          r2_key: o.key,
          mail_from: decodeURIComponent(o.customMetadata?.from ?? ""),
          rcpt_to: decodeURIComponent(o.customMetadata?.to ?? ""),
          size: o.size,
          received_at: o.customMetadata?.receivedAt ?? o.uploaded.toISOString(),
          status: "pending",
          attempts: 0,
          next_attempt_at: Date.now()
        });
      }
    }
    if (!list.truncated)
      return;
    cursor = list.cursor;
  }
}

// src/index.ts
var src_default = {
  async email(message, env, ctx) {
    await prepareDatabase(env);
    const deliver = await handleEmail(message, env);
    if (deliver)
      ctx.waitUntil(deliver());
  },
  async scheduled(controller, env) {
    await prepareDatabase(env);
    if (controller.cron === "17 * * * *")
      await requeueOrphans(env);
    else
      await Promise.all([ping(env), retryDue(env)]);
  }
};
export {
  src_default as default
};
