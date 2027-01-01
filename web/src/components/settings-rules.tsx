import { Trash2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, type Rule } from "@/lib/api"
import { tr } from "@/lib/i18n"

const ACTION = { block: tr("Rejected for everyone"), spam: tr("To the Spam folder"), allow: tr("Trusted") }

function describe(value: string) {
  const [kind, address] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)]
  if (kind === "to") return tr("To {0}", address)
  return address.startsWith("@") ? tr("Everyone at {0}", address) : tr("From {0}", address)
}

export function SettingsRules({ owner }: { owner: boolean }) {
  const [rules, setRules] = useState<Rule[] | null>(null)
  const [address, setAddress] = useState("")
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    api.rules().then(setRules, (e: Error) => setError(e.message))
  }, [])

  const change = async (action: Promise<void>) => {
    try {
      await action
      setRules(await api.rules())
      setError(null)
      return true
    } catch (e) {
      setError((e as Error).message)
      return false
    }
  }

  const add = async (e: FormEvent) => {
    e.preventDefault()
    if (await change(api.addBlock(`from:${address.trim()}`))) setAddress("")
  }

  return (
    <>
      <p className="text-sm text-muted-foreground">
        {owner
          ? tr("Your blocks apply to everyone. Cloudflare starts rejecting after the next email arrives; until then, blocked mail goes to Spam.")
          : tr("Mail from senders you block goes to your own Spam folder. Other people are not affected.")}
      </p>
      <form className="flex gap-2" onSubmit={add}>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder={tr("name@example.com or @example.com")}
          aria-label={tr("Sender address or domain")}
          required
        />
        <Button type="submit">{tr("Block")}</Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {rules?.length === 0 && (
        <p className="text-sm text-muted-foreground">{tr("Nothing is blocked yet. You can also block a sender from an open email.")}</p>
      )}
      <ul className={rules?.length ? "divide-y rounded-xl border" : undefined}>
        {rules?.map((r) => (
          <li key={`${r.global} ${r.value}`} className="flex items-center gap-2 py-2 pr-2 pl-4 text-sm">
            <span className="min-w-0 flex-1 truncate" title={describe(r.value)}>
              {describe(r.value)}
            </span>
            <Badge variant={r.action === "block" ? "destructive" : "secondary"}>{ACTION[r.action]}</Badge>
            <Button
              variant="ghost"
              size="icon"
              aria-label={tr("Delete rule {0}", describe(r.value))}
              onClick={() => void change(api.removeRule(r))}
            >
              <Trash2Icon />
            </Button>
          </li>
        ))}
      </ul>
    </>
  )
}
