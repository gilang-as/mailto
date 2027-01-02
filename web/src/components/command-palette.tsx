import { CloudIcon, AtSignIcon, CornerDownLeftIcon, GlobeIcon, InboxIcon, OctagonAlertIcon, PlusIcon, SearchIcon, TagIcon, UserPlusIcon, UserRoundIcon, type LucideIcon } from "lucide-react"
import { useId, useState } from "react"

import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Domain, Filter } from "@/lib/api"
import { sectionsFor } from "@/lib/sections"
import { tagPath } from "@/lib/tags"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

type Item = { id: string; group: string; icon: LucideIcon; label: string; hint?: string; words?: string; run: () => void }

const CREATE = tr("Create")
const OPEN = tr("Open")

/** One box to search mail, addresses, people, pages and commands. */
export function CommandPalette(props: { domains: Domain[]; onMail: (f: Partial<Filter>) => void; onFind: (q: string) => void; onClose: () => void }) {
  const { user, owner, manager, data, tags, open, go } = useWorkspace()
  const [query, setQuery] = useState("")
  const [index, setIndex] = useState(0)
  const list = useId()

  const ready = manager && (data?.domains.length ?? 0) > 0
  const items: Item[] = [
    ...(ready
      ? [
          { id: "new-person", group: CREATE, icon: UserPlusIcon, label: tr("Add person"), words: tr("create user new account"), run: () => open({ kind: "person" }) },
          { id: "new-address", group: CREATE, icon: PlusIcon, label: tr("Create group"), words: tr("create new email"), run: () => open({ kind: "address" }) },
        ]
      : []),
    ...(owner ? [{ id: "connect", group: CREATE, icon: GlobeIcon, label: tr("Add a domain"), words: tr("connect cloudflare"), run: () => go("connect") }, { id: "account", group: CREATE, icon: CloudIcon, label: tr("Add a Cloudflare account"), words: tr("tunnel worker"), run: () => go("connect", "new") }] : []),
    { id: "inbox", group: OPEN, icon: InboxIcon, label: tr("All mail"), words: tr("inbox mailbox"), run: () => props.onMail({ domain: null, spam: false }) },
    { id: "spam", group: OPEN, icon: OctagonAlertIcon, label: "Spam", run: () => props.onMail({ domain: null, spam: true }) },
    ...sectionsFor(user).map((s) => ({ id: `s-${s.id}`, group: OPEN, icon: s.icon, label: s.label, words: s.area === "personal" ? tr("my account settings {0}", s.hint) : tr("settings {0}", s.hint), run: () => go(s.id) })),
    ...props.domains.flatMap((d) =>
      d.addresses.map((a) => ({
        id: `m-${a.address}`,
        group: tr("Inboxes"),
        icon: InboxIcon,
        label: a.address,
        hint: a.unread > 0 ? tr("{0} unread", a.unread) : undefined,
        run: () => props.onMail({ domain: a.address, spam: false }),
      }))
    ),
    ...tags.map((t) => ({ id: `t-${t.id}`, group: tr("Tags"), icon: TagIcon, label: tagPath(tags, t), hint: t.unread > 0 ? tr("{0} unread", t.unread) : undefined, run: () => props.onMail({ domain: null, spam: false, tag: t.id }) })),
    ...(data?.users.map((u) => ({ id: `u-${u.id}`, group: tr("People"), icon: UserRoundIcon, label: u.name, hint: u.login, run: () => open({ kind: "person", member: u }) })) ?? []),
    ...(data?.domains.map((d) => ({ id: `d-${d}`, group: tr("Manage domain"), icon: GlobeIcon, label: d, run: () => go("workspace", d) })) ?? []),
    ...(data?.addresses
      .filter((a) => !a.primary)
      .map((a) => ({ id: `a-${a.address}`, group: tr("Group"), icon: AtSignIcon, label: a.address, hint: a.name, run: () => open({ kind: "address", address: a.address }) })) ?? []),
  ]
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const found = items.filter((i) => words.every((w) => `${i.label} ${i.hint ?? ""} ${i.words ?? ""} ${i.group}`.toLowerCase().includes(w)))
  // Without a search word, shortcuts are enough; the long list appears after typing.
  const shown: Item[] = words.length
    ? [...found.slice(0, 40), { id: "find", group: tr("Search"), icon: SearchIcon, label: tr("Search mail for \"{0}\"", query.trim()), run: () => props.onFind(query.trim()) }]
    : found.filter((i) => i.group === CREATE || i.group === OPEN)
  const at = Math.min(index, shown.length - 1)

  const run = (item: Item | undefined) => {
    if (!item) return
    props.onClose()
    item.run()
  }
  const move = (to: number) => {
    const next = (to + shown.length) % shown.length
    setIndex(next)
    document.getElementById(`${list}-${next}`)?.scrollIntoView({ block: "nearest" })
  }

  return (
    <Dialog open onOpenChange={(o) => !o && props.onClose()}>
      <DialogContent showCloseButton={false} className="top-[12svh] translate-y-0 gap-0 overflow-hidden p-0 sm:max-w-xl">
        <DialogTitle className="sr-only">{tr("Search anything")}</DialogTitle>
        <DialogDescription className="sr-only">{tr("Type to search, use the arrows to choose, Enter to open.")}</DialogDescription>
        <div className="flex items-center gap-3 border-b px-4">
          <SearchIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <input
            className="h-12 min-w-0 flex-1 bg-transparent text-base outline-none placeholder:text-muted-foreground"
            placeholder={tr("Search mail, people, domains or commands")}
            role="combobox"
            aria-label={tr("Search anything")}
            aria-expanded
            aria-controls={list}
            aria-activedescendant={`${list}-${at}`}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value)
              setIndex(0)
            }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") move(at + 1)
              else if (e.key === "ArrowUp") move(at - 1)
              else if (e.key === "Enter" && !e.nativeEvent.isComposing) run(shown[at])
              else return
              e.preventDefault()
            }}
          />
        </div>
        <div id={list} role="listbox" aria-label={tr("Results")} className="max-h-[55svh] overflow-y-auto p-2">
          {shown.map(({ icon: Icon, ...item }, i) => (
            <div key={item.id} role="presentation">
              {shown[i - 1]?.group !== item.group && (
                <p className="px-2 pt-2 pb-1 text-xs font-medium text-muted-foreground" role="presentation">
                  {item.group}
                </p>
              )}
              {/* Focus stays in the text box; the keyboard is handled there. */}
              <div
                id={`${list}-${i}`}
                role="option"
                aria-selected={i === at}
                onMouseMove={() => i !== at && setIndex(i)}
                onClick={() => run({ icon: Icon, ...item })}
                className={cn("flex cursor-pointer items-center gap-3 rounded-lg px-2 py-2 text-sm", i === at && "bg-accent")}
              >
                <Icon className="size-4 shrink-0 text-primary" aria-hidden />
                <span className="min-w-0 truncate">{item.label}</span>
                {item.hint && <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{item.hint}</span>}
                {i === at && !item.hint && <CornerDownLeftIcon className="ml-auto size-3.5 shrink-0 text-muted-foreground" aria-hidden />}
              </div>
            </div>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}
