import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react"

import { AccountMenu } from "@/components/account-menu"
import { AppSidebar } from "@/components/app-sidebar"
import { MailPanel } from "@/components/mail-panel"
import { MessageList } from "@/components/message-list"
import { MessageView } from "@/components/message-view"
import { firstSection, Settings, SettingsNav } from "@/components/settings"
import { SiteHeader } from "@/components/site-header"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@/components/ui/empty"
import { SidebarInset, SidebarProvider } from "@/components/ui/sidebar"
import { TooltipProvider } from "@/components/ui/tooltip"
import { useIsMobile } from "@/hooks/use-mobile"
import {
  api,
  PAGE,
  type Domain,
  type Filter,
  type Message,
  type Status,
  type User,
} from "@/lib/api"
import { findIssues, type Section } from "@/lib/health"
import { hideSplash } from "@/lib/splash"

const REFRESH_MS = 10_000

export default function App({ user, onAccount }: { user: User; onAccount: () => Promise<void> }) {
  /** "menu": Pengaturan terbuka tetapi bagiannya belum dipilih. */
  const [settings, setSettings] = useState<Section | "menu" | null>(null)
  const [filter, setFilter] = useState<Filter>({
    domain: null,
    q: "",
    unread: false,
    spam: false,
  })
  const [search, setSearch] = useState("")
  const [domains, setDomains] = useState<Domain[]>([])
  const [status, setStatus] = useState<Status | null>(null)
  const [messages, setMessages] = useState<Message[] | null>(null)
  const [hasMore, setHasMore] = useState(false)
  const [loadingMore, setLoadingMore] = useState(false)
  const [selected, setSelected] = useState<Message | null>(null)
  const [error, setError] = useState<string | null>(null)
  const isMobile = useIsMobile()
  // Jawaban untuk filter lama diabaikan.
  const current = useRef(filter)

  const changeFilter = useCallback((change: Partial<Filter>) => {
    current.current = { ...current.current, ...change }
    setFilter(current.current)
    setMessages(null)
  }, [])

  const refresh = useCallback(async () => {
    const f = current.current
    try {
      const [page, d, s] = await Promise.all([
        api.list(f),
        api.domains(),
        api.status(),
      ])
      if (current.current !== f) return
      setDomains(d)
      setStatus(s)
      setError(null)
      setMessages((old) => {
        const last = page.at(-1)
        // Halaman lama yang sudah dimuat dipertahankan saat menyegarkan.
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

  useEffect(() => {
    const q = search.trim()
    if (q === filter.q) return
    const timer = setTimeout(() => changeFilter({ q }), 250)
    return () => clearTimeout(timer)
  }, [search, filter.q, changeFilter])

  const refreshStatus = useCallback(async () => {
    try {
      setStatus(await api.status())
    } catch (e) {
      setError((e as Error).message)
    }
  }, [])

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
      setDomains(await api.domains())
    } catch (e) {
      setError((e as Error).message)
    }
  }

  /** Email pindah folder, jadi hilang dari daftar yang sedang dibuka. */
  const moveAway = async (message: Message, action: Promise<void>) => {
    try {
      await action
      setSelected(null)
      setMessages((old) => old?.filter((m) => m.seq !== message.seq) ?? null)
      void refresh()
    } catch (e) {
      setError((e as Error).message)
    }
  }

  const open = (message: Message) => {
    setSettings(null)
    setSelected(message)
    if (!message.is_read) void markRead(message, true)
  }

  const go = (change: Partial<Filter>) => {
    changeFilter(change)
    setSelected(null)
    setSettings(null)
  }

  const issues = findIssues(user, status)
  const section = settings === "menu" ? (isMobile ? null : firstSection(user)) : settings
  const nav = <SettingsNav user={user} section={section} issues={issues} onOpen={setSettings} />

  // Di layar lebar daftar ada di sidebar, di HP daftar jadi halaman utama.
  const panel = (
    <MailPanel
      filter={filter}
      domains={domains}
      search={search}
      onSearch={setSearch}
      onUnread={(unread) => changeFilter({ unread })}
      onDomain={(domain) => go({ domain, spam: false })}
    >
      <MessageList
        messages={messages}
        selected={selected?.seq ?? null}
        spam={filter.spam}
        filtered={filter.q !== "" || filter.unread}
        hasMore={hasMore}
        loadingMore={loadingMore}
        onSelect={open}
        onMore={loadMore}
      />
    </MailPanel>
  )

  return (
    <TooltipProvider>
      <SidebarProvider
        style={
          {
            "--sidebar-width": "400px",
            "--header-height": "calc(var(--spacing) * 14)",
          } as CSSProperties
        }
      >
        <AppSidebar
          status={status}
          unread={domains.reduce((n, d) => n + d.unread, 0)}
          spam={filter.spam}
          settings={settings !== null}
          issues={issues}
          onSettings={() => setSettings("menu")}
          onInbox={() => go({ domain: null, spam: false })}
          onSpam={() => go({ domain: null, spam: true })}
        >
          {settings ? nav : panel}
        </AppSidebar>
        {/* Varian inset punya margin 0.5rem atas dan bawah mulai layar md. */}
        <SidebarInset className="h-svh min-w-0 overflow-hidden md:h-[calc(100svh-1rem)]">
          <SiteHeader
            folder={settings ? "Pengaturan" : filter.spam ? "Spam" : filter.domain}
            account={<AccountMenu user={user} onAccount={() => setSettings("account")} />}
            onHome={() => go({ domain: null, spam: false })}
          />
          {error && (
            <Alert variant="destructive" className="m-4 mb-0 w-auto">
              <AlertTitle>Gagal menghubungi server</AlertTitle>
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          {settings && !section ? (
            nav
          ) : section ? (
            <Settings
              user={user}
              section={section}
              status={status}
              issues={issues}
              onOpen={setSettings}
              onBack={isMobile ? () => setSettings("menu") : undefined}
              onStatus={refreshStatus}
              onAccount={onAccount}
            />
          ) : isMobile && !selected ? (
            panel
          ) : (
            <div className="flex min-h-0 flex-1 p-4 lg:p-6">
              <section
                className="mx-auto min-h-0 w-full max-w-4xl min-w-0 overflow-hidden rounded-lg border"
                aria-label="Isi email"
              >
                {selected ? (
                  <MessageView
                    key={selected.seq}
                    message={selected}
                    admin={user.role === "super"}
                    onBack={() => setSelected(null)}
                    onUnread={(m) => {
                      setSelected(null)
                      void markRead(m, false)
                    }}
                    onSpam={(m, spam) =>
                      void moveAway(m, api.setSpam(m.seq, spam))
                    }
                    onBlock={(m, scope) =>
                      void moveAway(m, api.block(m.seq, scope))
                    }
                  />
                ) : (
                  <Empty className="h-full">
                    <EmptyHeader>
                      <EmptyTitle>Pilih email</EmptyTitle>
                      <EmptyDescription>
                        Isi email yang dipilih tampil di sini.
                      </EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </section>
            </div>
          )}
        </SidebarInset>
      </SidebarProvider>
    </TooltipProvider>
  )
}
