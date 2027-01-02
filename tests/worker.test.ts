// The code copied from the dashboard, run as it is: an empty database, without TARGETS, against a real server.
import { Database } from "bun:sqlite"
import { afterAll, beforeAll, expect, test } from "bun:test"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { fillWorker } from "../web/src/lib/cloudflare"
import { Client, fakeStorage, Server } from "./server"

const server = new Server()
const storage = fakeStorage()
const realFetch = globalThis.fetch
let boss: Client
beforeAll(async () => {
  server.storage = `http://127.0.0.1:${storage.port}`
  await server.start()
  boss = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: "password-for-tests" })
})
afterAll(async () => {
  globalThis.fetch = realFetch
  storage.stop(true)
  await server.remove()
})

test("copy, paste, then mail arrives; new code replaces the old", async () => {
  const made = (await boss.post("/api/admin/sources", { name: "Toko", tunnel: null, domains: ["domainku.com"] })).body
  await boss.post("/api/admin/addresses", { address: "cs@domainku.com", users: [1] })

  const db = new Database(":memory:")
  const statement = (sql: string, args: any[] = []) => ({
    bind: (...a: any[]) => statement(sql, a),
    sync: () => ({ results: db.query(sql).all(...args) }),
    first: async (col?: string) => { const r = db.query(sql).get(...args) as any; return col ? (r?.[col] ?? null) : r },
    run: async () => ({ meta: { changes: db.query(sql).run(...args).changes } }),
    all: async () => ({ results: db.query(sql).all(...args) }),
  })
  const files = new Map<string, unknown>()
  const env = {
    DB: { prepare: (sql: string) => statement(sql), batch: async (l: any[]) => db.transaction(() => l.map((s) => s.sync()))() },
    BUCKET: { put: async (k: string, v: unknown) => void files.set(k, v), delete: async (k: string) => void files.delete(k) },
  }
  globalThis.fetch = ((url: any, init: any) =>
    realFetch(typeof url === "string" ? url.replace("https://mail-in.domainku.com", server.ingest) : url, init)) as typeof fetch

  const code = readFileSync(join(import.meta.dir, "../worker/manual/worker.js"), "utf8")
  const paste = async (secret: string, host = "mail-in.domainku.com") => {
    const file = join(server.dir, `worker-${crypto.randomUUID()}.mjs`)
    writeFileSync(file, fillWorker(code, host, secret))
    return (await import(file)).default
  }
  const receive = async (worker: any, to: string) => {
    const body = "From: a@outside.com\r\nSubject: hi\r\n\r\nbody"
    let refused = "", sent: Promise<unknown> | undefined
    const message = { from: "a@outside.com", to, headers: new Headers({ from: "a@outside.com" }), rawSize: body.length, raw: new Response(body).body, setReject: (r: string) => void (refused = r) }
    await worker.email(message, env, { waitUntil: (p: Promise<unknown>) => void (sent = p) })
    await sent
    return refused
  }
  const inbox = async () => (await boss.get("/api/messages")).body.messages?.length ?? (await boss.get("/api/messages")).body.length

  const first = await paste(made.secret)
  // Before the first email, the schedule already shows that the Worker is installed, and nothing counts as rejected.
  const seen = async () => (await boss.get("/api/status")).body.sources[0].last_seen
  expect(await seen()).toBeNull()
  await first.scheduled({ cron: "* * * * *" }, env)
  expect(await seen()).toBeGreaterThan(0)
  expect((await boss.get("/api/admin/workspaces")).body[0].days.every((d: any) => d.rejected === 0)).toBe(true)
  expect(await receive(first, "cs@domainku.com")).toBe("")
  expect(await receive(first, "random@domainku.com")).toBe("Address not found")
  expect(await inbox()).toBe(1)

  const renewed = (await boss.post(`/api/admin/sources/${made.id}/secret`)).body
  expect(await receive(first, "cs@domainku.com")).toBe("")
  expect(await inbox()).toBe(2)
  expect(await receive(await paste(renewed.secret), "cs@domainku.com")).toBe("")
  expect(await inbox()).toBe(3)
  // The private route: no hostname, only the VPC Service binding.
  const route = { MAILTO: { fetch: (url: string, init: any) => realFetch(url.replace("http://mailto.internal", server.ingest), init) } }
  Object.assign(env, route)
  const hidden = await paste(renewed.secret, "")
  expect(await receive(hidden, "cs@domainku.com")).toBe("")
  expect(await receive(hidden, "random@domainku.com")).toBe("Address not found")
  expect(await inbox()).toBe(4)
  // Once the new one is used, the old code stops working: its mail waits in the queue and is not lost.
  await receive(first, "cs@domainku.com")
  expect(await inbox()).toBe(4)
  expect([db.query("SELECT count(*) n FROM queue").get(), files.size]).toEqual([{ n: 1 }, 1])
})
