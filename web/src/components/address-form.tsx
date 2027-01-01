import { useState } from "react"

import { FormError } from "@/components/field"
import { AddressInput, Choices } from "@/components/person-form"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Overview } from "@/lib/api"
import { tr } from "@/lib/i18n"

/** Membuat alamat, atau mengatur siapa yang membaca alamat yang sudah ada. */
export function AddressForm({ data, address, domain: startDomain, onDone }: { data: Overview; address?: string; domain?: string; onDone: () => void }) {
  const { reload, open } = useWorkspace()
  const current = data.addresses.find((a) => a.address === address)
  const [local, setLocal] = useState("")
  const [domain, setDomain] = useState(startDomain ?? data.domains[0] ?? "")
  const [readers, setReaders] = useState(() => data.users.filter((u) => current?.users.includes(u.login)).map((u) => String(u.id)))
  // Admin domain tidak bisa mengubah pembaca yang bukan urusannya, tetapi perlu tahu mereka ada.
  const hidden = current?.users.filter((login) => !data.users.some((u) => u.login === login)) ?? []
  const form = useSubmit(async () => {
    const ids = readers.map(Number)
    await (address ? api.admin.setReaders(address, ids) : api.admin.addAddress(`${local}@${domain}`, ids))
    onDone()
    await reload()
  })
  return (
    <form className="flex min-w-0 flex-col gap-5" onSubmit={form.submit}>
      {!address && (
        <div className="flex flex-col gap-1.5">
          <p className="text-sm font-medium">{tr("Alamat")}</p>
          <AddressInput label={tr("Alamat")} local={local} domain={domain} domains={data.domains} onLocal={setLocal} onDomain={setDomain} required />
        </div>
      )}
      {data.users.length > 0 && (
        <Choices
          label={tr("Siapa yang membacanya?")}
          hint={readers.length === 0 && hidden.length === 0 ? tr("Kalau kosong, email tetap diterima tetapi belum ada yang bisa membacanya.") : undefined}
          items={data.users.map((u) => ({ id: String(u.id), label: u.name }))}
          value={readers}
          onChange={setReaders}
        />
      )}
      {hidden.length > 0 && <p className="text-sm text-muted-foreground">{tr("Juga dibaca ")}{hidden.join(", ")}{tr(", yang diatur super admin.")}</p>}
      <FormError>{form.error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" disabled={form.busy || (!address && !local)}>
          {address ? tr("Simpan") : tr("Buat alamat")}
        </Button>
        {address && (
          <Button type="button" variant="outline" onClick={() => open({ kind: "person", address, domain: current?.domain })}>
            {tr("Berikan ke orang baru")}
          </Button>
        )}
      </div>
    </form>
  )
}
