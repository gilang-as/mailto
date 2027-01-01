import { useEffect, useState } from "react"

import { FormError } from "@/components/field"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { api, type Activity } from "@/lib/api"
import { LOCALE, fromServer, tr } from "@/lib/i18n"

const PAGE = 50

const ACTIONS: Record<string, string> = {
  setup: tr("Created the first super admin"),
  "user.add": tr("Added person"),
  "user.edit": tr("Changed person"),
  "user.delete": tr("Deleted person"),
  "user.reset": tr("Gave new sign-in access to"),
  "address.add": tr("Added address"),
  "address.edit": tr("Set readers for"),
  "address.rename": tr("Renamed address"),
  "address.delete": tr("Deleted address"),
  "domain.add": tr("Added domain"),
  "domain.move": tr("Changed the account for domain"),
  "domain.delete": tr("Deleted domain"),
  "tunnel.add": tr("Added tunnel"),
  "tunnel.edit": tr("Changed tunnel"),
  "tunnel.start": tr("Started tunnel"),
  "tunnel.restart": tr("Reconnected tunnel"),
  "tunnel.stop": tr("Stopped tunnel"),
  "key.add": tr("Created AI key"),
  "key.delete": tr("Revoked AI key"),
  "tunnel.delete": tr("Deleted tunnel"),
  "source.add": tr("Added Cloudflare account"),
  "source.edit": tr("Changed Cloudflare account"),
  "source.renew": tr("Created a new secret for"),
  "source.delete": tr("Deleted Cloudflare account"),
  "totp.on": tr("Turned on two-step verification for"),
  "totp.off": tr("Turned off two-step verification for"),
  "totp.codes": tr("Created new recovery codes for"),
  "totp.reset": tr("Turned off two-step verification for##another person"),
  "app.update": tr("Updated Mailto to"),
  "inbox.open": tr("Opened the inbox to the internet at"),
  "inbox.close": tr("Closed the inbox to the internet"),
  "rule.add": tr("Blocked for everyone:"),
  "rule.delete": tr("Unblocked"),
}

const time = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "short" })

export function ActivityLog() {
  const [items, setItems] = useState<Activity[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    api.admin.activity().then(
      (page) => {
        setItems(page)
        setMore(page.length === PAGE)
      },
      (e: Error) => setError(e.message)
    )
  }, [])
  const older = useSubmit(async () => {
    const page = await api.admin.activity(items?.at(-1)?.id)
    setItems([...(items ?? []), ...page])
    setMore(page.length === PAGE)
  })
  return (
    <section className="flex flex-col gap-3">
      <FormError>{error ?? older.error}</FormError>
      {items && (
        <ul className="divide-y rounded-xl border text-sm">
          {items.map((a) => (
            <li key={a.id} className="flex flex-col gap-0.5 px-4 py-3">
              <p className="wrap-anywhere">
                {ACTIONS[a.action] ?? a.action} <strong className="font-medium">{a.target.replace(/^from:/, "")}</strong>
              </p>
              {a.detail && <p className="wrap-anywhere text-muted-foreground">{fromServer(a.detail)}</p>}
              <p className="text-xs wrap-anywhere text-muted-foreground">
                {a.actor} · <time dateTime={new Date(a.at * 1000).toISOString()}>{time.format(a.at * 1000)}</time>
              </p>
            </li>
          ))}
          {items.length === 0 && <li className="px-4 py-3 text-muted-foreground">{tr("No activity yet.")}</li>}
        </ul>
      )}
      {more && (
        <Button variant="outline" className="self-center" disabled={older.busy} onClick={() => void older.submit()}>
          {tr("Older")}
        </Button>
      )}
    </section>
  )
}
