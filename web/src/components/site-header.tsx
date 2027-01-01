import { SearchIcon } from "lucide-react"

import { StatusMenu } from "@/components/status-menu"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { tr } from "@/lib/i18n"

const SEARCH_KEY = /Mac|iP/.test(navigator.platform) ? "⌘K" : "Ctrl K"

type Crumb = { label: string; onClick?: () => void }

/** The last one is the current place. */
export function SiteHeader({ path, onSearch }: { path: Crumb[]; onSearch: () => void }) {
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ml-1" aria-label={tr("Open or close the menu")} />
      <Separator orientation="vertical" className="mr-2 data-[orientation=vertical]:h-4 data-[orientation=vertical]:self-center" />
      <Breadcrumb className="min-w-0 flex-1">
        <BreadcrumbList className="flex-nowrap">
          {path.map((c, i) =>
            i === path.length - 1 ? (
              <BreadcrumbItem key={i} className="min-w-0">
                <BreadcrumbPage className="truncate">{c.label}</BreadcrumbPage>
              </BreadcrumbItem>
            ) : (
              <span key={i} className="hidden shrink-0 items-center gap-2 md:flex">
                <BreadcrumbItem>
                  <BreadcrumbLink asChild>
                    <button type="button" onClick={c.onClick}>
                      {c.label}
                    </button>
                  </BreadcrumbLink>
                </BreadcrumbItem>
                <BreadcrumbSeparator role="presentation" />
              </span>
            )
          )}
        </BreadcrumbList>
      </Breadcrumb>
      <Button variant="outline" className="h-9 w-9 shrink-0 justify-start gap-2 px-2.5 font-normal text-muted-foreground md:w-64" aria-label={tr("Search anything")} onClick={onSearch}>
        <SearchIcon />
        <span className="hidden flex-1 text-left md:inline">{tr("Search anything")}</span>
        <kbd className="hidden rounded border bg-muted px-1.5 font-sans text-xs md:inline">{SEARCH_KEY}</kbd>
      </Button>
      <StatusMenu />
    </header>
  )
}
