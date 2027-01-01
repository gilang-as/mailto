import { EllipsisVerticalIcon, PlusIcon } from "lucide-react"
import { useId, useState } from "react"

import { Field, FormError } from "@/components/field"
import { Confirm, CopyField, Panel, SELECT, type Ask } from "@/components/settings-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { api, type Access, type AccessMode, type Member, type Overview, type Role, type User, type UserInput } from "@/lib/api"

function CheckList(props: {
  label: string
  empty: string
  items: string[]
  value: string[]
  onChange: (value: string[]) => void
}) {
  const [query, setQuery] = useState("")
  const shown = props.items.filter((i) => i.includes(query.trim().toLowerCase()))
  return (
    <fieldset className="flex flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{props.label}</legend>
      {props.items.length > 8 && (
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari" aria-label={`Cari ${props.label}`} />
      )}
      {props.items.length === 0 ? (
        <p className="text-sm text-muted-foreground">{props.empty}</p>
      ) : (
        <ul className="max-h-36 overflow-y-auto rounded-lg border p-1">
          {shown.map((item) => (
            <li key={item}>
              <label className="flex cursor-pointer items-center gap-2 rounded-md px-2 py-1 text-sm hover:bg-muted">
                <input
                  type="checkbox"
                  className="size-4 shrink-0 accent-primary"
                  checked={props.value.includes(item)}
                  onChange={(e) =>
                    props.onChange(e.target.checked ? [...props.value, item] : props.value.filter((v) => v !== item))
                  }
                />
                <span className="min-w-0 break-all">{item}</span>
              </label>
            </li>
          ))}
        </ul>
      )}
    </fieldset>
  )
}

function Check(props: { label: string; hint: string; checked: boolean; disabled?: boolean; onChange: (v: boolean) => void }) {
  const id = useId()
  return (
    <div className="flex items-start gap-2 text-sm">
      <input
        id={id}
        type="checkbox"
        className="mt-0.5 size-4 shrink-0 accent-primary"
        checked={props.checked}
        disabled={props.disabled}
        aria-describedby={`${id}-hint`}
        onChange={(e) => props.onChange(e.target.checked)}
      />
      <div>
        <label htmlFor={id} className="font-medium">
          {props.label}
        </label>
        <p id={`${id}-hint`} className="text-xs text-muted-foreground">
          {props.hint}
        </p>
      </div>
    </div>
  )
}

const ROLES: Record<Role, { label: string; hint: string }> = {
  user: { label: "User", hint: "Membaca email di alamat miliknya." },
  admin: { label: "Admin domain", hint: "Mengurus user dan alamat, hanya di domain yang dipilih." },
  super: { label: "Super admin", hint: "Mengatur semuanya, termasuk domain dan peran orang lain." },
}

const EMPTY: UserInput = {
  login: "",
  name: "",
  role: "user",
  disabled: false,
  manage_domains: [],
  create_domains: [],
  max_addresses: 5,
  addresses: [],
}

type Granted = { name: string; login: string; access: Access }

function AccessChoice({ value, onChange }: { value: AccessMode; onChange: (v: AccessMode) => void }) {
  const name = useId()
  const options: [AccessMode, string, string][] = [
    ["link", "Link undangan", "User membuat password sendiri lewat link."],
    ["password", "Password sementara", "User langsung masuk, lalu wajib menggantinya."],
  ]
  return (
    <fieldset className="flex flex-col gap-2 text-sm">
      <legend className="mb-1.5 font-medium">Cara masuk pertama kali</legend>
      {options.map(([mode, label, hint]) => (
        <label key={mode} className="flex cursor-pointer items-start gap-2">
          <input type="radio" name={name} className="mt-0.5 size-4 shrink-0 accent-primary" checked={value === mode} onChange={() => onChange(mode)} />
          <span>
            {label}
            <span className="block text-xs text-muted-foreground">{hint}</span>
          </span>
        </label>
      ))}
    </fieldset>
  )
}

function UserForm(props: { member: Member | null; self: User; data: Overview; onSaved: (granted?: Granted) => Promise<void> }) {
  const { member, self, data } = props
  const owner = self.role === "super"
  const isSelf = member?.id === self.id
  const roleId = useId()
  const [form, setForm] = useState<UserInput>(() => {
    if (!member) return EMPTY
    const { login, name, role, disabled, manage_domains, create_domains, max_addresses, addresses } = member
    return {
      login,
      name,
      role,
      disabled,
      manage_domains: role === "admin" ? manage_domains : [],
      create_domains,
      max_addresses,
      addresses: addresses.filter((a) => a !== login),
    }
  })
  const [create, setCreate] = useState(form.create_domains.length > 0)
  const [mode, setMode] = useState<AccessMode>("link")
  const change = (c: Partial<UserInput>) => setForm((f) => ({ ...f, ...c }))
  const login = form.login.trim().toLowerCase()
  // Email utama orang lain tidak bisa dibagi, jadi tidak ditawarkan.
  const extra = data.addresses.filter((a) => a.address !== login && (!a.primary || a.address === member?.login)).map((a) => a.address)
  const save = useSubmit(async () => {
    const input = { ...form, create_domains: create ? form.create_domains : [] }
    if (member) {
      await api.admin.updateUser(member.id, input)
      await props.onSaved()
    } else {
      const access = await api.admin.createUser(input, mode)
      await props.onSaved({ name: input.name, login, access })
    }
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={save.submit}>
      <Field label="Nama" value={form.name} onChange={(e) => change({ name: e.target.value })} maxLength={100} autoComplete="off" required />
      <Field
        label="Email utama"
        hint={
          member && !member.login.includes("@")
            ? "Akun ini masih memakai username lama. Setelah diganti ke email, username itu tidak bisa dipakai masuk lagi."
            : form.role === "super"
              ? "Dipakai untuk masuk. Boleh email di luar Mailto."
              : `Dipakai untuk masuk dan menerima email. Domain: ${data.domains.join(", ") || "belum ada, tambahkan dulu"}.`
        }
        placeholder={`nama@${data.domains[0] ?? "domainku.com"}`}
        value={form.login}
        onChange={(e) => change({ login: e.target.value })}
        inputMode="email"
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        required
      />
      <CheckList label="Email tambahan" empty="Belum ada alamat lain. Tambahkan di bagian Alamat email." items={extra} value={form.addresses} onChange={(addresses) => change({ addresses })} />
      {owner && (
        <div className="flex flex-col gap-1.5">
          <label htmlFor={roleId} className="text-sm font-medium">
            Peran
          </label>
          <select
            id={roleId}
            className={SELECT}
            value={form.role}
            disabled={isSelf}
            aria-describedby={`${roleId}-hint`}
            onChange={(e) => change({ role: e.target.value as Role })}
          >
            {(Object.keys(ROLES) as Role[]).map((r) => (
              <option key={r} value={r}>
                {ROLES[r].label}
              </option>
            ))}
          </select>
          <p id={`${roleId}-hint`} className="text-xs text-muted-foreground">
            {ROLES[form.role].hint}
          </p>
        </div>
      )}
      {form.role === "admin" && (
        <CheckList label="Domain yang dikelola" empty="Belum ada domain." items={data.domains} value={form.manage_domains} onChange={(manage_domains) => change({ manage_domains })} />
      )}
      {form.role === "user" && <Check label="Boleh membuat alamat sendiri" hint="Hanya di domain yang dipilih." checked={create} onChange={setCreate} />}
      {form.role === "user" && create && (
        <>
          <CheckList label="Domain yang diizinkan" empty="Belum ada domain." items={data.domains} value={form.create_domains} onChange={(create_domains) => change({ create_domains })} />
          <Field
            label="Paling banyak alamat"
            type="number"
            min={1}
            max={10000}
            required
            value={form.max_addresses || ""}
            onChange={(e) => change({ max_addresses: Number(e.target.value) })}
          />
        </>
      )}
      {!member && <AccessChoice value={mode} onChange={setMode} />}
      {member && !isSelf && (
        <Check
          label="Nonaktifkan"
          hint="User langsung keluar dan tidak bisa masuk. Emailnya tetap tersimpan."
          checked={form.disabled}
          onChange={(disabled) => change({ disabled })}
        />
      )}
      <FormError>{save.error}</FormError>
      <Button type="submit" disabled={save.busy}>
        {member ? "Simpan" : "Buat akun"}
      </Button>
    </form>
  )
}

function ResetForm({ member, onDone }: { member: Member; onDone: (granted: Granted) => void }) {
  const [mode, setMode] = useState<AccessMode>("link")
  const form = useSubmit(async () => onDone({ name: member.name, login: member.login, access: await api.admin.renewAccess(member.id, mode) }))
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <AccessChoice value={mode} onChange={setMode} />
      <p className="text-sm text-muted-foreground">
        {mode === "link"
          ? "Password lama tetap berlaku sampai link dipakai. Link sebelumnya tidak berlaku lagi."
          : "Password lama langsung tidak berlaku, dan user dikeluarkan dari semua perangkat."}
      </p>
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        Buat
      </Button>
    </form>
  )
}

function GrantedAccess({ login, access }: Granted) {
  return "token" in access ? (
    <CopyField label="Link undangan" value={`${location.origin}/#undangan=${access.token}`} />
  ) : (
    <div className="flex flex-col gap-3">
      <CopyField label="Alamat Mailto" value={location.origin} />
      <CopyField label="Email" value={login} />
      <CopyField label="Password sementara" value={access.password} />
    </div>
  )
}

/** Keterangan di bawah nama, dalam kalimat biasa. */
function summary(u: Member) {
  const extra = u.addresses.filter((a) => a !== u.login).length
  return [
    u.login,
    extra > 0 && `${extra} email tambahan`,
    u.role === "admin" && `mengelola ${u.manage_domains.join(", ")}`,
    u.role === "user" && u.create_domains.length > 0 && `boleh membuat alamat di ${u.create_domains.join(", ")}`,
  ]
    .filter(Boolean)
    .join(" · ")
}

export function SettingsPeople({ self, data, onChanged }: { self: User; data: Overview; onChanged: () => Promise<void> }) {
  const [editing, setEditing] = useState<Member | "new" | null>(null)
  const [resetting, setResetting] = useState<Member | null>(null)
  const [granted, setGranted] = useState<Granted | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const [query, setQuery] = useState("")
  const q = query.trim().toLowerCase()
  const shown = data.users.filter((u) => `${u.name} ${u.addresses.join(" ")} ${u.login}`.toLowerCase().includes(q))
  return (
    <>
      <Panel
        title={`${data.users.length} orang`}
        description={self.role === "super" ? "Tidak ada pendaftaran. Kamu yang membuatkan akunnya." : `Orang yang semua alamatnya ada di ${self.manage_domains.join(", ")}.`}
        action={
          <Button onClick={() => setEditing("new")}>
            <PlusIcon /> Buat akun
          </Button>
        }
      >
        {data.users.length > 8 && (
          <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Cari nama atau email" aria-label="Cari orang" />
        )}
        <ul className="divide-y rounded-lg border">
          {shown.map((u) => (
            <li key={u.id} className="flex items-center gap-3 p-3 text-sm">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted font-medium" aria-hidden>
                {u.name.charAt(0).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <p className="flex flex-wrap items-center gap-1.5 font-medium">
                  <span className="wrap-anywhere">{u.name}</span>
                  {u.id === self.id && <span className="font-normal text-muted-foreground">(kamu)</span>}
                  {u.role !== "user" && <Badge>{ROLES[u.role].label}</Badge>}
                  {u.disabled && <Badge variant="destructive">Nonaktif</Badge>}
                  {u.pending && !u.disabled && <Badge variant="secondary">Belum pernah masuk</Badge>}
                </p>
                <p className="wrap-anywhere text-muted-foreground">{summary(u)}</p>
              </div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button variant="ghost" size="icon" aria-label={`Menu ${u.name}`}>
                    <EllipsisVerticalIcon />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-48">
                  <DropdownMenuItem onSelect={() => setEditing(u)}>Ubah</DropdownMenuItem>
                  {!u.disabled && u.id !== self.id && (
                    <DropdownMenuItem onSelect={() => setResetting(u)}>{u.pending ? "Kirim ulang cara masuk" : "Reset password"}</DropdownMenuItem>
                  )}
                  {u.id !== self.id && (
                    <DropdownMenuItem
                      variant="destructive"
                      onSelect={() =>
                        setAsk({
                          title: `Hapus ${u.name}?`,
                          text: "Akunnya hilang permanen. Alamat dan emailnya tetap ada dan bisa diberikan ke orang lain.",
                          action: "Hapus",
                          run: async () => {
                            await api.admin.deleteUser(u.id)
                            await onChanged()
                          },
                        })
                      }
                    >
                      Hapus
                    </DropdownMenuItem>
                  )}
                </DropdownMenuContent>
              </DropdownMenu>
            </li>
          ))}
          {shown.length === 0 && <li className="p-3 text-sm text-muted-foreground">{q ? "Tidak ada yang cocok." : "Belum ada orang."}</li>}
        </ul>
      </Panel>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Buat akun" : "Ubah akun"}</DialogTitle>
            <DialogDescription>User hanya melihat email ke alamat miliknya.</DialogDescription>
          </DialogHeader>
          {editing && (
            <UserForm
              member={editing === "new" ? null : editing}
              self={self}
              data={data}
              onSaved={async (g) => {
                setEditing(null)
                if (g) setGranted(g)
                await onChanged()
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={resetting !== null} onOpenChange={(o) => !o && setResetting(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Akses masuk untuk {resetting?.name}</DialogTitle>
            <DialogDescription>Pilih cara {resetting?.login} masuk dan membuat password baru.</DialogDescription>
          </DialogHeader>
          {resetting && (
            <ResetForm
              key={resetting.id}
              member={resetting}
              onDone={(g) => {
                setResetting(null)
                setGranted(g)
                void onChanged()
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={granted !== null} onOpenChange={(o) => !o && setGranted(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Kirim ke {granted?.name}</DialogTitle>
            <DialogDescription>
              Berlaku 7 hari dan tidak ditampilkan lagi setelah ditutup. Kirim lewat chat atau langsung, bukan ke email Mailto-nya,
              karena ia belum bisa membukanya.
            </DialogDescription>
          </DialogHeader>
          {granted && <GrantedAccess {...granted} />}
        </DialogContent>
      </Dialog>

      <Confirm key={ask?.title} ask={ask} onClose={() => setAsk(null)} />
    </>
  )
}
