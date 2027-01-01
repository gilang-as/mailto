import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties } from "react"

import { AppSidebar } from "@/components/app-sidebar"
import { CommandPalette } from "@/components/command-palette"
import { MailHome } from "@/components/mail-home"
import { filterTitle, MailPanel } from "@/components/mail-panel"
import { MessageList } from "@/components/message-list"
import { MessageView } from "@/components/message-view"
import { Settings } from "@/components/settings"
import { SiteHeader } from "@/components/site-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { WorkspaceDialogs } from "@/components/workspace-dialogs"
import { useReactions } from "@/hooks/use-reactions"
import { goTo, useRoute } from "@/hooks/use-route"
import { WorkspaceContext, type DialogState, type Workspace } from "@/hooks/use-workspace"
import { api, PAGE, type Domain, type Filter, type Message, type Overview, type Status, type Summary, type Tag, type User } from "@/lib/api"
import { feel } from "@/lib/face"
import { findIssues } from "@/lib/health"
import { sectionInfo } from "@/lib/sections"
import { hideSplash } from "@/lib/splash"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

const REFRESH_MS = 10_000

export default function App({ user, version, onAccount }: { user: User; version: string | null; onAccount: () => Promise<void> }) {
  const owner = user.role === "super"
  const manager = user.role !== "user"
  const requested = useRoute()
  // Links to a section they have no right to go back to the inbox.
  const route = requested && sectionInfo(user, requested.section) ? requested : null
  const [dialog, setDialog] = useState<DialogState | null>(null)
  const [palette, setPalette] = useState(false)
  const [data, setData] = useState<Overview | null>(null)
  const [summary, setSummary] = useState<Summary | null>(null)
  const [manageError, setManageError] = useState<string | null>(null)
  const [filter, setFilter] = useState<Filter>({
    domain: null,
    q: "",
    unread: false,
    spam: false,
    tag: null,
  })
  const [domains, setDomains] = useState<Domain[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  const [tags, setTags] = useState<Tag[]>([])
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<Message | null>(null)
  const [error, setError] = useState<string | null>(null)
  // Answers for an old filter are ignored.
  const current = useRef(filter)
  const newest = useRef<{ filter: Filter; seq: number } | null>(null)
  useReactions()

  const changeFilter = useCallback((change: Partial<Filter>) => {
    current.current = { ...current.current, ...change }
    setFilter(current.current)
    setMessages(null)
  }, [])

  const refresh = useCallback(async () => {
    const f = current.current
    try {
      const [page, d, s, t] = await Promise.all([
        api.list(f),
        api.domains(),
        api.status(),
        api.tags(),
      ])
      if (current.current !== f) return
      const top = Math.max(0, ...page.map((m) => m.seq))
      if (newest.current?.filter === f && top > newest.current.seq) feel("mail")
      newest.current = { filter: f, seq: top }
      setDomains(d)
      setStatus(s)
      setTags(t)
      setError(null)
      setMessages((old) => {
        const last = page.at(-1)
        // Older pages that are already loaded are kept when refreshing.
        const older =
          old && last && page.length === PAGE
            ? old.filter(
                (m) =>
                  m.received_at < last.received_at ||
                  (m.received_at === last.received_at && m.seq < last.seq)
              )
            : []
        if (older.length === 0) setHasMore(page.length === PAGE)
        return [...page, ...older]
      })
    } catch (e) {
      if (current.current === f) setError((e as Error).message)
    } finally {
      hideSplash()
    }
  }, [])

  useEffect(() => {
    void refresh()
    const timer = setInterval(() => {
      if (!document.hidden) void refresh()
    }, REFRESH_MS)
    return () => clearInterval(timer)
  }, [filter, refresh])

  const reloadTags = useCallback(async () => {
    const t = await api.tags()
    setTags(t)
    // The open tag may have just been deleted.
    const { tag } = current.current
    if (tag !== null && !t.some((x) => x.id === tag)) changeFilter({ tag: null })
    else void refresh()
  }, [changeFilter, refresh])

  const loadWorkspace = useCallback(async () => {
    if (!manager) return
    try {
      const [o, s, st] = await Promise.all([api.admin.overview(), owner ? api.admin.summary() : null, api.status()])
      setData(o)
      setSummary(s)
      setStatus(st)
      setManageError(null)
    } catch (e) {
      setManageError((e as Error).message)
    }
  }, [manager, owner])
  const reload = useCallback(async () => {
    await Promise.all([loadWorkspace(), onAccount()])
  }, [loadWorkspace, onAccount])

  // On the manage pages people wait for the result, so more often, especially while a tunnel is connecting.
  const managing = route !== null
  const starting = status?.tunnels?.some((t) => t.status?.state === "starting") ?? false
  useEffect(() => {
    void Promise.resolve().then(loadWorkspace)
    if (!managing) return
    const timer = setInterval(() => !document.hidden && void loadWorkspace(), starting ? 2000 : 5000)
    return () => clearInterval(timer)
  }, [loadWorkspace, managing, starting])

  const loadMore = async () => {
    const last = messages?.at(-1)
    if (!last) return
    const f = current.current
    setLoadingMore(true)
    try {
      const page = await api.list(f, last)
      if (current.current !== f) return
      setMessages((old) => {
        const seen = new Set(old?.map((m) => m.seq))
        return [...(old ?? []), ...page.filter((m) => !seen.has(m.seq))]
      })
      setHasMore(page.length === PAGE)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setLoadingMore(false)
    }
  }

  const markRead = async (message: Message, read: boolean) => {
    try {
      await api.setRead(message.seq, read)
      setMessages(
        (old) =>
          old?.map((m) =>
            m.seq === message.seq ? { ...m, is_read: read } : m
          ) ?? null
      )
      const [d, t] = await Promise.all([api.domains(), api.tags()])
      setDomains(d)
      setTags(t)
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const setTag = async (message: Message, tag: number, on: boolean) => {
    const change = (m: Message) => (m.seq === message.seq ? { ...m, tags: on ? [...m.tags, tag] : m.tags.filter((t) => t !== tag) } : m)
    try {
      await api.setTag(message.seq, tag, on)
      setSelected((s) => s && change(s))
      setMessages((old) => old?.map(change) ?? null)
      setTags(await api.tags())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** The email moves to another folder, so it disappears from the list that is open. */
  const moveAway = async (message: Message, action: Promise<void>) => {
    try {
      await action
      setSelected((s) => (s?.seq === message.seq ? null : s))
      setMessages((old) => old?.filter((m) => m.seq !== message.seq) ?? null)
      void refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const markSpam = (m: Message, spam: boolean) => void moveAway(m, api.setSpam(m.seq, spam)).then(() => spam && feel("spam"))

  const open = (message: Message) => {
    if (message.folder === "spam") feel("suspicious")
    setSelected(message)
    if (!message.is_read) void markRead(message, true)
  }

  const go = (change: Partial<Filter>) => {
    if (Object.keys(change).length > 0) {
      // Moving to another mailbox ends the search and the tag.
      changeFilter({ q: "", tag: null, ...change })
      setSelected(null)
    }
    goTo(null)
  }

  const at = messages?.findIndex((m) => m.seq === selected?.seq) ?? -1
  const neighbour = (step: 1 | -1) => (selected && at < 0 ? undefined : messages?.[at + step])
  const step = (by: 1 | -1) => {
    const next = neighbour(by)
    if (!next) return
    open(next)
    document.getElementById(`email-${next.seq}`)?.scrollIntoView({ block: "nearest" })
  }

  const keys = useRef<(e: KeyboardEvent) => void>(() => undefined)
  useEffect(() => {
    keys.current = (e) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault()
        if (!dialog) setPalette((p) => !p)
        return
      }
      const typing = e.target instanceof HTMLElement && e.target.closest("input,textarea,select,[role=dialog],[role=menu]")
      if (typing || e.metaKey || e.ctrlKey || e.altKey || route || dialog || palette) return
      if (e.key === "j") step(1)
      else if (e.key === "k") step(-1)
      else if (e.key === "u" && selected) {
        setSelected(null)
        void markRead(selected, false)
      } else if (e.key === "/") {
        e.preventDefault()
        setPalette(true)
      }
    }
  })
  useEffect(() => {
    const listen = (e: KeyboardEvent) => keys.current(e)
    addEventListener("keydown", listen)
    return () => removeEventListener("keydown", listen)
  }, [])

  const issues = useMemo(() => findIssues(user, status), [user, status])
  const workspace: Workspace = { user, version, owner, manager, data, summary, status, issues, tags, reloadTags, error: manageError, reload, open: setDialog, go: goTo }

  const inbox = { label: tr("All mail"), onClick: () => go({ domain: null, spam: false }) }
  const info = route && sectionInfo(user, route.section)
  const path = route
    ? [
        inbox,
        ...(route.section === "connect" ? [{ label: "Workspace", onClick: () => goTo("workspace") }] : []),
        ...(info?.area === "personal" ? [{ label: tr("My account"), onClick: () => goTo("account") }] : []),
        { label: info!.label },
      ]
    : filter.spam || filter.domain !== null || filter.tag !== null
      ? [inbox, { label: filterTitle(filter, tags) }]
      : [inbox]

  return (
    <WorkspaceContext value={workspace}>
      <TooltipProvider>
        <SidebarProvider style={{ "--sidebar-width": "17.5rem", "--header-height": "calc(var(--spacing) * 14)" } as CSSProperties}>
          <AppSidebar filter={filter} domains={domains} route={route} onMail={go} />
          {/* The inset variant has a 0.5rem margin above and below from the md breakpoint. */}
          <SidebarInset className="h-svh min-w-0 overflow-hidden md:h-[calc(100svh-1rem)]">
            <SiteHeader path={path} onSearch={() => setPalette(true)} />
            {error && (
              <Alert variant="destructive" className="m-4 mb-0 w-auto">
                <AlertTitle>{tr("Could not reach the server")}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            {route ? (
              <Settings section={route.section} arg={route.arg} onAccount={onAccount} />
            ) : (
              // When narrow, the list and the email take turns.
              <div className="@container flex min-h-0 flex-1">
                <div className={cn("min-h-0 w-full shrink-0 @4xl:block @4xl:w-96 @4xl:border-r", selected && "hidden")}>
                  <MailPanel filter={filter} title={filterTitle(filter, tags)} onClear={() => changeFilter({ q: "" })} onUnread={(unread) => changeFilter({ unread })}>
                    <MessageList
                      messages={messages}
                      tags={tags}
                      selected={selected?.seq ?? null}
                      spam={filter.spam}
                      filtered={filter.q !== "" || filter.unread || filter.tag !== null}
                      hasMore={hasMore}
                      loadingMore={loadingMore}
                      onSelect={open}
                      onRead={(m, read) => void markRead(m, read)}
                      onSpam={markSpam}
                      onMore={loadMore}
                    />
                  </MailPanel>
                </div>
                <section className={cn("min-h-0 min-w-0 flex-1 @4xl:block", !selected && "hidden")} aria-label={tr("Email content")}>
                  {selected ? (
                    <MessageView
                      key={selected.seq}
                      message={selected}
                      onTag={(m, tag, on) => void setTag(m, tag, on)}
                      admin={owner}
                      onBack={() => setSelected(null)}
                      onNewer={neighbour(-1) && (() => step(-1))}
                      onOlder={neighbour(1) && (() => step(1))}
                      onUnread={(m) => {
                        setSelected(null)
                        void markRead(m, false)
                      }}
                      onSpam={markSpam}
                      onBlock={(m, scope) => void moveAway(m, api.block(m.seq, scope))}
                    />
                  ) : (
                    <MailHome domains={domains} onAddress={(domain) => go({ domain, spam: false, unread: true })} />
                  )}
                </section>
              </div>
            )}
          </SidebarInset>
          {palette && (
            <CommandPalette
              domains={domains}
              onMail={go}
              onFind={(q) => go({ domain: null, spam: false, unread: false, q })}
              onClose={() => setPalette(false)}
            />
          )}
          <WorkspaceDialogs dialog={dialog} onClose={() => setDialog(null)} />
        </SidebarProvider>
      </TooltipProvider>
    </WorkspaceContext>
  )
}
