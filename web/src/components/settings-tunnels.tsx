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
        <h3 className="text-sm font-medium">{tr("Catatan dari cloudflared")}</h3>
        <div className="flex gap-2">
          <Button variant="outline" onClick={() => void reload()}>
            <RefreshCwIcon /> {tr("Muat ulang")}
          </Button>
          {value && value.lines.length > 0 && <CopyButton text={value.lines.join("\n")} />}
        </div>
      </div>
      <FormError>{error}</FormError>
      <pre tabIndex={0} className="max-h-72 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs leading-relaxed whitespace-pre-wrap wrap-anywhere">
        {value ? value.lines.join("\n") || tr("Belum ada catatan. Jalurnya sedang dihentikan atau baru dijalankan.") : tr("Memuat...")}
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
    [tr("Alamat jalur"), t.hostname || tr("Belum diisi")],
    [tr("Sambungan"), places.length > 0 ? tr("{0} aktif", places.length) : tr("Tidak ada")],
    [tr("Lokasi Cloudflare"), [...new Set(places.filter(Boolean))].join(", ") || "-"],
    [tr("Putus sendiri"), tr("{0} kali", t.status?.restarts ?? 0)],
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
      <p className="text-sm text-muted-foreground">{users.length > 0 ? tr("Dipakai akun {0}", users.map((s) => s.name).join(", ")) : tr("Belum dipakai akun mana pun")}</p>
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button disabled={restart.busy || !t.readable} onClick={() => void restart.submit()}>
          <RefreshCwIcon /> {t.enabled ? tr("Sambungkan ulang") : tr("Jalankan")}
        </Button>
        <Button variant="outline" onClick={() => open({ kind: "tunnel", tunnel: t })}>
          <PencilIcon /> {tr("Ubah")}
        </Button>
        {t.enabled && (
          <Button
            variant="outline"
            onClick={() =>
              open({
                kind: "confirm",
                ask: {
                  title: tr("Hentikan jalur {0}?", t.name),
                  text: tr("Email baru menunggu di Cloudflare dan masuk sendiri setelah jalurnya dijalankan lagi."),
                  action: tr("Hentikan"),
                  run: async () => {
                    await api.admin.stopTunnel(t.id)
                    await reload()
                  },
                },
              })
            }
          >
            <SquareIcon /> {tr("Hentikan")}
          </Button>
        )}
        <Button variant="outline" aria-expanded={log !== null} onClick={() => setLog(log ? null : () => () => api.admin.tunnelLog(t.id))}>
          <ScrollTextIcon /> {tr("Catatan")}
        </Button>
        <Button variant="outline" className="text-destructive" onClick={() => open({ kind: "confirm", ask: deleteTunnel(t, tunnels.length, reload) })}>
          <Trash2Icon /> {tr("Hapus")}
        </Button>
      </div>
      <FormError>{restart.error}</FormError>
      {t.hostname && <TestTunnel tunnel={t} />}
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
          <p className="text-sm text-muted-foreground">{tunnel ? tr("Lewat jalur {0}", tunnel.name) : tr("Belum punya jalur")}</p>
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        {domains.map((d) => (
          <Button key={d} variant="secondary" size="sm" onClick={() => go("workspace", d)}>
            {d}
          </Button>
        ))}
        <Button variant="ghost" size="sm" onClick={() => go("connect", `account:${source.id}`)}>
          <PlusIcon /> {domains.length === 0 && neverSeen(source) ? tr("Hubungkan domain pertama di akun ini") : tr("Domain di akun ini")}
        </Button>
      </div>
      <div className="flex flex-wrap gap-2 border-t pt-4">
        <Button variant="outline" onClick={() => open({ kind: "account", source })}>
          <PencilIcon /> {tr("Ubah")}
        </Button>
        <Button
          variant="outline"
          onClick={() =>
            open({
              kind: "confirm",
              ask: {
                title: tr("Siapkan kode Worker untuk {0}?", source.name),
                text: tr("Mailto membuat kode baru dengan kunci baru untuk ditempel di Cloudflare. Yang lama tetap bekerja sampai yang baru dipakai, jadi tidak ada email yang tertahan."),
                action: tr("Siapkan"),
                run: async () => {
                  const { secret } = await api.admin.renewSource(source.id)
                  await reload()
                  // Setelah dialog konfirmasi menutup dirinya.
                  setTimeout(() => open({ kind: "secret", source, secret }))
                },
              },
            })
          }
        >
          <CodeIcon /> {tr("Kode Worker")}
        </Button>
        <Button
          variant="outline"
          className="text-destructive"
          onClick={() =>
            open({
              kind: "confirm",
              ask: {
                title: tr("Hapus akun {0}?", source.name),
                text: tr("Email baru dari akun ini ditolak server dan tertahan di Cloudflare. Domain, alamat, dan email yang sudah masuk tetap ada."),
                action: tr("Hapus"),
                run: async () => {
                  await api.admin.deleteSource(source.id)
                  await reload()
                },
              },
            })
          }
        >
          <Trash2Icon /> {tr("Hapus")}
        </Button>
      </div>
    </li>
  )
}

/** Semua tunnel dan akun Cloudflare yang memakainya. */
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
          {tr("{0} dari {1} jalur tersambung.", tunnels.filter((t) => t.status?.state === "connected").length, tunnels.length)}{" "}
          {last > 0 && tr("Cloudflare terakhir menghubungi {0}.", ago(last))}
        </p>
        <Button onClick={() => open({ kind: "tunnel" })}>
          <PlusIcon /> {tr("Tambah jalur")}
        </Button>
      </div>
      {tunnels.length === 0 ? (
        <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
          <WaypointsIcon className="size-8 text-primary" aria-hidden />
          <div>
            <h2 className="font-semibold">{tr("Belum ada jalur masuk")}</h2>
            <p className="text-sm text-muted-foreground">{tr("Jalur membawa email dari Cloudflare ke server ini. Satu cukup untuk semua akun dan domain.")}</p>
          </div>
          <Button onClick={() => go("connect")}>{tr("Ikuti panduannya")}</Button>
        </div>
      ) : (
        <ul className="flex flex-col gap-4">
          {tunnels.map((t) => (
            <TunnelCard key={t.id} tunnel={t} tunnels={tunnels} sources={sources} />
          ))}
        </ul>
      )}
      <Panel
        title={tr("Akun Cloudflare")}
        description={tr("Akun yang mengirim email ke server ini lewat jalur di atas.")}
        action={
          <Button variant="outline" onClick={() => go("connect")}>
            <PlusIcon /> {tr("Akun")}
          </Button>
        }
      >
        {sources.length === 0 && <p className="text-sm text-muted-foreground">{tr("Belum ada akun. Akun dibuat saat kamu menghubungkan domain.")}</p>}
        <ul className="grid gap-4 @3xl:grid-cols-2">
          {sources.map((s) => (
            <AccountCard key={s.id} source={s} domains={inside(s.id)} tunnel={tunnelOf(s, tunnels)} />
          ))}
        </ul>
      </Panel>
    </>
  )
}
