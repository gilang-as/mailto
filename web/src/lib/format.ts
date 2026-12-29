const time = new Intl.DateTimeFormat("id", { hour: "2-digit", minute: "2-digit" })
const day = new Intl.DateTimeFormat("id", { day: "numeric", month: "short" })
const dayYear = new Intl.DateTimeFormat("id", { day: "numeric", month: "short", year: "numeric" })
const full = new Intl.DateTimeFormat("id", { dateStyle: "full", timeStyle: "short" })

export function shortDate(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return time.format(d)
  return (d.getFullYear() === now.getFullYear() ? day : dayYear).format(d)
}

export const fullDate = (iso: string) => full.format(new Date(iso))

export function fileSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
