import {
  ArrowLeftIcon,
  AtSignIcon,
  ChevronRightIcon,
  CloudIcon,
  GlobeIcon,
  InboxIcon,
  OctagonAlertIcon,
  PlusIcon,
  SettingsIcon,
  UserPlusIcon,
} from "lucide-react"
import { useState, type ReactNode } from "react"

import { AccountMenu } from "@/components/account-menu"
import { Collapse, StatusIcon } from "@/components/settings-parts"
import { TagDot } from "@/components/tag"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarHeader,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarMenuSub,
  SidebarMenuSubButton,
  SidebarMenuSubItem,
  useSidebar,
} from "@/components/ui/sidebar"
import type { Route } from "@/hooks/use-route"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Domain, Filter } from "@/lib/api"
import { domainState, sourceState } from "@/lib/health"
import { sectionInfo, sectionsFor } from "@/lib/sections"
import { flatTags, tagPath, tagTree } from "@/lib/tags"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

type Props = {
  filter: Filter
  domains: Domain[]
  route: Route
  onMail: (filter: Partial<Filter>) => void
}

/** Create anything from one button. */
function NewButton() {
  const { owner, manager, data, status, open, go } = useWorkspace()
  const { setOpenMobile } = useSidebar()
  const hasAccount = (status?.sources?.length ?? 0) > 0
  if (!manager) return null
  const ready = (data?.domains.length ?? 0) > 0
  const run = (action: () => void) => () => {
    setOpenMobile(false)
    action()
  }
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          className="h-10 w-full justify-start group-data-[collapsible=icon]:size-8 group-data-[collapsible=icon]:justify-center group-data-[collapsible=icon]:px-0"
          aria-label={tr("Create new")}
        >
          <PlusIcon />
          <span className="group-data-[collapsible=icon]:hidden">{tr("New")}</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className="w-64">
        {[
          { icon: UserPlusIcon, label: tr("Person"), hint: tr("An account with its own email"), show: ready, run: () => open({ kind: "person" }) },
          { icon: AtSignIcon, label: tr("Group"), hint: tr("One address, several readers"), show: ready, run: () => open({ kind: "address" }) },
          { icon: GlobeIcon, label: "Domain", hint: tr("Connect from Cloudflare"), show: owner && hasAccount, run: () => go("connect") },
          { icon: CloudIcon, label: tr("Cloudflare account"), hint: tr("With its tunnel and Worker"), show: owner, run: () => go("connect", "new") },
        ]
          .filter((i) => i.show)
          .map(({ icon: Icon, ...i }) => (
            <DropdownMenuItem key={i.label} className="gap-3 py-2" onSelect={run(i.run)}>
              <Icon className="text-primary" />
              <span>
                <span className="block font-medium">{i.label}</span>
                <span className="block text-xs text-muted-foreground">{i.hint}</span>
              </span>
            </DropdownMenuItem>
          ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** The unread count covers the arrow on the right only if there are no children. */
function Branch(props: {
  label: string
  icon: ReactNode
  count?: number
  active: boolean
  open: boolean
  onToggle: () => void
  onClick: () => void
  children: ReactNode
}) {
  return (
    <SidebarMenuItem>
      <div className="relative">
        <button
          type="button"
          aria-expanded={props.open}
          aria-label={`${props.open ? tr("Close") : tr("Open")} ${props.label}`}
          onClick={props.onToggle}
          className="absolute top-2 left-0.5 z-10 flex size-6 items-center justify-center rounded-md outline-none group-data-[collapsible=icon]:hidden hover:bg-sidebar-border focus-visible:ring-2 focus-visible:ring-sidebar-ring"
        >
          <ChevronRightIcon
            className={cn("size-4 text-muted-foreground transition-transform motion-reduce:transition-none", props.open && "rotate-90")}
            aria-hidden
          />
        </button>
        <SidebarMenuButton isActive={props.active} tooltip={props.label} onClick={props.onClick} className="pl-7.5 group-data-[collapsible=icon]:pl-2">
          {props.icon}
          <span>{props.label}</span>
        </SidebarMenuButton>
        {props.count ? <SidebarMenuBadge>{props.count}</SidebarMenuBadge> : null}
      </div>
      <Collapse open={props.open}>{props.children}</Collapse>
    </SidebarMenuItem>
  )
}

function useToggles() {
  const [state, setState] = useState<Record<string, boolean>>({})
  return (key: string, initial: boolean) => ({
    open: state[key] ?? initial,
    onToggle: () => setState((s) => ({ ...s, [key]: !(s[key] ?? initial) })),
  })
}

function MailNav({ filter, domains, onMail }: Props) {
  const { status, manager, go, user, tags } = useWorkspace()
  const { setOpenMobile } = useSidebar()
  const toggle = useToggles()
  const unread = domains.reduce((n, d) => n + d.unread, 0)
  const pick = (f: Partial<Filter>) => {
    onMail(f)
    setOpenMobile(false)
  }
  return (
    <>
      <SidebarContent>
        <SidebarGroup className="pt-0">
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                isActive={!filter.spam && filter.domain === null && filter.tag === null}
                tooltip={tr("All mail")}
                onClick={() => pick({ domain: null, spam: false })}
              >
                <InboxIcon />
                <span>{tr("All mail")}</span>
              </SidebarMenuButton>
              {unread > 0 && <SidebarMenuBadge>{unread}</SidebarMenuBadge>}
            </SidebarMenuItem>
            <SidebarMenuItem>
              <SidebarMenuButton isActive={filter.spam} tooltip="Spam" onClick={() => pick({ domain: null, spam: true })}>
                <OctagonAlertIcon />
                <span>Spam</span>
              </SidebarMenuButton>
              {status && status.spam_unread > 0 && <SidebarMenuBadge>{status.spam_unread}</SidebarMenuBadge>}
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarGroup>
        {domains.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>{tr("Inboxes")}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {domains.map((d) => (
                  <Branch
                    key={d.domain}
                    label={d.domain || tr("(no domain)")}
                    icon={<GlobeIcon />}
                    count={d.unread}
                    active={!filter.spam && filter.domain === d.domain}
                    {...toggle(d.domain, domains.length <= 3)}
                    onClick={() => pick({ domain: d.domain, spam: false })}
                  >
                    <SidebarMenuSub className="mr-0 pr-0">
                      {d.addresses.map((a) => (
                        <SidebarMenuSubItem key={a.address}>
                          <SidebarMenuSubButton asChild isActive={!filter.spam && filter.domain === a.address}>
                            <button type="button" className="w-full" title={a.address} onClick={() => pick({ domain: a.address, spam: false })}>
                              <span className="flex-1 truncate text-left">{a.address.split("@")[0]}</span>
                              {a.unread > 0 && (
                                <span className="text-xs font-medium tabular-nums">
                                  {a.unread}
                                  <span className="sr-only">{tr(" unread")}</span>
                                </span>
                              )}
                            </button>
                          </SidebarMenuSubButton>
                        </SidebarMenuSubItem>
                      ))}
                    </SidebarMenuSub>
                  </Branch>
                ))}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
        {tags.length > 0 && (
          <SidebarGroup>
            <SidebarGroupLabel>{tr("Tags")}</SidebarGroupLabel>
            <SidebarGroupContent>
              <SidebarMenu>
                {tagTree(tags).map(({ tag: t, children }) => {
                  const icon = (
                    <span className="flex size-4.5 shrink-0 items-center justify-center">
                      <TagDot color={t.color} />
                    </span>
                  )
                  const show = (id: number) => pick({ domain: null, spam: false, tag: id })
                  return children.length > 0 ? (
                    <Branch key={t.id} label={t.name} icon={icon} count={t.unread} active={filter.tag === t.id} {...toggle(`tag-${t.id}`, true)} onClick={() => show(t.id)}>
                      <SidebarMenuSub className="mr-0 pr-0">
                        {flatTags(children).map(({ tag: c, depth }) => (
                          <SidebarMenuSubItem key={c.id}>
                            <SidebarMenuSubButton asChild isActive={filter.tag === c.id}>
                              <button type="button" className="w-full" title={tagPath(tags, c)} onClick={() => show(c.id)}>
                                <TagDot color={c.color} className="size-2" style={{ marginLeft: `${depth - 1}rem` }} />
                                <span className="flex-1 truncate text-left">{c.name}</span>
                                {c.unread > 0 && (
                                  <span className="text-xs font-medium tabular-nums">
                                    {c.unread}
                                    <span className="sr-only">{tr(" unread")}</span>
                                  </span>
                                )}
                              </button>
                            </SidebarMenuSubButton>
                          </SidebarMenuSubItem>
                        ))}
                      </SidebarMenuSub>
                    </Branch>
                  ) : (
                    <SidebarMenuItem key={t.id}>
                      <SidebarMenuButton isActive={filter.tag === t.id} tooltip={t.name} onClick={() => show(t.id)}>
                        {icon}
                        <span>{t.name}</span>
                      </SidebarMenuButton>
                      {t.unread > 0 && <SidebarMenuBadge>{t.unread}</SidebarMenuBadge>}
                    </SidebarMenuItem>
                  )
                })}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
        )}
      </SidebarContent>
      {manager && (
        <SidebarFooter>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton
                tooltip={tr("Manage workspace")}
                onClick={() => {
                  go(sectionsFor(user, "workspace")[0].id)
                  setOpenMobile(false)
                }}
              >
                <SettingsIcon />
                <span>{tr("Manage workspace")}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarFooter>
      )}
    </>
  )
}

function BackToMail({ onMail }: Pick<Props, "onMail">) {
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarMenuItem>
      <SidebarMenuButton
        tooltip={tr("Back to mail")}
        onClick={() => {
          onMail({})
          setOpenMobile(false)
        }}
      >
        <ArrowLeftIcon />
        <span>{tr("Back to mail")}</span>
      </SidebarMenuButton>
    </SidebarMenuItem>
  )
}

/** Someone's own settings, separate from the workspace settings. */
function AccountNav({ route, onMail }: Props) {
  const { user, go } = useWorkspace()
  const { setOpenMobile } = useSidebar()
  return (
    <SidebarContent>
      <SidebarGroup className="pt-0">
        <SidebarMenu>
          <BackToMail onMail={onMail} />
        </SidebarMenu>
      </SidebarGroup>
      <SidebarGroup>
        <SidebarGroupLabel>{tr("My account")}</SidebarGroupLabel>
        <SidebarMenu>
          {sectionsFor(user, "personal").map(({ icon: Icon, ...s }) => (
            <SidebarMenuItem key={s.id}>
              <SidebarMenuButton
                isActive={route?.section === s.id}
                tooltip={s.label}
                onClick={() => {
                  go(s.id)
                  setOpenMobile(false)
                }}
              >
                <Icon />
                <span>{s.label}</span>
              </SidebarMenuButton>
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
    </SidebarContent>
  )
}

/** The manage menu: a Cloudflare account opens its domains. */
function ManageNav({ route, onMail }: Props) {
  const { user, issues, status, summary, data, go } = useWorkspace()
  const { setOpenMobile } = useSidebar()
  const toggle = useToggles()
  const visit: typeof go = (section, arg) => {
    go(section, arg)
    setOpenMobile(false)
  }
  const sources = status?.sources ?? []
  const domains = summary?.domains ?? data?.domains.map((name) => ({ name, source: null, mails: 0, last_mail: null })) ?? []
  const loose = domains.filter((d) => !sources.some((s) => s.id === d.source))
  const leaf = (d: (typeof domains)[number]) => (
    <SidebarMenuSubItem key={d.name}>
      <SidebarMenuSubButton asChild isActive={route?.arg === d.name}>
        <button type="button" className="w-full" onClick={() => visit("workspace", d.name)}>
          <span className="flex-1 truncate text-left" title={d.name}>
            {d.name}
          </span>
          {summary && !d.last_mail && (
            <>
              <StatusIcon tone="todo" className="size-4" />
              <span className="sr-only">{domainState(d).text}</span>
            </>
          )}
        </button>
      </SidebarMenuSubButton>
    </SidebarMenuSubItem>
  )
  return (
    <SidebarContent>
      <SidebarGroup className="pt-0">
        <SidebarMenu>
          <BackToMail onMail={onMail} />
          {sectionsFor(user, "workspace").map(({ icon: Icon, ...s }) => (
            <SidebarMenuItem key={s.id}>
              <SidebarMenuButton
                isActive={route?.section === s.id ? !route.arg : s.id === "tunnels" && route?.section === "connect"}
                tooltip={s.label}
                onClick={() => visit(s.id)}
              >
                <Icon />
                <span>{s.label}</span>
              </SidebarMenuButton>
              {s.id === "overview" && issues.length > 0 && (
                <SidebarMenuBadge>
                  {issues.length}
                  <span className="sr-only">{tr(" need attention")}</span>
                </SidebarMenuBadge>
              )}
            </SidebarMenuItem>
          ))}
        </SidebarMenu>
      </SidebarGroup>
      {(sources.length > 0 || domains.length > 0) && (
        <SidebarGroup className="group-data-[collapsible=icon]:hidden">
          <SidebarGroupLabel>{sources.length > 0 ? tr("Cloudflare accounts") : tr("Domains")}</SidebarGroupLabel>
          <SidebarGroupContent>
            <SidebarMenu>
              {sources.map((s) => {
                const inside = domains.filter((d) => d.source === s.id)
                const state = sourceState(s)
                return (
                  <Branch
                    key={s.id}
                    label={s.name}
                    icon={state.tone === "ok" ? <CloudIcon /> : <StatusIcon tone={state.tone} className="size-4" />}
                    active={route?.section === "tunnels" && route.arg === s.id}
                    {...toggle(s.id, inside.length > 0)}
                    onClick={() => visit("tunnels", s.id)}
                  >
                    <SidebarMenuSub className="mr-0 pr-0">
                      {inside.map(leaf)}
                      <SidebarMenuSubItem>
                        <SidebarMenuSubButton asChild>
                          <button type="button" className="w-full text-muted-foreground" onClick={() => visit("connect", `account:${s.id}`)}>
                            <PlusIcon /> <span>Domain</span>
                          </button>
                        </SidebarMenuSubButton>
                      </SidebarMenuSubItem>
                    </SidebarMenuSub>
                  </Branch>
                )
              })}
            </SidebarMenu>
            {loose.length > 0 && <SidebarMenuSub className="mx-0 border-l-0 px-0">{loose.map(leaf)}</SidebarMenuSub>}
          </SidebarGroupContent>
        </SidebarGroup>
      )}
    </SidebarContent>
  )
}

/** Two menus in one place: the inbox, or managing the workspace. */
export function AppSidebar(props: Props) {
  const { user } = useWorkspace()
  const area = props.route && sectionInfo(user, props.route.section)?.area
  return (
    <Sidebar variant="inset" collapsible="icon">
      {/* On phones Sidebar does not pass className on, so its colour is set here. */}
      <div
        className={cn(
          "contents [&_[data-sidebar=menu-badge]]:right-3 [&_[data-sidebar=menu-badge]]:justify-end [&_[data-sidebar=menu-badge]]:px-0 [&_[data-sidebar=menu-button]>svg]:text-primary",
          // Rows are taller and spaced so they are easy to read and press.
          "[&_[data-sidebar=menu]]:gap-1 [&_[data-sidebar=menu-badge]]:top-2.5! [&_[data-sidebar=menu-button]]:gap-3 [&_[data-sidebar=menu-button][data-size=default]]:h-10 [&_[data-sidebar=menu-button]>svg]:size-4.5",
          "[&_[data-sidebar=group]]:py-3 [&_[data-sidebar=group-label]]:mb-1 [&_[data-sidebar=menu-sub]]:py-1 [&_[data-sidebar=menu-sub-button]]:h-9 [&_[data-sidebar=menu-sub-button]]:px-3"
        )}
      >
        <SidebarHeader className="gap-4 pb-3">
          <div className="flex items-center gap-2.5">
            <svg role="img" aria-label="Mailto" className="size-8 shrink-0">
              <use href="#logo" />
            </svg>
            <span className="text-lg font-semibold tracking-tight group-data-[collapsible=icon]:hidden" aria-hidden>
              Mailto
            </span>
          </div>
          {area === "workspace" && <NewButton />}
        </SidebarHeader>
        {!props.route ? <MailNav {...props} /> : area === "personal" ? <AccountNav {...props} /> : <ManageNav {...props} />}
        <AccountMenu />
      </div>
    </Sidebar>
  )
}
