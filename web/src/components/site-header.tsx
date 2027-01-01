import { SearchIcon } from "lucide-react"
import type { ReactNode } from "react"

import { LanguageMenu } from "@/components/language-menu"
import { ThemeMenu } from "@/components/theme-menu"
import { Breadcrumb, BreadcrumbItem, BreadcrumbLink, BreadcrumbList, BreadcrumbPage, BreadcrumbSeparator } from "@/components/ui/breadcrumb"
import { Button } from "@/components/ui/button"
import { Separator } from "@/components/ui/separator"
import { SidebarTrigger } from "@/components/ui/sidebar"
import { tr } from "@/lib/i18n"

type Crumb = { label: string; onClick?: () => void }

/** Yang terakhir adalah tempat sekarang. */
export function SiteHeader({ path, account, onSearch }: { path: Crumb[]; account: ReactNode; onSearch: () => void }) {
  return (
    <header className="flex h-(--header-height) shrink-0 items-center gap-2 border-b px-4">
      <SidebarTrigger className="-ml-1" aria-label={tr("Buka atau tutup menu")} />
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
      <Button variant="outline" size="icon" className="md:hidden" aria-label={tr("Cari apa saja")} onClick={onSearch}>
        <SearchIcon />
      </Button>
      <LanguageMenu />
      <ThemeMenu />
      {account}
    </header>
  )
}
