import type { Source, Status, Tunnel, User } from "@/lib/api"

export type Section = "overview" | "people" | "addresses" | "connections" | "guide" | "rules" | "activity" | "account"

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
  if (!t.readable) return "Token jalur ini tidak bisa dibuka lagi. Tempel ulang tokennya."
  if (t.status?.state !== "stopped") return null
  return /unauthorized|invalid tunnel secret|token/i.test(t.status.last_error ?? "")
    ? "Cloudflare menolak tokennya. Salin ulang dari Cloudflare, lalu tempel di sini."
    : "Jalur berhenti dan sedang dicoba lagi. Periksa koneksi internet server."
}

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
      title: "Penyimpanan email tidak menyala",
      text: "Email baru menunggu di Cloudflare sampai penyimpanan hidup lagi.",
      action: "Lihat koneksi",
      section: "connections",
      detail: "docker compose up -d rustfs",
    })
  for (const t of tunnels.filter(isDown))
    out.push({
      id: `tunnel-${t.id}`,
      level: "error",
      title: `Jalur ${t.name} terputus`,
      text: tunnelProblem(t) ?? "",
      action: "Perbaiki",
      section: "connections",
      detail: t.status?.last_error,
    })
  const renewing = sources.filter((s) => s.renewing)
  if (renewing.length > 0)
    out.push({
      id: "renewing",
      level: "todo",
      title: `Secret baru belum dipakai: ${names(renewing)}`,
      text: "Tempel secret barunya di Cloudflare. Sampai saat itu yang lama tetap berlaku.",
      action: "Lihat koneksi",
      section: "connections",
    })
  // Akun pertama yang belum terhubung sudah ada di daftar persiapan.
  const waiting = sources.filter(neverSeen)
  if (waiting.length > 0 && waiting.length < sources.length)
    out.push({
      id: "sources",
      level: "todo",
      title: `${waiting.length} akun Cloudflare belum terhubung`,
      text: `${names(waiting)}. Email dari domain di akun itu belum masuk ke sini.`,
      action: "Lanjutkan memasang",
      section: "guide",
    })
  if (!user.login.includes("@"))
    out.push({
      id: "login",
      level: "todo",
      title: "Akunmu belum punya email utama",
      text: `Kamu masih masuk dengan username "${user.login}". Ganti ke email supaya sama dengan yang lain.`,
      action: "Isi email utama",
      section: "people",
    })
  return out
}
