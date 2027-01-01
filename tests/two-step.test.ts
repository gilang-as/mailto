// Tes verifikasi dua langkah dan inbox lewat internet.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { createHmac } from "node:crypto"
import { Client, Server } from "./server"

const PASSWORD = "sandi-untuk-tes"
const HOST = "inbox.domainku.com"
const server = new Server()
let boss: Client
let secret = ""
let codes: string[] = []
/** Kode yang sama tidak boleh dipakai dua kali, jadi tiap panggilan memakai langkah berikutnya. */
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

/** Browser yang datang lewat Cloudflare. */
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
  await boss.post("/api/setup", { code: server.setupCode(), name: "Bos", email: "bos@luar.net", password: PASSWORD })
  await boss.post("/api/admin/domains", { name: "satu.com" })
})
afterAll(() => server.remove())

test("inbox belum bisa dibuka dari internet", async () => {
  expect((await new Outside().get("/")).status).toBe(403)
  // Tanpa dua langkah, super admin tidak bisa membukanya.
  expect((await boss.put("/api/admin/inbox", { host: HOST, require_all: false })).status).toBe(400)
})

test("menyalakan butuh password dan kode yang benar", async () => {
  expect((await boss.post("/api/totp/enable", { code: "000000" })).status).toBe(400)
  expect((await boss.post("/api/totp/start", { password: "salah-sekali" })).status).toBe(400)
  const other = new Client(server.ui)
  await other.login("bos@luar.net", PASSWORD)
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
  expect((await other.get("/api/messages")).status).toBe(401) // perangkat lain dikeluarkan
  expect((await boss.post("/api/totp/start", { password: PASSWORD })).status).toBe(400)
})

test("masuk butuh kode, dan tiap kode hanya sekali", async () => {
  const c = new Client(server.ui)
  const login = (code?: string) => c.post("/api/login", { login: "bos@luar.net", password: PASSWORD, code })
  expect((await login()).body).toEqual({ code_needed: true })
  expect(c.cookie).toBe("")
  // Password salah tidak membocorkan bahwa akun ini memakai kode.
  expect((await c.post("/api/login", { login: "bos@luar.net", password: "salah-sekali", code: codes[0] })).status).toBe(401)
  expect((await login(totp(secret, used))).status).toBe(422)
  expect((await login(totp(secret, ++used))).status).toBe(204)
  expect((await login(codes[0].replaceAll("-", "").toUpperCase())).status).toBe(204)
  expect((await login(codes[0])).status).toBe(422)
  const all = (await c.get("/api/session")).body
  expect(JSON.stringify(all)).not.toContain(secret)
})

test("dari internet: cookie aman, https, dan dua langkah wajib untuk admin", async () => {
  expect((await boss.put("/api/admin/inbox", { host: "bukan alamat", require_all: false })).status).toBe(400)
  expect((await boss.put("/api/admin/inbox", { host: HOST, require_all: false })).status).toBe(204)
  expect((await new Client(server.ui).call("GET", "/", undefined, { host: "lain.domainku.com" })).status).toBe(403)

  const http = await new Outside("203.0.113.5", "http").get("/?a=1")
  expect([http.status, http.headers.get("location")]).toEqual([308, `https://${HOST}/?a=1`])
  expect((await new Outside("203.0.113.5", "http").post("/api/login", {})).status).toBe(403)

  const c = new Outside()
  const page = await c.get("/api/health")
  expect(page.headers.get("strict-transport-security")).toContain("max-age")
  expect(page.headers.get("x-mailto-instance")).toBeTruthy()
  expect((await c.post("/api/login", { login: "bos@luar.net", password: PASSWORD, code: codes[1] })).status).toBe(204)
  expect(c.setCookie).toStartWith("__Host-mailto_session=")
  for (const part of ["Secure", "HttpOnly", "SameSite=Strict"]) expect(c.setCookie).toContain(part)
  expect((await c.get("/api/messages")).status).toBe(200)

  const make = async (login: string, role: string) => {
    const made = await boss.post("/api/admin/users", {
      access: "link",
      user: { login, name: login, role, manage_domains: role === "admin" ? ["satu.com"] : [], create_domains: [], max_addresses: 0, addresses: [] },
    })
    const o = new Outside()
    expect((await o.post("/api/link/accept", { token: made.body.token, password: PASSWORD })).status).toBe(204)
    return o
  }
  const dina = await make("dina@satu.com", "admin")
  expect((await dina.get("/api/session")).body.must_totp).toBe(true)
  for (const path of ["/api/messages", "/api/admin", "/api/addresses"]) expect((await dina.get(path)).status).toBe(403)
  const start = (await dina.post("/api/totp/start", { password: PASSWORD })).body
  expect((await dina.post("/api/totp/enable", { code: totp(start.secret, step()) })).status).toBe(200)
  expect((await dina.get("/api/messages")).status).toBe(200)
  expect((await dina.put("/api/admin/inbox", { host: "", require_all: false })).status).toBe(403)

  const budi = await make("budi@satu.com", "user")
  expect((await budi.get("/api/messages")).status).toBe(200)
  await boss.put("/api/admin/inbox", { host: HOST, require_all: true })
  expect((await budi.get("/api/messages")).status).toBe(403)
  // Dari jaringan sendiri tetap bisa.
  const home = new Client(server.ui)
  await home.login("budi@satu.com", PASSWORD)
  expect((await home.get("/api/messages")).status).toBe(200)
})

test("link baru tidak melewati dua langkah, dan admin bisa mematikannya", async () => {
  const users = (await boss.get("/api/admin")).body.users
  const id = (login: string) => users.find((u: any) => u.login === login).id
  const dina = new Client(server.ui)
  const link = (await boss.post(`/api/admin/users/${id("dina@satu.com")}/access`, { access: "link" })).body.token
  expect((await dina.post("/api/link/accept", { token: link, password: PASSWORD + "2" })).status).toBe(204)
  expect(dina.cookie).toBe("")
  expect((await dina.login("dina@satu.com", PASSWORD + "2")).body).toEqual({ code_needed: true })
  const budi = new Client(server.ui)
  await budi.login("budi@satu.com", PASSWORD)
  expect((await budi.del(`/api/admin/users/${id("dina@satu.com")}/totp`)).status).toBe(403)
  expect((await boss.del(`/api/admin/users/${id("bos@luar.net")}/totp`)).status).toBe(400)
  expect((await boss.del(`/api/admin/users/${id("dina@satu.com")}/totp`)).status).toBe(204)
  expect((await dina.login("dina@satu.com", PASSWORD + "2")).status).toBe(204)
})

test("tebakan kode dibatasi walaupun dikirim bersamaan dan dari banyak alamat", async () => {
  const tries = await Promise.all(
    Array.from({ length: 16 }, (_, i) => new Outside(`203.0.113.${i + 20}`).post("/api/login", { login: "bos@luar.net", password: PASSWORD, code: "zz" + i })),
  )
  expect(tries.filter((t) => t.status === 422).length).toBe(10)
  expect(tries.filter((t) => t.status === 429).length).toBe(6)
  // Sesi yang sudah masuk tidak terganggu.
  expect((await boss.get("/api/messages")).status).toBe(200)
})

test("reset dari server kalau semua kuncinya hilang", async () => {
  await server.reset("bos@luar.net")
  const c = new Client(server.ui)
  expect((await c.login("bos@luar.net", PASSWORD)).status).toBe(204)
  const log = (await c.get("/api/admin/activity")).body
  expect(log[0]).toMatchObject({ actor: "server", action: "totp.reset" })
})
