const time = new Intl.DateTimeFormat("id", { hour: "2-digit", minute: "2-digit" })
const day = new Intl.DateTimeFormat("id", { day: "numeric", month: "short" })
const dayYear = new Intl.DateTimeFormat("id", { day: "numeric", month: "short", year: "numeric" })
const month = new Intl.DateTimeFormat("id", { month: "long", year: "numeric" })
const full = new Intl.DateTimeFormat("id", { dateStyle: "full", timeStyle: "short" })

export function shortDate(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return time.format(d)
  return (d.getFullYear() === now.getFullYear() ? day : dayYear).format(d)
}

/** Judul kelompok di daftar email. */
export function dayGroup(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const start = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((start(now) - start(d)) / 86_400_000)
  if (days <= 0) return "Hari ini"
  if (days === 1) return "Kemarin"
  if (days < 7) return "7 hari terakhir"
  return month.format(d)
}

export const fullDate = (iso: string) => full.format(new Date(iso))

const relative = new Intl.RelativeTimeFormat("id", { numeric: "auto" })

/** "2 jam yang lalu" */
export function ago(time: string | number) {
  const seconds = (Date.now() - new Date(typeof time === "number" ? time * 1000 : time).getTime()) / 1000
  if (seconds < 60) return "baru saja"
  if (seconds < 3600) return relative.format(-Math.floor(seconds / 60), "minute")
  if (seconds < 86_400) return relative.format(-Math.floor(seconds / 3600), "hour")
  return relative.format(-Math.floor(seconds / 86_400), "day")
}

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  if (bytes < 1024 ** 3) return `${(bytes / 1024 ** 2).toFixed(1)} MB`
  return `${(bytes / 1024 ** 3).toFixed(1)} GB`
}
