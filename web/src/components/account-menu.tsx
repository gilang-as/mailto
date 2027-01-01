import { AtSignIcon, KeyRoundIcon, LogOutIcon, UserRoundIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { Field, FormError, PASSWORD } from "@/components/field"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { api, SIGNED_OUT, type User } from "@/lib/api"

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
              placeholder="nama"
              aria-label="Nama alamat"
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
              Buat
            </Button>
          </div>
          {!manager && (
            <p className="text-xs text-muted-foreground">
              {left > 0 ? `Bisa membuat ${left} alamat lagi.` : "Batas jumlah alamatmu sudah tercapai."}
            </p>
          )}
        </form>
      )}
      <FormError>{form.error ?? loadError}</FormError>
      {addresses?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          Belum ada alamat.{!allowed && " Minta admin untuk memberikannya."}
        </p>
      )}
      <ul className="-mx-1 max-h-80 divide-y overflow-y-auto px-1 text-sm">
        {addresses?.map((a) => (
          <li key={a} className="py-2 break-all">
            {a}
            {a === user.login && <span className="text-muted-foreground"> · email utama</span>}
          </li>
        ))}
      </ul>
    </>
  )
}

function Password({ user, onDone }: { user: User; onDone: () => void }) {
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.changePassword(current, password)
    onDone()
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <input type="text" name="username" autoComplete="username" value={user.login} readOnly hidden />
      <Field
        label="Password sekarang"
        type="password"
        required
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        autoComplete="current-password"
      />
      <Field
        label="Password baru"
        hint="Minimal 10 karakter."
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
      />
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        Ganti password
      </Button>
    </form>
  )
}

export function AccountMenu({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  const [dialog, setDialog] = useState<"addresses" | "password" | null>(null)
  const logout = useSubmit(async () => {
    await api.logout()
    dispatchEvent(new Event(SIGNED_OUT))
  })
  const close = () => setDialog(null)
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button variant="outline" size="icon" className="shrink-0" aria-label="Akun" title="Akun">
            <UserRoundIcon />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-56">
          <DropdownMenuLabel className="flex flex-col">
            <span className="truncate text-sm text-foreground">{user.name}</span>
            <span className="truncate font-normal">{user.login}</span>
          </DropdownMenuLabel>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => setDialog("addresses")}>
            <AtSignIcon /> Alamat saya
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => setDialog("password")}>
            <KeyRoundIcon /> Ganti password
          </DropdownMenuItem>
          <DropdownMenuSeparator />
          <DropdownMenuItem onSelect={() => void logout.submit()}>
            <LogOutIcon /> Keluar
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={dialog === "addresses"} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Alamat saya</DialogTitle>
            <DialogDescription>Email ke alamat ini masuk ke inbox-mu.</DialogDescription>
          </DialogHeader>
          <Addresses user={user} onChange={onChange} />
        </DialogContent>
      </Dialog>
      <Dialog open={dialog === "password"} onOpenChange={(o) => !o && close()}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Ganti password</DialogTitle>
            <DialogDescription>Perangkat lain yang masih masuk akan dikeluarkan.</DialogDescription>
          </DialogHeader>
          <Password user={user} onDone={close} />
        </DialogContent>
      </Dialog>
    </>
  )
}
