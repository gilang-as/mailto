import { AtSignIcon, CalendarPlusIcon, ExternalLinkIcon, GlobeIcon, MapPinIcon, PhoneIcon, PlayIcon, UserIcon, UsersIcon } from "lucide-react"
import { useMemo, useState, type ReactNode } from "react"

import { Avatar } from "@/components/settings-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import type { Attachment } from "@/lib/api"
import { attachmentUrl, useAttachmentText } from "@/lib/attachments"
import type { Video } from "@/lib/email-html"
import { LOCALE, tr } from "@/lib/i18n"
import { googleCalendar, parseContacts, parseInvites, type Invite, type When } from "@/lib/invite"

const Row = ({ icon: Icon, children }: { icon: typeof AtSignIcon; children: ReactNode }) => (
  <li className="flex min-w-0 items-start gap-2">
    <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
    <span className="min-w-0 wrap-anywhere">{children}</span>
  </li>
)
const Out = ({ href, children }: { href: string; children: ReactNode }) => (
  <a href={href} target="_blank" rel="noopener noreferrer" className="underline underline-offset-3 hover:text-primary">
    {children}
  </a>
)

const DATE = new Intl.DateTimeFormat(LOCALE, { weekday: "long", day: "numeric", month: "long", year: "numeric" })
const TIME = new Intl.DateTimeFormat(LOCALE, { hour: "2-digit", minute: "2-digit" })
const ZONE = new Intl.DateTimeFormat(LOCALE, { timeZoneName: "short" })
const zone = (d: Date) => ZONE.formatToParts(d).find((p) => p.type === "timeZoneName")?.value ?? ""

function period(start: When, end: When | null) {
  // Hari terakhir acara sehari penuh ditulis sebagai hari sesudahnya.
  const last = end && start.allDay ? new Date(end.at.getTime() - 1) : end?.at
  const same = !last || last.toDateString() === start.at.toDateString()
  if (start.allDay) return same ? tr("{0}, sehari penuh", DATE.format(start.at)) : `${DATE.format(start.at)} - ${DATE.format(last)}`
  const label = start.wall ?? zone(start.at)
  if (same) return `${DATE.format(start.at)}, ${TIME.format(start.at)}${last && last > start.at ? ` - ${TIME.format(last)}` : ""} ${label}`
  return `${DATE.format(start.at)}, ${TIME.format(start.at)} - ${DATE.format(last)}, ${TIME.format(last)} ${label}`
}

function Event({ invite: i, href }: { invite: Invite; href: string }) {
  const cancelled = i.method === "CANCEL"
  const month = new Intl.DateTimeFormat(LOCALE, { month: "short" }).format(i.start.at)
  const link = i.url || i.description.match(/https?:\/\/[^\s<>"]*(?:meet\.google|zoom\.us|teams\.(?:microsoft|live)|webex)[^\s<>"]*/i)?.[0] || (/^https?:\/\/\S+$/i.test(i.location) ? i.location : "")
  return (
    <section className="flex gap-4 rounded-xl border p-4 text-sm" aria-label={tr("Undangan acara")}>
      <div className="flex h-fit w-14 shrink-0 flex-col overflow-hidden rounded-lg border text-center" aria-hidden>
        <span className="bg-primary py-0.5 text-xs font-medium text-primary-foreground">{month}</span>
        <span className="py-1 text-xl font-semibold tabular-nums">{i.start.at.getDate()}</span>
      </div>
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div>
          <p className="flex flex-wrap items-center gap-2">
            <span className={cancelled ? "font-semibold line-through" : "font-semibold"}>{i.title || tr("(tanpa judul)")}</span>
            {cancelled && <Badge variant="destructive">{tr("Dibatalkan")}</Badge>}
            {i.method === "REPLY" && <Badge variant="secondary">{tr("Jawaban undangan")}</Badge>}
            {i.repeats && <Badge variant="secondary">{tr("Berulang")}</Badge>}
          </p>
          <p>{period(i.start, i.end)}</p>
        </div>
        <ul className="flex flex-col gap-1.5">
          {i.location && <Row icon={MapPinIcon}>{/^https?:\/\/\S+$/i.test(i.location) ? <Out href={i.location}>{i.location}</Out> : i.location}</Row>}
          {i.organizer && <Row icon={UserIcon}>{tr("Diadakan oleh {0}", i.organizer)}</Row>}
          {i.people.length > 0 && <Row icon={UsersIcon}>{i.people.slice(0, 8).join(", ")}{i.people.length > 8 && tr(" dan {0} lainnya", i.people.length - 8)}</Row>}
        </ul>
        {i.description && (
          <details>
            <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{tr("Keterangan acara")}</summary>
            <p className="mt-1 max-h-60 overflow-y-auto wrap-anywhere whitespace-pre-wrap">{i.description}</p>
          </details>
        )}
        {!cancelled && (
          <div className="flex flex-wrap gap-2">
            {link && (
              <Button size="sm" asChild>
                <a href={link} target="_blank" rel="noopener noreferrer">
                  <ExternalLinkIcon /> {tr("Buka link acara")}
                </a>
              </Button>
            )}
            <Button variant="outline" size="sm" asChild>
              <a href={href}>
                <CalendarPlusIcon /> {tr("Simpan ke kalender (.ics)")}
              </a>
            </Button>
            {!i.start.wall && (
              <Button variant="outline" size="sm" asChild>
                <a href={googleCalendar(i)} target="_blank" rel="noopener noreferrer">
                  <ExternalLinkIcon /> Google Calendar
                </a>
              </Button>
            )}
          </div>
        )}
      </div>
    </section>
  )
}

export function InviteCards({ seq, file }: { seq: number; file: Attachment }) {
  const { text } = useAttachmentText(seq, file)
  const events = useMemo(() => parseInvites(text ?? "").slice(0, 5), [text])
  return events.map((e, n) => <Event key={n} invite={e} href={attachmentUrl(seq, file)} />)
}

export function ContactCards({ seq, file }: { seq: number; file: Attachment }) {
  const { text } = useAttachmentText(seq, file)
  const contacts = useMemo(() => parseContacts(text ?? "").slice(0, 10), [text])
  return contacts.map((c, n) => (
    <section key={n} className="flex gap-4 rounded-xl border p-4 text-sm" aria-label={tr("Kontak")}>
      <Avatar name={c.name || c.emails[0] || "?"} className="size-12 text-lg" />
      <div className="flex min-w-0 flex-1 flex-col gap-3">
        <div>
          <p className="font-semibold wrap-anywhere">{c.name || c.emails[0]}</p>
          {c.title && <p className="text-muted-foreground">{c.title}</p>}
        </div>
        <ul className="flex flex-col gap-1.5">
          {c.emails.map((e) => <Row key={e} icon={AtSignIcon}><Out href={`mailto:${e}`}>{e}</Out></Row>)}
          {c.phones.map((p) => <Row key={p} icon={PhoneIcon}><Out href={`tel:${p.replace(/[^\d+]/g, "")}`}>{p}</Out></Row>)}
          {c.urls.map((u) => <Row key={u} icon={GlobeIcon}><Out href={u}>{u}</Out></Row>)}
          {c.address && <Row icon={MapPinIcon}>{c.address}</Row>}
        </ul>
        <Button variant="outline" size="sm" className="w-fit" asChild>
          <a href={attachmentUrl(seq, file)}>
            <UserIcon /> {tr("Simpan kontak (.vcf)")}
          </a>
        </Button>
      </div>
    </section>
  ))
}

/** Tidak ada yang dimuat dari situs videonya sebelum diputar. */
export function VideoCard({ video }: { video: Video }) {
  const [playing, setPlaying] = useState(false)
  if (playing)
    return (
      <iframe
        src={video.embed}
        title={tr("Video {0}", video.site)}
        className="aspect-video w-full rounded-xl border bg-black"
        allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
        sandbox="allow-scripts allow-same-origin allow-popups allow-presentation"
        // YouTube menolak memutar tanpa asal halaman. Hanya nama hostnya yang dikirim.
        referrerPolicy="strict-origin"
      />
    )
  return (
    <section className="flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm" aria-label={tr("Video {0}", video.site)}>
      <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted" aria-hidden>
        <PlayIcon className="size-5" />
      </span>
      <div className="min-w-40 flex-1">
        <p className="font-medium">{tr("Video {0}", video.site)}</p>
        <p className="truncate text-xs text-muted-foreground">
          <Out href={video.url}>{video.url}</Out>
        </p>
      </div>
      <Button variant="outline" size="sm" onClick={() => setPlaying(true)}>
        <PlayIcon /> {tr("Putar di sini")}
      </Button>
    </section>
  )
}
