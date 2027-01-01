// A real server with a temporary data folder, used by every test in this folder.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createServer } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"

const binary = process.env.MAILTO_BIN ?? join(import.meta.dir, "../server/target/debug/mailto-server")

const freePort = () =>
  new Promise<number>((done) => {
    const s = createServer().listen(0, "127.0.0.1", () => {
      const { port } = s.address() as { port: number }
      s.close(() => done(port))
    })
  })

export class Server {
  readonly dir = mkdtempSync(join(tmpdir(), "mailto-"))
  ui = ""
  /** Replace it with `fakeStorage()` if the test stores mail. */
  storage = "http://127.0.0.1:1"
  ingest = ""
  private process?: Bun.Subprocess
  /** If MAILTO_TEST_POSTGRES holds a Postgres address, every server uses its own empty schema there. */
  /** Tests never ask the real GitHub for updates. */
  readonly env: Record<string, string | undefined> = { ...process.env, MAILTO_UPDATE_URL: "http://127.0.0.1:1/" }

  get schema() {
    return this.env.MAILTO_DATABASE_URL?.split("%3D")[1]
  }

  /** `same`: use the same Postgres database. */
  constructor(same?: Server) {
    if (same) this.env.MAILTO_DATABASE_URL = same.env.MAILTO_DATABASE_URL
  }

  /** `extra`: additional lines in config.toml. */
  async start(extra = "", tries = 100) {
    const postgres = process.env.MAILTO_TEST_POSTGRES
    if (postgres && !this.env.MAILTO_DATABASE_URL) {
      const schema = `tes_${crypto.randomUUID().slice(0, 8)}`
      const sql = new Bun.SQL(postgres, { max: 1 })
      await sql.unsafe(`CREATE SCHEMA ${schema}`)
      await sql.close()
      this.env.MAILTO_DATABASE_URL = `${postgres}?options=-csearch_path%3D${schema}`
    }
    const [a, b] = [await freePort(), await freePort()]
    this.ui = `http://127.0.0.1:${a}`
    this.ingest = `http://127.0.0.1:${b}`
    writeFileSync(
      join(this.dir, "config.toml"),
      `data_dir = ${JSON.stringify(join(this.dir, "data"))}
ingest = { listen = "127.0.0.1:${b}" }
ui = { listen = "127.0.0.1:${a}" }
s3 = { endpoint = "${this.storage}", bucket = "tes", access_key = "a", secret_key = "b" }
${extra}`
    )
    this.process = Bun.spawn([binary, join(this.dir, "config.toml")], { env: this.env, stdout: "ignore", stderr: "ignore" })
    for (let i = 0; i < tries; i++) {
      if (await fetch(this.ui + "/api/session").then((r) => r.ok, () => false)) return
      await Bun.sleep(50)
    }
    throw new Error("the server did not start")
  }

  async stop() {
    this.process?.kill()
    await this.process?.exited
  }

  async remove() {
    await this.stop()
    rmSync(this.dir, { recursive: true, force: true })
  }

  /** The emergency command that runs on the server. */
  async reset(login: string) {
    const p = Bun.spawn([binary, join(this.dir, "config.toml"), "reset-2fa", login], { env: this.env, stdout: "ignore", stderr: "ignore" })
    if ((await p.exited) !== 0) throw new Error("reset-2fa failed")
  }

  setupCode = () => readFileSync(join(this.dir, "data/setup-code.txt"), "utf8").trim()

  /** Asks the way the Worker does. */
  check = async (secret: string, to: string) => {
    const res = await fetch(this.ingest + "/check", { method: "POST", headers: { authorization: `Bearer ${secret}` }, body: JSON.stringify({ to }) })
    return { status: res.status, body: await res.json() }
  }

  /** Sends one email the way the Worker does. */
  send = async (secret: string, to: string, mail: { from: string; subject: string; text: string; at?: Date; headers?: string }) => {
    const body = `From: ${mail.from}\r\nTo: ${to}\r\nSubject: ${mail.subject}\r\n${mail.headers ?? ""}\r\n${mail.text}`
    const size = new TextEncoder().encode(body).length
    const meta = { id: crypto.randomUUID(), from: mail.from, to, received_at: (mail.at ?? new Date()).toISOString(), size }
    const res = await fetch(this.ingest + "/ingest", {
      method: "POST",
      headers: { authorization: `Bearer ${secret}`, "x-mail-meta": encodeURIComponent(JSON.stringify(meta)) },
      body,
    })
    return { status: res.status, body: await res.json() }
  }
}

/** A fake S3 in memory. */
export function fakeStorage() {
  const files = new Map<string, ArrayBuffer>()
  return Bun.serve({
    port: 0,
    hostname: "127.0.0.1",
    async fetch(req) {
      const { pathname } = new URL(req.url)
      if (req.method === "PUT") files.set(pathname, await req.arrayBuffer())
      const file = files.get(pathname)
      return req.method === "GET" && !file ? new Response(null, { status: 404 }) : new Response(req.method === "GET" ? file : null, { headers: { etag: '"x"' } })
    },
  })
}

/** One browser: keeps its own cookies. */
export class Client {
  constructor(public base: string) {}
  cookie = ""
  async call(method: string, path: string, body?: unknown, headers: Record<string, string> = {}) {
    const res = await fetch(this.base + path, {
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
