import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useCallback, useEffect, useId, useState, type ReactNode } from "react"

import { ActivityLog } from "@/components/activity"
import { CloudflareGuide } from "@/components/cloudflare-guide"
import { CopyButton } from "@/components/copy-button"
import { Field, FormError } from "@/components/field"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { api, type Access, type AccessMode, type Member, type Overview, type Role, type Status, type User, type UserInput } from "@/lib/api"
import { cn } from "@/lib/utils"

type Ask = { title: string; text: string; action: string; run: () => Promise<unknown> }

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

const SELECT =
  "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"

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
      <CheckList label="Email tambahan" empty="Belum ada alamat lain. Tambahkan di bagian Domain dan alamat." items={extra} value={form.addresses} onChange={(addresses) => change({ addresses })} />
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

function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <Field label={label} readOnly value={value} onFocus={(e) => e.target.select()} />
      </div>
      <CopyButton text={value} />
    </div>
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

function AddForm(props: { label: string; placeholder: string; onAdd: (value: string) => Promise<void> }) {
  const [value, setValue] = useState("")
  const form = useSubmit(async () => {
    await props.onAdd(value)
    setValue("")
  })
  return (
    <form className="flex flex-col gap-1.5" onSubmit={form.submit}>
      <div className="flex gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={props.placeholder}
          aria-label={props.label}
          autoCapitalize="none"
          spellCheck={false}
          required
        />
        <Button type="submit" disabled={form.busy}>
          <PlusIcon /> Tambah
        </Button>
      </div>
      <FormError>{form.error}</FormError>
    </form>
  )
}

function Section(props: { title: string; description: string; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">{props.title}</h2>
          <p className="text-sm text-muted-foreground">{props.description}</p>
        </div>
        {props.action}
      </div>
      {props.children}
    </section>
  )
}

const ROW = "flex items-center gap-2 px-3 py-2 text-sm"

const PAGES = { people: "User dan domain", cloudflare: "Hubungkan Cloudflare", activity: "Aktivitas" }
type Page = keyof typeof PAGES

export function Console({ self, status, onChange }: { self: User; status: Status | null; onChange: () => Promise<void> }) {
  const [page, setPage] = useState<Page>("people")
  const owner = self.role === "super"
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Member | "new" | null>(null)
  const [resetting, setResetting] = useState<Member | null>(null)
  const [granted, setGranted] = useState<Granted | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  const load = useCallback(async () => {
    try {
      setData(await api.admin.overview())
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])
  useEffect(() => {
    void Promise.resolve().then(load)
  }, [load])

  const changed = async () => {
    await load()
    await onChange()
  }
  const run = async (action: () => Promise<unknown>) => {
    try {
      await action()
      await changed()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
        {owner && (
          <nav className="flex gap-1 overflow-x-auto border-b" aria-label="Bagian console">
            {(Object.keys(PAGES) as Page[]).map((p) => (
              <button
                key={p}
                type="button"
                aria-current={p === page ? "page" : undefined}
                onClick={() => setPage(p)}
                className={cn(
                  "shrink-0 rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                  p === page && "border-primary font-medium text-foreground"
                )}
              >
                {PAGES[p]}
              </button>
            ))}
          </nav>
        )}
        <FormError>{error}</FormError>
        {owner && (
          // Tetap terpasang supaya isian panduan tidak hilang saat berpindah.
          <div hidden={page !== "cloudflare"}>
            <CloudflareGuide status={status} onAddresses={() => setPage("people")} />
          </div>
        )}
        {owner && page === "activity" && <ActivityLog />}
        {page === "people" && data && (
          <>
            <Section
              title="User"
              description={
                owner
                  ? "Tidak ada pendaftaran. Akun dibuat di sini, lalu kamu kirim sendiri cara masuknya."
                  : `User yang semua alamatnya ada di ${self.manage_domains.join(", ")}.`
              }
              action={
                <Button onClick={() => setEditing("new")}>
                  <PlusIcon /> Buat akun
                </Button>
              }
            >
              <ul className="divide-y rounded-lg border">
                {data.users.map((u) => (
                  <li key={u.id} className={ROW}>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium">
                        <span className="truncate">{u.name}</span>
                        {u.role !== "user" && <Badge>{ROLES[u.role].label}</Badge>}
                        {u.disabled && <Badge variant="destructive">Nonaktif</Badge>}
                        {u.pending && !u.disabled && <Badge variant="secondary">Menunggu</Badge>}
                      </p>
                      <p className="truncate text-muted-foreground" title={u.addresses.join(", ")}>
                        {u.login}
                        {u.addresses.length > 1 && ` · ${u.addresses.filter((a) => a !== u.login).length} email tambahan`}
                        {u.role === "admin" && ` · mengelola ${u.manage_domains.join(", ")}`}
                        {u.role === "user" && u.create_domains.length > 0 && ` · boleh membuat di ${u.create_domains.join(", ")}`}
                      </p>
                    </div>
                    {!u.disabled && u.id !== self.id && (
                      <Button variant="outline" size="sm" onClick={() => setResetting(u)}>
                        {u.pending ? "Akses baru" : "Reset password"}
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" aria-label={`Ubah ${u.name}`} onClick={() => setEditing(u)}>
                      <PencilIcon />
                    </Button>
                    {u.id !== self.id && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Hapus ${u.name}`}
                        onClick={() =>
                          setAsk({
                            title: `Hapus ${u.name}?`,
                            text: "Akunnya hilang permanen. Alamat dan emailnya tetap ada dan bisa diberikan ke user lain.",
                            action: "Hapus",
                            run: () => api.admin.deleteUser(u.id),
                          })
                        }
                      >
                        <Trash2Icon />
                      </Button>
                    )}
                  </li>
                ))}
                {data.users.length === 0 && <li className={`${ROW} text-muted-foreground`}>Belum ada user.</li>}
              </ul>
            </Section>

            <Section
              title="Domain dan alamat"
              description="Email ke alamat yang tidak ada di sini ditolak."
            >
              {owner && (
                <AddForm
                  label="Domain baru"
                  placeholder="domainku.com"
                  onAdd={async (v) => {
                    await api.admin.addDomain(v)
                    await changed()
                  }}
                />
              )}
              {data.domains.length === 0 && <p className="text-sm text-muted-foreground">Belum ada domain.</p>}
              {data.domains.map((d) => {
                const addresses = data.addresses.filter((a) => a.domain === d)
                return (
                  <div key={d} className="flex flex-col rounded-lg border">
                    <div className={`${ROW} border-b`}>
                      <h3 className="min-w-0 flex-1 truncate font-medium">{d}</h3>
                      {owner && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label={`Hapus domain ${d}`}
                          disabled={addresses.length > 0}
                          title={addresses.length > 0 ? "Hapus dulu semua alamatnya" : undefined}
                          onClick={() => void run(() => api.admin.deleteDomain(d))}
                        >
                          <Trash2Icon />
                        </Button>
                      )}
                    </div>
                    <ul className="divide-y">
                      {addresses.map((a) => (
                        <li key={a.address} className={ROW}>
                          <span className="min-w-0 flex-1 truncate" title={a.address}>
                            {a.address}
                            {a.primary && <span className="text-muted-foreground"> · utama</span>}
                          </span>
                          <span className="max-w-[45%] truncate text-muted-foreground" title={a.users.join(", ")}>
                            {a.users.join(", ") || "Belum ada user"}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Hapus ${a.address}`}
                            disabled={a.primary}
                            title={a.primary ? "Email utama seseorang, tidak bisa dihapus" : undefined}
                            onClick={() =>
                              setAsk({
                                title: `Hapus ${a.address}?`,
                                text: "Email baru ke alamat ini ditolak. Email lama tidak terlihat lagi sampai alamatnya kamu buat ulang.",
                                action: "Hapus",
                                run: () => api.admin.deleteAddress(a.address),
                              })
                            }
                          >
                            <Trash2Icon />
                          </Button>
                        </li>
                      ))}
                    </ul>
                    <div className="border-t p-2">
                      <AddForm
                        label={`Alamat baru di ${d}`}
                        placeholder={`nama (untuk nama@${d})`}
                        onAdd={async (v) => {
                          await api.admin.addAddress(`${v.trim().replace(new RegExp(`@${d.replaceAll(".", "\\.")}$`, "i"), "")}@${d}`)
                          await changed()
                        }}
                      />
                    </div>
                  </div>
                )
              })}
            </Section>
          </>
        )}
      </div>

      <Dialog open={editing !== null} onOpenChange={(o) => !o && setEditing(null)}>
        <DialogContent className="max-h-[90svh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>{editing === "new" ? "Buat akun" : "Ubah akun"}</DialogTitle>
            <DialogDescription>User hanya melihat email ke alamat miliknya.</DialogDescription>
          </DialogHeader>
          {editing && data && (
            <UserForm
              member={editing === "new" ? null : editing}
              self={self}
              data={data}
              onSaved={async (g) => {
                setEditing(null)
                if (g) setGranted(g)
                await changed()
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
                void changed()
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

      <AlertDialog open={ask !== null} onOpenChange={(o) => !o && setAsk(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ask?.title}</AlertDialogTitle>
            <AlertDialogDescription>{ask?.text}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction onClick={() => ask && void run(ask.run)}>{ask?.action}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  )
}
