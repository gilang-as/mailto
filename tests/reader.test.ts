// The parts of the web app that read mail: invitations, contacts, headers, ZIP and video.
import { expect, test } from "bun:test"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

Object.assign(globalThis, { localStorage: { getItem: () => null }, document: { documentElement: {} } })
const { parseContacts, parseInvites } = await import("../web/src/lib/invite")
const { authentication, route } = await import("../web/src/lib/headers")
const { findVideos, hasRemoteMedia } = await import("../web/src/lib/email-html")
const { zip } = await import("../web/src/lib/zip")

const event = (lines: string, zone = "") => parseInvites(`BEGIN:VCALENDAR\r\nMETHOD:REQUEST\r\n${zone}BEGIN:VEVENT\r\n${lines}\r\nBEGIN:VALARM\r\nDESCRIPTION:not this\r\nEND:VALARM\r\nEND:VEVENT\r\nEND:VCALENDAR`)[0]

test("invitations: time zones, folded lines and attendees", () => {
  const e = event('SUMMARY:Meeting\\, team\r\nDTSTART;TZID=Asia/Jakarta:20270105T090000\r\nDTEND;TZID=Asia/Jakarta:20270105T100000\r\nLOCATION:Room\r\n  A\r\nORGANIZER;CN="Budi: IT":mailto:budi@outside.com\r\nATTENDEE;PARTSTAT=ACCEPTED:mailto:cs@domainku.com\r\nRRULE:FREQ=WEEKLY')
  expect(e).toMatchObject({ method: "REQUEST", title: "Meeting, team", location: "Room A", organizer: "Budi: IT", people: ["cs@domainku.com"], repeats: true, description: "" })
  expect([e.start.at.toISOString(), e.end!.at.toISOString()]).toEqual(["2027-01-05T02:00:00.000Z", "2027-01-05T03:00:00.000Z"])
  // Daylight saving time in a known zone.
  expect(event("DTSTART;TZID=America/New_York:20270705T090000\r\nDURATION:PT1H30M").end!.at.toISOString()).toBe("2027-07-05T14:30:00.000Z")
})

test("invitations: Outlook zones, all day, cancelled and damaged", () => {
  const zone = (extra = "") => `BEGIN:VTIMEZONE\r\nTZID:Office Time\r\nBEGIN:STANDARD\r\nTZOFFSETTO:+0700\r\nEND:STANDARD\r\n${extra}END:VTIMEZONE\r\n`
  const at = "DTSTART;TZID=Office Time:20270105T090000"
  expect(event(at, zone()).start).toMatchObject({ at: new Date("2027-01-05T02:00:00Z"), wall: null })
  // With daylight saving time: show it as written rather than an hour off.
  expect(event(at, zone("BEGIN:DAYLIGHT\r\nTZOFFSETTO:+0800\r\nEND:DAYLIGHT\r\n")).start.wall).toBe("Office Time")
  expect(event("DTSTART;VALUE=DATE:20270105\r\nSTATUS:CANCELLED")).toMatchObject({ method: "CANCEL", start: { allDay: true } })
  for (const bad of ["", "BEGIN:VEVENT", "BEGIN:VEVENT\nDTSTART:tomorrow\nEND:VEVENT"]) expect(parseInvites(bad)).toEqual([])
})

test("contacts", () => {
  const card = "BEGIN:VCARD\r\nVERSION:3.0\r\nN:Santoso;Budi;;;\r\nFN:Budi Santoso\r\nORG:Store;Warehouse\r\nTITLE:Manager\r\nitem1.TEL;TYPE=CELL:+62 812-0000\r\nEMAIL:budi@outside.com\r\nURL:javascript:alert(1)\r\nEND:VCARD\r\n"
  expect(parseContacts(card + card.replace("FN:Budi Santoso\r\n", ""))).toMatchObject([
    { name: "Budi Santoso", title: "Manager · Store, Warehouse", phones: ["+62 812-0000"], emails: ["budi@outside.com"], urls: [] },
    { name: "Budi Santoso" },
  ])
})

test("headers: only Cloudflare's results are trusted, the route from the sender", () => {
  const real: [string, string] = ["Authentication-Results", "mx.cloudflare.net; dkim=pass header.d=outside.com (dmarc=fail); spf=fail smtp.mailfrom=outside.com"]
  const fake: [string, string] = ["Authentication-Results", "fake.com; dmarc=pass"]
  expect(authentication([real, fake]).map((c) => [c.method, c.result, c.detail])).toEqual([["DKIM", "pass", "header.d=outside.com"], ["SPF", "fail", "smtp.mailfrom=outside.com"]])
  expect(authentication([fake, real])).toEqual([])
  const hops = route([["Received", "from b.com by c.com with ESMTPS; Tue, 29 Dec 2026 10:00:42 +0700 (WIB)"], ["Received", "from a by b.com; Tue, 29 Dec 2026 03:00:00 +0000"]])
  expect(hops.map((h) => [h.from, h.by, h.delay])).toEqual([["a", "b.com", null], ["b.com", "c.com", 42]])
})

test("video and media from the internet", () => {
  const found = findVideos('<a href="https://www.youtube.com/watch?t=1&amp;v=dQw4w9WgXcQ">x</a> https://youtu.be/dQw4w9WgXcQ https://vimeo.com/123456789 https://example.com/watch?v=dQw4w9WgXcQ')
  expect(found.map((v) => v.site)).toEqual(["YouTube", "Vimeo"])
  expect(["<img src='//a.com/x.png'>", "<td background=http://a>", "<p style='background:url(https://a)'>", "<video poster=\"https://a\">"].every(hasRemoteMedia)).toBe(true)
  expect(hasRemoteMedia('<img src="data:image/png;base64,AA"><a href="https://a.com">a</a>')).toBe(false)
})

test("other tools can open the ZIP, with safe names", async () => {
  const dir = mkdtempSync(join(tmpdir(), "zip-"))
  const data = (s: string) => new TextEncoder().encode(s) as Uint8Array<ArrayBuffer>
  await Bun.write(join(dir, "a.zip"), zip([{ name: "a.txt", data: data("one") }, { name: "a.txt", data: data("two") }, { name: "../report é.txt", data: data("") }]))
  const run = (...args: string[]) => Bun.spawnSync(args, { cwd: dir })
  expect(run("python3", "-c", "import zipfile;z=zipfile.ZipFile('a.zip');assert z.testzip() is None;print([(n,z.read(n).decode()) for n in z.namelist()])").stdout.toString().trim()).toBe("[('a.txt', 'one'), ('a (2).txt', 'two'), ('__report é.txt', '')]")
  rmSync(dir, { recursive: true })
})
