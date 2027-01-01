import { CheckIcon, ExternalLinkIcon, PlusIcon, UserPlusIcon } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"

import { CopyButton } from "@/components/copy-button"
import { Field, FormError } from "@/components/field"
import { GuideScene, type Frame } from "@/components/guide-scene"
import { TestTunnel, TunnelForm } from "@/components/connection-forms"
import { StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type DomainInfo, type Source, type Tunnel } from "@/lib/api"
import { cleanHost, targetsText } from "@/lib/cloudflare"
import { ago } from "@/lib/format"
import { isUp, neverSeen, tunnelOf } from "@/lib/health"
import { cn } from "@/lib/utils"
// File yang sama dengan tutorial di docs/, jadi yang disalin selalu sesuai versi server ini.
import schema from "../../../worker/manual/d1.sql?raw"
import workerCode from "../../../worker/manual/worker.js?raw"

const STORAGE = "mailto:panduan-cloudflare"

type Group = "Jalur" | "Akun" | "Domain"
const GROUPS: { name: Group; hint: string }[] = [
  { name: "Jalur", hint: "Sekali saja" },
  { name: "Akun", hint: "Tiap akun Cloudflare" },
  { name: "Domain", hint: "Tiap domain" },
]

type Step = {
  id: string
  group: Group
  title: string
  why: string
  link?: string
  todo: ReactNode[]
  frames?: Frame[]
  extra?: ReactNode
  check?: ReactNode
}

const readDone = (key: string): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : []
  } catch {
    return []
  }
}

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold">{children}</strong>
const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere">{children}</code>
)

function Snippet({ label, text, hidden }: { label: string; text: string; hidden?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <CopyButton text={text} />
      </div>
      {!hidden && (
        <pre className="max-h-48 overflow-auto rounded-lg border bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap select-all">
          {text}
        </pre>
      )}
    </div>
  )
}

/** Menyimpan alamat ke jalur pertama, lalu bisa langsung dites. */
function HostForm({ tunnel, host, onHost, onChanged }: { tunnel: Tunnel | undefined; host: string; onHost: (v: string) => void; onChanged: () => Promise<void> }) {
  const form = useSubmit(async () => {
    if (!tunnel) return
    await api.admin.saveTunnel(tunnel.id, { name: tunnel.name, hostname: cleanHost(host), token: "" })
    await onChanged()
  })
  const saved = tunnel !== undefined && tunnel.hostname !== "" && tunnel.hostname === cleanHost(host)
  return (
    <form className="flex flex-col gap-3" onSubmit={form.submit}>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label="Alamat jalur"
            placeholder="mail-in.domainku.com"
            value={host}
            onChange={(e) => onHost(e.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <Button type="submit" disabled={form.busy || !tunnel || saved}>
          {saved ? "Tersimpan" : "Simpan"}
        </Button>
      </div>
      {!tunnel && <p className="text-sm text-destructive">Pasang dulu token jalurnya di langkah sebelumnya.</p>}
      <FormError>{form.error}</FormError>
      {saved && <TestTunnel tunnel={tunnel} />}
    </form>
  )
}

function SecretForm({ source, onSecret }: { source: Source; onSecret: (v: string) => void }) {
  const { reload } = useWorkspace()
  const form = useSubmit(async () => {
    onSecret((await api.admin.renewSource(source.id)).secret)
    await reload()
  })
  return (
    <form className="flex flex-col gap-3" onSubmit={form.submit}>
      <FormError>{form.error}</FormError>
      <Button type="submit" className="w-fit" disabled={form.busy}>
        Buat secret untuk {source.name}
      </Button>
    </form>
  )
}

/** Alamat di domain ini, dibuat tanpa keluar dari panduan. */
function DomainPeople({ domain }: { domain: string }) {
  const { data, open } = useWorkspace()
  const addresses = data?.addresses.filter((a) => a.domain === domain) ?? []
  return (
    <div className="flex flex-col gap-3">
      {addresses.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 text-sm">
          {addresses.map((a) => (
            <li key={a.address} className="flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5">
              <CheckIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{a.address}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={addresses.length === 0 ? "default" : "outline"} onClick={() => open({ kind: "person", domain })}>
          <UserPlusIcon /> Tambah orang
        </Button>
        <Button type="button" variant="outline" onClick={() => open({ kind: "address", domain })}>
          <PlusIcon /> Tambah alamat bersama
        </Button>
      </div>
    </div>
  )
}

/** Hanya menampilkan langkah yang belum beres: jalur dan akun yang sudah jalan dilewati. */
export function CloudflareGuide(props: { domain: DomainInfo; source: Source; secret: string; onSecret: (v: string) => void }) {
  const { source, secret, onSecret } = props
  const { status, reload: onChanged, go: openSection } = useWorkspace()
  const storage = `${STORAGE}:${props.domain.name}`
  const [done, setDone] = useState(() => readDone(storage))
  const [current, setCurrent] = useState<string | null>(null)
  const [typed, setHost] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const save = (next: string[]) => {
    setDone(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {
      // Hanya tanda centang; panduan tetap bisa dipakai.
    }
  }

  const tunnels = status?.tunnels ?? []
  const tunnel = tunnelOf(source, tunnels)
  const host = typed ?? tunnel?.hostname ?? ""
  const hostname = cleanHost(host)
  const domain = props.domain.name
  const connected = tunnels.filter(isUp).map((t) => t.name)
  const hostForm = <HostForm tunnel={tunnel} host={host} onHost={setHost} onChanged={onChanged} />
  // Ditentukan sekali saat dibuka, supaya langkah tidak hilang begitu selesai dikerjakan.
  const [skip] = useState(() => [
    ...(tunnel && isUp(tunnel) ? ["tunnel", "token", ...(tunnel.hostname ? ["route"] : [])] : []),
    ...(!neverSeen(source) ? ["secret", "r2", "d1", "worker", "bindings", "targets", "code", "cron"] : secret ? ["secret"] : []),
  ])

  const all: Step[] = [
    {
      id: "tunnel",
      group: "Jalur",
      title: "Buat tunnel",
      why: "Tunnel adalah jalan dari Cloudflare ke server ini, tanpa membuka port. Satu tunnel cukup untuk semua akun.",
      link: "https://dash.cloudflare.com/?to=/:account/tunnels",
      todo: [
        <>Buka <B>Networking › Tunnels</B>, klik <B>Create Tunnel</B>.</>,
        <>Beri nama, misalnya <Code>mailto</Code>, lalu <B>Create Tunnel</B>.</>,
        <>Muncul perintah pemasangan. <B>Salin perintah itu</B>, tapi jangan dijalankan. Nanti ditempel di Mailto.</>,
      ],
      frames: [
        { menu: ["Networking", "Tunnels"], parts: [{ as: "text", text: "Belum ada tunnel" }, { as: "button", text: "Create Tunnel", hit: true }], caption: "Klik Create Tunnel." },
        { menu: ["Networking", "Tunnels"], parts: [{ as: "input", text: "Tunnel name", value: "mailto", hit: true }, { as: "button", text: "Create Tunnel" }], caption: "Isi nama, lalu buat." },
        { menu: ["Networking", "Tunnels"], parts: [{ as: "text", text: "Install and Run" }, { as: "code", text: "sudo cloudflared service install" }, { as: "code", text: "eyJhIjoiNWFiNGU5Zi4uLg...", hit: true }], caption: "Salin perintahnya, jangan dijalankan." },
      ],
    },
    {
      id: "token",
      group: "Jalur",
      title: "Tempel di Mailto",
      why: "Mailto menjalankan tunnelnya sendiri, jadi tidak ada yang perlu dipasang di server.",
      todo: [
        <>Tempel perintah yang tadi disalin ke kolom di bawah.</>,
        <>Klik <B>Sambungkan</B>, lalu tunggu sampai tertulis tersambung.</>,
      ],
      extra: tunnels.length === 0 && <TunnelForm tunnel={null} count={0} onSaved={onChanged} />,
      check: connected.length > 0 ? <>Tersambung sekarang: <B>{connected.join(", ")}</B>.</> : <>Belum ada yang tersambung. Status ini berubah sendiri setelah tokennya benar.</>,
    },
    {
      id: "route",
      group: "Jalur",
      title: "Arahkan hostname ke Mailto",
      why: "Worker akan mengirim email ke alamat ini.",
      link: "https://dash.cloudflare.com/?to=/:account/tunnels",
      todo: [
        <>Buka tunnel tadi, tab <B>Routes › Add route › Published application</B>.</>,
        <>Isi subdomain satu tingkat, misalnya <Code>mail-in</Code>, lalu pilih domainmu.</>,
        <>Service URL: <Code>http://127.0.0.1:8787</Code>. Jangan 8788, karena itu inbox-mu.</>,
      ],
      frames: [
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "tab", text: "Routes" }, { as: "button", text: "Add route", hit: true }], caption: "Di tab Routes, klik Add route." },
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "row", text: "Published application", hit: true }, { as: "row", text: "Tunnel CIDR" }], caption: "Pilih Published application." },
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "input", text: "Subdomain", value: "mail-in", hit: true }, { as: "input", text: "Domain", value: domain }], caption: "Isi subdomain dan pilih domain." },
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "input", text: "Service URL", value: "http://127.0.0.1:8787", hit: true }, { as: "button", text: "Add route" }], caption: "Port 8787, lalu Add route." },
      ],
      extra: (
        <>
          <Snippet label="Service URL" text="http://127.0.0.1:8787" />
          {hostForm}
        </>
      ),
      check: <>Simpan alamatnya, lalu klik <B>Tes jalur</B>. Hasilnya harus berhasil.</>,
    },
    {
      id: "secret",
      group: "Akun",
      title: "Buat secret untuk akun ini",
      why: "Secret membuktikan ke Mailto bahwa email memang datang dari Worker milikmu. Tiap akun punya secret sendiri.",
      todo: [
        <>Klik tombol di bawah. Mailto langsung mengenalinya.</>,
        <>Tidak perlu dicatat. Secret ini dipasang sendiri di langkah <B>Isi TARGETS</B>.</>,
      ],
      extra: (
        <>
          <SecretForm source={source} onSecret={onSecret} />
          {secret && (
            <p role="status" className="text-sm">
              Secret sudah dibuat. Ia hanya ada di halaman ini, jadi selesaikan sampai langkah Isi TARGETS sebelum memuat ulang halaman.
            </p>
          )}
        </>
      ),
    },
    {
      id: "r2",
      group: "Akun",
      title: "Buat bucket R2",
      why: "R2 menampung email sementara selama server ini mati.",
      link: "https://dash.cloudflare.com/?to=/:account/r2/overview",
      todo: [
        <>Pastikan akun yang benar sedang terbuka di dashboard.</>,
        <>Buka <B>Storage & databases › R2</B>. Kalau diminta, selesaikan checkout. Ada kuota gratis bulanan.</>,
        <>Klik <B>Create bucket</B>, beri nama <Code>mailto-pending</Code>. Jangan buka akses publiknya.</>,
      ],
      frames: [
        { menu: ["Storage & databases", "R2"], parts: [{ as: "text", text: "Kalau baru pertama kali, selesaikan checkout dulu" }, { as: "button", text: "Create bucket", hit: true }], caption: "Klik Create bucket." },
        { menu: ["Storage & databases", "R2"], parts: [{ as: "input", text: "Bucket name", value: "mailto-pending", hit: true }, { as: "button", text: "Create bucket" }], caption: "Isi nama persis, lalu buat." },
      ],
      extra: <Snippet label="Nama bucket" text="mailto-pending" />,
    },
    {
      id: "d1",
      group: "Akun",
      title: "Buat database D1",
      why: "D1 mencatat email mana yang belum sampai ke server.",
      link: "https://dash.cloudflare.com/?to=/:account/workers/d1",
      todo: [
        <>Buka <B>Storage & databases › D1 SQL database</B>, klik <B>Create Database</B>, beri nama <Code>mailto-queue</Code>.</>,
        <>Buka database itu, tab <B>Console</B>.</>,
        <>Tempel SQL di bawah, klik <B>Execute</B>. Cukup sekali.</>,
      ],
      frames: [
        { menu: ["Storage & databases", "D1 SQL database"], parts: [{ as: "button", text: "Create Database", hit: true }], caption: "Klik Create Database." },
        { menu: ["Storage & databases", "D1 SQL database"], parts: [{ as: "input", text: "Name", value: "mailto-queue", hit: true }, { as: "button", text: "Create" }], caption: "Isi nama persis, lalu Create." },
        { menu: ["D1 SQL database", "mailto-queue"], parts: [{ as: "tab", text: "Console", hit: true }, { as: "code", text: " " }], caption: "Buka tab Console." },
        { menu: ["D1 SQL database", "mailto-queue"], parts: [{ as: "tab", text: "Console" }, { as: "code", text: "CREATE TABLE queue (id TEXT PRIMARY KEY, ..." }, { as: "button", text: "Execute", hit: true }], caption: "Tempel SQL, lalu Execute." },
      ],
      extra: (
        <>
          <Snippet label="Nama database" text="mailto-queue" />
          <Snippet label="SQL" text={schema.trim()} />
        </>
      ),
      check: <>Di tab Tables ada <Code>queue</Code>, <Code>usage</Code>, <Code>counters</Code>, dan <Code>blocks</Code>.</>,
    },
    {
      id: "worker",
      group: "Akun",
      title: "Buat Worker",
      why: "Worker menerima email dari Cloudflare lalu meneruskannya ke server ini.",
      link: "https://dash.cloudflare.com/?to=/:account/workers-and-pages",
      todo: [
        <>Buka <B>Workers & Pages</B>, klik <B>Create application</B>.</>,
        <>Pilih <B>Start with Hello World! › Get started</B>.</>,
        <>Beri nama <Code>mailto-inbound</Code>, lalu <B>Deploy</B>.</>,
      ],
      frames: [
        { menu: ["Workers & Pages"], parts: [{ as: "button", text: "Create application", hit: true }], caption: "Klik Create application." },
        { menu: ["Workers & Pages"], parts: [{ as: "row", text: "Start with Hello World!", value: "Get started", hit: true }, { as: "row", text: "Select a template" }], caption: "Pilih Hello World." },
        { menu: ["Workers & Pages"], parts: [{ as: "input", text: "Worker name", value: "mailto-inbound" }, { as: "button", text: "Deploy", hit: true }], caption: "Isi nama, lalu Deploy." },
      ],
      extra: <Snippet label="Nama Worker" text="mailto-inbound" />,
    },
    {
      id: "bindings",
      group: "Akun",
      title: "Sambungkan R2 dan D1",
      why: "Supaya Worker bisa memakai bucket dan database tadi.",
      todo: [
        <>Di Worker, buka tab <B>Bindings › Add binding</B>.</>,
        <>Pilih <B>R2 bucket</B>. Variable name <Code>BUCKET</Code>, bucket <Code>mailto-pending</Code>.</>,
        <>Tambah lagi, pilih <B>D1 database</B>. Variable name <Code>DB</Code>, database <Code>mailto-queue</Code>.</>,
      ],
      frames: [
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "tab", text: "Bindings" }, { as: "button", text: "Add binding", hit: true }], caption: "Di tab Bindings, klik Add binding." },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "text", text: "R2 bucket" }, { as: "input", text: "Variable name", value: "BUCKET", hit: true }, { as: "input", text: "R2 bucket", value: "mailto-pending" }], caption: "BUCKET, huruf besar semua." },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "text", text: "D1 database" }, { as: "input", text: "Variable name", value: "DB", hit: true }, { as: "input", text: "D1 database", value: "mailto-queue" }], caption: "Ulangi untuk DB." },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "tab", text: "Bindings" }, { as: "row", text: "BUCKET", value: "mailto-pending" }, { as: "row", text: "DB", value: "mailto-queue" }], caption: "Hasil akhirnya dua baris ini." },
      ],
    },
    {
      id: "targets",
      group: "Akun",
      title: "Isi TARGETS",
      why: "Memberi tahu Worker ke mana email dikirim dan dengan secret apa.",
      todo: [
        <>Di Worker, buka <B>Settings › Variables and Secrets › Add</B>.</>,
        <>Jenis <B>Secret</B>, nama <Code>TARGETS</Code>, isinya salin dari bawah.</>,
        <>Klik <B>Deploy</B>.</>,
      ],
      frames: [
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "row", text: "Variables and Secrets" }, { as: "button", text: "Add", hit: true }], caption: "Di Variables and Secrets, klik Add." },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "input", text: "Type", value: "Secret", hit: true }, { as: "input", text: "Variable name", value: "TARGETS" }], caption: "Jenisnya Secret, bukan Text." },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "input", text: "Value", value: '[{"url":"https://...","secret":"..."}]' }, { as: "button", text: "Deploy", hit: true }], caption: "Tempel isinya, lalu Deploy." },
      ],
      extra: (
        <>
          {!hostname && hostForm}
          {hostname && secret ? (
            <Snippet label="Isi TARGETS" text={targetsText(hostname, secret)} />
          ) : (
            !secret && (
              <>
                <p className="text-sm">Secret hanya tampil sekali dan sudah tidak ada di halaman ini. Buat yang baru untuk menyusun isinya.</p>
                <SecretForm source={source} onSecret={onSecret} />
              </>
            )
          )}
        </>
      ),
    },
    {
      id: "code",
      group: "Akun",
      title: "Tempel kode Worker",
      why: "Mengganti contoh Hello World dengan kode Mailto.",
      todo: [
        <>Di Worker, klik <B>Edit code</B>.</>,
        <>Hapus <B>seluruh</B> isinya, lalu tempel kode dari tombol di bawah.</>,
        <>Klik <B>Deploy</B>.</>,
      ],
      frames: [
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "button", text: "Edit code", hit: true }], caption: "Klik Edit code." },
        { menu: ["mailto-inbound", "Edit code"], parts: [{ as: "code", text: 'return new Response("Hello World!")', hit: true }], caption: "Pilih semua, lalu hapus." },
        { menu: ["mailto-inbound", "Edit code"], parts: [{ as: "code", text: '// src/relay.ts\nvar PREFIX = "pending/";\n...' }, { as: "button", text: "Deploy", hit: true }], caption: "Tempel kode Mailto, lalu Deploy." },
      ],
      extra: <Snippet label={`worker.js (${workerCode.split("\n").length} baris)`} text={workerCode} />,
    },
    {
      id: "cron",
      group: "Akun",
      title: "Pasang jadwal",
      why: "Jadwal ini mengirim ulang email yang tertunda. Tanpanya, email yang masuk saat server mati tidak pernah terkirim.",
      todo: [
        <>Di Worker, buka <B>Settings › Triggers › Cron Triggers</B>.</>,
        <>Tambahkan kedua jadwal di bawah, satu per satu.</>,
        <>Di <B>Settings › Domains & Routes</B>, matikan <Code>workers.dev</Code>. Worker ini tidak perlu alamat web.</>,
      ],
      frames: [
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Cron Triggers" }, { as: "input", text: "Cron expression", value: "* * * * *", hit: true }], caption: "Jadwal pertama: tiap menit." },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Cron Triggers" }, { as: "row", text: "* * * * *" }, { as: "input", text: "Cron expression", value: "17 * * * *", hit: true }], caption: "Jadwal kedua: tiap jam." },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Domains & Routes" }, { as: "toggle", text: "workers.dev", hit: true }], caption: "Matikan workers.dev." },
      ],
      extra: (
        <>
          <Snippet label="Jadwal 1" text="* * * * *" />
          <Snippet label="Jadwal 2" text="17 * * * *" />
        </>
      ),
    },
    {
      id: "register",
      group: "Domain",
      title: "Siapa yang memakai domain ini?",
      why: "Email ke alamat yang belum ada di Mailto ditolak, jadi buat dulu alamatnya.",
      todo: [
        <><B>Tambah orang</B>: tulis namanya, emailnya dibuat otomatis.</>,
        <><B>Alamat bersama</B>: untuk yang dibaca beberapa orang, misalnya <Code>halo</Code>.</>,
      ],
      extra: <DomainPeople domain={domain} />,
    },
    {
      id: "onboard",
      group: "Domain",
      title: "Aktifkan Email Routing",
      why: "Cloudflare mulai menerima email untuk domain ini.",
      link: "https://dash.cloudflare.com/?to=/:account/email-service/routing",
      todo: [
        <><B>Cek dulu:</B> kalau domain ini masih menerima email di Google Workspace, Zoho, atau cPanel, email masuknya pindah ke Mailto.</>,
        <>Buka <B>Compute › Email Service › Email Routing</B>, klik <B>Onboard Domain</B>.</>,
        <>Pilih domainnya, periksa record DNS yang akan ditambahkan, lalu <B>Done</B>.</>,
      ],
      frames: [
        { menu: ["Compute", "Email Service", "Email Routing"], parts: [{ as: "button", text: "Onboard Domain", hit: true }], caption: "Klik Onboard Domain." },
        { menu: ["Compute", "Email Service", "Email Routing"], parts: [{ as: "input", text: "Domain", value: domain, hit: true }], caption: "Pilih domainnya." },
        { menu: ["Compute", "Email Service", "Email Routing"], parts: [{ as: "row", text: "MX", value: "mx.cloudflare.net" }, { as: "row", text: "TXT", value: "v=spf1 ..." }, { as: "button", text: "Done", hit: true }], caption: "Periksa record, lalu Done." },
      ],
    },
    {
      id: "catchall",
      group: "Domain",
      title: "Arahkan semua email ke Worker",
      why: "Catch-all menangkap semua alamat di domain. Mailto yang menentukan mana yang diterima.",
      link: "https://dash.cloudflare.com/?to=/:account/email-service/routing",
      todo: [
        <>Buka domain itu, tab <B>Routing Rules</B>.</>,
        <>Aktifkan <B>Catch-all rule</B>.</>,
        <>Action <B>Send to a Worker</B>, pilih <Code>mailto-inbound</Code>, lalu <B>Save</B>.</>,
        <>Kalau ada aturan alamat khusus yang lama, hapus atau arahkan juga ke Worker, karena aturan itu didahulukan.</>,
      ],
      frames: [
        { menu: ["Email Routing", domain], parts: [{ as: "tab", text: "Routing Rules" }, { as: "toggle", text: "Catch-all rule", hit: true }], caption: "Aktifkan Catch-all rule." },
        { menu: ["Email Routing", domain], parts: [{ as: "toggle", text: "Catch-all rule", on: true }, { as: "input", text: "Action", value: "Send to a Worker", hit: true }], caption: "Pilih Send to a Worker." },
        { menu: ["Email Routing", domain], parts: [{ as: "input", text: "Destination", value: "mailto-inbound" }, { as: "button", text: "Save", hit: true }], caption: "Pilih mailto-inbound, lalu Save." },
      ],
    },
    {
      id: "test",
      group: "Domain",
      title: "Kirim email percobaan",
      why: "Memastikan semuanya tersambung.",
      todo: [
        <>Dari email lain, misalnya Gmail, kirim ke alamat yang <B>terdaftar</B>. Harus masuk dalam beberapa detik.</>,
        <>Kirim juga ke alamat <B>asal-asalan</B>. Pengirim harus mendapat balasan gagal <Code>Address not found</Code>.</>,
      ],
      extra: (
        <>
          <p role="status" className="flex items-center gap-3 rounded-xl border p-4 text-sm">
            <StatusIcon tone={props.domain.last_mail ? "ok" : "wait"} className="size-7" />
            {props.domain.last_mail ? (
              <span>
                <B>{domain} sudah terhubung.</B> Email terakhir masuk {ago(props.domain.last_mail)}.
              </span>
            ) : (
              <span>
                <B>Menunggu email pertama ke {domain}.</B> Halaman ini berubah sendiri begitu emailnya masuk.
              </span>
            )}
          </p>
          <p className="text-sm">
            Tidak masuk? Jalankan ini di D1 › <Code>mailto-queue</Code> › Console:
          </p>
          <Snippet label="Lihat antrean" text="SELECT rcpt_to, attempts, last_error FROM queue;" />
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="font-medium">secret salah</dt>
            <dd className="text-muted-foreground">TARGETS berisi secret yang lama atau salah. Buat secret baru, lalu isi ulang TARGETS.</dd>
            <dt className="font-medium">bukan jawaban server lokal</dt>
            <dd className="text-muted-foreground">Tunnel mati, Service URL salah, atau ditolak Access.</dd>
            <dt className="font-medium">Antrean kosong</dt>
            <dd className="text-muted-foreground">Email tidak sampai ke Worker. Periksa catch-all.</dd>
          </dl>
        </>
      ),
    },
  ]

  const steps = all.filter((s) => !skip.includes(s.id))
  const groups = GROUPS.filter((g) => steps.some((s) => s.group === g.name))
  const first = steps.find((s) => !done.includes(s.id)) ?? steps[0]
  const index = Math.max(0, steps.findIndex((s) => s.id === (current ?? first.id)))
  const step = steps[index]

  const go = (id: string) => {
    setCurrent(id)
    // Tunggu langkah baru tampil, lalu mulai dari judulnya.
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView({ block: "start" })
    })
  }
  const next = () => {
    save([...new Set([...done, step.id])])
    const following = steps[index + 1]
    if (following) go(following.id)
    else openSection("workspace", domain)
  }

  return (
    <div className="flex flex-col gap-4 @3xl:grid @3xl:grid-cols-[14rem_1fr] @3xl:items-start @3xl:gap-8">
      <select
        className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 @3xl:hidden"
        aria-label="Pilih langkah"
        value={step.id}
        onChange={(e) => go(e.target.value)}
      >
        {groups.map((g) => (
          <optgroup key={g.name} label={`${g.name} (${g.hint.toLowerCase()})`}>
            {steps.filter((s) => s.group === g.name).map((s) => (
              <option key={s.id} value={s.id}>
                {done.includes(s.id) ? "✓ " : ""}
                {steps.indexOf(s) + 1}. {s.title}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <nav className="hidden flex-col gap-4 @3xl:flex" aria-label="Langkah">
        {groups.map((g) => (
          <div key={g.name}>
            <p className="px-2 text-sm font-semibold">
              {g.name} <span className="text-xs font-normal text-muted-foreground">{g.hint}</span>
            </p>
            <ol className="mt-1 flex flex-col">
              {steps.filter((s) => s.group === g.name).map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={s.id === step.id ? "step" : undefined}
                    onClick={() => go(s.id)}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                      s.id === step.id && "bg-muted font-medium"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs",
                        done.includes(s.id) && "border-primary bg-primary text-primary-foreground"
                      )}
                    >
                      {done.includes(s.id) ? <CheckIcon className="size-3" aria-label="Selesai" /> : steps.indexOf(s) + 1}
                    </span>
                    {s.title}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </nav>

      <article className="flex min-w-0 flex-col gap-5">
        <header className="flex flex-col gap-1">
          {index === 0 && skip.length > 1 && (
            <p className="mb-2 flex items-center gap-2 rounded-lg bg-muted p-3 text-sm">
              <StatusIcon tone="ok" />
              <span>
                {[tunnel && skip.includes("tunnel") && "Jalur masuk", skip.includes("worker") && `akun ${source.name}`].filter(Boolean).join(" dan ") || "Sebagian"} sudah
                siap, jadi tinggal {steps.length} langkah.
              </span>
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Langkah {index + 1} dari {steps.length} · {step.group}
          </p>
          <h2 ref={heading} tabIndex={-1} className="scroll-mt-12 text-xl font-semibold outline-none">
            {step.title}
          </h2>
          <p className="text-sm text-muted-foreground">{step.why}</p>
        </header>

        {step.frames && (
          <div className="flex flex-col gap-1.5">
            <GuideScene key={step.id} frames={step.frames} />
            <p className="text-xs text-muted-foreground">Ilustrasi. Tampilan Cloudflare yang asli bisa sedikit berbeda.</p>
          </div>
        )}

        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm marker:text-muted-foreground">
          {step.todo.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
        {step.link && (
          <Button asChild variant="outline" className="w-fit">
            <a href={step.link} target="_blank" rel="noreferrer">
              <ExternalLinkIcon /> Buka di Cloudflare
            </a>
          </Button>
        )}
        {step.extra && <div className="flex flex-col gap-4">{step.extra}</div>}
        {step.check && (
          <p className="rounded-lg border bg-muted/50 p-3 text-sm">
            <B>Periksa:</B> {step.check}
          </p>
        )}

        <footer className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={index === 0} onClick={() => go(steps[index - 1].id)}>
            Kembali
          </Button>
          <Button type="button" onClick={next}>
            {index === steps.length - 1 ? "Selesai" : "Sudah, lanjut"}
          </Button>
        </footer>
      </article>
    </div>
  )
}
