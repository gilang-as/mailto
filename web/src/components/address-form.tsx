import { useState } from "react"

import { Field, FormError } from "@/components/field"
import { AddressInput, Choices } from "@/components/person-form"
import type { Ask } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Overview } from "@/lib/api"
import { tr } from "@/lib/i18n"

export const deleteAddress = (address: string, reload: () => Promise<void>): Ask => ({
  title: tr("Hapus {0}?", address),
  text: tr("Email baru ke alamat ini ditolak. Email lama tidak terlihat lagi sampai alamatnya kamu buat ulang."),
  action: tr("Hapus"),
  run: async () => {
    await api.admin.deleteAddress(address)
    await reload()
  },
})

/** Membuat grup, atau mengubah nama, alamat, dan anggotanya. */
export function AddressForm({ data, address, domain: startDomain, onDone }: { data: Overview; address?: string; domain?: string; onDone: () => void }) {
  const { reload, open } = useWorkspace()
  const current = data.addresses.find((a) => a.address === address)
  const [name, setName] = useState(current?.name ?? "")
  const [local, setLocal] = useState(address?.split("@")[0] ?? "")
  const [domain, setDomain] = useState(current?.domain ?? startDomain ?? data.domains[0] ?? "")
  const [readers, setReaders] = useState(() => data.users.filter((u) => current?.users.includes(u.login)).map((u) => String(u.id)))
  // Admin domain tidak bisa mengubah pembaca yang bukan urusannya, tetapi perlu tahu mereka ada.
  const hidden = current?.users.filter((login) => !data.users.some((u) => u.login === login)) ?? []
  const next = `${local}@${domain}`
  const form = useSubmit(async () => {
    const ids = readers.map(Number)
    await (address ? api.admin.editAddress(address, { address: next, name, users: ids }) : api.admin.addAddress(next, name, ids))
    onDone()
    await reload()
  })
  return (
    <form className="flex min-w-0 flex-col gap-5" onSubmit={form.submit}>
      <Field label={tr("Nama grup")} placeholder={tr("Tim Teknis")} hint={tr("Boleh dikosongkan.")} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="off" />
      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{tr("Alamat")}</p>
        <AddressInput label={tr("Alamat")} local={local} domain={domain} domains={address ? [domain] : data.domains} onLocal={setLocal} onDomain={setDomain} required />
        {address && next !== address && <p className="text-xs text-muted-foreground">{tr("Email lama ikut pindah. Email baru ke {0} akan ditolak.", address)}</p>}
      </div>
      {data.users.length > 0 && (
        <Choices
          label={tr("Siapa anggotanya?")}
          hint={readers.length === 0 && hidden.length === 0 ? tr("Kalau kosong, email tetap diterima tetapi belum ada yang bisa membacanya.") : undefined}
          items={data.users.map((u) => ({ id: String(u.id), label: u.name }))}
          value={readers}
          onChange={setReaders}
        />
      )}
      {hidden.length > 0 && <p className="text-sm text-muted-foreground">{tr("Juga dibaca ")}{hidden.join(", ")}{tr(", yang diatur super admin.")}</p>}
      <FormError>{form.error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" disabled={form.busy || !local}>
          {address ? tr("Simpan") : tr("Buat grup")}
        </Button>
        {address && (
          <>
            <Button type="button" variant="outline" onClick={() => open({ kind: "person", address, domain: current?.domain })}>
              {tr("Berikan ke orang baru")}
            </Button>
            <Button type="button" variant="outline" className="text-destructive" onClick={() => open({ kind: "confirm", ask: deleteAddress(address, reload) })}>
              {tr("Hapus")}
            </Button>
          </>
        )}
      </div>
    </form>
  )
}
