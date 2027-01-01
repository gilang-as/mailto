// Tests accounts and permissions over HTTP.
// Run: cd server && cargo build && cd .. && bun test tests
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
const PASSWORD = "password-for-tests"
const known = async (to: string) => (await server.check(secret, to)).body.known

/** Creates an account through an invitation and returns a browser that is signed in. */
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
  expect((await boss.post("/api/setup", { code, name: "Boss", email: "not-an-email", password: PASSWORD })).status).toBe(400)
  expect(await known("anyone@example.com")).toBe(true) // before there is an admin everything is accepted
  expect((await boss.post("/api/setup", { code, name: "Boss", email: "Boss@Outside.net", password: PASSWORD })).status).toBe(204)
  expect((await new Client(server.ui).post("/api/setup", { code, name: "X", email: "x@x.net", password: PASSWORD })).status).toBe(403)
  for (const name of ["shop.com", "cafe.com"]) expect((await boss.post("/api/admin/domains", { name })).status).toBe(204)
})

afterAll(() => server.remove())

test("sign-in uses the primary email", async () => {
  const budi = await join_(user("Budi@shop.com"))
  expect((await budi.get("/api/session")).body.user).toMatchObject({ login: "budi@shop.com", role: "user", must_change: false })
  expect((await budi.get("/api/addresses")).body).toEqual(["budi@shop.com"])
  expect(await known("budi+store@shop.com")).toBe(true)
  expect(await known("missing@shop.com")).toBe(false)
  expect((await new Client(server.ui).login("BUDI@shop.com", PASSWORD)).status).toBe(204)
  expect((await new Client(server.ui).login("budi", PASSWORD)).status).toBe(401)
  expect((await new Client(server.ui).login("budi@shop.com", "very-wrong")).status).toBe(401)
})

test("a temporary password can only be used to replace it", async () => {
  const made = await boss.post("/api/admin/users", { access: "password", user: user("sari@shop.com") })
  const temp = made.body.password
  const sari = new Client(server.ui)
  expect((await sari.login("sari@shop.com", temp)).status).toBe(204)
  expect((await sari.get("/api/session")).body.user.must_change).toBe(true)
  for (const path of ["/api/messages", "/api/domains", "/api/addresses", "/api/status", "/api/rules", "/api/admin"]) {
    expect((await sari.get(path)).status).toBe(403)
  }
  expect((await sari.post("/api/password", { current: temp, password: temp })).status).toBe(400)
  expect((await sari.post("/api/password", { current: temp, password: PASSWORD })).status).toBe(204)
  expect((await sari.get("/api/messages")).status).toBe(200)
  expect((await new Client(server.ui).login("sari@shop.com", temp)).status).toBe(401)
})

test("face: everyone changes their own, with restricted content", async () => {
  const dewi = await join_(user("dewi@shop.com"))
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

test("every role can only use its own routes", async () => {
  const plain = await join_(user("plain@cafe.com"))
  const admin = await join_(user("dina@shop.com", { role: "admin", manage_domains: ["shop.com"] }))
  const routes: [string, string, unknown?][] = [
    ["GET", "/api/admin"],
    ["POST", "/api/admin/users", { access: "link", user: user("z@shop.com") }],
    ["PUT", "/api/admin/users/1", user("z@shop.com")],
    ["DELETE", "/api/admin/users/1", {}],
    ["POST", "/api/admin/users/1/access", { access: "link" }],
    ["POST", "/api/admin/addresses", { address: "z@shop.com" }],
    ["DELETE", "/api/admin/addresses/z@shop.com", {}],
    ["PUT", "/api/admin/addresses/z@shop.com", { users: [1] }],
    ["GET", "/api/admin/activity"],
    ["POST", "/api/admin/domains", { name: "third.com" }],
    ["DELETE", "/api/admin/domains/shop.com", {}],
    ["PUT", "/api/admin/domains/shop.com", { source: null }],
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
    expect([path, (await plain.call(method, path, body)).status]).toEqual([path, 403])
  }
  for (const [method, path, body] of routes.slice(8)) {
    expect([path, (await admin.call(method, path, body)).status]).toEqual([path, 403])
  }
  expect((await admin.post("/api/rules", { value: "from:@evil.com" })).status).toBe(204)
  expect((await boss.get("/api/rules")).body).toEqual([]) // a domain admin's block is only for themselves
  expect((await admin.post("/api/rules/remove", { value: "from:@evil.com", global: true })).status).toBe(403)
  expect((await admin.get("/api/status")).body.tunnels).toBeUndefined()
})

test("a domain admin cannot reach outside their domains", async () => {
  const admin = await join_(user("eko@shop.com", { role: "admin", manage_domains: ["shop.com"] }))
  await join_(user("inside@shop.com"))
  await join_(user("far@cafe.com"))
  await boss.post("/api/admin/addresses", { address: "sales@cafe.com" })
  await join_(user("mixed@shop.com", { addresses: ["sales@cafe.com"] }))

  const seen = (await admin.get("/api/admin")).body
  const logins = seen.users.map((u: any) => u.login)
  expect(logins).toContain("inside@shop.com")
  for (const hidden of ["boss@outside.net", "eko@shop.com", "far@cafe.com", "mixed@shop.com"]) expect(logins).not.toContain(hidden)
  expect(seen.domains).toEqual(["shop.com"])
  expect(JSON.stringify(seen)).not.toContain("@cafe.com")

  for (const target of ["boss@outside.net", "eko@shop.com", "far@cafe.com", "mixed@shop.com"]) {
    const id = await idOf(target)
    expect((await admin.post(`/api/admin/users/${id}/access`, { access: "password" })).status).toBe(400)
    expect((await admin.put(`/api/admin/users/${id}`, user("inside2@shop.com"))).status).toBe(400)
    expect((await admin.del(`/api/admin/users/${id}`)).status).toBe(400)
  }
  for (const bad of [
    user("a@cafe.com"),
    user("a@shop.com", { addresses: ["sales@cafe.com"] }),
    user("a@shop.com", { create_domains: ["cafe.com"], max_addresses: 1 }),
    user("a@shop.com", { role: "admin", manage_domains: ["shop.com"] }),
    user("a@shop.com", { role: "super" }),
  ]) {
    expect((await admin.post("/api/admin/users", { access: "link", user: bad })).status).toBe(400)
  }
  expect(await known("a@shop.com")).toBe(false)
  expect((await admin.post("/api/admin/users", { access: "link", user: user("a@shop.com") })).status).toBe(200)

  // Removing a role applies right away to a session that is open.
  const id = await idOf("eko@shop.com")
  expect((await boss.put(`/api/admin/users/${id}`, user("eko@shop.com"))).status).toBe(204)
  expect((await admin.get("/api/admin")).status).toBe(403)

  const log = (await boss.get("/api/admin/activity")).body
  expect(log.find((a: any) => a.target === "a@shop.com")).toMatchObject({ actor: "eko@shop.com", action: "user.add" })
  expect(JSON.stringify(log)).not.toMatch(/[0-9a-f]{64}|argon2|sandi/)
})

test("requests from other sites are refused", async () => {
  const res = await boss.call("POST", "/api/admin/domains", { name: "evil.com" }, { "sec-fetch-site": "cross-site" })
  expect(res.status).toBe(403)
  expect((await boss.get("/api/admin")).body.domains).not.toContain("evil.com")
  expect((await boss.call("POST", "/api/admin/domains", { name: "good.com" }, { "sec-fetch-site": "same-origin" })).status).toBe(204)
})
