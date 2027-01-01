import { PlusIcon } from "lucide-react"
import { useState } from "react"

import { FaceAvatar } from "@/components/face"
import { Menu, SELECT, type MenuEntry } from "@/components/settings-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Member, type Overview } from "@/lib/api"
import { ROLES } from "@/lib/people"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

export function SettingsPeople({ data }: { data: Overview }) {
  const { user: self, open, reload } = useWorkspace()
  const [query, setQuery] = useState("")
  const [domain, setDomain] = useState("")
  const q = query.trim().toLowerCase()
  const shown = data.users.filter(
    (u) =>
      `${u.name} ${u.addresses.join(" ")} ${u.login}`.toLowerCase().includes(q) &&
      (!domain || [u.login, ...u.addresses].some((a) => a.endsWith(`@${domain}`)))
  )
  const menu = (u: Member): MenuEntry[] => [
    { label: tr("Edit"), run: () => open({ kind: "person", member: u }) },
    ...(u.id === self.id
      ? []
      : [
          ...(u.disabled ? [] : [{ label: u.pending ? tr("Send sign-in access again") : tr("Reset password"), run: () => open({ kind: "access", member: u }) }]),
          ...(u.totp
            ? [
                {
                  label: tr("Turn off two-step verification"),
                  run: () =>
                    open({
                      kind: "confirm",
                      ask: {
                        title: tr("Turn off two-step verification for {0}?", u.name),
                        text: tr("For someone who lost their phone. Make sure the request really comes from them. After this, their password alone is enough to sign in."),
                        action: tr("Turn off"),
                        run: async () => {
                          await api.admin.resetTotp(u.id)
                          await reload()
                        },
                      },
                    }),
                },
              ]
            : []),
          {
            label: tr("Delete"),
            danger: true,
            run: () =>
              open({
                kind: "confirm",
                ask: {
                  title: tr("Delete {0}?", u.name),
                  text: tr("The account is gone for good. Its addresses and mail stay and can be given to someone else."),
                  action: tr("Delete"),
                  run: async () => {
                    await api.admin.deleteUser(u.id)
                    await reload()
                  },
                },
              }),
          },
        ]),
  ]
  return (
    <section className="flex flex-col gap-4">
      <div className="flex flex-wrap gap-2">
        {data.users.length > 8 && <Input type="search" className="basis-full @lg:flex-1 @lg:basis-40" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={tr("Search by name or email")} aria-label={tr("Search people")} />}
        {data.users.length > 8 && data.domains.length > 1 && (
          <select className={cn(SELECT, "h-8 w-full @lg:w-44")} aria-label={tr("Filter by domain")} value={domain} onChange={(e) => setDomain(e.target.value)}>
            <option value="">{tr("All domains")}</option>
            {data.domains.map((d) => (
              <option key={d}>{d}</option>
            ))}
          </select>
        )}
        <Button className="ml-auto" onClick={() => open({ kind: "person", domain: domain || undefined })}>
          <PlusIcon />{tr(" Add person")}
        </Button>
      </div>
      <ul className="grid gap-3 @2xl:grid-cols-2">
        {shown.map((u) => (
          <li key={u.id} className="relative flex items-start gap-3 rounded-xl border p-4 text-sm transition-colors hover:bg-muted/50">
            <FaceAvatar user={u} size={40} className="pointer-events-none text-base" />
            <div className="min-w-0 flex-1">
              <h2 className="font-medium wrap-anywhere">
                {/* The whole card can be clicked; the menu on the right stays above it. */}
                <button
                  type="button"
                  className="text-left outline-none after:absolute after:inset-0 after:rounded-xl focus-visible:after:ring-3 focus-visible:after:ring-ring/50"
                  onClick={() => open({ kind: "person", member: u })}
                >
                  {u.name}
                </button>
                {u.id === self.id && <span className="font-normal text-muted-foreground">{tr(" (you)")}</span>}
              </h2>
              <p className="wrap-anywhere text-muted-foreground">{u.login}</p>
              <div className="mt-2 flex flex-wrap gap-1.5 empty:hidden">
                {u.role !== "user" && <Badge>{ROLES[u.role].label}</Badge>}
                {u.totp && <Badge variant="secondary">{tr("Two-step")}</Badge>}
                {u.disabled && <Badge variant="destructive">{tr("Disabled")}</Badge>}
                {u.pending && !u.disabled && <Badge variant="secondary">{tr("Never signed in")}</Badge>}
                {u.addresses
                  .filter((a) => a !== u.login)
                  .map((a) => (
                    <Badge key={a} variant="outline" className="max-w-full">
                      <span className="truncate">{a}</span>
                    </Badge>
                  ))}
              </div>
            </div>
            <div className="relative z-10 -mt-1 -mr-1">
              <Menu label={tr("Menu for {0}", u.name)} items={menu(u)} />
            </div>
          </li>
        ))}
      </ul>
      {shown.length === 0 && <p className="text-sm text-muted-foreground">{q || domain ? tr("No matches.") : tr("No people yet.")}</p>}
    </section>
  )
}
