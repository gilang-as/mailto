import { ArrowRightIcon, CloudIcon, LayoutGridIcon, NetworkIcon, PlusIcon, WaypointsIcon } from "lucide-react"
import { useState } from "react"

import { Spark } from "@/components/charts"
import { FormError } from "@/components/field"
import { SELECT, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspaceMap } from "@/components/workspace-map"
import { useLive } from "@/hooks/use-live"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type DomainCard, type Overview } from "@/lib/api"
import { fileSize } from "@/lib/format"
import { domainHealth, tunnelOf, tunnelState } from "@/lib/health"
import { LOCALE, tr } from "@/lib/i18n"
import { nameOf } from "@/lib/people"
import { cn } from "@/lib/utils"

const number = (n: number) => n.toLocaleString(LOCALE)
const sum = (c: DomainCard, key: "mails" | "spam" | "rejected") => c.days.reduce((n, d) => n + d[key], 0)

function Card({ data, card }: { data: Overview; card: DomainCard }) {
  const { owner, status, go } = useWorkspace()
  const source = status?.sources?.find((s) => s.id === card.source)
  const tunnel = source && tunnelOf(source, status?.tunnels ?? [])
  const state = domainHealth(card, status)
  const addresses = data.addresses.filter((a) => a.domain === card.name)
  const people = new Set(addresses.flatMap((a) => a.users)).size
  const [mails, spam, rejected] = [sum(card, "mails"), sum(card, "spam"), sum(card, "rejected")]
  const facts = [
    [tr("Today"), number(card.days.at(-1)?.mails ?? 0)],
    [tr("14 days"), number(mails)],
    ["Spam", mails > 0 ? `${Math.round((spam / mails) * 100)}%` : "0%"],
    [tr("Storage"), fileSize(card.bytes)],
  ]
  return (
    <li className="group relative flex flex-col gap-4 rounded-2xl border p-4 transition-colors hover:border-primary/50 hover:bg-muted/40 sm:p-5">
      <div className="flex items-start gap-3">
        <StatusIcon tone={state.tone} className="mt-0.5 size-6" />
        <div className="min-w-0 flex-1">
          {/* The whole card can be clicked, but screen readers find only one button. */}
          <button
            type="button"
            onClick={() => go("workspace", card.name)}
            className="text-left font-semibold wrap-anywhere outline-none after:absolute after:inset-0 after:rounded-2xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
          >
            {card.name}
          </button>
          <p className="text-xs text-muted-foreground">{state.text}</p>
        </div>
        <ArrowRightIcon className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none" aria-hidden />
      </div>
      <Spark values={card.days.map((d) => d.mails)} label={tr("{0} email in the last 14 days|{0} emails in the last 14 days", mails)} />
      <dl className="grid grid-cols-4 gap-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="truncate text-xs text-muted-foreground">{label}</dt>
            <dd className="truncate font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="mt-auto flex flex-wrap items-center gap-x-3 gap-y-1 border-t pt-3 text-xs text-muted-foreground">
        <span>{tr("{0} address|{0} addresses", addresses.length)}</span>
        <span>{tr("{0} person|{0} people", people)}</span>
        {rejected > 0 && <span>{tr("{0} rejected", number(rejected))}</span>}
        {owner && (
          <span className="ml-auto flex min-w-0 items-center gap-1.5">
            {tunnel && <StatusIcon tone={tunnelState(tunnel).tone} className="size-3.5" />}
            <span className="truncate">{source ? source.name : tr("No account yet")}</span>
          </span>
        )}
      </p>
    </li>
  )
}

const SORTS = {
  name: { label: tr("By name"), by: (a: DomainCard, b: DomainCard) => a.name.localeCompare(b.name) },
  mails: { label: tr("Busiest"), by: (a: DomainCard, b: DomainCard) => sum(b, "mails") - sum(a, "mails") },
  spam: { label: tr("Most spam"), by: (a: DomainCard, b: DomainCard) => sum(b, "spam") - sum(a, "spam") },
  bytes: { label: tr("Most storage"), by: (a: DomainCard, b: DomainCard) => b.bytes - a.bytes },
}

const VIEWS = [
  { id: "grid", label: tr("Cards"), icon: LayoutGridIcon },
  { id: "map", label: tr("Map"), icon: NetworkIcon },
] as const

export function WorkspacePage({ data }: { data: Overview }) {
  const { owner, status, go } = useWorkspace()
  const [view, setView] = useState<"grid" | "map">("grid")
  const [query, setQuery] = useState("")
  const [sort, setSort] = useState<keyof typeof SORTS>("name")
  const { value: cards, error } = useLive(api.admin.workspaces)
  const q = query.trim().toLowerCase()
  const matches = (c: DomainCard) =>
    !q || c.name.includes(q) || data.addresses.some((a) => a.domain === c.name && (a.address.includes(q) || a.users.some((u) => `${u} ${nameOf(data, u)}`.toLowerCase().includes(q))))
  const shown = cards?.filter(matches).sort(SORTS[sort].by) ?? []
  const many = (cards?.length ?? 0) > 3
  return (
    <>
      <div className="flex flex-wrap gap-2">
        {view === "grid" && many && (
          <>
            <Input
              type="search"
              className="basis-full @2xl:flex-1 @2xl:basis-40"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={tr("Search domains, addresses or people")}
              aria-label={tr("Search the workspace")}
            />
            <select className={cn(SELECT, "w-auto")} aria-label={tr("Sort")} value={sort} onChange={(e) => setSort(e.target.value as keyof typeof SORTS)}>
              {Object.entries(SORTS).map(([id, s]) => (
                <option key={id} value={id}>
                  {s.label}
                </option>
              ))}
            </select>
          </>
        )}
        {(view === "map" || !many) && <span className="flex-1" />}
        <div className="flex rounded-lg border p-0.5" role="group" aria-label={tr("View")}>
          {VIEWS.map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={view === id}
              onClick={() => setView(id)}
              className="flex items-center gap-1.5 rounded-md px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-accent aria-pressed:font-medium"
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          ))}
        </div>
        {owner && (
          <>
            <Button variant="outline" onClick={() => go("tunnels")}>
              <WaypointsIcon /> {tr("Tunnels")}
            </Button>
            <Button onClick={() => go("connect")}>
              <PlusIcon /> {tr("Connect a domain")}
            </Button>
          </>
        )}
      </div>

      {status?.storage === false && (
        <div className="flex gap-3 rounded-xl border border-destructive p-3 text-sm">
          <StatusIcon tone="bad" className="size-6" />
          <div>
            <h2 className="font-medium">{tr("Email storage is not running")}</h2>
            <p className="text-muted-foreground">{tr("Run this command in the Mailto folder on your server. Held mail is delivered by itself afterwards.")}</p>
            <code className="mt-2 block rounded bg-muted p-2 font-mono text-xs select-all">docker compose up -d rustfs</code>
          </div>
        </div>
      )}
      <FormError>{error}</FormError>

      {view === "map" ? (
        <WorkspaceMap data={data} />
      ) : !cards ? (
        <div className="grid gap-4 @3xl:grid-cols-2">
          <Skeleton className="h-64" />
          <Skeleton className="h-64" />
        </div>
      ) : cards.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
          <CloudIcon className="size-8 text-primary" aria-hidden />
          <div>
            <h2 className="font-semibold">{tr("Start with one domain")}</h2>
            <p className="text-sm text-muted-foreground">{tr("Mailto guides you from Cloudflare to your first email.")}</p>
          </div>
          {owner && <Button onClick={() => go("connect")}>{tr("Connect a domain")}</Button>}
        </div>
      ) : (
        <ul className="grid gap-4 @3xl:grid-cols-2">
          {shown.map((c) => (
            <Card key={c.name} data={data} card={c} />
          ))}
        </ul>
      )}
      {q && shown.length === 0 && <p className="text-sm text-muted-foreground">{tr("No matches.")}</p>}
    </>
  )
}
