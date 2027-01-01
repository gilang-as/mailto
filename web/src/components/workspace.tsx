import { AtSignIcon, ChevronRightIcon, CloudIcon, InboxIcon, ListTreeIcon, NetworkIcon, PlusIcon, UnplugIcon, UserPlusIcon, WaypointsIcon } from "lucide-react"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { FormError } from "@/components/field"
import { Avatar, Collapse, Menu, StatusIcon, type MenuEntry } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { WorkspaceMap } from "@/components/workspace-map"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type DomainInfo, type Overview, type Source } from "@/lib/api"
import { domainState, neverSeen, sourceState, tunnelOf, tunnelState } from "@/lib/health"
import { nameOf } from "@/lib/people"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

function AddressRow({ data, item }: { data: Overview; item: Overview["addresses"][number] }) {
  const { open, reload } = useWorkspace()
  const [local] = item.address.split("@")
  const owner = item.primary ? data.users.find((u) => u.login === item.address) : undefined
  const edit = () => (item.primary ? owner && open({ kind: "person", member: owner }) : open({ kind: "address", address: item.address }))
  const names = item.users.map((login) => nameOf(data, login))
  const menu: MenuEntry[] = [
    { label: tr("Atur pembaca"), run: edit },
    {
      label: tr("Hapus alamat"),
      danger: true,
      run: () =>
        open({
          kind: "confirm",
          ask: {
            title: tr("Hapus {0}?", item.address),
            text: tr("Email baru ke alamat ini ditolak. Email lama tidak terlihat lagi sampai alamatnya kamu buat ulang."),
            action: tr("Hapus"),
            run: async () => {
              await api.admin.deleteAddress(item.address)
              await reload()
            },
          },
        }),
    },
  ]
  return (
    <li className="flex min-h-11 items-center gap-1 rounded-lg pr-1 hover:bg-muted">
      <button
        type="button"
        disabled={item.primary && !owner}
        className="flex min-w-0 flex-1 items-center gap-3 rounded-lg py-1.5 pr-3 pl-9 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        onClick={edit}
      >
        {names.length === 0 ? <StatusIcon tone="todo" /> : <AtSignIcon className="mx-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />}
        <span className="min-w-0 flex-1">
          <span className="block truncate" title={item.address}>
            <span className="font-medium">{local}</span>
            <span className="text-muted-foreground">@{item.domain}</span>
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {item.primary ? tr("Email utama {0}", names[0] ?? "") : names.length > 0 ? tr("Dibaca {0}", names.join(", ")) : tr("Belum ada yang bisa membacanya. Pilih orang")}
          </span>
        </span>
        <span className="hidden shrink-0 -space-x-2 @lg:flex" aria-hidden>
          {names.slice(0, 4).map((n, i) => (
            <Avatar key={i} name={n} className="size-7 text-xs ring-2 ring-background" />
          ))}
          {names.length > 4 && <span className="flex size-7 items-center justify-center rounded-full bg-muted text-xs ring-2 ring-background">+{names.length - 4}</span>}
        </span>
      </button>
      {/* Email utama tidak punya menu; tempatnya dikosongkan supaya kolomnya tetap lurus. */}
      {item.primary ? <span className="w-8 shrink-0" /> : <Menu label={tr("Menu {0}", item.address)} items={menu} />}
    </li>
  )
}

/** Menambah alamat tanpa membuka dialog. */
function QuickAddress({ domain }: { domain: string }) {
  const { reload, open } = useWorkspace()
  const [value, setValue] = useState("")
  const form = useSubmit(async () => {
    await api.admin.addAddress(`${value.trim().toLowerCase().split("@")[0]}@${domain}`, [])
    setValue("")
    await reload()
  })
  return (
    <div className="flex flex-col gap-1.5 px-2 py-2">
      <div className="flex flex-wrap gap-2">
        <form className="flex min-w-0 flex-1 basis-64 gap-2" onSubmit={form.submit}>
          <div className="relative min-w-0 flex-1">
            <Input
              value={value}
              onChange={(e) => setValue(e.target.value)}
              placeholder={tr("alamat baru")}
              aria-label={tr("Alamat baru di {0}", domain)}
              className="pr-[45%]"
              autoCapitalize="none"
              autoComplete="off"
              spellCheck={false}
              required
            />
            <span className="pointer-events-none absolute inset-y-0 right-2.5 flex max-w-[42%] items-center text-sm text-muted-foreground" aria-hidden>
              <span className="truncate">@{domain}</span>
            </span>
          </div>
          <Button type="submit" variant="outline" size="icon" disabled={form.busy} aria-label={tr("Tambah alamat di {0}", domain)}>
            <PlusIcon />
          </Button>
        </form>
        <Button variant="outline" onClick={() => open({ kind: "person", domain })}>
          <UserPlusIcon />{tr(" Orang baru")}
        </Button>
      </div>
      <FormError>{form.error}</FormError>
    </div>
  )
}

function DomainItem(props: { data: Overview; name: string; info?: DomainInfo; expanded: boolean; focused: boolean; onToggle: () => void }) {
  const { data, name, info, expanded, focused } = props
  const { owner, status, open, reload, go } = useWorkspace()
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (focused) ref.current?.scrollIntoView({ block: "center" })
  }, [focused])
  const addresses = data.addresses.filter((a) => a.domain === name)
  const readers = [...new Set(addresses.flatMap((a) => a.users))]
  const sources = status?.sources ?? []
  const state = info && domainState(info)
  const id = `domain-${name}`
  const menu: MenuEntry[] = [
    { label: tr("Panduan menghubungkan"), run: () => go("connect", name) },
    ...sources
      .filter((s) => s.id !== info?.source)
      .map((s) => ({
        label: tr("Pindahkan ke {0}", s.name),
        run: () =>
          open({
            kind: "confirm",
            ask: {
              title: tr("Pindahkan {0} ke {1}?", name, s.name),
              text: tr("Ini hanya mengubah susunan di Mailto. Domainnya sendiri dipindah lewat Cloudflare."),
              action: tr("Pindahkan"),
              run: async () => {
                await api.admin.moveDomain(name, s.id)
                await reload()
              },
            },
          }),
      })),
    ...(addresses.length === 0
      ? [
          {
            label: tr("Hapus domain"),
            danger: true,
            run: () =>
              open({
                kind: "confirm",
                ask: {
                  title: tr("Hapus domain {0}?", name),
                  text: tr("Email baru ke domain ini ditolak. Pengaturan di Cloudflare tidak ikut berubah."),
                  action: tr("Hapus"),
                  run: async () => {
                    await api.admin.deleteDomain(name)
                    await reload()
                  },
                },
              }),
          },
        ]
      : []),
  ]
  return (
    <li ref={ref} className={cn("rounded-xl border bg-background transition-shadow", focused && "ring-2 ring-primary")}>
      <div className="flex items-center gap-1 pr-3">
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={props.onToggle}
          className="flex min-w-0 flex-1 items-center gap-3 rounded-xl p-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
        >
          <ChevronRightIcon
            className={cn("size-4 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none", expanded && "rotate-90")}
            aria-hidden
          />
          {state && <StatusIcon tone={state.tone} />}
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium" title={name}>
              {name}
            </span>
            <span className="block text-xs text-muted-foreground">
              {tr("{0} alamat", addresses.length)}{state && ` · ${state.text}`}
            </span>
          </span>
          <span className="hidden shrink-0 -space-x-2 @lg:flex" aria-hidden>
            {readers.slice(0, 4).map((login) => (
              <Avatar key={login} name={nameOf(data, login)} className="size-7 text-xs ring-2 ring-background" />
            ))}
            {readers.length > 4 && (
              <span className="flex size-7 items-center justify-center rounded-full bg-muted text-xs ring-2 ring-background">+{readers.length - 4}</span>
            )}
          </span>
        </button>
        {owner && !info?.last_mail && (
          <Button variant="outline" size="sm" onClick={() => go("connect", name)}>
            {tr("Lanjutkan")}
          </Button>
        )}
        {owner && <Menu label={tr("Menu domain {0}", name)} items={menu} />}
      </div>
      <Collapse open={expanded} id={id}>
        <div className="border-t p-2">
          {addresses.length === 0 && <p className="p-2 text-sm text-muted-foreground">{tr("Belum ada alamat. Email ke domain ini ditolak sampai ada alamatnya.")}</p>}
          <ul>
            {addresses.map((a) => (
              <AddressRow key={a.address} data={data} item={a} />
            ))}
          </ul>
          <QuickAddress domain={name} />
        </div>
      </Collapse>
    </li>
  )
}

/** Satu akun Cloudflare dengan jalurnya di kepala dan domain-domainnya di dalam. */
function AccountCard({ source, count, children }: { source: Source; count: number; children: ReactNode }) {
  const { status, open, reload, go } = useWorkspace()
  const tunnels = status?.tunnels ?? []
  const tunnel = tunnelOf(source, tunnels)
  const state = sourceState(source)
  const line = tunnel && tunnelState(tunnel)
  const flowing = state.tone !== "todo" && line?.tone === "ok"
  const wire = <span className={cn("h-0.5 min-w-3 flex-1", flowing ? "mail-flow-x" : "bg-border")} aria-hidden />
  return (
    <section className="flex flex-col gap-3 rounded-2xl border bg-muted/40 p-3 sm:p-4" aria-label={tr("Akun {0}", source.name)}>
      <div className="flex items-start gap-3">
        <span className="relative flex size-11 shrink-0 items-center justify-center rounded-xl border bg-background">
          <CloudIcon className="size-5 text-primary" aria-hidden />
          <StatusIcon tone={state.tone} className="absolute -right-1.5 -bottom-1.5 ring-2 ring-background" />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="font-semibold wrap-anywhere">{source.name}</h2>
          <p className="text-sm text-muted-foreground">{state.text}</p>
        </div>
        <Menu
          className="mr-3"
          label={tr("Menu akun {0}", source.name)}
          items={[
            { label: tr("Ubah"), run: () => open({ kind: "account", source }) },
            {
              label: tr("Buat secret baru"),
              run: () =>
                open({
                  kind: "confirm",
                  ask: {
                    title: tr("Buat secret baru untuk {0}?", source.name),
                    text: tr("Secret adalah kunci yang membuktikan email datang dari akunmu. Yang lama tetap berlaku sampai yang baru dipakai, jadi tidak ada email yang tertahan."),
                    action: tr("Buat"),
                    run: async () => {
                      const { secret } = await api.admin.renewSource(source.id)
                      await reload()
                      // Setelah dialog konfirmasi menutup dirinya.
                      setTimeout(() => open({ kind: "secret", source, secret }))
                    },
                  },
                }),
            },
            {
              label: tr("Hapus akun"),
              danger: true,
              run: () =>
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
                }),
            },
          ]}
        />
      </div>

      <div className="flex items-center gap-2 text-xs text-muted-foreground">
        <CloudIcon className="size-4 shrink-0" aria-label="Cloudflare" />
        {wire}
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5 rounded-full border bg-background px-2.5 py-1 text-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => open({ kind: "tunnel", tunnel })}
        >
          {line ? <StatusIcon tone={line.tone} className="size-4" /> : <WaypointsIcon className="size-4 shrink-0" aria-hidden />}
          <span className="truncate">
            {tunnel ? tr("Jalur {0}: {1}", tunnel.name, line?.tone === "ok" ? tr("tersambung") : line?.tone === "wait" ? tr("menyambung") : tr("terputus")) : tr("Pasang jalur")}
          </span>
        </button>
        {wire}
        <InboxIcon className="size-4 shrink-0" aria-label="Mailto" />
      </div>

      {count > 0 && <ul className="flex flex-col gap-2">{children}</ul>}
      <Button variant="ghost" className="w-full border-dashed border-border" onClick={() => go("connect", `account:${source.id}`)}>
        <PlusIcon /> {count === 0 && neverSeen(source) ? tr("Hubungkan domain pertama di akun ini") : tr("Domain di akun ini")}
      </Button>
    </section>
  )
}

const VIEWS = [
  { id: "list", label: tr("Susunan"), icon: ListTreeIcon },
  { id: "map", label: tr("Peta"), icon: NetworkIcon },
] as const

export function WorkspacePage({ data, focus }: { data: Overview; focus: string | null }) {
  const { owner, summary, status, go } = useWorkspace()
  const [view, setView] = useState<"list" | "map">("list")
  const [query, setQuery] = useState("")
  /** Pilihan orang; selain itu terbuka kalau domainnya sedikit atau sedang dituju. */
  const [toggled, setToggled] = useState<Record<string, boolean>>({})
  const q = query.trim().toLowerCase()
  const sources = status?.sources ?? []
  const info = new Map(summary?.domains.map((d) => [d.name, d]))

  const matches = (d: string) =>
    !q ||
    d.includes(q) ||
    data.addresses.some((a) => a.domain === d && (a.address.includes(q) || a.users.some((u) => `${u} ${nameOf(data, u)}`.toLowerCase().includes(q))))
  const shown = data.domains.filter(matches)
  const item = (d: string) => {
    const expanded = toggled[d] ?? (q !== "" || d === focus || data.domains.length <= 3)
    return (
      <DomainItem
        key={d}
        data={data}
        name={d}
        info={info.get(d)}
        expanded={expanded}
        focused={d === focus}
        onToggle={() => setToggled((t) => ({ ...t, [d]: !expanded }))}
      />
    )
  }
  const loose = shown.filter((d) => !sources.some((s) => s.id === info.get(d)?.source))

  return (
    <>
      <div className="flex flex-wrap gap-2">
        {view === "map" ? (
          <p className="flex-1 basis-full self-center text-sm text-muted-foreground @2xl:basis-40">{tr("Sorot atau klik untuk melihat siapa membaca apa.")}</p>
        ) : data.domains.length <= 3 && data.addresses.length <= 12 ? (
          // Daftar pendek tidak perlu disaring; pencarian umum ada di atas.
          <span className="flex-1" />
        ) : (
          <Input
            type="search"
            className="basis-full @2xl:flex-1 @2xl:basis-40"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={tr("Cari domain, alamat, atau orang")}
            aria-label={tr("Cari di workspace")}
          />
        )}
        <div className="flex rounded-lg border p-0.5" role="group" aria-label={tr("Tampilan")}>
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
          <Button onClick={() => go("connect")}>
            <PlusIcon />{tr(" Hubungkan domain")}
          </Button>
        )}
      </div>

      {status?.storage === false && (
        <div className="flex gap-3 rounded-xl border border-destructive p-3 text-sm">
          <StatusIcon tone="bad" className="size-6" />
          <div>
            <h2 className="font-medium">{tr("Penyimpanan email tidak menyala")}</h2>
            <p className="text-muted-foreground">{tr("Jalankan perintah ini di folder Mailto pada server. Email yang tertahan masuk sendiri setelahnya.")}</p>
            <code className="mt-2 block rounded bg-muted p-2 font-mono text-xs select-all">docker compose up -d rustfs</code>
          </div>
        </div>
      )}

      {view === "map" ? (
        <WorkspaceMap data={data} />
      ) : owner ? (
        <div className="flex flex-col gap-4">
          {sources
            .map((s) => ({ s, domains: shown.filter((d) => info.get(d)?.source === s.id) }))
            .filter(({ domains }) => !q || domains.length > 0)
            .map(({ s, domains }) => (
              <AccountCard key={s.id} source={s} count={domains.length}>
                {domains.map(item)}
              </AccountCard>
            ))}
          {loose.length > 0 && (
            <section className="flex flex-col gap-3 rounded-2xl border border-dashed p-3 sm:p-4" aria-label={tr("Domain tanpa akun")}>
              <div className="flex items-start gap-3">
                <UnplugIcon className="mt-0.5 size-5 shrink-0 text-muted-foreground" aria-hidden />
                <div>
                  <h2 className="font-semibold">{tr("Belum masuk akun mana pun")}</h2>
                  <p className="text-sm text-muted-foreground">{tr("Pindah sendiri ke akunnya saat email pertama datang, atau pilih lewat menu domainnya.")}</p>
                </div>
              </div>
              <ul className="flex flex-col gap-2">{loose.map(item)}</ul>
            </section>
          )}
          {sources.length === 0 && loose.length === 0 && !q && (
            <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
              <CloudIcon className="size-8 text-primary" aria-hidden />
              <div>
                <h2 className="font-semibold">{tr("Mulai dari satu domain")}</h2>
                <p className="text-sm text-muted-foreground">{tr("Mailto memandu dari Cloudflare sampai email pertamamu masuk.")}</p>
              </div>
              <Button onClick={() => go("connect")}>{tr("Hubungkan domain")}</Button>
            </div>
          )}
        </div>
      ) : (
        <ul className="flex flex-col gap-2">{shown.map(item)}</ul>
      )}
      {q && shown.length === 0 && view === "list" && <p className="text-sm text-muted-foreground">{tr("Tidak ada yang cocok.")}</p>}
    </>
  )
}
