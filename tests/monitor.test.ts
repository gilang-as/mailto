// Pemantauan, grup, kendali jalur masuk, dan akses AI lewat MCP.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { chmodSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Client, fakeStorage, Server } from "./server"

const PASSWORD = "sandi-untuk-tes"
const secret = "r".repeat(40)
const storage = fakeStorage()
const server = new Server()
const fake = join(server.dir, "cloudflared")
const HOUR = 3600_000
let boss: Client, dina: Client, budi: Client

const make = async (login: string, role: string) => {
  const made = await boss.post("/api/admin/users", {
    access: "link",
    user: { login, name: login, role, manage_domains: role === "admin" ? ["satu.com"] : [], create_domains: [], max_addresses: 0, addresses: [] },
  })
  const c = new Client(server.ui)
  expect((await c.post("/api/link/accept", { token: made.body.token, password: PASSWORD })).status).toBe(204)
  return c
}
const people = async () => (await boss.get("/api/admin")).body
const idOf = async (login: string) => (await people()).users.find((u: any) => u.login === login).id

beforeAll(async () => {
  writeFileSync(
    fake,
    `#!/bin/sh
echo "2027 INF Starting with $TUNNEL_TOKEN" >&2
echo "2027 INF Registered tunnel connection connIndex=0 ip=1.2.3.4 location=sin06 protocol=quic" >&2
echo "2027 INF Registered tunnel connection connIndex=1 ip=1.2.3.4 location=cgk01 protocol=quic" >&2
exec sleep 60
`
  )
  chmodSync(fake, 0o755)
  server.storage = storage.url.origin
  await server.start(`cloudflared = ${JSON.stringify(fake)}\nsources = [{ id = "satu", secret = "${secret}" }]`)
  boss = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Bos", email: "bos@luar.net", password: PASSWORD })
  for (const name of ["satu.com", "dua.com"]) expect((await boss.post("/api/admin/domains", { name, source: "satu" })).status).toBe(204)
  dina = await make("dina@satu.com", "admin")
  budi = await make("budi@satu.com", "user")
  await make("eko@dua.com", "user")
})
afterAll(async () => {
  await server.remove()
  await storage.stop(true)
})

test("grup bisa dibuat, diubah, diganti alamatnya, dan dihapus", async () => {
  const user = await idOf("budi@satu.com")
  expect((await dina.post("/api/admin/addresses", { address: "tech@satu.com", name: "Tim Teknis", users: [user] })).status).toBe(204)
  expect((await server.send(secret, "tech@satu.com", { from: "ann@toko.com", subject: "Server", text: "halo" })).status).toBe(200)
  const group = async (address: string) => (await people()).addresses.find((a: any) => a.address === address)
  expect(await group("tech@satu.com")).toMatchObject({ name: "Tim Teknis", users: ["budi@satu.com"], primary: false })

  expect((await dina.put("/api/admin/addresses/tech@satu.com", { address: "it@satu.com", name: "IT", users: [user] })).status).toBe(204)
  expect(await group("tech@satu.com")).toBeUndefined()
  expect(await group("it@satu.com")).toMatchObject({ name: "IT", users: ["budi@satu.com"] })
  // Email lamanya ikut, dan alamat lama tidak menerima lagi.
  expect((await budi.get("/api/messages?domain=it@satu.com")).body.length).toBe(1)
  expect((await server.check(secret, "tech@satu.com")).body.known).toBe(false)

  for (const [address, body] of [
    ["it@satu.com", { address: "it@dua.com", name: "", users: [] }],
    ["it@satu.com", { address: "budi@satu.com", name: "", users: [] }],
    ["budi@satu.com", { address: "b@satu.com", name: "", users: [] }],
    ["tidak@satu.com", { name: "x", users: [] }],
  ] as const) expect((await dina.put(`/api/admin/addresses/${address}`, body)).status).toBe(400)
  // Cara lama, tanpa nama, tidak menghapus namanya.
  expect((await dina.put("/api/admin/addresses/it@satu.com", { users: [user] })).status).toBe(204)
  expect((await group("it@satu.com")).name).toBe("IT")
  expect((await boss.put("/api/admin/addresses/it@satu.com", { address: "it@satu.com", name: "x".repeat(51), users: [] })).status).toBe(400)
  expect((await dina.post("/api/admin/addresses", { address: "cs@satu.com", users: [] })).status).toBe(204)
  expect((await dina.del("/api/admin/addresses/cs@satu.com")).status).toBe(204)
})

test("angka pemantauan benar dan hanya untuk pengelolanya", async () => {
  const before = (await dina.get("/api/admin/workspaces/satu.com?days=7")).body
  const late = new Date(Date.now() - 2 * HOUR)
  await server.send(secret, "budi@satu.com", { from: "a@toko.com", subject: "Lama", text: "x".repeat(5000), at: late })
  await server.send(secret, "budi@satu.com", { from: "b@toko.com", subject: "Dulu", text: "y", at: new Date(Date.now() - 9 * 24 * HOUR) })
  await server.send(secret, "eko@dua.com", { from: "b@toko.com", subject: "Dua", text: "z" })
  await server.check(secret, "siapa@satu.com")
  await server.check(secret, "siapa@bukan-punya-kita.com")

  const s = (await dina.get("/api/admin/workspaces/satu.com?days=7&offset=420")).body
  expect(s.days.length).toBe(7)
  expect(s.hours.length).toBe(24)
  expect(s.total.mails).toBe(before.total.mails + 1)
  expect(s.previous.mails).toBe(1)
  expect(s.total.rejected).toBe(before.total.rejected + 1)
  expect(s.total.late).toBe(1)
  expect(s.total.slowest).toBeGreaterThanOrEqual(7200)
  expect(s.total.slowest).toBeLessThan(7300)
  expect(s.days.reduce((n: number, d: any) => n + d.mails, 0)).toBe(s.total.mails)
  expect(s.hours.reduce((n: number, h: number) => n + h, 0)).toBe(s.total.mails)
  expect(s.storage.mails).toBe(s.total.mails + 1)
  expect(s.storage.bytes).toBe(s.addresses.reduce((n: number, a: any) => n + a.bytes, 0))
  expect(s.storage.largest).toBeGreaterThan(5000)
  // Admin domain tidak tahu pemakaian domain lain.
  expect(s.storage.all_bytes).toBeNull()
  expect((await boss.get("/api/admin/workspaces/satu.com")).body.storage.all_bytes).toBeGreaterThan(s.storage.bytes)

  expect((await dina.get("/api/admin/workspaces")).body.map((c: any) => c.name)).toEqual(["satu.com"])
  const cards = (await boss.get("/api/admin/workspaces?offset=-300")).body
  expect(cards.map((c: any) => [c.name, c.days.length])).toEqual([["dua.com", 14], ["satu.com", 14]])
  expect(cards[1].mails).toBe(s.storage.mails)
  expect((await dina.get("/api/admin/workspaces/dua.com")).status).toBe(404)
  for (const path of ["/api/admin/workspaces", "/api/admin/workspaces/satu.com"]) expect((await budi.get(path)).status).toBe(403)
  const { server: info } = (await boss.get("/api/admin/overview")).body
  expect(info.database).toBe(process.env.MAILTO_TEST_POSTGRES ? "postgres" : "sqlite")
  expect(info.database_bytes).toBeGreaterThan(0)
})

test("jalur masuk bisa dihentikan, disambungkan ulang, dan dilihat lognya", async () => {
  const token = btoa(JSON.stringify({ a: "akun", t: "id", s: "kunci" }))
  const { id } = (await boss.post("/api/admin/tunnels", { name: "utama", hostname: "", token })).body
  const tunnel = async () => (await boss.get("/api/status")).body.tunnels.find((t: any) => t.id === id)
  const connected = async () => {
    for (let i = 0; i < 100; i++) {
      const t = await tunnel()
      if (t.status?.locations.length === 2) return t
      await Bun.sleep(50)
    }
    throw new Error("tidak tersambung")
  }
  expect((await connected()).status.locations).toEqual(["sin06", "cgk01"])
  const { lines } = (await boss.get(`/api/admin/tunnels/${id}/log`)).body
  expect(lines.length).toBe(3)
  expect(JSON.stringify(lines)).not.toContain(token)

  expect((await boss.post(`/api/admin/tunnels/${id}/stop`)).status).toBe(204)
  expect(await tunnel()).toMatchObject({ enabled: false, status: null })
  // Tetap berhenti setelah server dimulai ulang.
  await server.stop()
  await server.start(`cloudflared = ${JSON.stringify(fake)}`)
  for (const c of [boss, dina, budi]) Object.assign(c, { base: server.ui })
  expect(await tunnel()).toMatchObject({ enabled: false, status: null })
  expect((await boss.post(`/api/admin/tunnels/${id}/restart`)).status).toBe(204)
  expect((await connected()).enabled).toBe(true)
  expect((await boss.post("/api/admin/tunnels/999/restart")).status).toBe(400)
  for (const path of ["restart", "stop"]) expect((await dina.post(`/api/admin/tunnels/${id}/${path}`)).status).toBe(403)
  expect((await dina.get(`/api/admin/tunnels/${id}/log`)).status).toBe(403)
})

test("AI hanya membaca email milik pembuat kuncinya", async () => {
  expect((await budi.post("/api/keys", { name: "Claude", password: "salah-sekali" })).status).toBe(400)
  const { key } = (await budi.post("/api/keys", { name: "Claude", password: PASSWORD })).body
  expect(key).toStartWith("mailto_")
  expect((await budi.get("/api/keys")).body).toMatchObject([{ name: "Claude", last_used: null }])
  expect((await boss.get("/api/keys")).body).toEqual([])

  const rpc = async (k: string | null, method: string, params: unknown = {}, id: number | null = 1) => {
    const res = await fetch(server.ui + "/mcp", {
      method: "POST",
      headers: { "content-type": "application/json", accept: "application/json, text/event-stream", ...(k && { authorization: `Bearer ${k}` }) },
      body: JSON.stringify({ jsonrpc: "2.0", method, params, ...(id !== null && { id }) }),
    })
    return { status: res.status, body: res.status === 202 ? null : await res.json() }
  }
  const tool = async (name: string, args: unknown = {}) => {
    const { result } = (await rpc(key, "tools/call", { name, arguments: args })).body
    return result.isError ? { error: result.content[0].text } : JSON.parse(result.content[0].text)
  }
  for (const k of [null, "mailto_salah", budi.cookie]) expect((await rpc(k, "tools/list")).status).toBe(401)
  // Cookie web tidak berlaku di sini.
  expect((await budi.post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(401)
  expect((await rpc(key, "initialize", { protocolVersion: "2025-06-18" })).body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "mailto" } })
  expect((await rpc(key, "notifications/initialized", {}, null)).status).toBe(202)
  expect((await rpc(key, "tools/list")).body.result.tools.map((t: any) => t.name)).toEqual(["list_mailboxes", "search_messages", "read_message"])
  expect((await rpc(key, "tidak/ada")).body.error.code).toBe(-32601)

  expect((await tool("list_mailboxes")).mailboxes.map((m: any) => m.domain)).toEqual(["satu.com"])
  const all = await tool("search_messages", { limit: 2 })
  expect(all.messages.map((m: any) => m.subject)).toEqual(["Server", "Lama"])
  const next = await tool("search_messages", { limit: 2, cursor: all.next_cursor })
  expect(next).toMatchObject({ messages: [{ subject: "Dulu" }], next_cursor: null })
  const [found] = (await tool("search_messages", { query: "halo", mailbox: "it@satu.com" })).messages
  expect(await tool("read_message", { id: found.id })).toMatchObject({ subject: "Server", text: "halo", unread: true, next_start: null })
  // Email orang lain tidak bisa dibaca walaupun nomornya ditebak.
  const open = await Promise.all(Array.from({ length: 8 }, (_, i) => tool("read_message", { id: i + 1 })))
  expect(open.filter((m) => m.subject).length).toBe(3)
  expect(JSON.stringify(open)).not.toContain("Dua")
  expect((await tool("read_message")).error).toContain("id")
  expect((await tool("search_messages", { cursor: "aneh" })).error).toContain("cursor")

  const [{ id, last_used }] = (await budi.get("/api/keys")).body
  expect(last_used).toBeGreaterThan(0)
  expect((await boss.del(`/api/keys/${id}`)).status).toBe(400)
  expect((await budi.del(`/api/keys/${id}`)).status).toBe(204)
  expect((await rpc(key, "ping")).status).toBe(401)

  // Dicabut juga saat admin membuatkan cara masuk baru atau menonaktifkan akunnya.
  const again = (await budi.post("/api/keys", { name: "Lagi", password: PASSWORD })).body.key
  expect((await rpc(again, "ping")).status).toBe(200)
  await boss.post(`/api/admin/users/${await idOf("budi@satu.com")}/access`, { access: "password" })
  expect((await rpc(again, "ping")).status).toBe(401)
})
