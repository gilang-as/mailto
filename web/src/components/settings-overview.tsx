import { ArrowRightIcon, CloudIcon, HardDriveIcon, InboxIcon, WaypointsIcon, type LucideIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { DailyChart } from "@/components/daily-chart"
import { FormError } from "@/components/field"
import { Panel, StatusIcon, type Tone } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { api, type Status, type Summary } from "@/lib/api"
import { ago, fileSize } from "@/lib/format"
import { isUp, neverSeen, type Issue, type Section } from "@/lib/health"
import { cn } from "@/lib/utils"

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
      what: "Menerima email dari pengirim",
      tone: seen > 0 ? "ok" : "off",
      state: sources.length === 0 ? "Belum ada akun" : seen === 0 ? "Menunggu email pertama" : `${seen} dari ${sources.length} akun terhubung`,
    },
    {
      icon: WaypointsIcon,
      title: "Jalur masuk",
      what: "Membawa email ke server ini",
      tone: up > 0 ? "ok" : tunnels.length === 0 ? "off" : starting ? "wait" : "bad",
      state: up > 0 ? "Tersambung" : tunnels.length === 0 ? "Belum dipasang" : starting ? "Sedang menyambung" : "Terputus",
    },
    { icon: InboxIcon, title: "Mailto", what: "Memilah dan membagi email", tone: "ok", state: "Menyala" },
    {
      icon: HardDriveIcon,
      title: "Penyimpanan",
      what: "Menyimpan semua email",
      tone: storage ? "ok" : "bad",
      state: storage ? "Siap" : "Tidak menyala",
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
  if (!ready) return { tone: "todo", title: "Mailto belum siap menerima email", text: "Selesaikan langkah di bawah. Cukup sekali." }
  const lastMail = last ? `Email terakhir masuk ${ago(last)}.` : "Belum ada email yang masuk."
  if (!status.storage || !tunnels.some(isUp)) {
    if (status.storage && tunnels.some((t) => t.status?.state === "starting"))
      return { tone: "wait", title: "Sedang menyambung ke Cloudflare", text: "Biasanya selesai dalam beberapa detik." }
    return {
      tone: "bad",
      title: "Email baru sedang tertahan",
      text: "Email yang datang menunggu di Cloudflare, lalu dikirim ke sini setelah masalahnya beres.",
    }
  }
  if (issues.some((i) => i.level === "error"))
    return { tone: "todo", title: "Email tetap masuk, tapi ada yang perlu diperbaiki", text: lastMail }
  return { tone: "ok", title: "Email masuk dengan lancar", text: lastMail }
}

export function SettingsOverview(props: { status: Status | null; issues: Issue[]; addresses: number | null; onOpen: (s: Section) => void }) {
  const { status, issues, onOpen } = props
  const [data, setData] = useState<Summary | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    const load = () => {
      if (document.hidden) return
      api.admin.summary().then(
        (d) => {
          setData(d)
          setError(null)
        },
        (e: Error) => setError(e.message)
      )
    }
    load()
    const timer = setInterval(load, 30_000)
    return () => clearInterval(timer)
  }, [])

  if (!status?.tunnels || !status.sources || !data || props.addresses === null)
    return error ? <FormError>{error}</FormError> : <Skeleton className="h-64 w-full" />

  const seen = status.sources.some((s) => !neverSeen(s))
  const setup: { title: string; text: string; done: boolean; section: Section }[] = [
    { title: "Pasang jalur masuk", text: "Supaya Cloudflare bisa mengantar email ke server ini.", done: status.tunnels.length > 0, section: "guide" },
    { title: "Tambahkan domain dan alamat", text: "Hanya alamat yang terdaftar yang menerima email.", done: props.addresses > 0, section: "addresses" },
    { title: "Hubungkan akun Cloudflare", text: "Ikuti panduan bergambar. Selesai saat Cloudflare pertama kali menghubungi Mailto.", done: seen, section: "guide" },
  ]
  const ready = setup.every((s) => s.done)
  const next = setup.find((s) => !s.done)
  const head = headline(status, issues, ready, data.last_mail)

  const tiles: { label: string; value: string; note: string; section: Section }[] = [
    { label: "Orang", value: String(data.users), note: data.waiting > 0 ? `${data.waiting} belum pernah masuk` : "Semua sudah pernah masuk", section: "people" },
    { label: "Alamat email", value: String(props.addresses), note: `di ${data.domains.length} domain`, section: "addresses" },
  ]
  return (
    <>
      <section className="flex flex-col gap-6 rounded-xl border p-4 sm:p-6" aria-label="Keadaan sekarang">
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
        <Panel title="Persiapan" description={`${setup.filter((s) => s.done).length} dari ${setup.length} selesai`}>
          <ol className="divide-y rounded-lg border">
            {setup.map((s, i) => (
              <li key={s.title} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                {s.done ? (
                  <StatusIcon tone="ok" className="size-6" />
                ) : (
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full border text-xs font-medium">{i + 1}</span>
                )}
                <div className="min-w-40 flex-1">
                  <h3 className="font-medium">
                    {s.title}
                    {s.done && <span className="sr-only"> (selesai)</span>}
                  </h3>
                  <p className="text-muted-foreground">{s.text}</p>
                </div>
                {!s.done && (
                  <Button variant={s === next ? "default" : "outline"} onClick={() => onOpen(s.section)}>
                    Mulai
                  </Button>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {issues.length > 0 && (
        <Panel title="Perlu perhatianmu">
          <ul className="divide-y rounded-lg border">
            {issues.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 p-3 text-sm">
                <StatusIcon tone={i.level === "error" ? "bad" : "todo"} className="size-6" />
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

      <div className="grid gap-4 md:grid-cols-[1fr_15rem]">
        <div className="rounded-xl border p-4">
          <DailyChart days={data.days} />
          <p className="mt-3 text-sm text-muted-foreground">
            Tersimpan {data.mails.toLocaleString("id")} email, {fileSize(data.bytes)}.
          </p>
        </div>
        <div className="grid grid-cols-2 gap-4 md:grid-cols-1">
          {tiles.map((t) => (
            <button
              key={t.label}
              type="button"
              onClick={() => onOpen(t.section)}
              className="flex flex-col rounded-xl border p-4 text-left outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <span className="flex items-center justify-between text-sm">
                {t.label} <ArrowRightIcon className="size-4 text-muted-foreground" aria-hidden />
              </span>
              <span className="text-3xl font-semibold">{t.value}</span>
              <span className="text-xs text-muted-foreground">{t.note}</span>
            </button>
          ))}
        </div>
      </div>
      <FormError>{error}</FormError>
    </>
  )
}

export function Technical({ text }: { text: string }) {
  return (
    <details className="mt-1 text-xs">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">Detail teknis</summary>
      <code className="mt-1 block rounded bg-muted p-2 font-mono wrap-anywhere">{text}</code>
    </details>
  )
}
