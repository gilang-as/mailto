import { PencilIcon, PlusIcon, Trash2Icon, UsersRoundIcon } from "lucide-react"
import { useState } from "react"

import { deleteAddress } from "@/components/address-form"
import { Avatar, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Overview } from "@/lib/api"
import { tr } from "@/lib/i18n"
import { nameOf } from "@/lib/people"

/** Alamat yang dibaca bersama, misalnya tech@ atau cs@. */
export function SettingsGroups({ data }: { data: Overview }) {
  const { open, reload } = useWorkspace()
  const [query, setQuery] = useState("")
  const groups = data.addresses.filter((a) => !a.primary)
  const q = query.trim().toLowerCase()
  const shown = groups.filter((a) => `${a.address} ${a.name} ${a.users.map((u) => `${u} ${nameOf(data, u)}`).join(" ")}`.toLowerCase().includes(q))
  if (groups.length === 0)
    return (
      <div className="flex flex-col items-center gap-3 rounded-2xl border border-dashed p-8 text-center">
        <UsersRoundIcon className="size-8 text-primary" aria-hidden />
        <div>
          <h2 className="font-semibold">{tr("Belum ada grup")}</h2>
          <p className="max-w-md text-sm text-muted-foreground">{tr("Misalnya tech, people, atau cs. Email ke alamat itu muncul di kotak masuk semua anggotanya.")}</p>
        </div>
        <Button disabled={data.domains.length === 0} onClick={() => open({ kind: "address" })}>
          <PlusIcon /> {tr("Buat grup")}
        </Button>
        {data.domains.length === 0 && <p className="text-xs text-muted-foreground">{tr("Hubungkan domain dulu.")}</p>}
      </div>
    )
  return (
    <>
      <div className="flex gap-2">
        {groups.length > 5 ? (
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Cari grup atau orang")} aria-label={tr("Cari grup atau orang")} />
        ) : (
          <span className="flex-1" />
        )}
        <Button onClick={() => open({ kind: "address" })}>
          <PlusIcon /> {tr("Buat grup")}
        </Button>
      </div>
      <ul className="grid gap-4 @3xl:grid-cols-2">
        {shown.map((a) => {
          const members = a.users.map((u) => nameOf(data, u))
          return (
            <li key={a.address} className="flex flex-col gap-4 rounded-2xl border p-4 sm:p-5">
              <div className="min-w-0">
                <h2 className="font-semibold wrap-anywhere">{a.name || a.address}</h2>
                {a.name && <p className="text-sm wrap-anywhere text-muted-foreground">{a.address}</p>}
              </div>
              {members.length === 0 ? (
                <p className="flex items-center gap-2 text-sm">
                  <StatusIcon tone="todo" /> {tr("Belum ada yang bisa membacanya.")}
                </p>
              ) : (
                <ul className="flex flex-wrap gap-x-4 gap-y-2 text-sm">
                  {members.map((m, i) => (
                    <li key={a.users[i]} className="flex min-w-0 items-center gap-2">
                      <Avatar name={m} className="size-6 text-xs" /> <span className="truncate">{m}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-auto flex flex-wrap gap-2 border-t pt-4">
                <Button variant="outline" onClick={() => open({ kind: "address", address: a.address })}>
                  <PencilIcon /> {tr("Ubah")}
                </Button>
                <Button variant="outline" className="text-destructive" onClick={() => open({ kind: "confirm", ask: deleteAddress(a.address, reload) })}>
                  <Trash2Icon /> {tr("Hapus")}
                </Button>
              </div>
            </li>
          )
        })}
      </ul>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">{tr("Tidak ada yang cocok.")}</p>}
    </>
  )
}
