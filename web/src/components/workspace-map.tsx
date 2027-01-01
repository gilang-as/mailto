import { PlusIcon, UserPlusIcon } from "lucide-react"
import { Fragment, useState, type ReactNode } from "react"

import { Avatar, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Overview } from "@/lib/api"
import { domainState, sourceState, type Tone } from "@/lib/health"
import { nameOf } from "@/lib/people"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

type Node = { key: string; label: string; sub: string; tone?: Tone; avatar?: boolean; actions: ReactNode }
type Edge = [from: string, to: string]

// Tinggi baris tetap, jadi letak garis bisa dihitung tanpa mengukur halaman.
const ROW = 56
const LINK = 48

/** Semua yang terhubung ke satu titik, ke kiri dan ke kanan. */
function related(start: string, edges: Edge[]) {
  const out = new Set([start])
  for (const [a, b] of [[0, 1], [1, 0]] as const) {
    const queue = [start]
    for (let at = queue.pop(); at; at = queue.pop())
      for (const e of edges)
        if (e[a] === at && !out.has(e[b])) {
          out.add(e[b])
          queue.push(e[b])
        }
  }
  return out
}

/** Akun, domain, alamat, dan orang dalam empat kolom. Menyorot satu titik menunjukkan semua hubungannya. */
export function WorkspaceMap({ data }: { data: Overview }) {
  const { owner, summary, status, open, go } = useWorkspace()
  const [hover, setHover] = useState<string | null>(null)
  const [picked, setPicked] = useState<string | null>(null)

  const edges: Edge[] = []
  const sources = owner ? (status?.sources ?? []) : []
  const info = new Map(summary?.domains.map((d) => [d.name, d]))
  // Urutan mengikuti akunnya supaya garisnya jarang bersilangan.
  const order = (d: string) => {
    const i = sources.findIndex((s) => s.id === info.get(d)?.source)
    return i < 0 ? sources.length : i
  }
  const domains = [...data.domains].sort((a, b) => order(a) - order(b))
  const addresses = domains.flatMap((d) => data.addresses.filter((a) => a.domain === d))
  const logins = [...new Set([...addresses.flatMap((a) => a.users), ...data.users.map((u) => u.login)])]

  const accountNodes = sources.map((s): Node => {
    const state = sourceState(s)
    return {
      key: `s:${s.id}`,
      label: s.name,
      sub: state.tone === "ok" ? tr("Terhubung") : tr("Belum selesai"),
      tone: state.tone,
      actions: (
        <>
          <Button size="sm" variant="outline" onClick={() => open({ kind: "account", source: s })}>
            {tr("Ubah")}
          </Button>
          <Button size="sm" onClick={() => go("connect", `account:${s.id}`)}>
            <PlusIcon /> Domain
          </Button>
        </>
      ),
    }
  })
  const domainNodes = domains.map((d): Node => {
    const found = info.get(d)
    if (found?.source) edges.push([`s:${found.source}`, `d:${d}`])
    const count = addresses.filter((a) => a.domain === d).length
    return {
      key: `d:${d}`,
      label: d,
      sub: tr("{0} alamat", count),
      tone: found && domainState(found).tone,
      actions: (
        <>
          <Button size="sm" variant="outline" onClick={() => open({ kind: "address", domain: d })}>
            <PlusIcon />{tr(" Alamat")}
          </Button>
          <Button size="sm" onClick={() => open({ kind: "person", domain: d })}>
            <UserPlusIcon />{tr(" Orang")}
          </Button>
        </>
      ),
    }
  })
  const addressNodes = addresses.map((a): Node => {
    edges.push([`d:${a.domain}`, `a:${a.address}`], ...a.users.map((u): Edge => [`a:${a.address}`, `u:${u}`]))
    return {
      key: `a:${a.address}`,
      label: a.address.split("@")[0],
      sub: `@${a.domain}`,
      tone: a.users.length === 0 ? "todo" : undefined,
      actions: a.primary ? (
        <span className="text-sm text-muted-foreground">{tr("Email utama, hanya untuk ")}{a.users.map((u) => nameOf(data, u)).join("")}</span>
      ) : (
        <Button size="sm" onClick={() => open({ kind: "address", address: a.address })}>
          {tr("Atur pembaca")}
        </Button>
      ),
    }
  })
  const peopleNodes = logins.map((login): Node => {
    const member = data.users.find((u) => u.login === login)
    return {
      key: `u:${login}`,
      label: member?.name ?? login,
      sub: login,
      avatar: true,
      actions: member && (
        <Button size="sm" onClick={() => open({ kind: "person", member })}>
          {tr("Ubah")}
        </Button>
      ),
    }
  })

  const columns = [
    ...(owner ? [{ title: tr("Akun Cloudflare"), nodes: accountNodes }] : []),
    { title: tr("Domain##banyak"), nodes: domainNodes },
    { title: tr("Alamat##banyak"), nodes: addressNodes },
    { title: tr("Orang"), nodes: peopleNodes },
  ]
  const active = hover ?? picked
  const lit = active ? related(active, edges) : null
  const selected = columns.flatMap((c) => c.nodes).find((n) => n.key === picked)
  const height = Math.max(1, ...columns.map((c) => c.nodes.length)) * ROW

  return (
    <div className="flex flex-col gap-3">
      <div className="flex min-h-11 flex-wrap items-center gap-2 rounded-xl border bg-muted/40 px-3 py-1.5" role="status">
        {selected ? (
          <>
            <span className="min-w-0 flex-1 truncate text-sm font-medium">{selected.label}</span>
            {selected.actions}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{tr("Belum ada yang dipilih. Tombol untuk mengubahnya muncul di sini.")}</p>
        )}
      </div>
      <div className="overflow-x-auto rounded-xl border p-3">
        <div
          className="grid min-w-3xl"
          style={{ gridTemplateColumns: columns.map(() => "minmax(0,1fr)").join(` ${LINK}px `) }}
          onMouseLeave={() => setHover(null)}
        >
          {columns.map((c, i) => {
            const next = columns[i + 1]
            return (
              <Fragment key={c.title}>
                <div>
                  <h2 className="h-8 text-sm font-medium text-muted-foreground">{c.title}</h2>
                  <ul>
                    {c.nodes.map((n) => (
                      <li key={n.key} className="flex items-center" style={{ height: ROW }}>
                        <button
                          type="button"
                          aria-pressed={picked === n.key}
                          onMouseEnter={() => setHover(n.key)}
                          onFocus={() => setHover(n.key)}
                          onBlur={() => setHover(null)}
                          onClick={() => setPicked(picked === n.key ? null : n.key)}
                          className={cn(
                            "flex h-12 w-full min-w-0 items-center gap-2 rounded-lg border bg-background px-2.5 text-left text-sm transition-[opacity,border-color] outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
                            lit && (lit.has(n.key) ? "border-primary" : "opacity-40"),
                            picked === n.key && "bg-accent"
                          )}
                        >
                          {n.avatar && <Avatar name={n.label} className="size-7 text-xs" />}
                          {n.tone && <StatusIcon tone={n.tone} />}
                          <span className="min-w-0">
                            <span className="block truncate font-medium" title={n.label}>
                              {n.label}
                            </span>
                            <span className="block truncate text-xs text-muted-foreground" title={n.sub}>
                              {n.sub}
                            </span>
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                  {c.nodes.length === 0 && <p className="text-sm text-muted-foreground">{tr("Belum ada")}</p>}
                </div>
                {next && (
                  <svg className="mt-8" width={LINK} height={height} aria-hidden>
                    {edges.map(([from, to]) => {
                      const a = c.nodes.findIndex((n) => n.key === from)
                      const b = next.nodes.findIndex((n) => n.key === to)
                      if (a < 0 || b < 0) return null
                      const [y1, y2] = [(a + 0.5) * ROW, (b + 0.5) * ROW]
                      const on = lit?.has(from) && lit.has(to)
                      return (
                        <path
                          key={`${from} ${to}`}
                          d={`M0 ${y1}C${LINK / 2} ${y1} ${LINK / 2} ${y2} ${LINK} ${y2}`}
                          fill="none"
                          strokeWidth={on ? 2 : 1.5}
                          className={cn("transition-opacity", on ? "stroke-primary" : "stroke-muted-foreground/50", lit && !on && "opacity-30")}
                        />
                      )
                    })}
                  </svg>
                )}
              </Fragment>
            )
          })}
        </div>
      </div>
    </div>
  )
}
