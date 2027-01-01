// Tes akun dan hak akses lewat HTTP, memakai server sungguhan dengan folder data sementara.
// Jalankan: cd server && cargo build && cd .. && bun test tests
import { afterAll, beforeAll, expect, test } from "bun:test"
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => done(port))
    })
  })

const dir = mkdtempSync(join(tmpdir(), "mailto-"))
const binary = process.env.MAILTO_BIN ?? join(import.meta.dir, "../server/target/debug/mailto-server")
const secret = "s".repeat(40)
let server: Bun.Subprocess
let ui = ""
let ingest = ""

/** Satu browser: menyimpan cookie-nya sendiri. */
class Client {
  cookie = ""
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(ui + path, {
      method,
      headers: { "content-type": "application/json", cookie: this.cookie, ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    })
    const set = res.headers.get("set-cookie")
    if (set) this.cookie = set.split(";")[0]
    const text = await res.text()
    return { status: res.status, body: res.headers.get("content-type")?.includes("json") ? JSON.parse(text) : text }
  }
  get = (path: string) => this.call("GET", path)
  post = (path: string, body: unknown = {}) => this.call("POST", path, body)
  put = (path: string, body: unknown) => this.call("PUT", path, body)
  del = (path: string) => this.call("DELETE", path, {})
  login = (login: string, password: string) => this.post("/api/login", { login, password })
}

const user = (login: string, more = {}) => ({
  login,
  name: login,
  role: "user",
  manage_domains: [],
  create_domains: [],
  max_addresses: 0,
  addresses: [],
  ...more,
})
const PASSWORD = "sandi-untuk-tes"
const boss = new Client()
const known = async (to: string) =>
  (await (await fetch(ingest + "/check", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ to }) })).json()).known

/** Membuat akun lewat undangan dan mengembalikan browser yang sudah masuk. */
async function join_(input: object) {
  const made = await boss.post("/api/admin/users", { access: "link", user: input })
  expect(made.status).toBe(200)
  const c = new Client()
  expect((await c.post("/api/link/accept", { token: made.body.token, password: PASSWORD })).status).toBe(204)
  return c
}
const idOf = async (login: string) => (await boss.get("/api/admin")).body.users.find((u: any) => u.login === login).id

beforeAll(async () => {
  const [a, b] = [await freePort(), await freePort()]
  ui = `http://127.0.0.1:${a}`
  ingest = `http://127.0.0.1:${b}`
  writeFileSync(
    join(dir, "config.toml"),
    `data_dir = ${JSON.stringify(join(dir, "data"))}
ingest = { listen = "127.0.0.1:${b}" }
ui = { listen = "127.0.0.1:${a}" }
s3 = { endpoint = "http://127.0.0.1:1", bucket = "tes", access_key = "a", secret_key = "b" }
sources = [{ id = "tes", secret = "${secret}" }]`
  )
  server = Bun.spawn([binary, join(dir, "config.toml")], { stdout: "ignore", stderr: "ignore" })
  for (let i = 0; i < 100; i++) {
    if (await fetch(ui + "/api/session").then((r) => r.ok, () => false)) break
    await Bun.sleep(50)
  }
  const code = readFileSync(join(dir, "data/setup-code.txt"), "utf8").trim()
  expect((await boss.post("/api/setup", { code, name: "Bos", email: "bukan-email", password: PASSWORD })).status).toBe(400)
  expect(await known("siapa@saja.com")).toBe(true) // sebelum ada admin semua diterima
  expect((await boss.post("/api/setup", { code, name: "Bos", email: "Bos@Luar.net", password: PASSWORD })).status).toBe(204)
  expect((await new Client().post("/api/setup", { code, name: "X", email: "x@x.net", password: PASSWORD })).status).toBe(403)
  for (const name of ["satu.com", "dua.com"]) expect((await boss.post("/api/admin/domains", { name })).status).toBe(204)
})

afterAll(() => {
  server?.kill()
  rmSync(dir, { recursive: true, force: true })
})

test("login memakai email utama", async () => {
  const budi = await join_(user("Budi@satu.com"))
  expect((await budi.get("/api/session")).body.user).toMatchObject({ login: "budi@satu.com", role: "user", must_change: false })
  expect((await budi.get("/api/addresses")).body).toEqual(["budi@satu.com"])
  expect(await known("budi+toko@satu.com")).toBe(true)
  expect(await known("tidak-ada@satu.com")).toBe(false)
  expect((await new Client().login("BUDI@satu.com", PASSWORD)).status).toBe(204)
  expect((await new Client().login("budi", PASSWORD)).status).toBe(401)
  expect((await new Client().login("budi@satu.com", "salah-sekali")).status).toBe(401)
})

test("password sementara hanya bisa dipakai untuk menggantinya", async () => {
  const made = await boss.post("/api/admin/users", { access: "password", user: user("sari@satu.com") })
  const temp = made.body.password
  const sari = new Client()
  expect((await sari.login("sari@satu.com", temp)).status).toBe(204)
  expect((await sari.get("/api/session")).body.user.must_change).toBe(true)
  for (const path of ["/api/messages", "/api/domains", "/api/addresses", "/api/status", "/api/rules", "/api/admin"]) {
    expect((await sari.get(path)).status).toBe(403)
  }
  expect((await sari.post("/api/password", { current: temp, password: temp })).status).toBe(400)
  expect((await sari.post("/api/password", { current: temp, password: PASSWORD })).status).toBe(204)
  expect((await sari.get("/api/messages")).status).toBe(200)
  expect((await new Client().login("sari@satu.com", temp)).status).toBe(401)
})

test("tiap peran hanya bisa memakai route miliknya", async () => {
  const biasa = await join_(user("biasa@dua.com"))
  const admin = await join_(user("dina@satu.com", { role: "admin", manage_domains: ["satu.com"] }))
  const routes: [string, string, unknown?][] = [
    ["GET", "/api/admin"],
    ["POST", "/api/admin/users", { access: "link", user: user("z@satu.com") }],
    ["PUT", "/api/admin/users/1", user("z@satu.com")],
    ["DELETE", "/api/admin/users/1", {}],
    ["POST", "/api/admin/users/1/access", { access: "link" }],
    ["POST", "/api/admin/addresses", { address: "z@satu.com" }],
    ["DELETE", "/api/admin/addresses/z@satu.com", {}],
    ["GET", "/api/admin/activity"],
    ["POST", "/api/admin/domains", { name: "tiga.com" }],
    ["DELETE", "/api/admin/domains/satu.com", {}],
  ]
  for (const [method, path, body] of routes) {
    expect([path, (await new Client().call(method, path, body)).status]).toEqual([path, 401])
    expect([path, (await biasa.call(method, path, body)).status]).toEqual([path, 403])
  }
  for (const [method, path, body] of routes.slice(7)) {
    expect([path, (await admin.call(method, path, body)).status]).toEqual([path, 403])
  }
  expect((await admin.post("/api/rules", { value: "from:@jahat.com" })).status).toBe(204)
  expect((await boss.get("/api/rules")).body).toEqual([]) // blokir admin domain hanya untuk dirinya
  expect((await admin.post("/api/rules/remove", { value: "from:@jahat.com", global: true })).status).toBe(403)
  expect((await admin.get("/api/status")).body.tunnels).toBeUndefined()
})

test("admin domain tidak bisa keluar dari domainnya", async () => {
  const admin = await join_(user("eko@satu.com", { role: "admin", manage_domains: ["satu.com"] }))
  await join_(user("dalam@satu.com"))
  await join_(user("jauh@dua.com"))
  await boss.post("/api/admin/addresses", { address: "sales@dua.com" })
  await join_(user("campur@satu.com", { addresses: ["sales@dua.com"] }))

  const seen = (await admin.get("/api/admin")).body
  const logins = seen.users.map((u: any) => u.login)
  expect(logins).toContain("dalam@satu.com")
  for (const hidden of ["bos@luar.net", "eko@satu.com", "jauh@dua.com", "campur@satu.com"]) expect(logins).not.toContain(hidden)
  expect(seen.domains).toEqual(["satu.com"])
  expect(JSON.stringify(seen)).not.toContain("@dua.com")

  for (const target of ["bos@luar.net", "eko@satu.com", "jauh@dua.com", "campur@satu.com"]) {
    const id = await idOf(target)
    expect((await admin.post(`/api/admin/users/${id}/access`, { access: "password" })).status).toBe(400)
    expect((await admin.put(`/api/admin/users/${id}`, user("dalam2@satu.com"))).status).toBe(400)
    expect((await admin.del(`/api/admin/users/${id}`)).status).toBe(400)
  }
  for (const bad of [
    user("a@dua.com"),
    user("a@satu.com", { addresses: ["sales@dua.com"] }),
    user("a@satu.com", { create_domains: ["dua.com"], max_addresses: 1 }),
    user("a@satu.com", { role: "admin", manage_domains: ["satu.com"] }),
    user("a@satu.com", { role: "super" }),
  ]) {
    expect((await admin.post("/api/admin/users", { access: "link", user: bad })).status).toBe(400)
  }
  expect(await known("a@satu.com")).toBe(false)
  expect((await admin.post("/api/admin/users", { access: "link", user: user("a@satu.com") })).status).toBe(200)

  // Pencabutan peran langsung berlaku pada sesi yang sedang terbuka.
  const id = await idOf("eko@satu.com")
  expect((await boss.put(`/api/admin/users/${id}`, user("eko@satu.com"))).status).toBe(204)
  expect((await admin.get("/api/admin")).status).toBe(403)

  const log = (await boss.get("/api/admin/activity")).body
  expect(log.find((a: any) => a.target === "a@satu.com")).toMatchObject({ actor: "eko@satu.com", action: "user.add" })
  expect(JSON.stringify(log)).not.toMatch(/[0-9a-f]{64}|argon2|sandi/)
})

test("permintaan dari situs lain ditolak", async () => {
  const res = await boss.call("POST", "/api/admin/domains", { name: "jahat.com" }, { "sec-fetch-site": "cross-site" })
  expect(res.status).toBe(403)
  expect((await boss.get("/api/admin")).body.domains).not.toContain("jahat.com")
  expect((await boss.call("POST", "/api/admin/domains", { name: "baik.com" }, { "sec-fetch-site": "same-origin" })).status).toBe(204)
})
