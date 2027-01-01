// Tests tunnels and Cloudflare accounts, with a fake cloudflared.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Client, Server } from "./server"

const server = new Server()
const PASSWORD = "password-for-tests"
const old = "l".repeat(40)
const token = (s: string) => btoa(JSON.stringify({ a: "account", t: "id", s }))
const imported = token("from-config")
const fake = join(server.dir, "cloudflared")
const config = `cloudflared = ${JSON.stringify(fake)}
sources = [{ id = "old", secret = "${old}" }, { id = "dropped", secret = "${"d".repeat(40)}" }]
tunnels = [{ name = "main", token = "${imported}" }]`
let boss: Client

/** The tokens the fake cloudflared processes are using. */
const running = () =>
  readdirSync(server.dir)
    .filter((f) => f.startsWith("running-"))
    .filter((f) => {
      try {
        process.kill(Number(f.slice(8)), 0)
        return true
      } catch {
        return false
      }
    })
    .map((f) => readFileSync(join(server.dir, f), "utf8").trim())
const status = async () => (await boss.get("/api/status")).body
async function until(check: () => Promise<boolean> | boolean) {
  for (let i = 0; i < 100; i++) {
    if (await check()) return
    await Bun.sleep(50)
  }
  throw new Error("took too long")
}

beforeAll(async () => {
  writeFileSync(
    fake,
    `#!/bin/sh
echo "$TUNNEL_TOKEN" > "${server.dir}/running-$$"
if [ "$TUNNEL_TOKEN" = "${token("refused")}" ]; then echo "2027 ERR Unauthorized: Invalid tunnel secret" >&2; exit 1; fi
echo "2027 INF Registered tunnel connection connIndex=0" >&2
exec sleep 60
`
  )
  chmodSync(fake, 0o755)
  await server.start(config)
  boss = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: PASSWORD })
})
afterAll(() => server.remove())

test("an old config.toml is imported once and runs right away", async () => {
  await until(async () => (await status()).tunnels[0].status.state === "connected")
  const s = await status()
  expect(s.tunnels).toMatchObject([{ name: "main", readable: true, hostname: "" }])
  expect(s.sources.map((x: any) => x.id)).toEqual(["old", "dropped"])
  expect(JSON.stringify(s)).not.toContain(imported)
  expect(running()).toEqual([imported])
  expect((await server.check(old, "a@b.com")).status).toBe(200)

  expect((await boss.del("/api/admin/sources/dropped")).status).toBe(204)
  expect((await server.check("d".repeat(40), "a@b.com")).status).toBe(401)
  await server.stop()
  expect(running()).toEqual([])
  await server.start(config)
  const cookie = boss.cookie
  boss = new Client(server.ui)
  boss.cookie = cookie
  expect((await status()).sources.map((x: any) => x.id)).toEqual(["old"])
  expect((await server.check("d".repeat(40), "a@b.com")).status).toBe(401)
})

test("tunnels can be added, replaced and deleted without a restart", async () => {
  const bad = await boss.post("/api/admin/tunnels", { name: "two", token: "not a token" })
  expect(bad.status).toBe(400)
  const first = token("first")
  const made = await boss.post("/api/admin/tunnels", { name: "two", hostname: "https://Mail-In.domainku.com/ingest", token: `sudo cloudflared service install ${first}` })
  expect(made.status).toBe(200)
  const path = `/api/admin/tunnels/${made.body.id}`
  const mine = async () => (await status()).tunnels.find((t: any) => t.id === made.body.id)
  await until(async () => (await mine()).status.state === "connected")
  expect((await mine()).hostname).toBe("mail-in.domainku.com")
  expect(running().sort()).toEqual([first, imported].sort())
  expect((await boss.post("/api/admin/tunnels", { name: "two", token: first })).status).toBe(400)

  // Renaming does not disconnect the tunnel.
  expect((await boss.put(path, { name: "backup", hostname: "" })).status).toBe(200)
  expect((await mine()).status.state).toBe("connected")

  expect((await boss.put(path, { name: "backup", token: token("refused") })).status).toBe(200)
  await until(async () => (await mine()).status.state === "stopped")
  expect((await mine()).status.last_error).toContain("Unauthorized")
  expect(running()).toEqual([imported])
  // Stays "stopped" while retrying, without flickering.
  const states = new Set<string>()
  for (let i = 0; i < 30; i++) {
    states.add((await mine()).status.state)
    await Bun.sleep(50)
  }
  expect([...states]).toEqual(["stopped"])

  expect((await boss.del(path)).status).toBe(204)
  expect(await mine()).toBeUndefined()
  for (const f of readdirSync(join(server.dir, "data"))) {
    const raw = readFileSync(join(server.dir, "data", f), "latin1")
    for (const secret of [imported, first, old]) expect(raw.includes(secret)).toBe(false)
  }
})

test("the old secret works until the new one is used", async () => {
  const made = (await boss.post("/api/admin/sources", { name: "Toko" })).body
  expect(made.secret).toMatch(/^[0-9a-f]{64}$/)
  const mine = async () => (await status()).sources.find((s: any) => s.id === made.id)
  expect(await mine()).toMatchObject({ name: "Toko", last_seen: null, renewing: false })
  expect((await server.check(made.secret, "a@b.com")).status).toBe(200)
  expect((await mine()).last_seen).toBeGreaterThan(0)

  const next = (await boss.post(`/api/admin/sources/${made.id}/secret`)).body.secret
  expect((await server.check(made.secret, "a@b.com")).status).toBe(200)
  expect((await mine()).renewing).toBe(true)
  expect((await server.check(next, "a@b.com")).status).toBe(200)
  expect((await mine()).renewing).toBe(false)
  expect((await server.check(made.secret, "a@b.com")).status).toBe(401)
  expect((await boss.post("/api/admin/sources", { name: "Toko" })).status).toBe(400)

  // The domain is registered with its account, then follows the account that really sends its mail.
  const other = (await boss.post("/api/admin/sources", { name: "Office", domains: ["Shop.com", "cafe.com"] })).body
  const domains = async () => Object.fromEntries((await boss.get("/api/admin/overview")).body.domains.map((d: any) => [d.name, d.source]))
  expect(await domains()).toEqual({ "shop.com": other.id, "cafe.com": other.id })
  await server.check(next, "x@SHOP.com")
  expect(await domains()).toEqual({ "shop.com": made.id, "cafe.com": other.id })
  expect((await boss.put("/api/admin/domains/cafe.com", { source: made.id })).status).toBe(204)
  expect((await boss.put("/api/admin/domains/missing.com", { source: made.id })).status).toBe(400)
  expect((await boss.post("/api/admin/sources", { name: "Broken", domains: ["not a domain"] })).status).toBe(400)
  expect((await boss.del(`/api/admin/sources/${made.id}`)).status).toBe(204)
  expect(await domains()).toEqual({ "shop.com": null, "cafe.com": null })
  expect((await status()).sources.map((s: any) => s.name)).toEqual(["old", "Office"])

  const log = (await boss.get("/api/admin/activity")).body
  expect(log.map((a: any) => a.action)).toEqual(expect.arrayContaining(["tunnel.add", "tunnel.edit", "tunnel.delete", "source.add", "source.renew", "source.delete"]))
  expect(JSON.stringify(log)).not.toContain(next)
  expect(existsSync(join(server.dir, "data/mail.db"))).toBe(!process.env.MAILTO_TEST_POSTGRES)
})
