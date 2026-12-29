import { Trash2Icon } from "lucide-react"
import { useEffect, useState, type FormEvent } from "react"

import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { api, type Rule } from "@/lib/api"

const ACTION = { block: "Ditolak untuk semua", spam: "Ke folder Spam", allow: "Dipercaya" }

function describe(value: string) {
  const [kind, address] = [value.slice(0, value.indexOf(":")), value.slice(value.indexOf(":") + 1)]
  if (kind === "to") return `Ke ${address}`
  return address.startsWith("@") ? `Semua dari ${address}` : `Dari ${address}`
}

function Rules() {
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
      <form className="flex gap-2" onSubmit={add}>
        <Input
          value={address}
          onChange={(e) => setAddress(e.target.value)}
          placeholder="nama@contoh.com atau @contoh.com"
          aria-label="Alamat atau domain pengirim"
          required
        />
        <Button type="submit">Blokir</Button>
      </form>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {rules?.length === 0 && <p className="text-sm text-muted-foreground">Belum ada aturan.</p>}
      <ul className="-mx-1 max-h-80 divide-y overflow-y-auto px-1">
        {rules?.map((r) => (
          <li key={`${r.global} ${r.value}`} className="flex items-center gap-2 py-2 text-sm">
            <span className="min-w-0 flex-1 truncate" title={describe(r.value)}>
              {describe(r.value)}
            </span>
            <Badge variant={r.action === "block" ? "destructive" : "secondary"}>{ACTION[r.action]}</Badge>
            <Button
              variant="ghost"
              size="icon"
              aria-label={`Hapus aturan ${describe(r.value)}`}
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

export function RulesDialog(props: { admin: boolean; open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Aturan blokir</DialogTitle>
          <DialogDescription>
            {props.admin
              ? "Blokir darimu berlaku untuk semua user dan sampai ke Cloudflare bersama email masuk berikutnya. Sebelum itu, emailnya masuk folder Spam."
              : "Email dari pengirim ini masuk folder Spam milikmu."}
          </DialogDescription>
        </DialogHeader>
        <Rules />
      </DialogContent>
    </Dialog>
  )
}
