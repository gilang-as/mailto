import { ArrowRightIcon, CloudIcon, HardDriveIcon, InboxIcon, WaypointsIcon, type LucideIcon } from "lucide-react"

import { DailyChart } from "@/components/daily-chart"
import { Panel, StatusIcon, Technical } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Status } from "@/lib/api"
import { ago, fileSize } from "@/lib/format"
import { headline, isReady, isUp, neverSeen, type Section, type Tone } from "@/lib/health"
import { cn } from "@/lib/utils"
import { LOCALE, tr } from "@/lib/i18n"

type Stop = { icon: LucideIcon; title: string; what: string; tone: Tone; state: string }

/** The four stops of an email from the internet until it is stored. */
function journey({ tunnels = [], sources = [], storage }: Status, ready: boolean): Stop[] {
  const up = tunnels.filter(isUp).length
  const seen = sources.filter((s) => !neverSeen(s)).length
  const starting = tunnels.some((t) => t.status?.state === "starting")
  return [
    {
      icon: CloudIcon,
      title: "Cloudflare",
      what: tr("Receives mail from senders"),
      tone: seen > 0 ? "ok" : "off",
      state: sources.length === 0 ? tr("No accounts yet") : seen === 0 ? tr("Setup is not finished") : tr("{0} of {1} accounts connected", seen, sources.length),
    },
    {
      icon: WaypointsIcon,
      title: tr("Tunnel"),
      what: tr("Carries mail to this server"),
      tone: up > 0 ? "ok" : tunnels.length === 0 ? "off" : starting ? "wait" : "bad",
      state: up > 0 ? tr("Connected") : tunnels.length === 0 ? tr("Not set up") : starting ? tr("Connecting") : tr("Disconnected"),
    },
    { icon: InboxIcon, title: "Mailto", what: ready ? tr("Sorts mail and hands it out") : tr("Runs on this server"), tone: "ok", state: tr("On") },
    {
      icon: HardDriveIcon,
      title: tr("Storage"),
      what: ready ? tr("Keeps all your mail") : tr("Runs on this server"),
      tone: storage ? "ok" : "bad",
      state: storage ? tr("Ready") : tr("Not running"),
    },
  ]
}

function Journey({ stops, ready }: { stops: Stop[]; ready: boolean }) {
  return (
    <ol className="grid md:grid-cols-4">
      {stops.map(({ icon: Icon, ...s }, i) => {
        // Nothing flows before the setup is finished, even though this server already runs.
        const flowing = ready && s.tone === "ok" && stops[i + 1]?.tone === "ok"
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

export function SettingsOverview() {
  const { status, issues, summary: data, data: people, error, go: onOpen } = useWorkspace()
  if (!status?.tunnels || !status.sources || !data || !people) return error ? null : <Skeleton className="h-64 w-full" />
  const addresses = people.addresses.length

  const seen = status.sources.some((s) => !neverSeen(s))
  const setup: { title: string; text: string; done: boolean; section: Section; arg?: string }[] = [
    {
      title: tr("Add a Cloudflare account"),
      text: tr("Its tunnel and Worker, guided step by step."),
      done: seen,
      section: "connect",
      arg: status.sources[0] ? `setup:${status.sources[0].id}` : "new",
    },
    { title: tr("Add a domain"), text: tr("With the addresses that receive mail."), done: data.domains.length > 0 && addresses > 0, section: "connect", arg: data.domains[0]?.name },
    { title: tr("Receive the first email"), text: tr("Turn on the domain in Cloudflare, then send a test email."), done: data.last_mail !== null, section: "connect", arg: data.domains[0]?.name },
  ]
  const ready = isReady(status, data, people)
  const next = setup.find((s) => !s.done)
  const head = headline(status, issues, ready, data.last_mail)

  const tiles: { label: string; value: string; note: string; section: Section }[] = [
    { label: tr("People"), value: String(data.users), note: data.waiting > 0 ? tr("{0} never signed in", data.waiting) : tr("Everyone has signed in"), section: "people" },
    { label: tr("Email addresses"), value: String(addresses), note: tr("in {0} domain|in {0} domains", data.domains.length), section: "workspace" },
  ]
  return (
    <>
      <section className="flex flex-col gap-6 rounded-xl border p-4 sm:p-5" aria-label={tr("Current state")}>
        <div className="flex items-start gap-3" role="status">
          <StatusIcon tone={head.tone} className="mt-0.5 size-8" />
          <div>
            <h2 className="text-xl font-semibold text-balance">{head.title}</h2>
            <p className="text-sm text-muted-foreground">{head.text}</p>
          </div>
        </div>
        <Journey stops={journey(status, ready)} ready={ready} />
      </section>

      {!ready && (
        <Panel title={tr("Setup")} description={tr("{0} of {1} done", setup.filter((s) => s.done).length, setup.length)}>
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
                    {s.done && <span className="sr-only">{tr(" (done)")}</span>}
                  </h3>
                  <p className="text-muted-foreground">{s.text}</p>
                </div>
                {s === next ? (
                  <Button onClick={() => onOpen(s.section, s.arg)}>{tr("Start")}</Button>
                ) : (
                  !s.done && <span className="text-xs text-muted-foreground">{tr("After step {0}", i)}</span>
                )}
              </li>
            ))}
          </ol>
        </Panel>
      )}

      {issues.length > 0 && (
        <Panel title={tr("Needs your attention")}>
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

      <dl className="grid grid-cols-2 gap-4 rounded-xl border p-4 text-sm sm:p-5 @3xl:grid-cols-4">
        {[
          [tr("Server"), tr("Started {0}", ago(data.server.started))],
          [tr("Version"), data.server.version],
          [tr("Database"), `${data.server.database === "postgres" ? "PostgreSQL" : "SQLite"}, ${fileSize(data.server.database_bytes)}`],
          [tr("Stored mail"), fileSize(data.bytes)],
        ].map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium">{value}</dd>
          </div>
        ))}
      </dl>

      {/* Empty charts and zeros say nothing before the setup is finished. */}
      {(ready || data.mails > 0) && (
        <div className="grid gap-4 @2xl:grid-cols-[1fr_15rem]">
          <div className="rounded-xl border p-4 sm:p-5">
            <DailyChart days={data.days} />
            <p className="mt-3 text-sm text-muted-foreground">
              {tr("{0} email stored, {1}.|{0} emails stored, {1}.", data.mails.toLocaleString(LOCALE), fileSize(data.bytes))}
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
      )}
    </>
  )
}
