// Tes akun dan hak akses lewat HTTP.
// Jalankan: cd server && cargo build && cd .. && bun test tests
import { afterAll, beforeAll, expect, test } from "bun:test"
import { Client, Server } from "./server"

const secret = "s".repeat(40)
const server = new Server()
let boss: Client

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
const known = async (to: string) => (await server.check(secret, to)).body.known

/** Membuat akun lewat undangan dan mengembalikan browser yang sudah masuk. */
async function join_(input: object) {
  const made = await boss.post("/api/admin/users", { access: "link", user: input })
  expect(made.status).toBe(200)
  const c = new Client(server.ui)
  expect((await c.post("/api/link/accept", { token: made.body.token, password: PASSWORD })).status).toBe(204)
  return c
}
const idOf = async (login: string) => (await boss.get("/api/admin")).body.users.find((u: any) => u.login === login).id

beforeAll(async () => {
  await server.start(`sources = [{ id = "tes", secret = "${secret}" }]`)
  boss = new Client(server.ui)
  const code = server.setupCode()
  expect((await boss.post("/api/setup", { code, name: "Bos", email: "bukan-email", password: PASSWORD })).status).toBe(400)
  expect(await known("siapa@saja.com")).toBe(true) // sebelum ada admin semua diterima
  expect((await boss.post("/api/setup", { code, name: "Bos", email: "Bos@Luar.net", password: PASSWORD })).status).toBe(204)
  expect((await new Client(server.ui).post("/api/setup", { code, name: "X", email: "x@x.net", password: PASSWORD })).status).toBe(403)
  for (const name of ["satu.com", "dua.com"]) expect((await boss.post("/api/admin/domains", { name })).status).toBe(204)
})

afterAll(() => server.remove())

test("login memakai email utama", async () => {
  const budi = await join_(user("Budi@satu.com"))
  expect((await budi.get("/api/session")).body.user).toMatchObject({ login: "budi@satu.com", role: "user", must_change: false })
  expect((await budi.get("/api/addresses")).body).toEqual(["budi@satu.com"])
  expect(await known("budi+toko@satu.com")).toBe(true)
  expect(await known("tidak-ada@satu.com")).toBe(false)
  expect((await new Client(server.ui).login("BUDI@satu.com", PASSWORD)).status).toBe(204)
  expect((await new Client(server.ui).login("budi", PASSWORD)).status).toBe(401)
  expect((await new Client(server.ui).login("budi@satu.com", "salah-sekali")).status).toBe(401)
})

test("password sementara hanya bisa dipakai untuk menggantinya", async () => {
  const made = await boss.post("/api/admin/users", { access: "password", user: user("sari@satu.com") })
  const temp = made.body.password
  const sari = new Client(server.ui)
  expect((await sari.login("sari@satu.com", temp)).status).toBe(204)
  expect((await sari.get("/api/session")).body.user.must_change).toBe(true)
  for (const path of ["/api/messages", "/api/domains", "/api/addresses", "/api/status", "/api/rules", "/api/admin"]) {
    expect((await sari.get(path)).status).toBe(403)
  }
  expect((await sari.post("/api/password", { current: temp, password: temp })).status).toBe(400)
  expect((await sari.post("/api/password", { current: temp, password: PASSWORD })).status).toBe(204)
  expect((await sari.get("/api/messages")).status).toBe(200)
  expect((await new Client(server.ui).login("sari@satu.com", temp)).status).toBe(401)
})

test("wajah: tiap orang mengubah miliknya sendiri, dengan isi yang dibatasi", async () => {
  const dewi = await join_(user("dewi@satu.com"))
  const face = { letter: false, shape: "cat", skin: 301, color: "#18181b", eyes: "#4ade80", depth: true, follow: true, react: true, reactions: { click: "wink" } }
  const mine = async () => (await dewi.get("/api/session")).body.user.face
  expect(await mine()).toBeNull()
  expect((await dewi.put("/api/face", face)).status).toBe(204)
  expect(await mine()).toEqual(face)
  expect((await boss.get("/api/session")).body.user.face).toBeNull()
  for (const bad of [{ shape: "Cat<" }, { color: "red" }, { eyes: "#12345é" }, { skin: 10_000 }, { reactions: { click: "url(x)" } }]) {
    expect((await dewi.put("/api/face", { ...face, ...bad })).status).toBe(400)
  }
  expect((await dewi.put("/api/face", { ...face, lain: 1 })).status).toBe(422)
  expect((await dewi.put("/api/face", null)).status).toBe(204)
  expect(await mine()).toBeNull()
  expect((await new Client(server.ui).put("/api/face", face)).status).toBe(401)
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
    ["PUT", "/api/admin/addresses/z@satu.com", { users: [1] }],
    ["GET", "/api/admin/activity"],
    ["POST", "/api/admin/domains", { name: "tiga.com" }],
    ["DELETE", "/api/admin/domains/satu.com", {}],
    ["PUT", "/api/admin/domains/satu.com", { source: null }],
    ["GET", "/api/admin/overview"],
    ["POST", "/api/admin/tunnels", { name: "x", token: "x" }],
    ["PUT", "/api/admin/tunnels/1", { name: "x" }],
    ["DELETE", "/api/admin/tunnels/1", {}],
    ["POST", "/api/admin/tunnels/1/test", {}],
    ["POST", "/api/admin/sources", { name: "x" }],
    ["PUT", "/api/admin/sources/tes", { name: "x" }],
    ["DELETE", "/api/admin/sources/tes", {}],
    ["POST", "/api/admin/sources/tes/secret", {}],
  ]
  for (const [method, path, body] of routes) {
    expect([path, (await new Client(server.ui).call(method, path, body)).status]).toEqual([path, 401])
    expect([path, (await biasa.call(method, path, body)).status]).toEqual([path, 403])
  }
  for (const [method, path, body] of routes.slice(8)) {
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
