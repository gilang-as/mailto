import { Trash2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { api, type Rule } from "@/lib/api"
import { tr } from "@/lib/i18n"

const ACTION = { block: tr("Ditolak untuk semua"), spam: tr("Ke folder Spam"), allow: tr("Dipercaya") }

function describe(value: string) {
  const [kind, address] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)]
  if (kind === "to") return tr("Ke {0}", address)
  return address.startsWith("@") ? tr("Semua dari {0}", address) : tr("Dari {0}", address)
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
          ? tr("Blokir darimu berlaku untuk semua orang. Cloudflare ikut menolaknya setelah email masuk berikutnya; sebelum itu, emailnya masuk folder Spam.")
          : tr("Email dari pengirim yang kamu blokir masuk ke folder Spam milikmu. Orang lain tidak terpengaruh.")}
      </p>
      <form className="flex gap-2" onSubmit={add}>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder={tr("nama@contoh.com atau @contoh.com")}
          aria-label={tr("Alamat atau domain pengirim")}
          required
        />
        <Button type="submit">{tr("Blokir")}</Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {rules?.length === 0 && (
        <p className="text-sm text-muted-foreground">{tr("Belum ada yang diblokir. Kamu juga bisa memblokir langsung dari email yang sedang dibuka.")}</p>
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
              aria-label={tr("Hapus aturan {0}", describe(r.value))}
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
