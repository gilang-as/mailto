import { CheckIcon, CloudIcon } from "lucide-react"
import { useState } from "react"

import { AccountGuide } from "@/components/account-guide"
import { DomainGuide } from "@/components/domain-guide"
import { Field, FormError } from "@/components/field"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Source } from "@/lib/api"
import { cleanHost } from "@/lib/cloudflare"
import { neverSeen, sourceState } from "@/lib/health"
import { tr } from "@/lib/i18n"

function NewAccount({ onSecret }: { onSecret: (source: string, value: string) => void }) {
  const { reload, go } = useWorkspace()
  const [name, setName] = useState("")
  const form = useSubmit(async () => {
    const made = await api.admin.addSource({ name, tunnel: null, domains: [] })
    onSecret(made.id, made.secret)
    await reload()
    go("connect", `setup:${made.id}`)
  })
  return (
    <form className="flex max-w-2xl flex-col gap-6" onSubmit={form.submit}>
      <Field
        label={tr("A name for the Cloudflare account")}
        hint={tr("Anything that helps you remember which one it is, such as Shop or Office. Your Cloudflare password is not needed.")}
        className="h-11 text-base"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={50}
        autoComplete="off"
        autoFocus
        required
      />
      <FormError>{form.error}</FormError>
      <Button type="submit" size="lg" className="w-fit" disabled={form.busy}>
        {tr("Continue")}
      </Button>
    </form>
  )
}

function NewDomain({ sources, known, preset }: { sources: Source[]; known: string | null; preset: string | null }) {
  const { data, reload, go } = useWorkspace()
  const [typed, setTyped] = useState("")
  const [choice, setChoice] = useState<string | null>(null)
  const picked = choice ?? preset ?? sources.find((s) => !neverSeen(s))?.id ?? sources[0].id
  const form = useSubmit(async () => {
    const domain = known ?? cleanHost(typed).replace(/^www\./, "")
    if (data?.domains.includes(domain)) await api.admin.moveDomain(domain, picked)
    else await api.admin.addDomain(domain, picked)
    await reload()
    go("connect", domain)
  })
  return (
    <form className="flex max-w-2xl flex-col gap-6" onSubmit={form.submit}>
      {known ? (
        <p className="text-sm">
          <strong>{known}</strong>{tr(" is already added. Just choose its account.")}
        </p>
      ) : (
        <Field
          label={tr("Domain name")}
          hint={tr("A domain you have in Cloudflare. Leave out www.")}
          placeholder={tr("example.com")}
          className="h-11 text-base"
          value={typed}
          onChange={(e) => setTyped(e.target.value)}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          autoFocus
          required
        />
      )}
      {!preset && (
        <fieldset>
          <legend className="mb-1.5 text-sm font-medium">{tr("Which Cloudflare account is this domain in?")}</legend>
          <div className="grid gap-2 @lg:grid-cols-2">
            {sources.map((s) => (
              <label
                key={s.id}
                className="flex cursor-pointer items-center gap-3 rounded-xl border p-3 text-sm has-checked:border-primary has-checked:bg-accent has-focus-visible:ring-3 has-focus-visible:ring-ring/50"
              >
                <input type="radio" name="account" className="sr-only" checked={picked === s.id} onChange={() => setChoice(s.id)} />
                <CloudIcon className="size-5 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium wrap-anywhere">{s.name}</span>
                  <span className="block text-xs text-muted-foreground">{sourceState(s).text}</span>
                </span>
                {picked === s.id && <CheckIcon className="size-4 shrink-0" aria-hidden />}
              </label>
            ))}
          </div>
          <Button type="button" variant="link" className="mt-2 h-auto p-0" onClick={() => go("connect", "new")}>
            {tr("It is in another account")}
          </Button>
        </fieldset>
      )}
      <FormError>{form.error}</FormError>
      <Button type="submit" size="lg" className="w-fit" disabled={form.busy}>
        {tr("Continue")}
      </Button>
    </form>
  )
}

/**
 * Two short guides: one per Cloudflare account, then one per domain in it.
 * `arg`: `new` for an account, `setup:<id>` for its guide, `account:<id>` for a new domain in it, or a domain.
 */
export function Connect({ arg }: { arg: string | null }) {
  const { status, summary, data } = useWorkspace()
  /** Only on this page, to put the Worker code together. */
  const [secret, setSecret] = useState<{ source: string; value: string } | null>(null)
  if (!status?.sources || !summary || !data) return <Skeleton className="h-64 w-full" />

  const sources = status.sources
  const [, kind, id] = arg?.match(/^(setup|account):(.*)$/) ?? []
  const named = sources.find((s) => s.id === id)
  if (kind === "setup" && named)
    return (
      <AccountGuide
        key={named.id}
        source={named}
        secret={secret?.source === named.id ? secret.value : ""}
        onSecret={(value) => setSecret({ source: named.id, value })}
      />
    )
  if (arg === "new" || sources.length === 0) return <NewAccount onSecret={(source, value) => setSecret({ source, value })} />

  const domain = kind ? null : arg
  const info = summary.domains.find((d) => d.name === domain)
  const source = sources.find((s) => s.id === info?.source)
  if (info && source) return <DomainGuide key={info.name} domain={info} source={source} />
  return <NewDomain key={arg} sources={sources} known={info?.name ?? null} preset={named?.id ?? null} />
}
