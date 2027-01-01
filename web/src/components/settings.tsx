import { ChevronLeftIcon } from "lucide-react"
import { useEffect, useRef } from "react"

import { ActivityLog } from "@/components/activity"
import { ConnectDomain } from "@/components/connect-domain"
import { FormError } from "@/components/field"
import { SettingsAccount } from "@/components/settings-account"
import { SettingsInternet } from "@/components/settings-internet"
import { SettingsOverview } from "@/components/settings-overview"
import { SettingsPeople } from "@/components/settings-people"
import { SettingsRules } from "@/components/settings-rules"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspacePage } from "@/components/workspace"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Section } from "@/lib/health"
import { sectionInfo } from "@/lib/sections"
import { tr } from "@/lib/i18n"

export function Settings({ section, arg, onAccount }: { section: Section; arg: string | null; onAccount: () => Promise<void> }) {
  const { user, owner, data, error, go } = useWorkspace()
  const scroller = useRef<HTMLDivElement>(null)
  const info = sectionInfo(user, section)!
  useEffect(() => {
    // Pakai kurung kurawal: di Chrome baru scrollTo mengembalikan Promise, dan React mengira itu fungsi pembersih.
    void scroller.current?.scrollTo(0, 0)
  }, [section])

  const connecting = section === "connect" && arg && !arg.startsWith("akun:")
  const needsData = section === "people" || section === "workspace"
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-8">
      <div className="@container mx-auto flex w-full max-w-5xl flex-col gap-6">
        <header>
          {section === "connect" && (
            <button
              type="button"
              className="mb-2 -ml-1 flex items-center gap-1 rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => go("workspace")}
            >
              <ChevronLeftIcon className="size-4" aria-hidden /> Workspace
            </button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">{connecting ? tr("Hubungkan {0}", arg) : info.label}</h1>
          <p className="text-sm text-muted-foreground">{info.hint}</p>
        </header>
        <FormError>{error}</FormError>
        {section === "overview" && <SettingsOverview />}
        {section === "connect" && <ConnectDomain key={arg?.startsWith("akun:") ? arg : "domain"} arg={arg} />}
        {needsData && !data && !error && <Skeleton className="h-48 w-full" />}
        {section === "workspace" && data && <WorkspacePage key={arg} data={data} focus={arg} />}
        {section === "people" && data && <SettingsPeople data={data} />}
        {section === "rules" && <SettingsRules owner={owner} />}
        {section === "account" && <SettingsAccount user={user} onChange={onAccount} />}
        {section === "internet" && <SettingsInternet />}
        {section === "activity" && <ActivityLog />}
      </div>
    </div>
  )
}
