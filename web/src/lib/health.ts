import type { DomainInfo, Overview, Source, Status, Summary, Tunnel, User } from "@/lib/api"
import { ago } from "@/lib/format"
import { tr } from "@/lib/i18n"

export type Section = "overview" | "workspace" | "connect" | "people" | "rules" | "activity" | "account" | "security" | "appearance" | "internet" | "tags"

export type Tone = "ok" | "wait" | "bad" | "todo" | "off"
export type State = { tone: Tone; text: string }

export type Issue = {
  id: string
  /** error: email tertahan atau bisa tertahan. todo: belum lengkap. */
  level: "error" | "todo"
  title: string
  text: string
  action: string
  section: Section
  /** Untuk yang mau memperbaikinya di server. */
  detail?: string | null
}

export const isUp = (t: Tunnel) => t.status?.state === "connected"
const isDown = (t: Tunnel) => !t.readable || t.status?.state === "stopped"

/** Pesan cloudflared diterjemahkan ke hal yang bisa dilakukan. */
export function tunnelProblem(t: Tunnel): string | null {
  if (!t.readable) return tr("Token jalur ini tidak bisa dibuka lagi. Tempel ulang tokennya.")
  if (t.status?.state !== "stopped") return null
  return /unauthorized|invalid tunnel secret|token/i.test(t.status.last_error ?? "")
    ? tr("Cloudflare menolak tokennya. Salin ulang dari Cloudflare, lalu tempel di sini.")
    : tr("Jalur berhenti dan sedang dicoba lagi. Periksa koneksi internet server.")
}

export function tunnelState(t: Tunnel): State {
  if (isUp(t)) return { tone: "ok", text: tr("Tersambung {0}", ago(t.status!.since)) }
  const problem = tunnelProblem(t)
  return problem ? { tone: "bad", text: problem } : { tone: "wait", text: tr("Sedang menyambung") }
}

export function sourceState(s: Source): State {
  if (s.renewing) return { tone: "wait", text: tr("Menunggu secret baru dipasang di Cloudflare. Yang lama masih berlaku.") }
  if (neverSeen(s)) return { tone: "todo", text: tr("Belum selesai dipasang, jadi emailnya belum masuk") }
  return { tone: "ok", text: tr("Terhubung, terakhir aktif {0}", ago(s.last_seen!)) }
}

export function domainState(d: DomainInfo): State {
  if (d.last_mail) return { tone: "ok", text: tr("Email terakhir {0}", ago(d.last_mail)) }
  return { tone: "todo", text: tr("Belum pernah menerima email") }
}

/** Jalur yang dipakai sebuah akun. */
export const tunnelOf = (s: Source | undefined, tunnels: Tunnel[]) =>
  tunnels.find((t) => t.id === s?.tunnel) ?? tunnels.find((t) => t.hostname) ?? tunnels[0]

const names = (items: { name: string }[]) => items.map((i) => i.name).join(", ")
export const neverSeen = (s: Source) => s.last_seen === null

/** Semua yang perlu dibereskan super admin, yang paling penting lebih dulu. */
export function findIssues(user: User, status: Status | null): Issue[] {
  if (user.role !== "super" || !status?.tunnels || !status.sources) return []
  const { tunnels, sources } = status
  const out: Issue[] = []
  if (!status.storage)
    out.push({
      id: "storage",
      level: "error",
      title: tr("Penyimpanan email tidak menyala"),
      text: tr("Email baru menunggu di Cloudflare sampai penyimpanan hidup lagi."),
      action: tr("Buka workspace"),
      section: "workspace",
      detail: "docker compose up -d rustfs",
    })
  for (const t of tunnels.filter(isDown))
    out.push({
      id: `tunnel-${t.id}`,
      level: "error",
      title: tr("Jalur {0} terputus", t.name),
      text: tunnelProblem(t) ?? "",
      action: tr("Perbaiki"),
      section: "workspace",
      detail: t.status?.last_error,
    })
  const renewing = sources.filter((s) => s.renewing)
  if (renewing.length > 0)
    out.push({
      id: "renewing",
      level: "todo",
      title: tr("Secret baru belum dipakai: {0}", names(renewing)),
      text: tr("Tempel secret barunya di Cloudflare. Sampai saat itu yang lama tetap berlaku."),
      action: tr("Buka workspace"),
      section: "workspace",
    })
  // Akun pertama yang belum terhubung sudah ada di daftar persiapan.
  const waiting = sources.filter(neverSeen)
  if (waiting.length > 0 && waiting.length < sources.length)
    out.push({
      id: "sources",
      level: "todo",
      title: tr("{0} akun Cloudflare belum terhubung", waiting.length),
      text: tr("{0}. Email dari domain di akun itu belum masuk ke sini.", names(waiting)),
      action: tr("Buka workspace"),
      section: "workspace",
    })
  if (!user.login.includes("@"))
    out.push({
      id: "login",
      level: "todo",
      title: tr("Akunmu belum punya email utama"),
      text: tr("Kamu masih masuk dengan username \"{0}\". Ganti ke email supaya sama dengan yang lain.", user.login),
      action: tr("Isi email utama"),
      section: "people",
    })
  return out
}

/** Semua langkah persiapan sudah selesai. */
export const isReady = (status: Status, summary: Summary, people: Overview) =>
  summary.domains.length > 0 && !!status.tunnels?.length && people.addresses.length > 0 && !!status.sources?.some((s) => !neverSeen(s))

/** Satu kalimat tentang keadaan email, untuk Ringkasan dan tombol Status. */
export function headline(status: Status, issues: Issue[], ready: boolean, last: string | null): { tone: Tone; title: string; text: string } {
  const tunnels = status.tunnels ?? []
  if (!ready) return { tone: "todo", title: tr("Mailto belum siap menerima email"), text: tr("Selesaikan langkah di bawah. Cukup sekali.") }
  const lastMail = last ? tr("Email terakhir masuk {0}.", ago(last)) : tr("Belum ada email yang masuk.")
  if (!status.storage || !tunnels.some(isUp)) {
    if (status.storage && tunnels.some((t) => t.status?.state === "starting"))
      return { tone: "wait", title: tr("Sedang menyambung ke Cloudflare"), text: tr("Biasanya selesai dalam beberapa detik.") }
    return {
      tone: "bad",
      title: tr("Email baru sedang tertahan"),
      text: tr("Email yang datang menunggu di Cloudflare, lalu dikirim ke sini setelah masalahnya beres."),
    }
  }
  if (issues.some((i) => i.level === "error"))
    return { tone: "todo", title: tr("Email tetap masuk, tapi ada yang perlu diperbaiki"), text: lastMail }
  return { tone: "ok", title: tr("Email masuk dengan lancar"), text: lastMail }
}
