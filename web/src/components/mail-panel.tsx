import { SearchIcon, XIcon } from "lucide-react"
import type { ReactNode } from "react"

import { Toggle } from "@/components/ui/toggle"
import type { Filter, Tag } from "@/lib/api"
import { tr } from "@/lib/i18n"

export const filterTitle = (f: Filter, tags: Tag[]) =>
  tags.find((t) => t.id === f.tag)?.name ?? (f.spam ? "Spam" : f.domain === null ? tr("Semua email") : f.domain || tr("(tanpa domain)"))

export function MailPanel(props: { filter: Filter; title: string; onClear: () => void; onUnread: (unread: boolean) => void; children: ReactNode }) {
  const { filter } = props
  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={tr("Daftar email")}>
      <div className="flex flex-col gap-3 border-b px-5 py-3">
        <div className="flex items-center gap-2">
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight" title={props.title}>
            {props.title}
          </h1>
          <Toggle variant="outline" size="sm" className="shrink-0" pressed={filter.unread} onPressedChange={props.onUnread}>
            {tr("Belum dibaca")}
          </Toggle>
        </div>
        {filter.q && (
          <button
            type="button"
            className="flex w-full items-center gap-2 rounded-lg bg-accent px-3 py-2 text-left text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
            aria-label={tr("Hapus pencarian {0}", filter.q)}
            onClick={props.onClear}
          >
            <SearchIcon className="size-4 shrink-0 text-primary" aria-hidden />
            <span className="min-w-0 flex-1 truncate">{filter.q}</span>
            <XIcon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          </button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
    </section>
  )
}
