import { CodeIcon, CloudIcon, PencilIcon, PlusIcon, RefreshCwIcon, ScrollTextIcon, SquareIcon, Trash2Icon, WaypointsIcon } from "lucide-react"
import { useState } from "react"

import { deleteTunnel, TestTunnel } from "@/components/connection-forms"
import { CopyButton } from "@/components/copy-button"
import { FormError } from "@/components/field"
import { Panel, StatusIcon, Technical } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useLive } from "@/hooks/use-live"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Source, type Tunnel } from "@/lib/api"
import { ago } from "@/lib/format"
import { neverSeen, sourceState, tunnelOf, tunnelState } from "@/lib/health"
import { tr } from "@/lib/i18n"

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

function TunnelCard({ tunnel: t, sources, tunnels }: { tunnel: Tunnel; sources: Source[]; tunnels: Tunnel[] }) {
  const { open, reload } = useWorkspace()
  const [log, setLog] = useState<(() => Promise<{ lines: string[] }>) | null>(null)
  const state = tunnelState(t)
  const users = sources.filter((s) => tunnelOf(s, tunnels)?.id === t.id)
  const restart = useSubmit(async () => {
    await api.admin.restartTunnel(t.id)
    await reload()
  })
  const places = t.status?.locations ?? []
  const facts = [
    [tr("Tunnel address"), t.hostname || tr("Private##route")],
    [tr("Connections"), places.length > 0 ? tr("{0} active", places.length) : tr("None")],
    [tr("Cloudflare locations"), [...new Set(places.filter(Boolean))].join(", ") || "-"],
    [tr("Dropped"), tr("{0} time|{0} times", t.status?.restarts ?? 0)],
  ]
  return (
    <li className="flex flex-col gap-4 rounded-2xl border p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border">
          <WaypointsIcon className="size-5 text-primary" aria-hidden />
          <StatusIcon tone={state.tone} className="absolute -right-1.5 -bottom-1.5 ring-2 ring-background" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold wrap-anywhere">{t.name}</h2>
          <p role="status" className="text-sm text-muted-foreground">
            {state.text}
          </p>
          {t.status?.last_error && <Technical text={t.status.last_error} />}
        </div>
      </div>
      <dl className="grid grid-cols-2 gap-4 text-sm @3xl:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-xs text-muted-foreground">{label}</dt>
            <dd className="font-medium wrap-anywhere">{value}</dd>
          </div>
        ))}
      </dl>
      <p className="text-sm text-muted-foreground">{users.length > 0 ? tr("Used by {0}", users.map((s) => s.name).join(", ")) : tr("Not used by any account yet")}</p>
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button disabled={restart.busy || !t.readable} onClick={() => void restart.submit()}>
          <RefreshCwIcon /> {t.enabled ? tr("Reconnect") : tr("Start##run")}
        </Button>
        <Button variant="outline" onClick={() => open({ kind: "tunnel", tunnel: t })}>
          <PencilIcon /> {tr("Edit")}
        </Button>
        {t.enabled && (
          <Button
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
        <Button variant="outline" aria-expanded={log !== null} onClick={() => setLog(log ? null : () => () => api.admin.tunnelLog(t.id))}>
          <ScrollTextIcon /> {tr("Log")}
        </Button>
        <Button variant="outline" className="text-destructive" onClick={() => open({ kind: "confirm", ask: deleteTunnel(t, tunnels.length, reload) })}>
          <Trash2Icon /> {tr("Delete")}
        </Button>
      </div>
      <FormError>{restart.error}</FormError>
      {t.hostname ? (
        <TestTunnel tunnel={t} />
      ) : (
        <p className="text-sm text-muted-foreground">{tr("No public address is set. Mail comes in through a VPC Service, from a Worker in the same Cloudflare account.")}</p>
      )}
      {log && <Log load={log} />}
    </li>
  )
}

function AccountCard({ source, domains, tunnel }: { source: Source; domains: string[]; tunnel?: Tunnel }) {
  const { open, reload, go } = useWorkspace()
  const state = sourceState(source)
  return (
    <li className="flex flex-col gap-4 rounded-2xl border p-4 sm:p-5">
      <div className="flex items-start gap-3">
        <span className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border">
          <CloudIcon className="size-5 text-primary" aria-hidden />
          <StatusIcon tone={state.tone} className="absolute -right-1.5 -bottom-1.5 ring-2 ring-background" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="font-semibold wrap-anywhere">{source.name}</h3>
          <p className="text-sm text-muted-foreground">{state.text}</p>
          <p className="text-sm text-muted-foreground">{tunnel ? tr("Through tunnel {0}", tunnel.name) : tr("No tunnel yet##none")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {domains.map((d) => (
          <Button key={d} variant="secondary" size="sm" onClick={() => go("workspace", d)}>
            {d}
          </Button>
        ))}
        <Button variant="ghost" size="sm" onClick={() => go("connect", `account:${source.id}`)}>
          <PlusIcon /> {domains.length === 0 && neverSeen(source) ? tr("Connect the first domain in this account") : tr("Domain in this account")}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button variant="outline" onClick={() => open({ kind: "account", source })}>
          <PencilIcon /> {tr("Edit")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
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
          }
        >
          <CodeIcon /> {tr("Worker code")}
        </Button>
        <Button
          variant="outline"
          className="text-destructive"
          onClick={() =>
            open({
              kind: "confirm",
              ask: {
                title: tr("Delete account {0}?", source.name),
                text: tr("New mail from this account is refused by the server and held in Cloudflare. Domains, addresses and existing mail stay."),
                action: tr("Delete"),
                run: async () => {
                  await api.admin.deleteSource(source.id)
                  await reload()
                },
              },
            })
          }
        >
          <Trash2Icon /> {tr("Delete")}
        </Button>
      </div>
    </li>
  )
}

/** All tunnels and the Cloudflare accounts that use them. */
export function SettingsTunnels() {
  const { status, summary, open, go } = useWorkspace()
  if (!status?.tunnels || !status.sources) return <Skeleton className="h-64 w-full" />
  const { tunnels, sources } = status
  const inside = (id: string) => summary?.domains.filter((d) => d.source === id).map((d) => d.name) ?? []
  const last = Math.max(0, ...sources.map((s) => s.last_seen ?? 0))
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="flex-1 basis-60 text-sm text-muted-foreground">
          {tr("{0} of {1} tunnels connected.", tunnels.filter((t) => t.status?.state === "connected").length, tunnels.length)}{" "}
          {last > 0 && tr("Cloudflare last made contact {0}.", ago(last))}
        </p>
        <Button onClick={() => open({ kind: "tunnel" })}>
          <PlusIcon /> {tr("Add tunnel")}
        </Button>
      </div>
      {tunnels.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
          <WaypointsIcon className="size-8 text-primary" aria-hidden />
          <div>
            <h2 className="font-semibold">{tr("No tunnel yet")}</h2>
            <p className="text-sm text-muted-foreground">{tr("A tunnel carries mail from Cloudflare to this server. One is enough for all domains in a Cloudflare account.")}</p>
          </div>
          <Button onClick={() => go("connect")}>{tr("Follow the guide")}</Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {tunnels.map((t) => (
            <TunnelCard key={t.id} tunnel={t} tunnels={tunnels} sources={sources} />
          ))}
        </ul>
      )}
      <Panel
        title={tr("Cloudflare accounts")}
        description={tr("Accounts that send mail to this server through the tunnels above.")}
        action={
          <Button variant="outline" onClick={() => go("connect")}>
            <PlusIcon /> {tr("Account")}
          </Button>
        }
      >
        {sources.length === 0 && <p className="text-sm text-muted-foreground">{tr("No accounts yet. One is created when you connect a domain.")}</p>}
        <ul className="grid gap-4 @3xl:grid-cols-2">
          {sources.map((s) => (
            <AccountCard key={s.id} source={s} domains={inside(s.id)} tunnel={tunnelOf(s, tunnels)} />
          ))}
        </ul>
      </Panel>
    </>
  )
}
