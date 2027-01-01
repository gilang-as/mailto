import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { Avatar, Menu, SELECT, type MenuEntry } from "@/components/settings-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Member, type Overview } from "@/lib/api"
import { ROLES } from "@/lib/people"
import { cn } from "@/lib/utils"

export function SettingsPeople({ data }: { data: Overview }) {
  const { user: self, open, reload } = useWorkspace()
  const [query, setQuery] = useState("")
  const [domain, setDomain] = useState("")
  const q = query.trim().toLowerCase()
  const shown = data.users.filter(
    (u) =>
      `${u.name} ${u.addresses.join(" ")} ${u.login}`.toLowerCase().includes(q) &&
      (!domain || [u.login, ...u.addresses].some((a) => a.endsWith(`@${domain}`)))
  )
  const menu = (u: Member): MenuEntry[] => [
    { label: "Ubah", run: () => open({ kind: "person", member: u }) },
    ...(u.id === self.id
      ? []
      : [
          ...(u.disabled ? [] : [{ label: u.pending ? "Kirim ulang cara masuk" : "Reset password", run: () => open({ kind: "access", member: u }) }]),
          ...(u.totp
            ? [
                {
                  label: "Matikan verifikasi dua langkah",
                  run: () =>
                    open({
                      kind: "confirm",
                      ask: {
                        title: `Matikan verifikasi dua langkah ${u.name}?`,
                        text: "Untuk orang yang kehilangan HP. Pastikan permintaannya memang dari orangnya. Setelah ini password saja cukup untuk masuk.",
                        action: "Matikan",
                        run: async () => {
                          await api.admin.resetTotp(u.id)
                          await reload()
                        },
                      },
                    }),
                },
              ]
            : []),
          {
            label: "Hapus",
            danger: true,
            run: () =>
              open({
                kind: "confirm",
                ask: {
                  title: `Hapus ${u.name}?`,
                  text: "Akunnya hilang permanen. Alamat dan emailnya tetap ada dan bisa diberikan ke orang lain.",
                  action: "Hapus",
                  run: async () => {
                    await api.admin.deleteUser(u.id)
                    await reload()
                  },
                },
              }),
          },
        ]),
  ]
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        <Input type="search" className="basis-full @lg:flex-1 @lg:basis-40" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari nama atau email" aria-label="Cari orang" />
        {data.domains.length > 1 && (
          <select className={cn(SELECT, "h-8 w-full @lg:w-44")} aria-label="Saring domain" value={domain} onChange={(e) => setDomain(e.target.value)}>
            <option value="">Semua domain</option>
            {data.domains.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        )}
        <Button onClick={() => open({ kind: "person", domain: domain || undefined })}>
          <PlusIcon /> Tambah orang
        </Button>
      </div>
      <ul className="grid gap-3 @2xl:grid-cols-2">
        {shown.map((u) => (
          <li key={u.id} className="relative flex items-start gap-3 rounded-xl border p-4 text-sm transition-colors hover:bg-muted/50">
            <Avatar name={u.name} className="size-10 text-base" />
            <div className="min-w-0 flex-1">
              <h2 className="font-medium wrap-anywhere">
                {/* Seluruh kartu bisa diklik; menu di kanan tetap di atasnya. */}
                <button
                  type="button"
                  className="text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
                  onClick={() => open({ kind: "person", member: u })}
                >
                  {u.name}
                </button>
                {u.id === self.id && <span className="font-normal text-muted-foreground"> (kamu)</span>}
              </h2>
              <p className="wrap-anywhere text-muted-foreground">{u.login}</p>
              <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
                {u.role !== "user" && <Badge>{ROLES[u.role].label}</Badge>}
                {u.totp && <Badge variant="secondary">Dua langkah</Badge>}
                {u.disabled && <Badge variant="destructive">Nonaktif</Badge>}
                {u.pending && !u.disabled && <Badge variant="secondary">Belum pernah masuk</Badge>}
                {u.addresses
                  .filter((a) => a !== u.login)
                  .map((a) => (
                    <Badge key={a} variant="outline" className="max-w-full">
                      <span className="truncate">{a}</span>
                    </Badge>
                  ))}
              </div>
            </div>
            <div className="relative z-10 -mt-1 -mr-1">
              <Menu label={`Menu ${u.name}`} items={menu(u)} />
            </div>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">{q || domain ? "Tidak ada yang cocok." : "Belum ada orang."}</p>}
    </section>
  )
}
