// Monitoring, groups, tunnel controls and AI access through MCP.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { chmodSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Client, fakeStorage, Server } from "./server"

const PASSWORD = "password-for-tests"
const secret = "r".repeat(40)
const storage = fakeStorage()
const server = new Server()
const fake = join(server.dir, "cloudflared")
const HOUR = 3600_000
let boss: Client, dina: Client, budi: Client

const make = async (login: string, role: string) => {
  const made = await boss.post("/api/admin/users", {
    access: "link",
    user: { login, name: login, role, manage_domains: role === "admin" ? ["shop.com"] : [], create_domains: [], max_addresses: 0, addresses: [] },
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
  await server.start(`cloudflared = ${JSON.stringify(fake)}\nsources = [{ id = "one", secret = "${secret}" }]`)
  boss = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: PASSWORD })
  for (const name of ["shop.com", "cafe.com"]) expect((await boss.post("/api/admin/domains", { name, source: "one" })).status).toBe(204)
  dina = await make("dina@shop.com", "admin")
  budi = await make("budi@shop.com", "user")
  await make("eko@cafe.com", "user")
})
afterAll(async () => {
  await server.remove()
  await storage.stop(true)
})

test("groups can be created, changed, moved to another address and deleted", async () => {
  const user = await idOf("budi@shop.com")
  expect((await dina.post("/api/admin/addresses", { address: "tech@shop.com", name: "Tech team", users: [user] })).status).toBe(204)
  expect((await server.send(secret, "tech@shop.com", { from: "ann@store.com", subject: "Server", text: "hello" })).status).toBe(200)
  const group = async (address: string) => (await people()).addresses.find((a: any) => a.address === address)
  expect(await group("tech@shop.com")).toMatchObject({ name: "Tech team", users: ["budi@shop.com"], primary: false })

  expect((await dina.put("/api/admin/addresses/tech@shop.com", { address: "it@shop.com", name: "IT", users: [user] })).status).toBe(204)
  expect(await group("tech@shop.com")).toBeUndefined()
  expect(await group("it@shop.com")).toMatchObject({ name: "IT", users: ["budi@shop.com"] })
  // Its old mail moves along, and the old address receives nothing anymore.
  expect((await budi.get("/api/messages?domain=it@shop.com")).body.length).toBe(1)
  expect((await server.check(secret, "tech@shop.com")).body.known).toBe(false)

  for (const [address, body] of [
    ["it@shop.com", { address: "it@cafe.com", name: "", users: [] }],
    ["it@shop.com", { address: "budi@shop.com", name: "", users: [] }],
    ["budi@shop.com", { address: "b@shop.com", name: "", users: [] }],
    ["missing2@shop.com", { name: "x", users: [] }],
  ] as const) expect((await dina.put(`/api/admin/addresses/${address}`, body)).status).toBe(400)
  // The old way, without a name, does not clear the name.
  expect((await dina.put("/api/admin/addresses/it@shop.com", { users: [user] })).status).toBe(204)
  expect((await group("it@shop.com")).name).toBe("IT")
  expect((await boss.put("/api/admin/addresses/it@shop.com", { address: "it@shop.com", name: "x".repeat(51), users: [] })).status).toBe(400)
  expect((await dina.post("/api/admin/addresses", { address: "cs@shop.com", users: [] })).status).toBe(204)
  expect((await dina.del("/api/admin/addresses/cs@shop.com")).status).toBe(204)
})

test("the monitoring figures are right and only for the managers", async () => {
  const before = (await dina.get("/api/admin/workspaces/shop.com?days=7")).body
  const late = new Date(Date.now() - 2 * HOUR)
  await server.send(secret, "budi@shop.com", { from: "a@store.com", subject: "Old", text: "x".repeat(5000), at: late })
  await server.send(secret, "budi@shop.com", { from: "b@store.com", subject: "Earlier", text: "y", at: new Date(Date.now() - 9 * 24 * HOUR) })
  await server.send(secret, "eko@cafe.com", { from: "b@store.com", subject: "Dua", text: "z" })
  await server.check(secret, "anyone@shop.com")
  await server.check(secret, "anyone@not-ours.com")

  const s = (await dina.get("/api/admin/workspaces/shop.com?days=7&offset=420")).body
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
  // A domain admin does not learn how much other domains use.
  expect(s.storage.all_bytes).toBeNull()
  expect((await boss.get("/api/admin/workspaces/shop.com")).body.storage.all_bytes).toBeGreaterThan(s.storage.bytes)

  expect((await dina.get("/api/admin/workspaces")).body.map((c: any) => c.name)).toEqual(["shop.com"])
  const cards = (await boss.get("/api/admin/workspaces?offset=-300")).body
  expect(cards.map((c: any) => [c.name, c.days.length])).toEqual([["cafe.com", 14], ["shop.com", 14]])
  expect(cards[1].mails).toBe(s.storage.mails)
  expect((await dina.get("/api/admin/workspaces/cafe.com")).status).toBe(404)
  for (const path of ["/api/admin/workspaces", "/api/admin/workspaces/shop.com"]) expect((await budi.get(path)).status).toBe(403)
  const { server: info } = (await boss.get("/api/admin/overview")).body
  expect(info.database).toBe(process.env.MAILTO_TEST_POSTGRES ? "postgres" : "sqlite")
  expect(info.database_bytes).toBeGreaterThan(0)
})

test("tunnels can be stopped and reconnected, and their log can be viewed", async () => {
  const token = btoa(JSON.stringify({ a: "account", t: "id", s: "key" }))
  const { id } = (await boss.post("/api/admin/tunnels", { name: "main", hostname: "", token })).body
  const tunnel = async () => (await boss.get("/api/status")).body.tunnels.find((t: any) => t.id === id)
  const connected = async () => {
    for (let i = 0; i < 100; i++) {
      const t = await tunnel()
      if (t.status?.locations.length === 2) return t
      await Bun.sleep(50)
    }
    throw new Error("not connected")
  }
  expect((await connected()).status.locations).toEqual(["sin06", "cgk01"])
  const { lines } = (await boss.get(`/api/admin/tunnels/${id}/log`)).body
  expect(lines.length).toBe(3)
  expect(JSON.stringify(lines)).not.toContain(token)

  expect((await boss.post(`/api/admin/tunnels/${id}/stop`)).status).toBe(204)
  expect(await tunnel()).toMatchObject({ enabled: false, status: null })
  // Stays stopped after the server restarts.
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

test("the AI only reads the mail of the person who created the key", async () => {
  expect((await budi.post("/api/keys", { name: "Claude", password: "very-wrong" })).status).toBe(400)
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
  // The web cookie does not work here.
  expect((await budi.post("/mcp", { jsonrpc: "2.0", id: 1, method: "tools/list" })).status).toBe(401)
  expect((await rpc(key, "initialize", { protocolVersion: "2025-06-18" })).body.result).toMatchObject({ protocolVersion: "2025-06-18", serverInfo: { name: "mailto" } })
  expect((await rpc(key, "notifications/initialized", {}, null)).status).toBe(202)
  expect((await rpc(key, "tools/list")).body.result.tools.map((t: any) => t.name)).toEqual(["list_mailboxes", "search_messages", "read_message"])
  expect((await rpc(key, "does/not/exist")).body.error.code).toBe(-32601)

  expect((await tool("list_mailboxes")).mailboxes.map((m: any) => m.domain)).toEqual(["shop.com"])
  const all = await tool("search_messages", { limit: 2 })
  expect(all.messages.map((m: any) => m.subject)).toEqual(["Server", "Old"])
  const next = await tool("search_messages", { limit: 2, cursor: all.next_cursor })
  expect(next).toMatchObject({ messages: [{ subject: "Earlier" }], next_cursor: null })
  const [found] = (await tool("search_messages", { query: "hello", mailbox: "it@shop.com" })).messages
  expect(await tool("read_message", { id: found.id })).toMatchObject({ subject: "Server", text: "hello", unread: true, next_start: null })
  // Other people's mail cannot be read, even by guessing its number.
  const open = await Promise.all(Array.from({ length: 8 }, (_, i) => tool("read_message", { id: i + 1 })))
  expect(open.filter((m) => m.subject).length).toBe(3)
  expect(JSON.stringify(open)).not.toContain("Dua")
  expect((await tool("read_message")).error).toContain("id")
  expect((await tool("search_messages", { cursor: "strange" })).error).toContain("cursor")

  const [{ id, last_used }] = (await budi.get("/api/keys")).body
  expect(last_used).toBeGreaterThan(0)
  expect((await boss.del(`/api/keys/${id}`)).status).toBe(400)
  expect((await budi.del(`/api/keys/${id}`)).status).toBe(204)
  expect((await rpc(key, "ping")).status).toBe(401)

  // Also revoked when an admin makes a new way to sign in or disables the account.
  const again = (await budi.post("/api/keys", { name: "Again", password: PASSWORD })).body.key
  expect((await rpc(again, "ping")).status).toBe(200)
  await boss.post(`/api/admin/users/${await idOf("budi@shop.com")}/access`, { access: "password" })
  expect((await rpc(again, "ping")).status).toBe(401)
})
