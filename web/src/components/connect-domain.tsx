import { CheckIcon, CloudIcon, PlusIcon } from "lucide-react"
import { useState } from "react"

import { CloudflareGuide } from "@/components/cloudflare-guide"
import { Field, FormError } from "@/components/field"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Source } from "@/lib/api"
import { cleanHost } from "@/lib/cloudflare"
import { neverSeen, sourceState } from "@/lib/health"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

const NEW = ""

function AccountChoice({ sources, value, onChange }: { sources: Source[]; value: string; onChange: (id: string) => void }) {
  const options = [
    ...sources.map((s) => ({ id: s.id, icon: CloudIcon, label: s.name, hint: neverSeen(s) ? tr("Setup is not finished") : tr("Already connected, only a few steps left") })),
    { id: NEW, icon: PlusIcon, label: tr("Another account"), hint: tr("Guided from the start") },
  ]
  return (
    <fieldset>
      <legend className="mb-1.5 text-sm font-medium">{tr("Which Cloudflare account is this domain in?")}</legend>
      <div className="grid gap-2 @lg:grid-cols-2">
        {options.map(({ icon: Icon, ...o }) => (
          <label
            key={o.id}
            className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
          >
            <input type="radio" name="account" className="sr-only" checked={value === o.id} onChange={() => onChange(o.id)} />
            <Icon className="size-5 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1">
              <span className="block font-medium wrap-anywhere">{o.label}</span>
              <span className="block text-xs text-muted-foreground">{o.hint}</span>
            </span>
            {value === o.id && <CheckIcon className="size-4 shrink-0" aria-hidden />}
          </label>
        ))}
      </div>
    </fieldset>
  )
}

/** One flow for everything: domain, account, tunnel, until the first email arrives. `arg` holds a domain or `account:<id>`. */
export function ConnectDomain({ arg }: { arg: string | null }) {
  const { status, summary, data, reload, go } = useWorkspace()
  const sources = status?.sources ?? []
  const preset = arg?.startsWith("account:") ? arg.slice(5) : null
  const name = preset === null ? arg : null
  const info = summary?.domains.find((d) => d.name === name)
  const [typed, setTyped] = useState("")
  const [choice, setChoice] = useState<string | null>(null)
  const [account, setAccount] = useState("")
  /** Only on this page, to put the Worker code together. */
  const [secret, setSecret] = useState<{ source: string; value: string } | null>(null)

  const picked = choice ?? preset ?? sources.find((s) => !neverSeen(s))?.id ?? sources[0]?.id ?? NEW
  const form = useSubmit(async () => {
    const domain = name ?? cleanHost(typed).replace(/^www\./, "")
    if (picked === NEW) {
      const made = await api.admin.addSource({ name: account, tunnel: null, domains: [domain] })
      setSecret({ source: made.id, value: made.secret })
    } else if (data?.domains.includes(domain)) await api.admin.moveDomain(domain, picked)
    else await api.admin.addDomain(domain, picked)
    await reload()
    go("connect", domain)
  })

  if (!status?.sources || !summary || !data) return <Skeleton className="h-64 w-full" />

  const source = sources.find((s) => s.id === info?.source)
  if (name && info && source)
    return (
      <CloudflareGuide
        key={name}
        domain={info}
        source={source}
        secret={secret?.source === source.id ? secret.value : ""}
        onSecret={(value) => setSecret({ source: source.id, value })}
      />
    )

  return (
    <form className="flex max-w-2xl flex-col gap-6" onSubmit={form.submit}>
      {name ? (
        <p className="text-sm">
          <strong>{name}</strong>{tr(" is already added. Just choose its account.")}
        </p>
      ) : (
        <Field
          label={tr("Domain name")}
          hint={tr("A domain you have in Cloudflare. Leave out www.")}
          placeholder={tr("example.com")}
          className={cn("h-11 text-base")}
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
        />
      )}
      {sources.length > 0 && <AccountChoice sources={sources} value={picked} onChange={setChoice} />}
      {picked === NEW ? (
        <Field
          label={tr("A name for the Cloudflare account")}
          hint={tr("Anything that helps you remember which one it is, such as Shop or Office. Your Cloudflare password is not needed.")}
          value={account}
          onChange={(e) => setAccount(e.target.value)}
          maxLength={50}
          autoComplete="off"
          required
        />
      ) : (
        <p className="text-sm text-muted-foreground">{sources.filter((s) => s.id === picked).map((s) => sourceState(s).text)}</p>
      )}
      <FormError>{form.error}</FormError>
      <Button type="submit" size="lg" className="w-fit" disabled={form.busy}>
        {tr("Continue")}
      </Button>
    </form>
  )
}
