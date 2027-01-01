// Tests the version check and the update button, with a fake GitHub and without systemd.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { existsSync, rmSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Client, Server } from "./server"

const PASSWORD = "password-for-tests"
let answer = () => Response.json({ tag_name: "v99.0.0" })
let asked = 0
const github = Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: () => (asked++, answer()) })
const vm = new Server()
const docker = new Server()
const request = join(vm.dir, "data", "update-request")
const status = join(vm.dir, "update-status")

async function boss(server: Server, install: string) {
  Object.assign(server.env, { MAILTO_UPDATE_URL: `http://127.0.0.1:${github.port}/`, MAILTO_INSTALL: install, MAILTO_UPDATE_STATUS: status })
  await server.start()
  const c = new Client(server.ui)
  await c.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: PASSWORD })
  return c
}
let a: Client
let b: Client
beforeAll(async () => {
  ;[a, b] = await Promise.all([boss(vm, "systemd"), boss(docker, "docker")])
})
afterAll(() => {
  void github.stop(true)
  vm.remove()
  docker.remove()
})

test("only a super admin sees updates and can start one", async () => {
  await a.post("/api/admin/domains", { name: "shop.com", source: null })
  const made = await a.post("/api/admin/users", { access: "link", user: { login: "dina@shop.com", name: "Dina", role: "admin", manage_domains: ["shop.com"], create_domains: [], max_addresses: 0, addresses: [] } })
  const dina = new Client(vm.ui)
  await dina.post("/api/link/accept", { token: made.body.token, password: PASSWORD })
  expect((await dina.get("/api/admin/update")).status).toBe(403)
  expect((await dina.post("/api/admin/update")).status).toBe(403)
  expect((await dina.get("/api/status")).body).not.toHaveProperty("update")
  expect((await new Client(vm.ui).post("/api/admin/update")).status).toBe(401)
  expect(existsSync(request)).toBe(false)
})

test("the button asks the system once, and shows how it goes", async () => {
  const info = async () => (await a.get("/api/admin/update")).body
  expect(await info()).toMatchObject({ latest: "99.0.0", available: true, checked: true, install: "systemd", state: null, notes: "https://github.com/gilang-as/mailto/releases/tag/v99.0.0" })
  expect((await a.get("/api/status")).body.update).toBe("99.0.0")
  expect((await a.post("/api/admin/update")).status).toBe(204)
  expect(existsSync(request)).toBe(true)
  expect((await info()).state).toBe("requested")
  expect((await a.post("/api/admin/update")).status).toBe(400)
  expect((await a.get("/api/admin/activity")).body[0]).toMatchObject({ action: "app.update", target: "99.0.0", actor: "boss@outside.net" })

  rmSync(request)
  for (const state of ["running", "failed", "done"]) {
    writeFileSync(status, `${state}\n`)
    expect((await info()).state).toBe(state)
  }
  writeFileSync(status, "<b>anything else</b>")
  expect((await info()).state).toBe(null)
})

test("the answer is remembered, and in Docker there is no button", async () => {
  const before = asked
  for (let i = 0; i < 3; i++) expect((await b.get("/api/admin/update?check=true")).body).toMatchObject({ install: "docker", available: true })
  expect(asked - before).toBeLessThanOrEqual(1)
  expect((await b.post("/api/admin/update")).status).toBe(400)
})

test("without a release or without GitHub nothing is offered", async () => {
  for (const [reply, checked] of [
    [() => new Response("", { status: 404 }), true],
    [() => new Response("", { status: 500 }), false],
    [() => Response.json({ tag_name: "../evil" }), false],
    [() => Response.json({ tag_name: "v0.0.1" }), true],
  ] as const) {
    answer = reply as typeof answer
    const server = new Server()
    try {
      const c = await boss(server, "systemd")
      expect((await c.get("/api/admin/update")).body).toMatchObject({ available: false, checked })
      expect((await c.post("/api/admin/update", {})).status).toBe(400)
    } finally {
      server.remove()
    }
  }
})
