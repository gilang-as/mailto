import {
  InboxIcon,
  OctagonAlertIcon,
  ServerIcon,
  SettingsIcon,
  ShieldIcon,
  type LucideIcon,
} from "lucide-react"
import type { ReactNode } from "react"

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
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
import { cn } from "@/lib/utils"

const STATE = {
  connected: { label: "Tersambung", dot: "bg-emerald-500" },
  starting: { label: "Menyambung", dot: "bg-amber-500" },
  stopped: { label: "Terputus", dot: "bg-destructive" },
}

function StatusLine({
  name,
  label,
  dot,
  title,
}: {
  name: string
  label: string
  dot: string
  title?: string
}) {
  return (
    <li className="flex items-center gap-2" title={title}>
      <span className={cn("size-2 shrink-0 rounded-full", dot)} aria-hidden />
      <span className="truncate">{name}</span>
      <span className="ml-auto shrink-0 pl-4 text-muted-foreground">
        {label}
      </span>
    </li>
  )
}

function StatusMenu({
  storage,
  tunnels,
}: {
  storage: boolean
  tunnels: NonNullable<Status["tunnels"]>
}) {
  const { isMobile } = useSidebar()
  const states = tunnels.map((t) => t.state)
  const worst =
    !storage || states.includes("stopped")
      ? "stopped"
      : states.includes("starting")
        ? "starting"
        : "connected"
  return (
    <DropdownMenu>
      <SidebarMenuItem>
        <DropdownMenuTrigger asChild>
          <SidebarMenuButton title="Status server">
            <ServerIcon />
            <span>Status server</span>
          </SidebarMenuButton>
        </DropdownMenuTrigger>
        <span
          className={cn(
            "pointer-events-none absolute top-1 left-5 size-2 rounded-full ring-2 ring-sidebar",
            STATE[worst].dot
          )}
          aria-hidden
        />
      </SidebarMenuItem>
      <DropdownMenuContent
        side={isMobile ? "top" : "right"}
        align="end"
        className="w-64 p-3 text-xs"
      >
        <ul className="flex flex-col gap-2">
          <StatusLine
            name="Penyimpanan S3"
            label={storage ? "Siap" : "Tidak siap"}
            dot={storage ? "bg-emerald-500" : "bg-destructive"}
          />
          {tunnels.map((t) => (
            <StatusLine
              key={t.name}
              name={`Tunnel ${t.name}`}
              title={t.last_error ?? undefined}
              {...STATE[t.state]}
            />
          ))}
        </ul>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** Rel ikon di kiri dan daftar email di sebelahnya. Di HP hanya menu, dengan tulisan. */
export function AppSidebar(props: {
  status: Status | null
  unread: number
  spam: boolean
  console: boolean
  /** Hanya untuk admin */
  onConsole?: () => void
  onInbox: () => void
  onSpam: () => void
  onRules: () => void
  children: ReactNode
}) {
  const { isMobile, open, setOpen, setOpenMobile } = useSidebar()

  const item = (
    Icon: LucideIcon,
    label: string,
    onClick: () => void,
    active = false,
    unread = 0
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
      {unread > 0 &&
        (isMobile ? (
          <SidebarMenuBadge>{unread}</SidebarMenuBadge>
        ) : (
          <span className="pointer-events-none absolute top-1 right-1 size-2 rounded-full bg-highlight ring-2 ring-sidebar">
            <span className="sr-only">{unread} belum dibaca</span>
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
                  !props.spam && !props.console,
                  props.unread
                )}
                {item(
                  OctagonAlertIcon,
                  "Spam",
                  () => {
                    props.onSpam()
                    setOpen(true)
                  },
                  props.spam && !props.console,
                  props.status?.spam_unread
                )}
                {item(ShieldIcon, "Aturan blokir", props.onRules)}
                {props.onConsole &&
                  item(
                    SettingsIcon,
                    "Console",
                    () => {
                      props.onConsole?.()
                      setOpen(false)
                    },
                    props.console
                  )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        </SidebarContent>
        {props.status?.tunnels && (
          <SidebarFooter>
            <SidebarMenu>
              <StatusMenu
                storage={props.status.storage ?? false}
                tunnels={props.status.tunnels}
              />
            </SidebarMenu>
          </SidebarFooter>
        )}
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
