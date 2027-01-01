import { ChevronDownIcon, SearchIcon } from "lucide-react"
import { Fragment, type ReactNode } from "react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { Toggle } from "@/components/ui/toggle"
import type { Domain, Filter } from "@/lib/api"

const domainName = (domain: string) => domain || "(tanpa domain)"

function Choice(props: { value: string; label: string; unread: number; nested?: boolean }) {
  return (
    <DropdownMenuRadioItem value={props.value} className={props.nested ? "pl-5 text-muted-foreground" : undefined}>
      <span className="truncate" title={props.label}>
        {props.label}
      </span>
      {props.unread > 0 && (
        <span className="ml-auto text-xs font-medium tabular-nums">
          {props.unread}
          <span className="sr-only"> belum dibaca</span>
        </span>
      )}
    </DropdownMenuRadioItem>
  )
}

export function MailPanel(props: {
  filter: Filter
  domains: Domain[]
  search: string
  onSearch: (search: string) => void
  onUnread: (unread: boolean) => void
  onDomain: (domain: string | null) => void
  children: ReactNode
}) {
  const { filter, domains } = props
  return (
    <section className="flex min-h-0 flex-1 flex-col" aria-label="Daftar email">
      <div className="flex flex-col gap-2 border-b p-2">
        <div className="flex items-center gap-2">
          {filter.spam ? (
            <h2 className="flex-1 px-2 font-medium">Spam</h2>
          ) : (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  className="min-w-0 shrink justify-start px-2 text-base"
                  aria-label="Pilih domain atau alamat"
                >
                  <span className="truncate">
                    {filter.domain === null
                      ? "Semua alamat"
                      : domainName(filter.domain)}
                  </span>
                  <ChevronDownIcon />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="start" className="max-h-80 w-72">
                <DropdownMenuRadioGroup
                  value={filter.domain === null ? "semua" : `@${filter.domain}`}
                  onValueChange={(v) =>
                    props.onDomain(v === "semua" ? null : v.slice(1))
                  }
                >
                  <DropdownMenuRadioItem value="semua">
                    Semua alamat
                  </DropdownMenuRadioItem>
                  {domains.map((d) => (
                    <Fragment key={d.domain}>
                      <Choice value={`@${d.domain}`} label={domainName(d.domain)} unread={d.unread} />
                      {d.addresses.length > 1 &&
                        d.addresses.map((a) => (
                          <Choice key={a.address} nested value={`@${a.address}`} label={a.address} unread={a.unread} />
                        ))}
                    </Fragment>
                  ))}
                </DropdownMenuRadioGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          )}
          <Toggle
            variant="outline"
            size="sm"
            className="ml-auto shrink-0"
            pressed={filter.unread}
            onPressedChange={props.onUnread}
          >
            Belum dibaca
          </Toggle>
        </div>
        <div className="relative">
          <SearchIcon className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            type="search"
            className="bg-background pl-8"
            placeholder="Cari email"
            aria-label="Cari email"
            value={props.search}
            onChange={(e) => props.onSearch(e.target.value)}
          />
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">{props.children}</div>
    </section>
  )
}
