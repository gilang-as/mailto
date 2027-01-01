// Tests two-step verification and the inbox over the internet.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { Client, Server } from "./server"

const PASSWORD = "password-for-tests"
const HOST = "inbox.domainku.com"
const server = new Server()
let boss: Client
let secret = ""
let codes: string[] = []
/** The same code may not be used twice, so every call uses the next step. */
let used = 0

function totp(key: string, step: number) {
  const bits = [...key].map((c) => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(c).toString(2).padStart(5, "0")).join("")
  const bytes = Buffer.from(bits.match(/.{8}/g)!.map((b) => parseInt(b, 2)))
  const counter = Buffer.alloc(8)
  counter.writeBigInt64BE(BigInt(step))
  const h = createHmac("sha1", bytes).update(counter).digest()
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1e6).padStart(6, "0")
}
const step = () => Math.floor(Date.now() / 30000)

/** A browser that comes through Cloudflare. */
class Outside extends Client {
  constructor(readonly ip = "203.0.113.5", readonly proto = "https") {
    super(server.ui)
  }
  setCookie = ""
  override async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + path, {
      method,
      redirect: "manual",
      headers: { "content-type": "application/json", cookie: this.cookie, host: HOST, "cf-connecting-ip": this.ip, "x-forwarded-proto": this.proto, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    this.setCookie = res.headers.get("set-cookie") ?? this.setCookie
    if (res.headers.get("set-cookie")) this.cookie = this.setCookie.split(";")[0]
    const text = await res.text()
    return { status: res.status, headers: res.headers, body: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text }
  }
}

beforeAll(async () => {
  await server.start()
  boss = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: PASSWORD })
  await boss.post("/api/admin/domains", { name: "shop.com" })
})
afterAll(() => server.remove())

test("turning it on needs the password and a correct code", async () => {
  expect((await boss.post("/api/totp/enable", { code: "000000" })).status).toBe(400)
  expect((await boss.post("/api/totp/start", { password: "very-wrong" })).status).toBe(400)
  const other = new Client(server.ui)
  await other.login("boss@outside.net", PASSWORD)
  const start = (await boss.post("/api/totp/start", { password: PASSWORD })).body
  secret = start.secret
  expect(start.uri).toContain(secret)
  expect(start.qr.path).toStartWith("M0 0h1v1")
  used = step() - 1
  const right = totp(secret, used)
  expect((await boss.post("/api/totp/enable", { code: right === "123456" ? "654321" : "123456" })).status).toBe(400)
  const on = await boss.post("/api/totp/enable", { code: right })
  codes = on.body.codes
  expect(codes).toHaveLength(8)
  expect((await boss.get("/api/session")).body.user.totp).toBe(true)
  expect((await other.get("/api/messages")).status).toBe(401) // other devices are signed out
  expect((await boss.post("/api/totp/start", { password: PASSWORD })).status).toBe(400)
})

test("signing in needs a code, and every code works once", async () => {
  const c = new Client(server.ui)
  const login = (code?: string) => c.post("/api/login", { login: "boss@outside.net", password: PASSWORD, code })
  expect((await login()).body).toEqual({ code_needed: true })
  expect(c.cookie).toBe("")
  // A wrong password does not reveal that this account uses codes.
  expect((await c.post("/api/login", { login: "boss@outside.net", password: "very-wrong", code: codes[0] })).status).toBe(401)
  expect((await login(totp(secret, used))).status).toBe(422)
  expect((await login(totp(secret, ++used))).status).toBe(204)
  expect((await login(codes[0].replaceAll("-", "").toUpperCase())).status).toBe(204)
  expect((await login(codes[0])).status).toBe(422)
  const all = (await c.get("/api/session")).body
  expect(JSON.stringify(all)).not.toContain(secret)
})

test("from the internet: secure cookie, https, and two-step verification required for admins", async () => {
  // Any address may be used without registering it.
  expect((await new Client(server.ui).call("GET", "/api/health", undefined, { host: "lain.domainku.com" })).status).toBe(200)
  // Other sites still cannot send commands.
  expect((await boss.call("POST", "/api/logout", {}, { "sec-fetch-site": "cross-site" })).status).toBe(403)

  const http = await new Outside("203.0.113.5", "http").get("/?a=1")
  expect([http.status, http.headers.get("location")]).toEqual([308, `https://${HOST}/?a=1`])
  expect((await new Outside("203.0.113.5", "http").post("/api/login", {})).status).toBe(403)

  const c = new Outside()
  const page = await c.get("/api/health")
  expect(page.headers.get("strict-transport-security")).toContain("max-age")
  expect(page.headers.get("x-mailto-instance")).toBeTruthy()
  expect((await c.post("/api/login", { login: "boss@outside.net", password: PASSWORD, code: codes[1] })).status).toBe(204)
  expect(c.setCookie).toStartWith("__Host-mailto_session=")
  for (const part of ["Secure", "HttpOnly", "SameSite=Strict"]) expect(c.setCookie).toContain(part)
  expect((await c.get("/api/messages")).status).toBe(200)

  const make = async (login: string, role: string) => {
    const made = await boss.post("/api/admin/users", {
      access: "link",
      user: { login, name: login, role, manage_domains: role === "admin" ? ["shop.com"] : [], create_domains: [], max_addresses: 0, addresses: [] },
    })
    const o = new Outside()
    expect((await o.post("/api/link/accept", { token: made.body.token, password: PASSWORD })).status).toBe(204)
    return o
  }
  const dina = await make("dina@shop.com", "admin")
  expect((await dina.get("/api/session")).body.must_totp).toBe(true)
  for (const path of ["/api/messages", "/api/admin", "/api/addresses"]) expect((await dina.get(path)).status).toBe(403)
  const start = (await dina.post("/api/totp/start", { password: PASSWORD })).body
  expect((await dina.post("/api/totp/enable", { code: totp(start.secret, step()) })).status).toBe(200)
  expect((await dina.get("/api/messages")).status).toBe(200)

  const budi = await make("budi@shop.com", "user")
  expect((await budi.get("/api/messages")).status).toBe(200)
  // From the own network it still works.
  const home = new Client(server.ui)
  await home.login("budi@shop.com", PASSWORD)
  expect((await home.get("/api/messages")).status).toBe(200)
})

test("a new link does not skip two-step verification, and an admin can turn it off", async () => {
  const users = (await boss.get("/api/admin")).body.users
  const id = (login: string) => users.find((u: any) => u.login === login).id
  const dina = new Client(server.ui)
  const link = (await boss.post(`/api/admin/users/${id("dina@shop.com")}/access`, { access: "link" })).body.token
  expect((await dina.post("/api/link/accept", { token: link, password: PASSWORD + "2" })).status).toBe(204)
  expect(dina.cookie).toBe("")
  expect((await dina.login("dina@shop.com", PASSWORD + "2")).body).toEqual({ code_needed: true })
  const budi = new Client(server.ui)
  await budi.login("budi@shop.com", PASSWORD)
  expect((await budi.del(`/api/admin/users/${id("dina@shop.com")}/totp`)).status).toBe(403)
  expect((await boss.del(`/api/admin/users/${id("boss@outside.net")}/totp`)).status).toBe(400)
  expect((await boss.del(`/api/admin/users/${id("dina@shop.com")}/totp`)).status).toBe(204)
  expect((await dina.login("dina@shop.com", PASSWORD + "2")).status).toBe(204)
})

test("code guesses are limited even when sent at once and from many addresses", async () => {
  const tries = await Promise.all(
    Array.from({ length: 16 }, (_, i) => new Outside(`203.0.113.${i + 20}`).post("/api/login", { login: "boss@outside.net", password: PASSWORD, code: "zz" + i })),
  )
  expect(tries.filter((t) => t.status === 422).length).toBe(10)
  expect(tries.filter((t) => t.status === 429).length).toBe(6)
  // Sessions that are already signed in are not disturbed.
  expect((await boss.get("/api/messages")).status).toBe(200)
})

test("reset from the server when every key is lost", async () => {
  await server.reset("boss@outside.net")
  const c = new Client(server.ui)
  expect((await c.login("boss@outside.net", PASSWORD)).status).toBe(204)
  const log = (await c.get("/api/admin/activity")).body
  expect(log[0]).toMatchObject({ actor: "server", action: "totp.reset" })
})
