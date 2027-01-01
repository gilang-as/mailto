import {
  AtSignIcon,
  BookOpenIcon,
  CableIcon,
  ChevronLeftIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  ShieldIcon,
  UserRoundIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"
import { useCallback, useEffect, useRef, useState } from "react"

import { ActivityLog } from "@/components/activity"
import { CloudflareGuide } from "@/components/cloudflare-guide"
import { FormError } from "@/components/field"
import { SettingsAccount } from "@/components/settings-account"
import { SettingsAddresses } from "@/components/settings-addresses"
import { SettingsConnections } from "@/components/settings-connections"
import { SettingsOverview } from "@/components/settings-overview"
import { SettingsPeople } from "@/components/settings-people"
import { SettingsRules } from "@/components/settings-rules"
import { Skeleton } from "@/components/ui/skeleton"
import { api, type Overview, type Role, type Status, type User } from "@/lib/api"
import type { Issue, Section } from "@/lib/health"
import { cn } from "@/lib/utils"

const SECTIONS: { id: Section; icon: LucideIcon; label: string; hint: string; group: string; roles: Role[] }[] = [
  { id: "overview", icon: LayoutDashboardIcon, label: "Ringkasan", hint: "Apakah email masuk dengan lancar", group: "", roles: ["super"] },
  { id: "people", icon: UsersIcon, label: "Orang", hint: "Siapa saja yang punya akun", group: "Kelola", roles: ["super", "admin"] },
  { id: "addresses", icon: AtSignIcon, label: "Alamat email", hint: "Domain dan alamat yang menerima email", group: "Kelola", roles: ["super", "admin"] },
  { id: "connections", icon: CableIcon, label: "Koneksi", hint: "Hubungan dengan Cloudflare", group: "Email masuk", roles: ["super"] },
  { id: "guide", icon: BookOpenIcon, label: "Panduan memasang", hint: "Langkah bergambar di Cloudflare", group: "Email masuk", roles: ["super"] },
  { id: "rules", icon: ShieldIcon, label: "Aturan blokir", hint: "Pengirim yang tidak kamu inginkan", group: "Email masuk", roles: ["super", "admin", "user"] },
  { id: "account", icon: UserRoundIcon, label: "Akun saya", hint: "Alamat dan passwordmu", group: "Lainnya", roles: ["super", "admin", "user"] },
  { id: "activity", icon: HistoryIcon, label: "Aktivitas", hint: "Siapa mengubah apa", group: "Lainnya", roles: ["super"] },
]

const allowed = (user: User) => SECTIONS.filter((s) => s.roles.includes(user.role))

/** Bagian yang dibuka kalau belum memilih. */
export const firstSection = (user: User) => allowed(user)[0].id

/** Daftar bagian. Di layar lebar menempati tempat daftar email. */
export function SettingsNav(props: { user: User; section: Section | null; issues: Issue[]; onOpen: (s: Section) => void }) {
  const items = allowed(props.user)
  return (
    <nav className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto p-3" aria-label="Pengaturan">
      <h2 className="px-2 pt-1 text-base font-semibold">Pengaturan</h2>
      {[...new Set(items.map((i) => i.group))].map((group) => (
        <div key={group}>
          {group && <h3 className="px-2 pb-1 text-xs font-medium text-muted-foreground">{group}</h3>}
          <ul className="flex flex-col gap-0.5">
            {items
              .filter((i) => i.group === group)
              .map(({ icon: Icon, ...i }) => {
                const count = i.id === "overview" ? props.issues.length : 0
                return (
                  <li key={i.id}>
                    <button
                      type="button"
                      aria-current={i.id === props.section ? "page" : undefined}
                      onClick={() => props.onOpen(i.id)}
                      className={cn(
                        "flex w-full items-center gap-3 rounded-lg px-2 py-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-3 focus-visible:ring-ring/50",
                        i.id === props.section && "bg-sidebar-accent"
                      )}
                    >
                      <Icon className="size-5 shrink-0 text-primary" aria-hidden />
                      <span className="min-w-0 flex-1">
                        <span className="block font-medium">{i.label}</span>
                        <span className="block text-xs text-muted-foreground">{i.hint}</span>
                      </span>
                      {count > 0 && (
                        <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-medium text-primary-foreground tabular-nums">
                          {count}
                          <span className="sr-only"> perlu perhatian</span>
                        </span>
                      )}
                    </button>
                  </li>
                )
              })}
          </ul>
        </div>
      ))}
    </nav>
  )
}

export function Settings(props: {
  user: User
  section: Section
  status: Status | null
  issues: Issue[]
  onOpen: (s: Section) => void
  /** Hanya di HP, kembali ke daftar bagian. */
  onBack?: () => void
  onStatus: () => Promise<void>
  onAccount: () => Promise<void>
}) {
  const { user, section, status, onOpen, onStatus, onAccount } = props
  const manager = user.role !== "user"
  const owner = user.role === "super"
  const [data, setData] = useState<Overview | null>(null)
  const [error, setError] = useState<string | null>(null)
  const scroller = useRef<HTMLDivElement>(null)
  const info = SECTIONS.find((s) => s.id === section)!

  const load = useCallback(async () => {
    if (!manager) return
    try {
      setData(await api.admin.overview())
      setError(null)
    } catch (e) {
      setError((e as Error).message)
    }
  }, [manager])
  useEffect(() => {
    void Promise.resolve().then(load)
  }, [load])
  // Status biasa disegarkan tiap 10 detik; di sini orang menunggu hasilnya.
  const starting = status?.tunnels?.some((t) => t.status?.state === "starting") ?? false
  useEffect(() => {
    if (!owner) return
    void onStatus()
    if (!starting) return
    const timer = setInterval(() => void onStatus(), 2000)
    return () => clearInterval(timer)
  }, [owner, starting, onStatus])
  useEffect(() => {
    // Pakai kurung kurawal: di Chrome baru scrollTo mengembalikan Promise, dan React mengira itu fungsi pembersih.
    void scroller.current?.scrollTo(0, 0)
  }, [section])

  const changed = async () => {
    await load()
    await Promise.all([onStatus(), onAccount()])
  }
  const needsData = section === "people" || section === "addresses"
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-6">
      <div className="mx-auto flex w-full max-w-4xl flex-col gap-8">
        <header>
          {props.onBack && (
            <button type="button" className="mb-2 -ml-1 flex items-center gap-1 text-sm text-muted-foreground" onClick={props.onBack}>
              <ChevronLeftIcon className="size-4" aria-hidden /> Pengaturan
            </button>
          )}
          <h1 className="text-2xl font-semibold">{info.label}</h1>
          <p className="text-sm text-muted-foreground">{info.hint}</p>
        </header>
        <FormError>{error}</FormError>
        {section === "overview" && <SettingsOverview status={status} issues={props.issues} addresses={data?.addresses.length ?? null} onOpen={onOpen} />}
        {section === "connections" && <SettingsConnections status={status} onChanged={onStatus} onGuide={() => onOpen("guide")} />}
        {owner && (
          // Tetap terpasang supaya secret yang baru dibuat tidak hilang saat berpindah bagian.
          <div hidden={section !== "guide"}>
            <CloudflareGuide status={status} onAddresses={() => onOpen("addresses")} onChanged={onStatus} />
          </div>
        )}
        {needsData && !data && !error && <Skeleton className="h-48 w-full" />}
        {section === "people" && data && <SettingsPeople self={user} data={data} onChanged={changed} />}
        {section === "addresses" && data && (
          <SettingsAddresses self={user} data={data} onChanged={changed} onGuide={() => onOpen("guide")} onPeople={() => onOpen("people")} />
        )}
        {section === "rules" && <SettingsRules owner={owner} />}
        {section === "account" && <SettingsAccount user={user} onChange={onAccount} />}
        {section === "activity" && <ActivityLog />}
      </div>
    </div>
  )
}
