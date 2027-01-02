import { ChevronDownIcon, CloudIcon, CodeIcon, GlobeIcon, PencilIcon, PlusIcon, RefreshCwIcon, ScrollTextIcon, SquareIcon, Trash2Icon, WaypointsIcon, type LucideIcon } from "lucide-react"
import { useState, type ReactNode } from "react"

import { deleteTunnel, TestTunnel } from "@/components/connection-forms"
import { CopyButton } from "@/components/copy-button"
import { FormError } from "@/components/field"
import { Collapse, Menu, Panel, StatusIcon, Technical } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useLive } from "@/hooks/use-live"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type DomainInfo, type Source, type Tunnel } from "@/lib/api"
import { domainHealth, neverSeen, sourceState, tunnelOf, tunnelState, type State } from "@/lib/health"
import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"

function Log({ load }: { load: () => Promise<{ lines: string[] }> }) {
  const { value, error, reload } = useLive(load)
  return (
    <div className="flex flex-col gap-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium">{tr("cloudflared log")}</h3>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void reload()}>
            <RefreshCwIcon /> {tr("Reload")}
          </Button>
          {value && value.lines.length > 0 && <CopyButton text={value.lines.join("\n")} />}
        </div>
      </div>
      <FormError>{error}</FormError>
      <pre tabIndex={0} className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
        {value ? value.lines.join("\n") || tr("Nothing yet. The tunnel is stopped or has just started.") : tr("Loading...")}
      </pre>
    </div>
  )
}

/** One line in the tree under an account. */
function Row({ icon: Icon, title, state, action, children }: { icon: LucideIcon; title: ReactNode; state: State; action?: ReactNode; children?: ReactNode }) {
  return (
    <li className="relative py-3 pl-5 before:absolute before:top-7.5 before:left-0 before:h-px before:w-4 before:bg-border">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span className="relative flex size-9 shrink-0 items-center justify-center rounded-lg border bg-background">
          <Icon className="size-4.5 text-primary" aria-hidden />
          <StatusIcon tone={state.tone} className="absolute -right-1.5 -bottom-1.5 size-4 ring-2 ring-background" />
        </span>
        <div className="min-w-40 flex-1">
          <h3 className="text-sm font-medium wrap-anywhere">{title}</h3>
          <p role="status" className="text-xs text-muted-foreground">
            {state.text}
          </p>
        </div>
        {action}
      </div>
      {children}
    </li>
  )
}

function TunnelRow({ tunnel: t, count }: { tunnel: Tunnel; count: number }) {
  const { open, reload } = useWorkspace()
  const [more, setMore] = useState(tunnelState(t).tone === "bad")
  const [log, setLog] = useState<(() => Promise<{ lines: string[] }>) | null>(null)
  const restart = useSubmit(async () => {
    await api.admin.restartTunnel(t.id)
    await reload()
  })
  const places = t.status?.locations ?? []
  const facts = [
    [tr("Route##tunnel"), t.hostname || tr("Private##route")],
    [tr("Connections"), places.length > 0 ? tr("{0} active", places.length) : tr("None")],
    [tr("Cloudflare locations"), [...new Set(places.filter(Boolean))].join(", ") || "-"],
    [tr("Dropped"), tr("{0} time|{0} times", t.status?.restarts ?? 0)],
  ]
  return (
    <Row
      icon={WaypointsIcon}
      title={tr("Tunnel {0}##short", t.name)}
      state={tunnelState(t)}
      action={
        <Button variant="outline" size="sm" aria-expanded={more} onClick={() => setMore(!more)}>
          {tr("Manage")} <ChevronDownIcon className={cn("transition-transform motion-reduce:transition-none", more && "rotate-180")} />
        </Button>
      }
    >
      {t.status?.last_error && <Technical text={t.status.last_error} />}
      <Collapse open={more}>
        <div className="mt-3 flex flex-col gap-4 rounded-xl border p-4">
          <dl className="grid grid-cols-2 gap-4 text-sm @3xl:grid-cols-4">
            {facts.map(([label, value]) => (
              <div key={label} className="min-w-0">
                <dt className="text-xs text-muted-foreground">{label}</dt>
                <dd className="font-medium wrap-anywhere">{value}</dd>
              </div>
            ))}
          </dl>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" disabled={restart.busy || !t.readable} onClick={() => void restart.submit()}>
              <RefreshCwIcon /> {t.enabled ? tr("Reconnect") : tr("Start##run")}
            </Button>
            <Button size="sm" variant="outline" onClick={() => open({ kind: "tunnel", tunnel: t })}>
              <PencilIcon /> {tr("Edit")}
            </Button>
            {t.enabled && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  open({
                    kind: "confirm",
                    ask: {
                      title: tr("Stop tunnel {0}?", t.name),
                      text: tr("New mail waits at Cloudflare and arrives on its own once the tunnel runs again."),
                      action: tr("Stop"),
                      run: async () => {
                        await api.admin.stopTunnel(t.id)
                        await reload()
                      },
                    },
                  })
                }
              >
                <SquareIcon /> {tr("Stop")}
              </Button>
            )}
            <Button size="sm" variant="outline" aria-expanded={log !== null} onClick={() => setLog(log ? null : () => () => api.admin.tunnelLog(t.id))}>
              <ScrollTextIcon /> {tr("Log")}
            </Button>
            <Button size="sm" variant="outline" className="text-destructive" onClick={() => open({ kind: "confirm", ask: deleteTunnel(t, count, reload) })}>
              <Trash2Icon /> {tr("Delete")}
            </Button>
          </div>
          <FormError>{restart.error}</FormError>
          {t.hostname && <TestTunnel tunnel={t} />}
          {log && <Log load={log} />}
        </div>
      </Collapse>
    </Row>
  )
}

function DomainRow({ domain: d }: { domain: DomainInfo }) {
  const { status, go } = useWorkspace()
  return (
    <Row
      icon={GlobeIcon}
      title={d.name}
      state={domainHealth(d, status)}
      action={
        <Button variant={d.last_mail ? "outline" : "default"} size="sm" onClick={() => (d.last_mail ? go("workspace", d.name) : go("connect", d.name))}>
          {d.last_mail ? tr("Open") : tr("Continue setup")}
        </Button>
      }
    />
  )
}

/** A Cloudflare account with everything in it: its tunnel, its Worker and its domains. */
function AccountCard({ source, domains, tunnel, count }: { source: Source; domains: DomainInfo[]; tunnel?: Tunnel; count: number }) {
  const { open, reload, go } = useWorkspace()
  const fresh = neverSeen(source)
  const setup = () => go("connect", `setup:${source.id}`)
  const code = () =>
    open({
      kind: "confirm",
      ask: {
        title: tr("Prepare the Worker code for {0}?", source.name),
        text: tr("Mailto creates new code with a new key to paste in Cloudflare. The old code keeps working until the new one is in use, so no mail gets stuck."),
        action: tr("Prepare"),
        run: async () => {
          const { secret } = await api.admin.renewSource(source.id)
          await reload()
          // After the confirmation dialog has closed itself.
          setTimeout(() => open({ kind: "secret", source, secret }))
        },
      },
    })
  const remove = () =>
    open({
      kind: "confirm",
      ask: {
        title: tr("Delete account {0}?", source.name),
        text: tr("New mail from this account is refused by the server and held in Cloudflare. Domains, addresses and existing mail stay."),
        action: tr("Delete"),
        run: async () => {
          await api.admin.deleteSource(source.id)
          await reload()
          go("tunnels")
        },
      },
    })
  return (
    <li className="rounded-2xl border p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-11 shrink-0 items-center justify-center rounded-xl border">
          <CloudIcon className="size-5.5 text-primary" aria-hidden />
        </span>
        <div className="min-w-40 flex-1">
          <h2 className="font-semibold wrap-anywhere">{source.name}</h2>
          <p className="text-sm text-muted-foreground">
            {tr("Cloudflare account")} · {tr("{0} domain|{0} domains", domains.length)}
          </p>
        </div>
        {fresh && <Button onClick={setup}>{tr("Continue setup")}</Button>}
        <Menu
          label={tr("More for {0}", source.name)}
          items={[
            { label: tr("Edit"), run: () => open({ kind: "account", source }) },
            { label: tr("Setup guide"), run: setup },
            { label: tr("Delete"), danger: true, run: remove },
          ]}
        />
      </div>
      <ul className="mt-2 ml-5.5 border-l">
        {tunnel ? (
          <TunnelRow tunnel={tunnel} count={count} />
        ) : (
          <Row icon={WaypointsIcon} title={tr("Tunnel")} state={{ tone: "todo", text: tr("Not set up") }} />
        )}
        <Row
          icon={CodeIcon}
          title="Worker"
          state={fresh ? { tone: "todo", text: tr("Not deployed yet") } : sourceState(source)}
          action={
            !fresh && (
              <Button variant="outline" size="sm" onClick={code}>
                {tr("Worker code")}
              </Button>
            )
          }
        />
        {domains.map((d) => (
          <DomainRow key={d.name} domain={d} />
        ))}
        <li className="relative pt-3 pl-5 before:absolute before:top-7 before:left-0 before:h-px before:w-4 before:bg-border">
          <Button variant="outline" size="sm" onClick={() => go("connect", `account:${source.id}`)}>
            <PlusIcon /> {tr("Add domain")}
          </Button>
        </li>
      </ul>
    </li>
  )
}

/** Cloudflare accounts, and in each one its tunnel, Worker and domains. `only`: a single account. */
export function SettingsCloudflare({ only }: { only: string | null }) {
  const { status, summary, open, go } = useWorkspace()
  if (!status?.tunnels || !status.sources || !summary) return <Skeleton className="h-64 w-full" />
  const { tunnels, sources } = status
  const shown = sources.filter((s) => !only || s.id === only)
  const used = new Set(sources.map((s) => tunnelOf(s, tunnels, sources)?.id))
  const spare = only ? [] : tunnels.filter((t) => !used.has(t.id))
  const loose = only ? [] : summary.domains.filter((d) => !sources.some((s) => s.id === d.source))
  if (shown.length === 0 && spare.length === 0 && loose.length === 0)
    return (
      <div className="flex flex-col items-center gap-4 rounded-2xl border border-dashed p-8 text-center">
        <CloudIcon className="size-8 text-primary" aria-hidden />
        <div>
          <h2 className="font-semibold">{tr("Start with your Cloudflare account")}</h2>
          <p className="text-sm text-muted-foreground">{tr("Set the account up once. After that, adding a domain takes three steps.")}</p>
        </div>
        <Button onClick={() => go("connect", "new")}>
          <PlusIcon /> {tr("Add Cloudflare account")}
        </Button>
      </div>
    )
  return (
    <>
      {!only && (
        <Button className="w-fit" onClick={() => go("connect", "new")}>
          <PlusIcon /> {tr("Add Cloudflare account")}
        </Button>
      )}
      <ul className="flex flex-col gap-4">
        {shown.map((s) => (
          <AccountCard key={s.id} source={s} domains={summary.domains.filter((d) => d.source === s.id)} tunnel={tunnelOf(s, tunnels, sources)} count={tunnels.length} />
        ))}
      </ul>
      {loose.length > 0 && (
        <Panel title={tr("Domains without an account")} description={tr("Choose the Cloudflare account each one is in.")}>
          <ul className="divide-y rounded-xl border px-2">
            {loose.map((d) => (
              <DomainRow key={d.name} domain={d} />
            ))}
          </ul>
        </Panel>
      )}
      {spare.length > 0 && (
        <Panel
          title={tr("Other tunnels")}
          description={tr("Not used by any account yet")}
          action={
            <Button variant="outline" size="sm" onClick={() => open({ kind: "tunnel" })}>
              <PlusIcon /> {tr("Add tunnel")}
            </Button>
          }
        >
          <ul className="divide-y rounded-xl border px-2">
            {spare.map((t) => (
              <TunnelRow key={t.id} tunnel={t} count={tunnels.length} />
            ))}
          </ul>
        </Panel>
      )}
    </>
  )
}
