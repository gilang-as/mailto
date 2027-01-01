// Tests tags and filters over HTTP: the form of the answers, wrong input, and other people's tags.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { Client, Server } from "./server"

const server = new Server()
const PASSWORD = "password-for-tests"
let boss: Client
let ani: Client

beforeAll(async () => {
  await server.start()
  boss = new Client(server.ui)
  ani = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: PASSWORD })
  await boss.post("/api/admin/domains", { name: "shop.com", source: null })
  const user = { login: "ani@shop.com", name: "Ani", role: "user", manage_domains: [], create_domains: [], max_addresses: 0, addresses: [] }
  const made = await boss.post("/api/admin/users", { access: "link", user })
  expect((await ani.post("/api/link/accept", { token: made.body.token, password: PASSWORD })).status).toBe(204)
})
afterAll(() => server.remove())

test("tags and filters can only be changed by their owner", async () => {
  expect((await new Client(server.ui).get("/api/tags")).status).toBe(401)
  const { status, body } = await boss.post("/api/tags", { name: " Invoices ", color: "red" })
  expect(status).toBe(200)
  const filter = { sender: "@Store.com", recipient: "", words: "", existing: true }
  expect((await boss.post(`/api/tags/${body.id}/filters`, filter)).body).toEqual({ tagged: 0 })

  expect((await ani.get("/api/tags")).body).toEqual([])
  expect((await ani.put(`/api/tags/${body.id}`, { name: "x", color: "red" })).status).toBe(400)
  expect((await ani.post(`/api/tags/${body.id}/filters`, filter)).status).toBe(400)
  const before = (await boss.get("/api/tags")).body
  await ani.del(`/api/tags/${body.id}`)
  await ani.del(`/api/tag-filters/${before[0].filters[0].id}`)
  expect((await boss.get("/api/tags")).body).toEqual(before)
  expect(before[0]).toMatchObject({ name: "Invoices", color: "red", unread: 0, filters: [{ sender: "@store.com", recipient: "", words: "" }] })
  expect((await boss.post("/api/messages/1/tags", { tag: body.id, on: true })).status).toBe(404)

  const own = before[0].filters[0].id
  expect((await ani.put(`/api/tag-filters/${own}`, { ...filter, tag: body.id })).status).toBe(400)
  expect((await boss.put(`/api/tag-filters/${own}`, { ...filter, sender: " ", tag: body.id })).status).toBe(400)
  expect((await boss.put(`/api/tag-filters/${own}`, { ...filter, words: "Invoice", tag: body.id })).body).toEqual({ tagged: 0 })
  expect((await boss.get("/api/tags")).body[0].filters).toEqual([{ id: own, sender: "@store.com", recipient: "", words: "invoice" }])

  expect((await boss.put(`/api/tags/${body.id}`, { name: "Shopping", color: "blue" })).status).toBe(204)
  expect((await boss.del(`/api/tag-filters/${before[0].filters[0].id}`)).status).toBe(204)
  expect((await boss.get("/api/tags")).body).toEqual([{ id: body.id, name: "Shopping", color: "blue", parent: null, unread: 0, filters: [] }])
  expect((await boss.del(`/api/tags/${body.id}`)).status).toBe(204)
  expect((await boss.get("/api/tags")).body).toEqual([])
})

test("wrong input is refused", async () => {
  for (const tag of [{ name: " ", color: "red" }, { name: "x".repeat(31), color: "red" }, { name: "a", color: "url(x)" }]) expect((await boss.post("/api/tags", tag)).status).toBe(400)
  const { id } = (await boss.post("/api/tags", { name: "A", color: "red" })).body
  expect((await boss.post("/api/tags", { name: "a", color: "red" })).status).toBe(400)
  for (const f of [{ sender: " ", recipient: "", words: "" }, { sender: "x".repeat(201), recipient: "", words: "" }]) expect((await boss.post(`/api/tags/${id}/filters`, { ...f, existing: false })).status).toBe(400)
})
