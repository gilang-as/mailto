import { CheckIcon, PlusIcon, XIcon } from "lucide-react"
import { useId, useState } from "react"

import { Field, FormError } from "@/components/field"
import { Avatar, CopyField, SELECT } from "@/components/settings-parts"
import { CopyButton } from "@/components/copy-button"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace, type Granted } from "@/hooks/use-workspace"
import { api, type AccessMode, type Member, type Overview, type Role, type UserInput } from "@/lib/api"
import { isTaken, ROLES, suggestNames } from "@/lib/people"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

const INPUT = { autoCapitalize: "none", autoComplete: "off", spellCheck: false } as const

/** nama [@domain ▾], supaya orang tidak perlu mengetik domainnya. */
export function AddressInput(props: {
  label: string
  local: string
  domain: string
  domains: string[]
  /** Pilihan tambahan di bawah daftar domain. */
  other?: { value: string; label: string }
  invalid?: boolean
  describedBy?: string
  required?: boolean
  onLocal: (v: string) => void
  onDomain: (v: string) => void
  onEnter?: () => void
}) {
  const change = (v: string) => {
    // Alamat lengkap yang ditempel langsung dipecah.
    const [local, domain] = v.trim().toLowerCase().split("@")
    props.onLocal(local)
    if (domain && props.domains.includes(domain)) props.onDomain(domain)
  }
  return (
    <div className="flex">
      <Input
        {...INPUT}
        className="min-w-0 flex-1 rounded-r-none focus-visible:z-10"
        aria-label={props.label}
        aria-invalid={props.invalid}
        aria-describedby={props.describedBy}
        placeholder={tr("nama")}
        value={props.local}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key !== "Enter" || !props.onEnter) return
          e.preventDefault()
          props.onEnter()
        }}
        required={props.required}
      />
      <select
        className={cn(SELECT, "-ml-px h-8 w-auto max-w-[60%] min-w-0 rounded-l-none focus-visible:z-10")}
        aria-label={tr("Domain untuk {0}", props.label.toLowerCase())}
        value={props.domain}
        onChange={(e) => props.onDomain(e.target.value)}
      >
        {props.domains.map((d) => (
          <option key={d} value={d}>
            @{d}
          </option>
        ))}
        {props.other && <option value={props.other.value}>{props.other.label}</option>}
      </select>
    </div>
  )
}

/** Pilihan yang bisa dinyalakan dan dimatikan. */
export function Choices(props: { label: string; hint?: string; items: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const [query, setQuery] = useState("")
  const q = query.trim().toLowerCase()
  const shown = props.items.filter((i) => i.label.toLowerCase().includes(q) || i.id.includes(q))
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{props.label}</legend>
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
      {props.items.length > 10 && (
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Cari")} aria-label={tr("Cari {0}", props.label.toLowerCase())} />
      )}
      <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto p-0.5">
        {shown.map((i) => {
          const on = props.value.includes(i.id)
          return (
            <button
              key={i.id}
              type="button"
              aria-pressed={on}
              onClick={() => props.onChange(on ? props.value.filter((v) => v !== i.id) : [...props.value, i.id])}
              className={cn(
                "flex max-w-full items-center gap-1 rounded-full border px-2.5 py-1 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                on && "border-primary bg-accent font-medium hover:bg-accent"
              )}
            >
              {on ? <CheckIcon className="size-3.5 shrink-0" aria-hidden /> : <PlusIcon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              <span className="truncate">{i.label}</span>
            </button>
          )
        })}
      </div>
    </fieldset>
  )
}

function Cards<T extends string>(props: { label: string; value: T; options: { id: T; label: string; hint: string }[]; disabled?: boolean; onChange: (v: T) => void }) {
  const name = useId()
  return (
    <fieldset className="text-sm" disabled={props.disabled}>
      <legend className="mb-1.5 font-medium">{props.label}</legend>
      <div className="grid gap-2 sm:grid-cols-[repeat(auto-fit,minmax(8rem,1fr))]">
        {props.options.map((o) => (
          <label
            key={o.id}
            className="flex cursor-pointer flex-col rounded-lg border p-2.5 has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50 has-disabled:cursor-default has-disabled:opacity-60"
          >
            <span className="flex items-center gap-2 font-medium">
              <input type="radio" name={name} className="size-4 shrink-0 accent-primary" checked={props.value === o.id} onChange={() => props.onChange(o.id)} />
              {o.label}
            </span>
            <span className="text-xs text-muted-foreground">{o.hint}</span>
          </label>
        ))}
      </div>
    </fieldset>
  )
}

const ACCESS: { id: AccessMode; label: string; hint: string }[] = [
  { id: "link", label: tr("Link undangan"), hint: tr("Ia membuat password sendiri lewat link.") },
  { id: "password", label: tr("Password sementara"), hint: tr("Ia langsung masuk, lalu wajib menggantinya.") },
]

/** Alamat selain email utama. Yang belum ada dibuat sekalian saat disimpan. */
function ExtraAddresses({ data, login, value, member, domains, onChange }: { data: Overview; login: string; value: string[]; member?: Member; domains: string[]; onChange: (v: string[]) => void }) {
  const [local, setLocal] = useState("")
  const [domain, setDomain] = useState(domains[0])
  const address = `${local}@${domain}`
  const found = data.addresses.find((a) => a.address === address)
  const problem = address === login || value.includes(address) ? tr("Sudah ada di daftar.") : found?.primary && address !== member?.login ? tr("Itu email utama orang lain.") : null
  const add = () => {
    if (!local || problem) return
    onChange([...value, address])
    setLocal("")
  }
  // Email utama orang lain tidak bisa dibagi, jadi tidak ditawarkan.
  const shared = data.addresses.filter((a) => a.address !== login && !a.primary && !value.includes(a.address))
  return (
    <div className="flex flex-col gap-2">
      <div>
        <p className="text-sm font-medium">{tr("Alamat lain yang ia baca")}</p>
        <p className="text-xs text-muted-foreground">{tr("Tidak wajib. Misalnya sales atau halo. Boleh dibaca beberapa orang.")}</p>
      </div>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((a) => (
            <li key={a} className="flex max-w-full items-center gap-1 rounded-full border border-primary bg-accent py-0.5 pr-1 pl-2.5 text-sm">
              <span className="truncate">{a}</span>
              {!data.addresses.some((x) => x.address === a) && <span className="shrink-0 text-xs text-muted-foreground">{tr("baru")}</span>}
              <button
                type="button"
                className="rounded-full p-0.5 outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label={tr("Lepas {0}", a)}
                onClick={() => onChange(value.filter((v) => v !== a))}
              >
                <XIcon className="size-3.5" />
              </button>
            </li>
          ))}
        </ul>
      )}
      <div className="flex gap-2">
        <div className="min-w-0 flex-1">
          <AddressInput label={tr("Alamat lain")} local={local} domain={domain} domains={domains} onLocal={setLocal} onDomain={setDomain} onEnter={add} />
        </div>
        <Button type="button" variant="outline" onClick={add} disabled={!local || problem !== null}>
          <PlusIcon />{tr(" Tambah")}
        </Button>
      </div>
      {local && problem && <p className="text-xs text-destructive">{problem}</p>}
      {shared.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto p-0.5" role="group" aria-label={tr("Alamat yang sudah ada")}>
          {shared.map((a) => (
            <button
              key={a.address}
              type="button"
              className="flex max-w-full items-center gap-1 rounded-full border border-dashed px-2.5 py-0.5 text-sm text-muted-foreground outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => onChange([...value, a.address])}
            >
              <PlusIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{a.address}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

const OTHER = "lain"

export function PersonForm({ data, member, domain: startDomain, address, onDone }: { data: Overview; member?: Member; domain?: string; address?: string; onDone: (granted?: Granted) => void }) {
  const { user: self, owner, reload, go } = useWorkspace()
  const isSelf = member?.id === self.id
  const domains = data.domains
  const at = member?.login.lastIndexOf("@") ?? -1
  const memberDomain = member && at > 0 && domains.includes(member.login.slice(at + 1)) ? member.login.slice(at + 1) : null

  const [name, setName] = useState(member?.name ?? "")
  /** `null`: masih mengikuti nama. */
  const [typed, setTyped] = useState<string | null>(member && memberDomain ? member.login.slice(0, at) : null)
  const [domain, setDomain] = useState(member ? (memberDomain ?? OTHER) : startDomain && domains.includes(startDomain) ? startDomain : (domains[0] ?? OTHER))
  const [outside, setOutside] = useState(member && !memberDomain ? member.login : "")
  const [role, setRole] = useState<Role>(member?.role ?? "user")
  const [extra, setExtra] = useState<string[]>(member ? member.addresses.filter((a) => a !== member.login) : address ? [address] : [])
  const [manage, setManage] = useState<string[]>(member?.role === "admin" ? member.manage_domains : domain === OTHER ? [] : [domain])
  const [create, setCreate] = useState<string[]>(member?.create_domains ?? [])
  const [max, setMax] = useState(member?.max_addresses || 5)
  const [disabled, setDisabled] = useState(member?.disabled ?? false)
  const [mode, setMode] = useState<AccessMode>("link")

  const ideas = suggestNames(name)
  const free = ideas.filter((n) => !isTaken(data, `${n}@${domain}`, member))
  const local = typed ?? free[0] ?? ideas[0] ?? ""
  const login = domain === OTHER ? outside.trim().toLowerCase() : local ? `${local}@${domain}` : ""
  const taken = login !== "" && isTaken(data, login, member)
  const legacy = member !== undefined && !member.login.includes("@")

  const save = useSubmit(async () => {
    const input: UserInput = {
      login,
      name,
      role,
      disabled,
      manage_domains: role === "admin" ? manage : [],
      create_domains: role === "user" ? create : [],
      max_addresses: role === "user" && create.length > 0 ? max : 0,
      addresses: extra.filter((a) => a !== login),
    }
    if (member) {
      await api.admin.updateUser(member.id, input)
      onDone()
    } else onDone({ name: name.trim(), login, access: await api.admin.createUser(input, mode) })
    await reload()
  })

  if (!member && domains.length === 0)
    return (
      <div className="flex flex-col gap-3 text-sm">
        <p>{tr("Emailnya dibuat di domainmu, jadi hubungkan satu domain dulu.")}</p>
        {owner && (
          <Button
            onClick={() => {
              onDone()
              go("connect")
            }}
          >
            {tr("Hubungkan domain")}
          </Button>
        )}
      </div>
    )

  return (
    <form className="flex min-w-0 flex-col gap-5" onSubmit={save.submit}>
      <div className="flex items-center gap-3 rounded-xl bg-muted p-3" aria-hidden>
        <Avatar name={name} className="size-11 text-lg" />
        <div className="min-w-0">
          <p className="truncate font-medium">{name || tr("Nama orang")}</p>
          <p className="truncate text-sm text-muted-foreground">{login || tr("emailnya dibuat otomatis")}</p>
        </div>
      </div>

      <Field label={tr("Nama")} placeholder={tr("Budi Santoso")} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" required />

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{tr("Email utama")}</p>
        {domains.length > 0 && (
          <AddressInput
            label={tr("Email utama")}
            local={domain === OTHER ? "" : local}
            domain={domain}
            domains={domains}
            other={role === "super" || domain === OTHER ? { value: OTHER, label: legacy ? tr("Username lama") : tr("Email di luar Mailto") } : undefined}
            invalid={taken}
            describedBy={tr("email-utama")}
            required={domain !== OTHER}
            onLocal={setTyped}
            onDomain={setDomain}
          />
        )}
        {domain === OTHER && (
          <Input {...INPUT} aria-label={tr("Email untuk masuk")} placeholder={tr("nama@contoh.com")} value={outside} onChange={(e) => setOutside(e.target.value)} required />
        )}
        <p id="email-utama" className={cn("flex items-center gap-1 text-xs", taken ? "text-destructive" : "text-muted-foreground")}>
          {taken ? (
            tr("Sudah dipakai orang lain.")
          ) : legacy && domain === OTHER ? (
            tr("Akun ini masih memakai username lama. Ganti ke email supaya sama dengan yang lain.")
          ) : domain === OTHER ? (
            tr("Dipakai untuk masuk. Mailto tidak menerima email di alamat ini.")
          ) : login && login !== member?.login ? (
            <>
              <CheckIcon className="size-3.5 shrink-0" aria-hidden />{tr(" Tersedia, langsung dibuat saat disimpan.")}
            </>
          ) : (
            tr("Dipakai untuk masuk dan menerima email.")
          )}
        </p>
        {domain !== OTHER && !member && free.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr("Saran nama email")}>
            {free.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={n === local}
                onClick={() => setTyped(n)}
                className="rounded-full border px-2.5 py-0.5 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-accent"
              >
                {n}
              </button>
            ))}
          </div>
        )}
      </div>

      {domains.length > 0 && <ExtraAddresses data={data} login={login} value={extra} member={member} domains={domains} onChange={setExtra} />}

      {owner && (
        <Cards
          label={tr("Peran")}
          value={role}
          disabled={isSelf}
          options={(Object.keys(ROLES) as Role[]).map((id) => ({ id, ...ROLES[id] }))}
          onChange={(r) => {
            setRole(r)
            if (r !== "super" && domain === OTHER && !member) setDomain(domains[0])
          }}
        />
      )}
      {role === "admin" && <Choices label={tr("Domain yang ia urus")} items={domains.map((d) => ({ id: d, label: d }))} value={manage} onChange={setManage} />}
      {!member && <Cards label={tr("Cara masuk pertama kali")} value={mode} options={ACCESS} onChange={setMode} />}

      {(role === "user" || (member && !isSelf)) && (
        <details className="group rounded-lg border px-3 py-2 text-sm" open={create.length > 0 || disabled}>
          <summary className="cursor-pointer font-medium">{tr("Izin lainnya")}</summary>
          <div className="flex flex-col gap-4 pt-3 pb-1">
            {role === "user" && domains.length > 0 && (
              <Choices label={tr("Boleh membuat alamat sendiri di")} items={domains.map((d) => ({ id: d, label: d }))} value={create} onChange={setCreate} />
            )}
            {role === "user" && create.length > 0 && (
              <Field label={tr("Paling banyak alamat")} type="number" min={1} max={10000} required value={max || ""} onChange={(e) => setMax(Number(e.target.value))} />
            )}
            {member && !isSelf && (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />
                <span>
                  <span className="font-medium">{tr("Nonaktifkan")}</span>
                  <span className="block text-xs text-muted-foreground">{tr("Ia langsung keluar dan tidak bisa masuk. Emailnya tetap tersimpan.")}</span>
                </span>
              </label>
            )}
          </div>
        </details>
      )}

      <FormError>{save.error}</FormError>
      <Button type="submit" size="lg" disabled={save.busy || taken || !login}>
        {member ? tr("Simpan") : tr("Buat akun")}
      </Button>
    </form>
  )
}

export function AccessForm({ member, onDone }: { member: Member; onDone: (granted: Granted) => void }) {
  const { reload } = useWorkspace()
  const [mode, setMode] = useState<AccessMode>("link")
  const form = useSubmit(async () => {
    onDone({ name: member.name, login: member.login, access: await api.admin.renewAccess(member.id, mode) })
    await reload()
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <Cards label={tr("Cara masuk")} value={mode} options={ACCESS} onChange={setMode} />
      <p className="text-sm text-muted-foreground">
        {mode === "link"
          ? tr("Password lama tetap berlaku sampai link dipakai. Link sebelumnya tidak berlaku lagi.")
          : tr("Password lama langsung tidak berlaku, dan ia dikeluarkan dari semua perangkat.")}
      </p>
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        {tr("Buat")}
      </Button>
    </form>
  )
}

/** Semua yang perlu dikirim, dalam satu pesan siap salin. */
export function GrantedAccess({ granted, onAgain }: { granted: Granted; onAgain: () => void }) {
  const { name, login, access } = granted
  const { status } = useWorkspace()
  // Kalau inbox sudah terbuka dari internet, linknya bisa dipakai dari mana saja.
  const origin = status?.inbox.host ? `https://${status.inbox.host}` : location.origin
  const link = "token" in access ? `${origin}/#undangan=${access.token}` : null
  const message = link
    ? tr("Halo {0}, email barumu {1} sudah siap. Buka link ini untuk membuat password (berlaku 7 hari): {2}", name, login, link)
    : tr("Halo {0}, email barumu {1} sudah siap. Masuk di {2} dengan password sementara {3} (berlaku 7 hari), lalu buat password sendiri.", name, login, origin, "password" in access ? access.password : "")
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {link ? (
        <CopyField label={tr("Link undangan")} value={link} />
      ) : (
        <>
          <CopyField label="Email" value={login} />
          <CopyField label={tr("Password sementara")} value={"password" in access ? access.password : ""} />
        </>
      )}
      <div className="flex flex-col gap-1.5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium">{tr("Atau salin pesan lengkap")}</p>
          <CopyButton text={message} />
        </div>
        <p className="rounded-lg bg-muted p-3 wrap-anywhere">{message}</p>
      </div>
      <Button variant="outline" onClick={onAgain}>
        <PlusIcon />{tr(" Buat orang lain")}
      </Button>
    </div>
  )
}
