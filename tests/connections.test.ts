// Tes jalur masuk dan akun Cloudflare, dengan cloudflared tiruan.
import { afterAll, beforeAll, expect, test } from "bun:test"
import { chmodSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { Client, Server } from "./server"

const server = new Server()
const PASSWORD = "sandi-untuk-tes"
const old = "l".repeat(40)
const token = (s: string) => btoa(JSON.stringify({ a: "akun", t: "id", s }))
const imported = token("dari-config")
const fake = join(server.dir, "cloudflared")
const config = `cloudflared = ${JSON.stringify(fake)}
sources = [{ id = "lama", secret = "${old}" }, { id = "dibuang", secret = "${"d".repeat(40)}" }]
tunnels = [{ name = "utama", token = "${imported}" }]`
let boss: Client

/** Token yang sedang dipakai proses cloudflared tiruan. */
const running = () =>
  readdirSync(server.dir)
    .filter((f) => f.startsWith("jalan-"))
    .filter((f) => {
      try {
        process.kill(Number(f.slice(6)), 0)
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
  throw new Error("terlalu lama")
}

beforeAll(async () => {
  writeFileSync(
    fake,
    `#!/bin/sh
echo "$TUNNEL_TOKEN" > "${server.dir}/jalan-$$"
if [ "$TUNNEL_TOKEN" = "${token("ditolak")}" ]; then echo "2027 ERR Unauthorized: Invalid tunnel secret" >&2; exit 1; fi
echo "2027 INF Registered tunnel connection connIndex=0" >&2
exec sleep 60
`
  )
  chmodSync(fake, 0o755)
  await server.start(config)
  boss = new Client(server.ui)
  await boss.post("/api/setup", { code: server.setupCode(), name: "Bos", email: "bos@luar.net", password: PASSWORD })
})
afterAll(() => server.remove())

test("config.toml lama diimpor sekali dan langsung jalan", async () => {
  await until(async () => (await status()).tunnels[0].status.state === "connected")
  const s = await status()
  expect(s.tunnels).toMatchObject([{ name: "utama", readable: true, hostname: "" }])
  expect(s.sources.map((x: any) => x.id)).toEqual(["lama", "dibuang"])
  expect(JSON.stringify(s)).not.toContain(imported)
  expect(running()).toEqual([imported])
  expect((await server.check(old, "a@b.com")).status).toBe(200)

  expect((await boss.del("/api/admin/sources/dibuang")).status).toBe(204)
  expect((await server.check("d".repeat(40), "a@b.com")).status).toBe(401)
  await server.stop()
  expect(running()).toEqual([])
  await server.start(config)
  const cookie = boss.cookie
  boss = new Client(server.ui)
  boss.cookie = cookie
  expect((await status()).sources.map((x: any) => x.id)).toEqual(["lama"])
  expect((await server.check("d".repeat(40), "a@b.com")).status).toBe(401)
})

test("jalur bisa ditambah, diganti, dan dihapus tanpa mulai ulang", async () => {
  const bad = await boss.post("/api/admin/tunnels", { name: "dua", token: "bukan token" })
  expect(bad.status).toBe(400)
  const first = token("pertama")
  const made = await boss.post("/api/admin/tunnels", { name: "dua", hostname: "https://Mail-In.domainku.com/ingest", token: `sudo cloudflared service install ${first}` })
  expect(made.status).toBe(200)
  const path = `/api/admin/tunnels/${made.body.id}`
  const mine = async () => (await status()).tunnels.find((t: any) => t.id === made.body.id)
  await until(async () => (await mine()).status.state === "connected")
  expect((await mine()).hostname).toBe("mail-in.domainku.com")
  expect(running().sort()).toEqual([first, imported].sort())
  expect((await boss.post("/api/admin/tunnels", { name: "dua", token: first })).status).toBe(400)

  // Mengganti nama tidak memutus jalur.
  expect((await boss.put(path, { name: "cadangan", hostname: "" })).status).toBe(200)
  expect((await mine()).status.state).toBe("connected")

  expect((await boss.put(path, { name: "cadangan", token: token("ditolak") })).status).toBe(200)
  await until(async () => (await mine()).status.state === "stopped")
  expect((await mine()).status.last_error).toContain("Unauthorized")
  expect(running()).toEqual([imported])
  // Tetap "stopped" selama dicoba lagi, tidak berkedip.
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

test("secret lama berlaku sampai yang baru dipakai", async () => {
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

  // Domain didaftarkan bersama akunnya, lalu mengikuti akun yang benar-benar mengirim emailnya.
  const other = (await boss.post("/api/admin/sources", { name: "Kantor", domains: ["Satu.com", "dua.com"] })).body
  const domains = async () => Object.fromEntries((await boss.get("/api/admin/overview")).body.domains.map((d: any) => [d.name, d.source]))
  expect(await domains()).toEqual({ "satu.com": other.id, "dua.com": other.id })
  await server.check(next, "x@SATU.com")
  expect(await domains()).toEqual({ "satu.com": made.id, "dua.com": other.id })
  expect((await boss.put("/api/admin/domains/dua.com", { source: made.id })).status).toBe(204)
  expect((await boss.put("/api/admin/domains/tidak-ada.com", { source: made.id })).status).toBe(400)
  expect((await boss.post("/api/admin/sources", { name: "Gagal", domains: ["bukan domain"] })).status).toBe(400)
  expect((await boss.del(`/api/admin/sources/${made.id}`)).status).toBe(204)
  expect(await domains()).toEqual({ "satu.com": null, "dua.com": null })
  expect((await status()).sources.map((s: any) => s.name)).toEqual(["lama", "Kantor"])

  const log = (await boss.get("/api/admin/activity")).body
  expect(log.map((a: any) => a.action)).toEqual(expect.arrayContaining(["tunnel.add", "tunnel.edit", "tunnel.delete", "source.add", "source.renew", "source.delete"]))
  expect(JSON.stringify(log)).not.toContain(next)
  expect(existsSync(join(server.dir, "data/mail.db"))).toBe(!process.env.MAILTO_TEST_POSTGRES)
})
