import { useEffect, useState } from "react"

import { Field, FormError, PASSWORD } from "@/components/field"
import { Panel } from "@/components/settings-parts"
import { TwoStep } from "@/components/two-step"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { api, type User } from "@/lib/api"
import { tr } from "@/lib/i18n"

const SELECT =
  "h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"

function Addresses({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  const [addresses, setAddresses] = useState<string[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [local, setLocal] = useState("")
  const [domain, setDomain] = useState((user.role === "user" ? user.create_domains : user.manage_domains)[0] ?? "")
  useEffect(() => {
    api.addresses().then(setAddresses, (e: Error) => setLoadError(e.message))
  }, [])
  const form = useSubmit(async () => {
    await api.createAddress(`${local}@${domain}`)
    setLocal("")
    setAddresses(await api.addresses())
    await onChange()
  })
  const manager = user.role !== "user"
  const domains = manager ? user.manage_domains : user.create_domains
  const left = user.max_addresses - user.created_addresses
  const allowed = domains.length > 0 && (manager || user.max_addresses > 0)
  return (
    <>
      {allowed && (
        <form className="flex flex-col gap-2" onSubmit={form.submit}>
          <div className="flex items-center gap-1.5">
            <Input
              value={local}
              onChange={(e) => setLocal(e.target.value)}
              placeholder={tr("nama")}
              aria-label={tr("Nama alamat")}
              autoCapitalize="none"
              spellCheck={false}
              required
            />
            <span aria-hidden>@</span>
            <select className={`${SELECT} w-2/5 shrink-0`} aria-label="Domain" value={domain} onChange={(e) => setDomain(e.target.value)}>
              {domains.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
            <Button type="submit" disabled={form.busy || (!manager && left <= 0)}>
              {tr("Buat")}
            </Button>
          </div>
          {!manager && (
            <p className="text-xs text-muted-foreground">
              {left > 0 ? tr("Bisa membuat {0} alamat lagi.", left) : tr("Batas jumlah alamatmu sudah tercapai.")}
            </p>
          )}
        </form>
      )}
      <FormError>{form.error ?? loadError}</FormError>
      {addresses?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {tr("Belum ada alamat.")}{!allowed && tr(" Minta admin untuk memberikannya.")}
        </p>
      )}
      <ul className="divide-y rounded-lg border text-sm empty:hidden">
        {addresses?.map((a) => (
          <li key={a} className="px-3 py-2 break-all">
            {a}
            {a === user.login && <span className="text-muted-foreground">{tr(" · email utama")}</span>}
          </li>
        ))}
      </ul>
    </>
  )
}

function Password({ user }: { user: User }) {
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const [done, setDone] = useState(false)
  const form = useSubmit(async () => {
    setDone(false)
    await api.changePassword(current, password)
    setCurrent("")
    setPassword("")
    setDone(true)
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <input type="text" name="username" autoComplete="username" value={user.login} readOnly hidden />
      <Field
        label={tr("Password sekarang")}
        type="password"
        required
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        autoComplete="current-password"
      />
      <Field
        label={tr("Password baru")}
        hint={tr("Minimal 10 karakter.")}
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
      />
      <FormError>{form.error}</FormError>
      {done && (
        <p role="status" className="text-sm">
          {tr("Password sudah diganti.")}
        </p>
      )}
      <Button type="submit" className="w-fit" disabled={form.busy}>
        {tr("Ganti password")}
      </Button>
    </form>
  )
}

/** Dua kolom sama lebar; di layar sempit bertumpuk. */
export function SettingsAccount({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  return (
    <div className="grid items-start gap-4 @2xl:grid-cols-2">
      <Panel boxed title={tr("Verifikasi dua langkah")} description={tr("Selain password, masuk butuh kode dari HP-mu.")}>
        <TwoStep user={user} onChange={onChange} />
      </Panel>
      <Panel boxed title={tr("Ganti password")} description={tr("Perangkat lain yang masih masuk akan dikeluarkan.")}>
        <Password user={user} />
      </Panel>
      <div className="@2xl:col-span-2">
        <Panel boxed title={tr("Alamat saya")} description={tr("Email ke alamat ini masuk ke inbox-mu.")}>
          <Addresses user={user} onChange={onChange} />
        </Panel>
      </div>
    </div>
  )
}
