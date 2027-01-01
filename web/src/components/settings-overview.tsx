import { ArrowRightIcon, CloudIcon, HardDriveIcon, InboxIcon, WaypointsIcon, type LucideIcon } from "lucide-react"

import { DailyChart } from "@/components/daily-chart"
import { Panel, StatusIcon, Technical } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Status } from "@/lib/api"
import { ago, fileSize } from "@/lib/format"
import { isUp, neverSeen, type Issue, type Section, type Tone } from "@/lib/health"
import { cn } from "@/lib/utils"
import { LOCALE, tr } from "@/lib/i18n"

type Stop = { icon: LucideIcon; title: string; what: string; tone: Tone; state: string }

/** Empat perhentian email dari internet sampai tersimpan. */
function journey({ tunnels = [], sources = [], storage }: Status): Stop[] {
  const up = tunnels.filter(isUp).length
  const seen = sources.filter((s) => !neverSeen(s)).length
  const starting = tunnels.some((t) => t.status?.state === "starting")
  return [
    {
      icon: CloudIcon,
      title: "Cloudflare",
      what: tr("Menerima email dari pengirim"),
      tone: seen > 0 ? "ok" : "off",
      state: sources.length === 0 ? tr("Belum ada akun") : seen === 0 ? tr("Menunggu email pertama") : tr("{0} dari {1} akun terhubung", seen, sources.length),
    },
    {
      icon: WaypointsIcon,
      title: tr("Jalur masuk"),
      what: tr("Membawa email ke server ini"),
      tone: up > 0 ? "ok" : tunnels.length === 0 ? "off" : starting ? "wait" : "bad",
      state: up > 0 ? tr("Tersambung") : tunnels.length === 0 ? tr("Belum dipasang") : starting ? tr("Sedang menyambung") : tr("Terputus"),
    },
    { icon: InboxIcon, title: "Mailto", what: tr("Memilah dan membagi email"), tone: "ok", state: tr("Menyala") },
    {
      icon: HardDriveIcon,
      title: tr("Penyimpanan"),
      what: tr("Menyimpan semua email"),
      tone: storage ? "ok" : "bad",
      state: storage ? tr("Siap") : tr("Tidak menyala"),
    },
  ]
}

function Journey({ stops }: { stops: Stop[] }) {
  return (
    <ol className="grid md:grid-cols-4">
      {stops.map(({ icon: Icon, ...s }, i) => {
        const flowing = s.tone === "ok" && stops[i + 1]?.tone === "ok"
        return (
          <li key={s.title} className="relative flex gap-3 pb-6 last:pb-0 md:flex-col md:items-center md:gap-2 md:pb-0 md:text-center">
            {i < stops.length - 1 && (
              <span
                aria-hidden
                className={cn(
                  "absolute top-12 bottom-0 left-6 w-0.5 -translate-x-1/2 md:top-6 md:right-[calc(-50%+1.75rem)] md:bottom-auto md:left-[calc(50%+1.75rem)] md:h-0.5 md:w-auto md:translate-x-0",
                  flowing ? "mail-flow" : "bg-border"
                )}
              />
            )}
            <span className="relative flex size-12 shrink-0 items-center justify-center rounded-2xl border bg-background">
              <Icon className="size-6 text-primary" aria-hidden />
              <StatusIcon tone={s.tone} className="absolute -right-1.5 -bottom-1.5 ring-2 ring-background" />
            </span>
            <div className="text-sm">
              <h3 className="font-medium">{s.title}</h3>
              <p>{s.state}</p>
              <p className="text-xs text-muted-foreground">{s.what}</p>
            </div>
          </li>
        )
      })}
    </ol>
  )
}

function headline(status: Status, issues: Issue[], ready: boolean, last: string | null): { tone: Tone; title: string; text: string } {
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

export function SettingsOverview() {
  const { status, issues, summary: data, data: people, error, go: onOpen } = useWorkspace()
  if (!status?.tunnels || !status.sources || !data || !people) return error ? null : <Skeleton className="h-64 w-full" />
  const addresses = people.addresses.length

  const seen = status.sources.some((s) => !neverSeen(s))
  const setup: { title: string; text: string; done: boolean; section: Section; arg?: string }[] = [
    { title: tr("Hubungkan domain"), text: tr("Dipandu langkah demi langkah di Cloudflare."), done: data.domains.length > 0 && status.tunnels.length > 0, section: "connect", arg: data.domains[0]?.name },
    { title: tr("Tambah orang dan alamatnya"), text: tr("Hanya alamat yang terdaftar yang menerima email."), done: addresses > 0, section: "workspace" },
    { title: tr("Terima email pertama"), text: tr("Selesai saat Cloudflare pertama kali menghubungi Mailto."), done: seen, section: "connect", arg: data.domains[0]?.name },
  ]
  const ready = setup.every((s) => s.done)
  const next = setup.find((s) => !s.done)
  const head = headline(status, issues, ready, data.last_mail)

  const tiles: { label: string; value: string; note: string; section: Section }[] = [
    { label: tr("Orang"), value: String(data.users), note: data.waiting > 0 ? tr("{0} belum pernah masuk", data.waiting) : tr("Semua sudah pernah masuk"), section: "people" },
    { label: tr("Alamat email"), value: String(addresses), note: tr("di {0} domain", data.domains.length), section: "workspace" },
  ]
  return (
    <>
      <section className="flex flex-col gap-6 rounded-xl border p-4 sm:p-5" aria-label={tr("Keadaan sekarang")}>
        <div className="flex items-start gap-3" role="status">
          <StatusIcon tone={head.tone} className="mt-0.5 size-8" />
          <div>
            <h2 className="text-xl font-semibold text-balance">{head.title}</h2>
            <p className="text-sm text-muted-foreground">{head.text}</p>
          </div>
        </div>
        <Journey stops={journey(status)} />
      </section>

      {!ready && (
        <Panel title={tr("Persiapan")} description={tr("{0} dari {1} selesai", setup.filter((s) => s.done).length, setup.length)}>
          <ol className="divide-y rounded-xl border">
            {setup.map((s, i) => (
              <li key={s.title} className="flex flex-wrap items-center gap-3 p-4 text-sm sm:px-5">
                {s.done ? (
                  <StatusIcon tone="ok" className="size-8" />
                ) : (
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full border text-xs font-medium">{i + 1}</span>
                )}
                <div className="min-w-40 flex-1">
                  <h3 className="font-medium">
                    {s.title}
                    {s.done && <span className="sr-only">{tr(" (selesai)")}</span>}
                  </h3>
                  <p className="text-muted-foreground">{s.text}</p>
                </div>
                {!s.done && (
                  <Button variant={s === next ? "default" : "outline"} onClick={() => onOpen(s.section, s.arg)}>
                    {tr("Mulai")}
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {issues.length > 0 && (
        <Panel title={tr("Perlu perhatianmu")}>
          <ul className="divide-y rounded-xl border">
            {issues.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 p-4 text-sm sm:px-5">
                <StatusIcon tone={i.level === "error" ? "bad" : "todo"} className="size-8" />
                <div className="min-w-40 flex-1">
                  <h3 className="font-medium wrap-anywhere">{i.title}</h3>
                  <p className="wrap-anywhere text-muted-foreground">{i.text}</p>
                  {i.detail && <Technical text={i.detail} />}
                </div>
                <Button variant={i.level === "error" ? "default" : "outline"} onClick={() => onOpen(i.section)}>
                  {i.action}
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}

      <div className="grid gap-4 @2xl:grid-cols-[1fr_15rem]">
        <div className="rounded-xl border p-4 sm:p-5">
          <DailyChart days={data.days} />
          <p className="mt-3 text-sm text-muted-foreground">
            {tr("Tersimpan {0} email, {1}.", data.mails.toLocaleString(LOCALE), fileSize(data.bytes))}
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4 @2xl:grid-cols-1">
          {tiles.map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={() => onOpen(t.section)}
              className="flex flex-col justify-between gap-2 rounded-xl border p-4 text-left sm:p-5 outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex items-center justify-between text-sm font-medium">
                {t.label} <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
              </span>
              <span className="text-3xl font-semibold">{t.value}</span>
              <span className="text-xs text-muted-foreground">{t.note}</span>
            </button>
          ))}
        </div>
      </div>
    </>
  )
}
