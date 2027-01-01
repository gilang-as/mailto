// Only runs if MAILTO_TEST_POSTGRES holds the address of an empty Postgres for tests.
import { expect, test } from "bun:test"
import { Client, Server } from "./server"

const url = process.env.MAILTO_TEST_POSTGRES

test.skipIf(!url)("reconnects after a drop, and one database is only for one server", async () => {
  const server = new Server()
  await server.start()
  const sql = new Bun.SQL(url!, { max: 1 })
  try {
    const boss = new Client(server.ui)
    expect((await boss.post("/api/setup", { code: server.setupCode(), name: "Boss", email: "boss@outside.net", password: "password-for-tests" })).status).toBe(204)
    const other = new Server(server)
    await expect(other.start("", 15)).rejects.toThrow("did not start")
    await other.remove()
    // Only the connections of this server, recognized by its lock. Other tests may use the same Postgres.
    const cut = await sql.unsafe(`SELECT pg_terminate_backend(pid) FROM pg_locks WHERE locktype = 'advisory' AND classid = 72617
      AND CAST(objid AS BIGINT) = (CAST(hashtext('${server.schema}') AS BIGINT) & 4294967295)`)
    expect(cut.length).toBe(1)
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
