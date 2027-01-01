import { SearchIcon } from "lucide-react"
import type { ReactNode } from "react"

import { Input } from "@/components/ui/input"
import { Toggle } from "@/components/ui/toggle"
import type { Filter } from "@/lib/api"
import { tr } from "@/lib/i18n"

export const SEARCH_ID = "cari-email"

export const filterTitle = (f: Filter) => (f.spam ? "Spam" : f.domain === null ? tr("Semua email") : f.domain || tr("(tanpa domain)"))

export function MailPanel(props: { filter: Filter; search: string; onSearch: (search: string) => void; onUnread: (unread: boolean) => void; children: ReactNode }) {
  const { filter } = props
  return (
    <section className="flex h-full min-h-0 flex-col" aria-label={tr("Daftar email")}>
      <div className="flex flex-col gap-3 border-b px-6 py-4">
        <div className="flex items-center gap-2">
          <h1 className="min-w-0 flex-1 truncate text-lg font-semibold tracking-tight" title={filterTitle(filter)}>
            {filterTitle(filter)}
          </h1>
          <Toggle variant="outline" size="sm" className="shrink-0" pressed={filter.unread} onPressedChange={props.onUnread}>
            {tr("Belum dibaca")}
          </Toggle>
        </div>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            id={SEARCH_ID}
            type="search"
            className="pl-8"
            placeholder={tr("Cari email")}
            aria-label={tr("Cari email")}
            value={props.search}
            onChange={(e) => props.onSearch(e.target.value)}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
    </section>
  )
}
