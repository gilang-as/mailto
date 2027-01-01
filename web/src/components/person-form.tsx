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

/** name [@domain ▾], so people do not have to type the domain. */
export function AddressInput(props: {
  label: string
  local: string
  domain: string
  domains: string[]
  /** Extra choices below the list of domains. */
  other?: { value: string; label: string }
  invalid?: boolean
  describedBy?: string
  required?: boolean
  onLocal: (v: string) => void
  onDomain: (v: string) => void
  onEnter?: () => void
}) {
  const change = (v: string) => {
    // A full address that is pasted is split right away.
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
        placeholder={tr("name")}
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
        aria-label={tr("Domain for {0}", props.label.toLowerCase())}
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

/** A choice that can be turned on and off. */
export function Choices(props: { label: string; hint?: string; items: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  const [query, setQuery] = useState("")
  const q = query.trim().toLowerCase()
  const shown = props.items.filter((i) => i.label.toLowerCase().includes(q) || i.id.includes(q))
  return (
    <fieldset className="flex min-w-0 flex-col gap-1.5">
      <legend className="mb-1.5 text-sm font-medium">{props.label}</legend>
      {props.hint && <p className="text-xs text-muted-foreground">{props.hint}</p>}
      {props.items.length > 10 && (
        <Input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search")} aria-label={tr("Search {0}", props.label.toLowerCase())} />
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
  { id: "link", label: tr("Invite link"), hint: tr("They create their own password through a link.") },
  { id: "password", label: tr("Temporary password"), hint: tr("They sign in right away and must then change it.") },
]

/** Addresses besides the primary email. Those that do not exist yet are created when saving. */
function ExtraAddresses({ data, login, value, member, domains, onChange }: { data: Overview; login: string; value: string[]; member?: Member; domains: string[]; onChange: (v: string[]) => void }) {
  const [local, setLocal] = useState("")
  const [domain, setDomain] = useState(domains[0])
  const address = `${local}@${domain}`
  const found = data.addresses.find((a) => a.address === address)
  const problem = address === login || value.includes(address) ? tr("Already in the list.") : found?.primary && address !== member?.login ? tr("That is someone else's primary email.") : null
  const add = () => {
    if (!local || problem) return
    onChange([...value, address])
    setLocal("")
  }
  // Someone else's primary email cannot be shared, so it is not offered.
  const shared = data.addresses.filter((a) => a.address !== login && !a.primary && !value.includes(a.address))
  return (
    <div className="flex flex-col gap-2">
      <div>
        <p className="text-sm font-medium">{tr("Other addresses they read")}</p>
        <p className="text-xs text-muted-foreground">{tr("Optional. For example sales or hello. Several people can read the same one.")}</p>
      </div>
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-1.5">
          {value.map((a) => (
            <li key={a} className="flex max-w-full items-center gap-1 rounded-full border border-primary bg-accent py-0.5 pr-1 pl-2.5 text-sm">
              <span className="truncate">{a}</span>
              {!data.addresses.some((x) => x.address === a) && <span className="shrink-0 text-xs text-muted-foreground">{tr("new")}</span>}
              <button
                type="button"
                className="rounded-full p-0.5 outline-none hover:bg-background focus-visible:ring-3 focus-visible:ring-ring/50"
                aria-label={tr("Remove {0}", a)}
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
          <AddressInput label={tr("Another address")} local={local} domain={domain} domains={domains} onLocal={setLocal} onDomain={setDomain} onEnter={add} />
        </div>
        <Button type="button" variant="outline" onClick={add} disabled={!local || problem !== null}>
          <PlusIcon />{tr(" Add")}
        </Button>
      </div>
      {local && problem && <p className="text-xs text-destructive">{problem}</p>}
      {shared.length > 0 && (
        <div className="flex max-h-24 flex-wrap gap-1.5 overflow-y-auto p-0.5" role="group" aria-label={tr("Existing addresses")}>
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
  /** `null`: still follows the name. */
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
        <p>{tr("Their email is created in your domain, so connect a domain first.")}</p>
        {owner && (
          <Button
            onClick={() => {
              onDone()
              go("connect")
            }}
          >
            {tr("Connect a domain")}
          </Button>
        )}
      </div>
    )

  return (
    <form className="flex min-w-0 flex-col gap-5" onSubmit={save.submit}>
      <div className="flex items-center gap-3 rounded-xl bg-muted p-3" aria-hidden>
        <Avatar name={name} className="size-11 text-lg" />
        <div className="min-w-0">
          <p className="truncate font-medium">{name || tr("The person's name")}</p>
          <p className="truncate text-sm text-muted-foreground">{login || tr("the email is created for you")}</p>
        </div>
      </div>

      <Field label={tr("Name")} placeholder={tr("Alex Morgan")} value={name} onChange={(e) => setName(e.target.value)} maxLength={100} autoComplete="off" required />

      <div className="flex flex-col gap-1.5">
        <p className="text-sm font-medium">{tr("Primary email")}</p>
        {domains.length > 0 && (
          <AddressInput
            label={tr("Primary email")}
            local={domain === OTHER ? "" : local}
            domain={domain}
            domains={domains}
            other={role === "super" || domain === OTHER ? { value: OTHER, label: legacy ? tr("Old username") : tr("An email outside Mailto") } : undefined}
            invalid={taken}
            describedBy={tr("primary-email")}
            required={domain !== OTHER}
            onLocal={setTyped}
            onDomain={setDomain}
          />
        )}
        {domain === OTHER && (
          <Input {...INPUT} aria-label={tr("Email for signing in")} placeholder={tr("name@example.com")} value={outside} onChange={(e) => setOutside(e.target.value)} required />
        )}
        <p id="primary-email" className={cn("flex items-center gap-1 text-xs", taken ? "text-destructive" : "text-muted-foreground")}>
          {taken ? (
            tr("Already used by someone else.")
          ) : legacy && domain === OTHER ? (
            tr("This account still uses an old username. Change it to an email to match the others.")
          ) : domain === OTHER ? (
            tr("Used to sign in. Mailto does not receive mail at this address.")
          ) : login && login !== member?.login ? (
            <>
              <CheckIcon className="size-3.5 shrink-0" aria-hidden />{tr(" Available. It is created when you save.")}
            </>
          ) : (
            tr("Used to sign in and to receive mail.")
          )}
        </p>
        {domain !== OTHER && !member && free.length > 1 && (
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr("Suggested email names")}>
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
          label={tr("Role")}
          value={role}
          disabled={isSelf}
          options={(Object.keys(ROLES) as Role[]).map((id) => ({ id, ...ROLES[id] }))}
          onChange={(r) => {
            setRole(r)
            if (r !== "super" && domain === OTHER && !member) setDomain(domains[0])
          }}
        />
      )}
      {role === "admin" && <Choices label={tr("Domains they manage")} items={domains.map((d) => ({ id: d, label: d }))} value={manage} onChange={setManage} />}
      {!member && <Cards label={tr("How they sign in the first time")} value={mode} options={ACCESS} onChange={setMode} />}

      {(role === "user" || (member && !isSelf)) && (
        <details className="group rounded-lg border px-3 py-2 text-sm" open={create.length > 0 || disabled}>
          <summary className="cursor-pointer font-medium">{tr("More permissions")}</summary>
          <div className="flex flex-col gap-4 pt-3 pb-1">
            {role === "user" && domains.length > 0 && (
              <Choices label={tr("May create their own addresses in")} items={domains.map((d) => ({ id: d, label: d }))} value={create} onChange={setCreate} />
            )}
            {role === "user" && create.length > 0 && (
              <Field label={tr("Maximum number of addresses")} type="number" min={1} max={10000} required value={max || ""} onChange={(e) => setMax(Number(e.target.value))} />
            )}
            {member && !isSelf && (
              <label className="flex items-start gap-2">
                <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-primary" checked={disabled} onChange={(e) => setDisabled(e.target.checked)} />
                <span>
                  <span className="font-medium">{tr("Disable")}</span>
                  <span className="block text-xs text-muted-foreground">{tr("They are signed out at once and cannot sign in. Their mail is kept.")}</span>
                </span>
              </label>
            )}
          </div>
        </details>
      )}

      <FormError>{save.error}</FormError>
      <Button type="submit" size="lg" disabled={save.busy || taken || !login}>
        {member ? tr("Save") : tr("Create account")}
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
      <Cards label={tr("How they sign in")} value={mode} options={ACCESS} onChange={setMode} />
      <p className="text-sm text-muted-foreground">
        {mode === "link"
          ? tr("The old password keeps working until the link is used. Earlier links stop working.")
          : tr("The old password stops working at once, and they are signed out on all devices.")}
      </p>
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        {tr("Create")}
      </Button>
    </form>
  )
}

/** Everything that has to be sent, in one message ready to copy. */
export function GrantedAccess({ granted, onAgain }: { granted: Granted; onAgain: () => void }) {
  const { name, login, access } = granted
  const origin = location.origin
  const link = "token" in access ? `${origin}/#invite=${access.token}` : null
  const message = link
    ? tr("Hi {0}, your new email {1} is ready. Open this link to create a password (valid for 7 days): {2}", name, login, link)
    : tr("Hi {0}, your new email {1} is ready. Sign in at {2} with the temporary password {3} (valid for 7 days), then create your own.", name, login, origin, "password" in access ? access.password : "")
  return (
    <div className="flex min-w-0 flex-col gap-4">
      {link ? (
        <CopyField label={tr("Invite link")} value={link} />
      ) : (
        <>
          <CopyField label="Email" value={login} />
          <CopyField label={tr("Temporary password")} value={"password" in access ? access.password : ""} />
        </>
      )}
      <div className="flex flex-col gap-1.5 text-sm">
        <div className="flex items-center justify-between gap-2">
          <p className="font-medium">{tr("Or copy the whole message")}</p>
          <CopyButton text={message} />
        </div>
        <p className="rounded-lg bg-muted p-3 wrap-anywhere">{message}</p>
      </div>
      <Button variant="outline" onClick={onAgain}>
        <PlusIcon />{tr(" Add another person")}
      </Button>
    </div>
  )
}
