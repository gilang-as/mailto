import { AtSignIcon, GlobeIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Domain } from "@/lib/api"
import { tr } from "@/lib/i18n"

function greeting() {
  const h = new Date().getHours()
  return h < 4 ? tr("Good evening") : h < 11 ? tr("Good morning") : h < 15 ? tr("Good afternoon") : h < 19 ? tr("Good evening##late afternoon") : tr("Good evening")
}

const KEYS = [
  ["J", "K", tr("move between emails")],
  ["U", tr("mark as unread")],
  ["/", tr("search anything")],
]

/** Shown while no email is selected. */
export function MailHome({ domains, onAddress }: { domains: Domain[]; onAddress: (address: string) => void }) {
  const { user, owner, summary, go } = useWorkspace()
  const unread = domains.reduce((n, d) => n + d.unread, 0)
  const waiting = domains
    .flatMap((d) => d.addresses)
    .filter((a) => a.unread > 0)
    .sort((a, b) => b.unread - a.unread)
    .slice(0, 6)
  return (
    <div className="h-full overflow-y-auto">
      <div className="@container mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-6 p-6">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-balance">
            {greeting()}, {user.name.split(" ")[0]}
          </h2>
          <p className="text-muted-foreground">{unread > 0 ? tr("You have {0} unread email.|You have {0} unread emails.", unread) : domains.length > 0 ? tr("All caught up.") : tr("No mail has arrived yet.")}</p>
        </div>

        {waiting.length > 0 && (
          <ul className="grid gap-3 @md:grid-cols-2">
            {waiting.map((a) => (
              <li key={a.address} className="@md:last:odd:col-span-2">
                <button
                  type="button"
                  onClick={() => onAddress(a.address)}
                  className="flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <AtSignIcon className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1 truncate" title={a.address}>
                    {a.address}
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {a.unread}
                    <span className="sr-only">{tr(" unread")}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* This page is only about mail. The one exception: there is no domain at all yet. */}
        {owner && summary?.domains.length === 0 && (
          <Button className="h-11" onClick={() => go("connect")}>
            <GlobeIcon /> {tr("Connect your first domain")}
          </Button>
        )}

        <ul className="hidden flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground pointer-fine:flex" aria-label={tr("Keyboard shortcuts")}>
          {KEYS.map((k) => (
            <li key={k.join()} className="flex items-center gap-1.5">
              {k.slice(0, -1).map((key) => (
                <kbd key={key} className="min-w-5 rounded border bg-muted px-1 text-center font-sans">
                  {key}
                </kbd>
              ))}
              {k.at(-1)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
