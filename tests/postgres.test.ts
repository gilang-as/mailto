// Hanya jalan kalau MAILTO_TEST_POSTGRES berisi alamat Postgres kosong untuk tes.
import { expect, test } from "bun:test"
import { Client, Server } from "./server"

const url = process.env.MAILTO_TEST_POSTGRES

test.skipIf(!url)("tersambung lagi setelah putus, dan satu database hanya untuk satu server", async () => {
  const server = new Server()
  await server.start()
  const sql = new Bun.SQL(url!, { max: 1 })
  try {
    const boss = new Client(server.ui)
    expect((await boss.post("/api/setup", { code: server.setupCode(), name: "Bos", email: "bos@luar.net", password: "sandi-untuk-tes" })).status).toBe(204)
    const other = new Server(server)
    await expect(other.start("", 15)).rejects.toThrow("tidak menyala")
    await other.remove()
    await sql.unsafe("SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE application_name = 'mailto' AND pid <> pg_backend_pid()")
    await Bun.sleep(300)
    let ok = false
    for (let i = 0; i < 20 && !ok; i++) {
      ok = (await boss.get("/api/domains")).status === 200
      if (!ok) await Bun.sleep(200)
    }
    expect(ok).toBe(true)
  } finally {
    await sql.close()
    await server.remove()
  }
}, 20000)
