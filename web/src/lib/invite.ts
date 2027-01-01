// Invitations (.ics) and contacts (.vcf) sent by email. Only the parts that are shown are read.
type Line = { name: string; params: Record<string, string>; value: string }

function lines(text: string): Line[] {
  return text.replace(/\r?\n[ \t]/g, "").split(/\r?\n/).flatMap((raw) => {
    // A colon inside quotes belongs to the parameter, it is not a separator.
    const m = raw.match(/^([\w.-]+)((?:;[\w-]+(?:=(?:"[^"]*"|[^;:"]*))*(?:,(?:"[^"]*"|[^;:"]*))*)*):(.*)$/)
    if (!m) return []
    const params: Record<string, string> = {}
    for (const p of m[2].matchAll(/;([\w-]+)(?:=("[^"]*"|[^;]*))?/g)) params[p[1].toUpperCase()] = [params[p[1].toUpperCase()], (p[2] ?? p[1]).replaceAll('"', "")].filter(Boolean).join(",")
    return [{ name: m[1].split(".").at(-1)!.toUpperCase(), params, value: m[3] }]
  })
}
const plain = (v: string) => v.replace(/\\n/gi, "\n").replace(/\\([,;\\])/g, "$1").trim()

/** `at`: an exact time. `wall`: the time as written, when its zone is unknown. */
export type When = { at: Date; allDay: boolean; wall: string | null }
export type Invite = {
  method: string
  title: string
  start: When
  end: When | null
  location: string
  description: string
  url: string
  organizer: string
  people: string[]
  repeats: boolean
}

/** The offset of that time zone from UTC at `t`. */
function zoneOffset(t: number, timeZone: string) {
  const parts = new Intl.DateTimeFormat("en-US", { timeZone, hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" }).formatToParts(t)
  const n = (type: string) => Number(parts.find((p) => p.type === type)!.value)
  return Date.UTC(n("year"), n("month") - 1, n("day"), n("hour"), n("minute"), n("second")) - t
}

function when(line: Line, all: Line[]): When | null {
  const m = line.value.match(/^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)(\d\d)?(Z)?)?/)
  if (!m) return null
  const [y, mo, d, h, mi, s] = [m[1], m[2], m[3], m[4] ?? 0, m[5] ?? 0, m[6] ?? 0].map(Number)
  if (m[4] === undefined) return { at: new Date(y, mo - 1, d), allDay: true, wall: null }
  const utc = Date.UTC(y, mo - 1, d, h, mi, s)
  const zone = line.params.TZID
  if (m[7]) return { at: new Date(utc), allDay: false, wall: null }
  if (!zone) return { at: new Date(y, mo - 1, d, h, mi, s), allDay: false, wall: null }
  try {
    const guess = utc - zoneOffset(utc, zone)
    return { at: new Date(utc - zoneOffset(guess, zone)), allDay: false, wall: null }
  } catch {
    // Zone names made up by Outlook. Without daylight saving time, the offset from VTIMEZONE is enough.
    const from = all.findIndex((l) => l.name === "TZID" && l.value === zone)
    const until = all.findIndex((l, i) => i > from && l.name === "END" && l.value === "VTIMEZONE")
    const offsets = new Set(all.slice(from, until).filter((l) => l.name === "TZOFFSETTO").map((l) => l.value))
    const o = offsets.size === 1 && from >= 0 ? [...offsets][0].match(/^([+-])(\d\d)(\d\d)/) : null
    if (o) return { at: new Date(utc - (o[1] === "-" ? -1 : 1) * (Number(o[2]) * 60 + Number(o[3])) * 60_000), allDay: false, wall: null }
    return { at: new Date(y, mo - 1, d, h, mi, s), allDay: false, wall: zone }
  }
}

export function parseInvites(text: string): Invite[] {
  const all = lines(text)
  const method = all.find((l) => l.name === "METHOD")?.value.toUpperCase() ?? ""
  const out: Invite[] = []
  let event: Line[] | null = null
  let nested = 0
  for (const line of all) {
    if (line.name === "BEGIN" && line.value.toUpperCase() === "VEVENT") event = []
    else if (!event) continue
    else if (line.name === "BEGIN") nested++
    else if (line.name === "END" && nested > 0) nested--
    else if (line.name === "END") {
      const e = event
      event = null
      const get = (n: string) => e.find((l) => l.name === n)
      const value = (n: string) => plain(get(n)?.value ?? "")
      const person = (l: Line) => l.params.CN || l.value.replace(/^mailto:/i, "")
      const start = get("DTSTART") && when(get("DTSTART")!, all)
      if (!start) continue
      let end = get("DTEND") ? when(get("DTEND")!, all) : null
      const span = value("DURATION").match(/^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?)?/)
      if (!end && span) {
        const [w, d, h, m] = span.slice(1).map((v) => Number(v ?? 0))
        end = { ...start, at: new Date(start.at.getTime() + (((w * 7 + d) * 24 + h) * 60 + m) * 60_000) }
      }
      out.push({
        method: value("STATUS").toUpperCase() === "CANCELLED" ? "CANCEL" : method,
        title: value("SUMMARY"),
        start,
        end,
        location: value("LOCATION"),
        description: value("DESCRIPTION"),
        url: /^https?:/i.test(value("URL")) ? value("URL") : "",
        organizer: get("ORGANIZER") ? person(get("ORGANIZER")!) : "",
        people: e.filter((l) => l.name === "ATTENDEE").map(person),
        repeats: get("RRULE") !== undefined,
      })
    } else if (nested === 0) event.push(line)
  }
  return out
}

const stamp = (w: When) =>
  w.allDay
    ? `${w.at.getFullYear()}${String(w.at.getMonth() + 1).padStart(2, "0")}${String(w.at.getDate()).padStart(2, "0")}`
    : w.at.toISOString().replace(/[-:]|\.\d+/g, "")

/** A Google Calendar page that is already filled in. Nothing is saved until the person presses Save there. */
export function googleCalendar(i: Invite) {
  const q = new URLSearchParams({ action: "TEMPLATE", text: i.title, dates: `${stamp(i.start)}/${stamp(i.end ?? i.start)}`, location: i.location, details: i.description.slice(0, 1000) })
  return `https://calendar.google.com/calendar/render?${q}`
}

export type Contact = { name: string; title: string; phones: string[]; emails: string[]; urls: string[]; address: string }

export function parseContacts(text: string): Contact[] {
  return text
    .split(/^BEGIN:VCARD\s*$/im)
    .slice(1)
    .map((card) => {
      const all = lines(card)
      const values = (n: string) => [...new Set(all.filter((l) => l.name === n).map((l) => plain(l.value)).filter(Boolean))]
      const parts = (n: string) => values(n).map((v) => v.split(";").filter(Boolean))
      return {
        name: values("FN")[0] ?? parts("N")[0]?.slice(0, 2).reverse().join(" ") ?? "",
        title: [values("TITLE")[0], parts("ORG")[0]?.join(", ")].filter(Boolean).join(" · "),
        phones: values("TEL").map((v) => v.replace(/^tel:/i, "")),
        emails: values("EMAIL"),
        urls: values("URL").filter((v) => /^https?:/i.test(v)),
        address: parts("ADR")[0]?.join(", ") ?? "",
      }
    })
    .filter((c) => c.name || c.emails.length > 0 || c.phones.length > 0)
}
