import {
  InboxIcon,
  OctagonAlertIcon,
  SettingsIcon,
  type LucideIcon,
} from "lucide-react"
import type { ReactNode } from "react"

import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  useSidebar,
} from "@/components/ui/sidebar"
import type { Status } from "@/lib/api"
import type { Issue } from "@/lib/health"
import { cn } from "@/lib/utils"

/** Rel ikon di kiri dan daftar email di sebelahnya. Di HP hanya menu, dengan tulisan. */
export function AppSidebar(props: {
  status: Status | null
  unread: number
  spam: boolean
  settings: boolean
  issues: Issue[]
  onSettings: () => void
  onInbox: () => void
  onSpam: () => void
  children: ReactNode
}) {
  const { isMobile, open, setOpen, setOpenMobile } = useSidebar()

  const item = (
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    active = false,
    count = 0,
    countLabel = "belum dibaca",
    dot = "bg-highlight"
  ) => (
    <SidebarMenuItem>
      <SidebarMenuButton
        isActive={active}
        tooltip={{ children: label, hidden: isMobile }}
        onClick={() => {
          onClick()
          setOpenMobile(false)
        }}
      >
        <Icon />
        <span>{label}</span>
      </SidebarMenuButton>
      {count > 0 &&
        (isMobile ? (
          <SidebarMenuBadge>{count}</SidebarMenuBadge>
        ) : (
          <span className={cn("pointer-events-none absolute top-1 right-1 size-2 rounded-full ring-2 ring-sidebar", dot)}>
            <span className="sr-only">
              {count} {countLabel}
            </span>
          </span>
        ))}
    </SidebarMenuItem>
  )

  return (
    <Sidebar
      variant="inset"
      collapsible="icon"
      className="*:data-[sidebar=sidebar]:flex-row *:data-[sidebar=sidebar]:overflow-hidden"
    >
      <Sidebar
        collapsible="none"
        className="w-full shrink-0 md:w-[calc(var(--sidebar-width-icon)+1px)] md:border-r [&_[data-sidebar=menu-button]_svg]:text-primary"
      >
        <SidebarHeader className="flex-row items-center gap-2.5">
          <svg role="img" aria-label="Mailto" className="size-8 shrink-0">
            <use href="#logo" />
          </svg>
          <span
            className="text-lg font-semibold tracking-tight md:hidden"
            aria-hidden
          >
            Mailto
          </span>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu>
                {item(
                  InboxIcon,
                  "Semua email",
                  () => {
                    props.onInbox()
                    setOpen(true)
                  },
                  !props.spam && !props.settings,
                  props.unread
                )}
                {item(
                  OctagonAlertIcon,
                  "Spam",
                  () => {
                    props.onSpam()
                    setOpen(true)
                  },
                  props.spam && !props.settings,
                  props.status?.spam_unread
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        <SidebarFooter>
          <SidebarMenu>
            {item(
              SettingsIcon,
              "Pengaturan",
              () => {
                props.onSettings()
                setOpen(true)
              },
              props.settings,
              props.issues.length,
              "perlu perhatian",
              props.issues.some((i) => i.level === "error") ? "bg-destructive" : "bg-amber-500"
            )}
          </SidebarMenu>
        </SidebarFooter>
      </Sidebar>
      {!isMobile && (
        // Lebarnya tetap supaya isi daftar tidak bergeser saat sidebar ditutup.
        <div
          className="flex h-full w-[calc(var(--sidebar-width)-var(--sidebar-width-icon)-1rem-1px)] shrink-0 flex-col"
          inert={!open}
        >
          {props.children}
        </div>
      )}
    </Sidebar>
  )
}
