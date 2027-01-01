import { LOCALE, tr } from "@/lib/i18n"

const time = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" })
const day = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" })
const dayYear = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short", year: "numeric" })
const month = new Intl.DateTimeFormat(LOCALE, { month: "long", year: "numeric" })
const full = new Intl.DateTimeFormat(LOCALE, { dateStyle: "full", timeStyle: "short" })

export function shortDate(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  if (d.toDateString() === now.toDateString()) return time.format(d)
  return (d.getFullYear() === now.getFullYear() ? day : dayYear).format(d)
}

/** Group headings in the email list. */
export function dayGroup(iso: string) {
  const d = new Date(iso)
  const now = new Date()
  const start = (t: Date) => new Date(t.getFullYear(), t.getMonth(), t.getDate()).getTime()
  const days = Math.round((start(now) - start(d)) / 86_400_000)
  if (days <= 0) return tr("Today")
  if (days === 1) return tr("Yesterday")
  if (days < 7) return tr("Last 7 days")
  return month.format(d)
}

export const fullDate = (iso: string) => full.format(new Date(iso))

const relative = new Intl.RelativeTimeFormat(LOCALE, { numeric: "auto" })

/** "2 hours ago" */
export function ago(time: string | number) {
  const seconds = (Date.now() - new Date(typeof time === "number" ? time * 1000 : time).getTime()) / 1000
  if (seconds < 60) return tr("just now")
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

/** A duration, in the unit that fits best. */
export function duration(seconds: number) {
  if (seconds < 60) return tr("{0} second|{0} seconds", seconds)
  if (seconds < 3600) return tr("{0} minute|{0} minutes", Math.round(seconds / 60))
  if (seconds < 172_800) return tr("{0} hour|{0} hours", Math.round(seconds / 3600))
  return tr("{0} day|{0} days", Math.round(seconds / 86_400))
}
