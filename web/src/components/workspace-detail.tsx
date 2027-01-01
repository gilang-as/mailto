import { ArrowDownIcon, ArrowUpIcon, AtSignIcon, CloudIcon, HardDriveIcon, InboxIcon, PencilIcon, PlusIcon, Trash2Icon, UserPlusIcon, WaypointsIcon, type LucideIcon } from "lucide-react"
import { useCallback, useState } from "react"

import { deleteAddress } from "@/components/address-form"
import { Bars, Columns } from "@/components/charts"
import { FormError } from "@/components/field"
import { Menu, Panel, StatusIcon, type MenuEntry } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useLive } from "@/hooks/use-live"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type DomainStats, type Overview } from "@/lib/api"
import { ago, duration, fileSize } from "@/lib/format"
import { domainHealth, sourceState, tunnelOf, tunnelState, type Tone } from "@/lib/health"
import { fromServer, LOCALE, tr } from "@/lib/i18n"
import { nameOf } from "@/lib/people"
import { cn } from "@/lib/utils"

const RANGES = [7, 30, 90] as const
const number = (n: number) => n.toLocaleString(LOCALE)
const day = new Intl.DateTimeFormat(LOCALE, { day: "numeric", month: "short" })
const dayLabel = (iso: string) => day.format(new Date(`${iso}T00:00`))
const percent = (part: number, all: number) => (all > 0 ? `${Math.round((part / all) * 100)}%` : "0%")

/** Perubahan dari masa sebelumnya. Naik belum tentu baik, jadi tidak diberi warna. */
function Change({ now, before }: { now: number; before: number }) {
  if (before === 0) return <span>{now === 0 ? tr("Sama seperti sebelumnya") : tr("Sebelumnya belum ada")}</span>
  const diff = Math.round(((now - before) / before) * 100)
  if (diff === 0) return <span>{tr("Sama seperti sebelumnya")}</span>
  const Icon = diff > 0 ? ArrowUpIcon : ArrowDownIcon
  return (
    <span className="flex items-center gap-1">
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {diff > 0 ? tr("Naik {0}%", diff) : tr("Turun {0}%", -diff)}
    </span>
  )
}

function Tiles({ s }: { s: DomainStats }) {
  const { total: t, previous: p } = s
  const tiles = [
    { label: tr("Email masuk"), value: number(t.mails), note: <Change now={t.mails} before={p.mails} /> },
    { label: "Spam", value: percent(t.spam, t.mails), note: tr("{0} email, sebelumnya {1}", number(t.spam), number(p.spam)) },
    { label: tr("Ditolak"), value: number(t.rejected), note: tr("Ke alamat yang tidak terdaftar") },
    {
      label: tr("Waktu sampai"),
      value: t.delay === null ? "-" : duration(t.delay),
      note: t.delay === null ? tr("Dicatat mulai email berikutnya") : t.late > 0 ? tr("{0} sempat tertahan, paling lama {1}", number(t.late), duration(t.slowest ?? 0)) : tr("Rata-rata, tidak ada yang tertahan"),
    },
  ]
  return (
    <dl className="grid grid-cols-2 gap-3 @3xl:grid-cols-4">
      {tiles.map((x) => (
        <div key={x.label} className="flex flex-col gap-1 rounded-xl border p-4">
          <dt className="text-sm text-muted-foreground">{x.label}</dt>
          <dd className="text-2xl font-semibold tabular-nums">{x.value}</dd>
          <dd className="text-xs text-muted-foreground">{x.note}</dd>
        </div>
      ))}
    </dl>
  )
}

/** Jalan email domain ini: akun, jalur, server, penyimpanan. */
function Path({ source: id }: { source: string | null }) {
  const { status, summary, go } = useWorkspace()
  if (!status?.tunnels || !status.sources) return null
  const source = status.sources.find((s) => s.id === id)
  const tunnel = source && tunnelOf(source, status.tunnels)
  const account = source && sourceState(source)
  const line = tunnel && tunnelState(tunnel)
  const places = tunnel?.status?.locations.length ?? 0
  const stops: { icon: LucideIcon; title: string; tone: Tone; text: string }[] = [
    { icon: CloudIcon, title: source?.name ?? tr("Akun Cloudflare"), tone: account?.tone ?? "todo", text: account?.text ?? tr("Belum masuk akun mana pun") },
    {
      icon: WaypointsIcon,
      title: tunnel ? tr("Jalur {0}", tunnel.name) : tr("Jalur masuk"),
      tone: line?.tone ?? "off",
      text: line ? (places > 0 ? `${line.text} · ${tr("{0} sambungan", places)}` : line.text) : tr("Belum dipasang"),
    },
    { icon: InboxIcon, title: tr("Server Mailto"), tone: "ok", text: summary ? tr("Menyala sejak {0}", ago(summary.server.started)) : tr("Menyala") },
    { icon: HardDriveIcon, title: tr("Penyimpanan"), tone: status.storage ? "ok" : "bad", text: status.storage ? tr("Siap") : tr("Tidak menyala") },
  ]
  return (
    <Panel
      boxed
      title={tr("Jalan email saat ini")}
      action={
        <Button variant="outline" size="sm" onClick={() => go("tunnels")}>
          {tr("Atur jalur")}
        </Button>
      }
    >
      <ol className="grid gap-4 @md:grid-cols-2 @4xl:grid-cols-4">
        {stops.map(({ icon: Icon, ...s }) => (
          <li key={s.title} className="flex gap-3 text-sm">
            <span className="relative flex size-10 shrink-0 items-center justify-center rounded-xl border">
              <Icon className="size-5 text-primary" aria-hidden />
              <StatusIcon tone={s.tone} className="absolute -right-1.5 -bottom-1.5 size-4 ring-2 ring-background" />
            </span>
            <div className="min-w-0">
              <h3 className="font-medium wrap-anywhere">{s.title}</h3>
              <p className="text-xs text-muted-foreground">{s.text}</p>
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  )
}

function Storage({ s, days }: { s: DomainStats; days: number }) {
  const { storage } = s
  const added = s.days.reduce((n, d) => n + d.bytes, 0)
  const running = s.days.map((_, i) => storage.bytes - s.days.slice(i + 1).reduce((n, d) => n + d.bytes, 0))
  const perDay = added / days
  const top = s.addresses.filter((a) => a.bytes > 0).sort((a, b) => b.bytes - a.bytes)
  const rest = top.slice(6).reduce((n, a) => n + a.bytes, 0)
  const facts = [
    [tr("Terpakai"), fileSize(storage.bytes), storage.all_bytes ? tr("{0} dari semua domain", percent(storage.bytes, storage.all_bytes)) : tr("{0} email", number(storage.mails))],
    [tr("Bertambah"), fileSize(added), tr("Sekitar {0} per bulan", fileSize(Math.round(perDay * 30)))],
    [tr("Email berlampiran"), fileSize(storage.file_bytes), tr("{0} dari yang terpakai", percent(storage.file_bytes, storage.bytes))],
    [tr("Spam tersimpan"), fileSize(storage.spam_bytes), tr("Email terbesar {0}", fileSize(storage.largest))],
  ]
  return (
    <Panel boxed title={tr("Penyimpanan")} description={tr("Ruang yang dipakai email domain ini sejak awal.")}>
      <dl className="grid grid-cols-2 gap-4 @3xl:grid-cols-4">
        {facts.map(([label, value, note]) => (
          <div key={label}>
            <dt className="text-sm text-muted-foreground">{label}</dt>
            <dd className="text-xl font-semibold tabular-nums">{value}</dd>
            <dd className="text-xs text-muted-foreground">{note}</dd>
          </div>
        ))}
      </dl>
      <div className="grid gap-6 border-t pt-4 @3xl:grid-cols-2">
        <Columns
          title={tr("Total terpakai per hari")}
          names={[tr("Terpakai")]}
          data={s.days.map((d, i) => ({ label: dayLabel(d.day), values: [running[i]] }))}
          format={fileSize}
          height="h-32"
          unit={tr("Hari")}
          empty={tr("Belum ada email tersimpan.")}
        />
        <div className="flex flex-col gap-3">
          <h3 className="text-sm font-medium">{tr("Pemakaian per alamat")}</h3>
          {top.length === 0 ? (
            <p className="text-sm text-muted-foreground">{tr("Belum ada email tersimpan.")}</p>
          ) : (
            <Bars
              format={fileSize}
              items={[
                ...top.slice(0, 6).map((a) => ({ name: a.address, value: a.bytes, note: tr("{0} email", number(a.stored)) })),
                ...(rest > 0 ? [{ name: tr("{0} alamat lain", top.length - 6), value: rest }] : []),
              ]}
            />
          )}
        </div>
      </div>
    </Panel>
  )
}

function Addresses({ data, domain, stats }: { data: Overview; domain: string; stats: DomainStats }) {
  const { open, reload } = useWorkspace()
  const found = new Map(stats.addresses.map((a) => [a.address, a]))
  const list = data.addresses.filter((a) => a.domain === domain)
  return (
    <Panel
      title={tr("Alamat dan pembacanya")}
      description={tr("Hanya alamat di daftar ini yang menerima email.")}
      action={
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="outline" onClick={() => open({ kind: "address", domain })}>
            <PlusIcon /> {tr("Grup")}
          </Button>
          <Button variant="outline" onClick={() => open({ kind: "person", domain })}>
            <UserPlusIcon /> {tr("Orang##satu")}
          </Button>
        </div>
      }
    >
      {list.length === 0 && <p className="rounded-xl border border-dashed p-6 text-center text-sm text-muted-foreground">{tr("Belum ada alamat. Email ke domain ini ditolak sampai ada alamatnya.")}</p>}
      <ul className="divide-y rounded-xl border empty:hidden">
        {list.map((a) => {
          const n = found.get(a.address)
          const owner = a.primary ? data.users.find((u) => u.login === a.address) : undefined
          const readers = a.users.map((u) => nameOf(data, u))
          return (
            <li key={a.address} className="flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
              {readers.length === 0 ? <StatusIcon tone="todo" /> : <AtSignIcon className="size-5 shrink-0 text-muted-foreground" aria-hidden />}
              <div className="min-w-0 flex-1 basis-48">
                <p className="font-medium wrap-anywhere">{a.address}</p>
                <p className="text-xs text-muted-foreground">
                  {a.primary
                    ? tr("Email utama {0}", readers[0] ?? "")
                    : [a.name, readers.length > 0 ? tr("Dibaca {0}", readers.join(", ")) : tr("Belum ada yang bisa membacanya.")].filter(Boolean).join(" · ")}
                </p>
              </div>
              <p className="text-xs text-muted-foreground tabular-nums @2xl:w-56 @2xl:text-right">
                {n && n.mails > 0 ? tr("{0} email, {1} spam", number(n.mails), number(n.spam)) : tr("Tidak ada email")}
                <br />
                {n?.last_mail ? tr("Terakhir {0}", ago(n.last_mail)) : tr("Belum pernah menerima email")}
              </p>
              <div className="flex">
                <Button
                  variant="ghost"
                  size="icon"
                  disabled={a.primary && !owner}
                  aria-label={tr("Ubah {0}", a.address)}
                  title={tr("Ubah")}
                  onClick={() => (a.primary ? owner && open({ kind: "person", member: owner }) : open({ kind: "address", address: a.address }))}
                >
                  <PencilIcon />
                </Button>
                <Button
                  variant="ghost"
                  size="icon"
                  className="text-destructive"
                  disabled={a.primary}
                  aria-label={tr("Hapus {0}", a.address)}
                  title={a.primary ? tr("Email utama ikut terhapus bersama orangnya") : tr("Hapus")}
                  onClick={() => open({ kind: "confirm", ask: deleteAddress(a.address, reload) })}
                >
                  <Trash2Icon />
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

const VERIFIED: Record<string, { label: string; tone: Tone }> = {
  pass: { label: tr("Pengirimnya terbukti asli"), tone: "ok" },
  fail: { label: tr("Alamat pengirim kemungkinan palsu"), tone: "bad" },
  unknown: { label: tr("Tidak bisa diperiksa"), tone: "off" },
}

export function WorkspaceDetail({ data, domain }: { data: Overview; domain: string }) {
  const { owner, status, summary, open, reload: reloadAll, go } = useWorkspace()
  const [days, setDays] = useState<(typeof RANGES)[number]>(30)
  const { value: s, fresh, error } = useLive(useCallback(() => api.admin.workspace(domain, days), [domain, days]))
  const info = summary?.domains.find((d) => d.name === domain)
  if (error && !s) return <FormError>{error}</FormError>
  if (!s) return <Skeleton className="h-96 w-full" />

  const state = domainHealth({ source: info?.source ?? null, last_mail: s.last_mail }, status)
  const empty = data.addresses.every((a) => a.domain !== domain)
  const menu: MenuEntry[] = [
    { label: tr("Panduan menghubungkan"), run: () => go("connect", domain) },
    ...(status?.sources ?? [])
      .filter((x) => x.id !== info?.source)
      .map((x) => ({
        label: tr("Pindahkan ke {0}", x.name),
        run: () =>
          open({
            kind: "confirm",
            ask: {
              title: tr("Pindahkan {0} ke {1}?", domain, x.name),
              text: tr("Ini hanya mengubah susunan di Mailto. Domainnya sendiri dipindah lewat Cloudflare."),
              action: tr("Pindahkan"),
              run: async () => {
                await api.admin.moveDomain(domain, x.id)
                await reloadAll()
              },
            },
          }),
      })),
    {
      label: tr("Hapus domain"),
      danger: true,
      run: () =>
        open({
          kind: "confirm",
          ask: {
            title: tr("Hapus domain {0}?", domain),
            text: empty ? tr("Email baru ke domain ini ditolak. Pengaturan di Cloudflare tidak ikut berubah.") : tr("Hapus dulu semua alamat di domain ini, baru domainnya bisa dihapus."),
            action: tr("Hapus"),
            run: async () => {
              await api.admin.deleteDomain(domain)
              go("workspace")
              await reloadAll()
            },
          },
        }),
    },
  ]
  const busiest = s.hours.indexOf(Math.max(...s.hours))
  const hour = (h: number) => `${String(h).padStart(2, "0")}:00`
  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <p role="status" className="flex flex-1 basis-60 items-center gap-2 text-sm">
          <StatusIcon tone={state.tone} /> {state.text}
        </p>
        <div className="flex rounded-lg border p-0.5" role="group" aria-label={tr("Rentang waktu")}>
          {RANGES.map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={days === r}
              onClick={() => setDays(r)}
              className="rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:bg-accent aria-pressed:font-medium"
            >
              {tr("{0} hari", r)}
            </button>
          ))}
        </div>
        {owner && <Menu label={tr("Menu domain {0}", domain)} items={menu} />}
      </div>
      <FormError>{error}</FormError>

      <div className={cn("flex flex-col gap-6 transition-opacity", !fresh && "opacity-60")} aria-busy={!fresh}>
        <Tiles s={s} />
        {owner && <Path source={info?.source ?? null} />}

        <section className="rounded-xl border p-4 sm:p-5">
          <Columns
            title={tr("Email masuk per hari")}
            names={[tr("Bukan spam"), "Spam"]}
            data={s.days.map((d) => ({ label: dayLabel(d.day), values: [d.mails - d.spam, d.spam] }))}
            format={number}
            unit={tr("Hari")}
            empty={tr("Belum ada email di rentang ini.")}
          />
        </section>

        <div className="grid gap-6 @3xl:grid-cols-2">
          <section className="rounded-xl border p-4 sm:p-5">
            <Columns
              title={tr("Jam ramai")}
              names={["Email"]}
              data={s.hours.map((n, h) => ({ label: hour(h), values: [n] }))}
              format={number}
              height="h-32"
              unit={tr("Jam")}
              empty={tr("Belum ada email di rentang ini.")}
            >
              {s.total.mails > 0 && <p className="text-sm text-muted-foreground">{tr("Paling ramai sekitar jam {0}.", hour(busiest))}</p>}
            </Columns>
          </section>
          <Panel boxed title={tr("Keamanan")} description={tr("Dari {0} email di rentang ini.", number(s.total.mails))}>
            <ul className="flex flex-col gap-2 text-sm">
              {Object.entries(VERIFIED).map(([id, v]) => {
                const n = s.verified.find((x) => x.name === id)?.count ?? 0
                return (
                  <li key={id} className="flex items-center gap-2">
                    <StatusIcon tone={n > 0 ? v.tone : "off"} className="size-4" />
                    <span className="flex-1">{v.label}</span>
                    <span className="font-medium tabular-nums">{number(n)}</span>
                  </li>
                )
              })}
            </ul>
            <div className="flex flex-col gap-3 border-t pt-4">
              <h3 className="text-sm font-medium">{tr("Kenapa masuk Spam")}</h3>
              {s.reasons.length === 0 ? (
                <p className="text-sm text-muted-foreground">{s.total.spam > 0 ? tr("Semuanya ditandai spam dengan tangan.") : tr("Tidak ada spam di rentang ini.")}</p>
              ) : (
                <Bars format={number} items={s.reasons.slice(0, 5).map((r) => ({ name: fromServer(r.name), value: r.count }))} />
              )}
            </div>
          </Panel>
        </div>

        <Storage s={s} days={days} />
        <Addresses data={data} domain={domain} stats={s} />
      </div>
    </>
  )
}
