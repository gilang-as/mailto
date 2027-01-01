import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useCallback, useEffect, useId, useState, type ReactNode } from "react"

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
import { api, type Member, type Overview, type Status, type UserInput } from "@/lib/api"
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

const EMPTY: UserInput = {
  username: "",
  name: "",
  admin: false,
  disabled: false,
  create_domains: [],
  max_addresses: 5,
  addresses: [],
}

function UserForm(props: {
  member: Member | null
  self: boolean
  data: Overview
  onSaved: (link?: { username: string; token: string }) => Promise<void>
}) {
  const { member, data } = props
  const [form, setForm] = useState<UserInput>(() => {
    if (!member) return EMPTY
    const { username, name, admin, disabled, create_domains, max_addresses, addresses } = member
    return { username, name, admin, disabled, create_domains, max_addresses, addresses }
  })
  const [create, setCreate] = useState(form.create_domains.length > 0)
  const change = (c: Partial<UserInput>) => setForm((f) => ({ ...f, ...c }))
  const save = useSubmit(async () => {
    const input = create ? form : { ...form, create_domains: [] }
    if (member) {
      await api.admin.updateUser(member.id, input)
      await props.onSaved()
    } else {
      const { token } = await api.admin.createUser(input)
      await props.onSaved({ username: input.username.trim().toLowerCase(), token })
    }
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={save.submit}>
      <Field label="Nama" value={form.name} onChange={(e) => change({ name: e.target.value })} maxLength={100} autoComplete="off" required />
      <Field
        label="Username"
        value={form.username}
        onChange={(e) => change({ username: e.target.value })}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        required
      />
      <CheckList
        label="Alamat email"
        empty="Belum ada alamat. Tambahkan di bagian Domain dan alamat."
        items={data.addresses.map((a) => a.address)}
        value={form.addresses}
        onChange={(addresses) => change({ addresses })}
      />
      <Check
        label="Admin"
        hint="Bisa mengatur semua user, domain, dan alamat."
        checked={form.admin}
        disabled={props.self}
        onChange={(admin) => change({ admin })}
      />
      {!form.admin && (
        <Check
          label="Boleh membuat alamat sendiri"
          hint="Hanya di domain yang dipilih."
          checked={create}
          onChange={setCreate}
        />
      )}
      {!form.admin && create && (
        <>
          <CheckList
            label="Domain yang diizinkan"
            empty="Belum ada domain."
            items={data.domains}
            value={form.create_domains}
            onChange={(create_domains) => change({ create_domains })}
          />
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
      {member && !props.self && (
        <Check
          label="Nonaktifkan"
          hint="User langsung keluar dan tidak bisa masuk. Emailnya tetap tersimpan."
          checked={form.disabled}
          onChange={(disabled) => change({ disabled })}
        />
      )}
      <FormError>{save.error}</FormError>
      <Button type="submit" disabled={save.busy}>
        {member ? "Simpan" : "Buat dan ambil link undangan"}
      </Button>
    </form>
  )
}

function LinkBox({ link }: { link: string }) {
  return (
    <div className="flex gap-2">
      <Input readOnly value={link} aria-label="Link undangan" onFocus={(e) => e.target.select()} />
      <CopyButton text={link} />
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

const PAGES = { people: "User dan domain", cloudflare: "Hubungkan Cloudflare" }

export function Console({ self, status, onChange }: { self: number; status: Status | null; onChange: () => Promise<void> }) {
  const [page, setPage] = useState<keyof typeof PAGES>("people")
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<Member | "new" | null>(null)
  const [link, setLink] = useState<{ username: string; url: string } | null>(null)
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
  const showLink = (username: string, token: string) =>
    setLink({ username, url: `${location.origin}/#undangan=${token}` })

  return (
    <div className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
        <nav className="flex gap-1 border-b" aria-label="Bagian console">
          {(Object.keys(PAGES) as (keyof typeof PAGES)[]).map((p) => (
            <button
              key={p}
              type="button"
              aria-current={p === page ? "page" : undefined}
              onClick={() => setPage(p)}
              className={cn(
                "-mb-px rounded-t-md border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50",
                p === page && "border-primary font-medium text-foreground"
              )}
            >
              {PAGES[p]}
            </button>
          ))}
        </nav>
        <FormError>{error}</FormError>
        {/* Tetap terpasang supaya isian panduan tidak hilang saat berpindah. */}
        <div hidden={page !== "cloudflare"}>
          <CloudflareGuide status={status} onAddresses={() => setPage("people")} />
        </div>
        {page === "people" && data && (
          <>
            <Section
              title="User"
              description="Tidak ada pendaftaran. User masuk lewat link undangan yang kamu kirim sendiri."
              action={
                <Button onClick={() => setEditing("new")}>
                  <PlusIcon /> Undang user
                </Button>
              }
            >
              <ul className="divide-y rounded-lg border">
                {data.users.map((u) => (
                  <li key={u.id} className={ROW}>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-1.5 font-medium">
                        <span className="truncate">{u.name}</span>
                        {u.admin && <Badge>Admin</Badge>}
                        {u.disabled && <Badge variant="destructive">Nonaktif</Badge>}
                        {u.pending && !u.disabled && <Badge variant="secondary">Menunggu</Badge>}
                      </p>
                      <p className="truncate text-muted-foreground" title={u.addresses.join(", ")}>
                        {u.username} · {u.addresses.length} alamat
                        {!u.admin && u.create_domains.length > 0 && ` · boleh membuat di ${u.create_domains.join(", ")}`}
                      </p>
                    </div>
                    {!u.disabled && u.id !== self && (
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() =>
                          setAsk({
                            title: u.pending ? `Buat ulang link untuk ${u.name}?` : `Reset password ${u.name}?`,
                            text: u.pending
                              ? "Link undangan yang lama tidak berlaku lagi."
                              : "Kamu mendapat link untuk dikirim ke user. Password lama tetap berlaku sampai link dipakai.",
                            action: "Buat link",
                            run: async () => showLink(u.username, (await api.admin.renewLink(u.id)).token),
                          })
                        }
                      >
                        {u.pending ? "Link baru" : "Reset password"}
                      </Button>
                    )}
                    <Button variant="ghost" size="icon" aria-label={`Ubah ${u.name}`} onClick={() => setEditing(u)}>
                      <PencilIcon />
                    </Button>
                    {u.id !== self && (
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
              </ul>
            </Section>

            <Section
              title="Domain dan alamat"
              description="Email ke alamat yang tidak ada di sini ditolak."
            >
              <AddForm
                label="Domain baru"
                placeholder="domainku.com"
                onAdd={async (v) => {
                  await api.admin.addDomain(v)
                  await changed()
                }}
              />
              {data.domains.length === 0 && <p className="text-sm text-muted-foreground">Belum ada domain.</p>}
              {data.domains.map((d) => {
                const addresses = data.addresses.filter((a) => a.domain === d)
                return (
                  <div key={d} className="flex flex-col rounded-lg border">
                    <div className={`${ROW} border-b`}>
                      <h3 className="min-w-0 flex-1 truncate font-medium">{d}</h3>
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
                    </div>
                    <ul className="divide-y">
                      {addresses.map((a) => (
                        <li key={a.address} className={ROW}>
                          <span className="min-w-0 flex-1 truncate" title={a.address}>
                            {a.address}
                          </span>
                          <span className="max-w-[45%] truncate text-muted-foreground" title={a.users.join(", ")}>
                            {a.users.join(", ") || "Belum ada user"}
                          </span>
                          <Button
                            variant="ghost"
                            size="icon"
                            aria-label={`Hapus ${a.address}`}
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
            <DialogTitle>{editing === "new" ? "Undang user" : "Ubah user"}</DialogTitle>
            <DialogDescription>User hanya melihat email untuk alamat yang dipilih di sini.</DialogDescription>
          </DialogHeader>
          {editing && data && (
            <UserForm
              member={editing === "new" ? null : editing}
              self={editing !== "new" && editing.id === self}
              data={data}
              onSaved={async (l) => {
                setEditing(null)
                if (l) showLink(l.username, l.token)
                await changed()
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      <Dialog open={link !== null} onOpenChange={(o) => !o && setLink(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Link untuk {link?.username}</DialogTitle>
            <DialogDescription>
              Kirim link ini ke user. Berlaku 7 hari, sekali pakai, dan tidak ditampilkan lagi setelah ditutup.
            </DialogDescription>
          </DialogHeader>
          {link && <LinkBox key={link.url} link={link.url} />}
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
