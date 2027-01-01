import { ChevronLeftIcon } from "lucide-react"
import { useEffect, useRef } from "react"

import { ActivityLog } from "@/components/activity"
import { Credits } from "@/components/credits"
import { ConnectDomain } from "@/components/connect-domain"
import { FormError } from "@/components/field"
import { SettingsAbout } from "@/components/settings-about"
import { SettingsProfile, SettingsSecurity } from "@/components/settings-account"
import { SettingsAppearance } from "@/components/settings-appearance"
import { SettingsAi } from "@/components/settings-ai"
import { SettingsGroups } from "@/components/settings-groups"
import { SettingsOverview } from "@/components/settings-overview"
import { SettingsPeople } from "@/components/settings-people"
import { SettingsRules } from "@/components/settings-rules"
import { SettingsTags } from "@/components/settings-tags"
import { SettingsTunnels } from "@/components/settings-tunnels"
import { SettingsUpdates } from "@/components/settings-updates"
import { Skeleton } from "@/components/ui/skeleton"
import { WorkspacePage } from "@/components/workspace"
import { WorkspaceDetail } from "@/components/workspace-detail"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Section } from "@/lib/health"
import { sectionInfo } from "@/lib/sections"
import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export function Settings({ section, arg, onAccount }: { section: Section; arg: string | null; onAccount: () => Promise<void> }) {
  const { user, version, owner, data, error, go } = useWorkspace()
  const scroller = useRef<HTMLDivElement>(null)
  const info = sectionInfo(user, section)!
  useEffect(() => {
    // Use braces: in recent Chrome scrollTo returns a Promise, and React takes it for a cleanup function.
    void scroller.current?.scrollTo(0, 0)
  }, [section, arg])

  const connecting = section === "connect" && arg && !arg.startsWith("account:")
  const inside = section === "workspace" && arg
  const needsData = section === "people" || section === "workspace" || section === "groups"
  return (
    <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto p-4 lg:p-8">
      <div className={cn("@container mx-auto flex w-full flex-col gap-6", info.area === "personal" ? "max-w-2xl" : "max-w-5xl")}>
        <header>
          {(section === "connect" || inside) && (
            <button
              type="button"
              className="mb-2 -ml-1 flex items-center gap-1 rounded text-sm text-muted-foreground outline-none hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
              onClick={() => go("workspace")}
            >
              <ChevronLeftIcon className="size-4" aria-hidden /> Workspace
            </button>
          )}
          <h1 className="text-2xl font-semibold tracking-tight wrap-anywhere">{connecting ? tr("Connect {0}", arg) : inside ? arg : info.label}</h1>
          <p className="text-sm text-muted-foreground">{inside ? tr("Monitoring and addresses for this domain") : info.hint}</p>
        </header>
        <FormError>{error}</FormError>
        {section === "overview" && <SettingsOverview />}
        {section === "connect" && <ConnectDomain key={arg?.startsWith("account:") ? arg : "domain"} arg={arg} />}
        {needsData && !data && !error && <Skeleton className="h-48 w-full" />}
        {section === "workspace" && data && (arg ? <WorkspaceDetail key={arg} data={data} domain={arg} /> : <WorkspacePage data={data} />)}
        {section === "groups" && data && <SettingsGroups data={data} />}
        {section === "people" && data && <SettingsPeople data={data} />}
        {section === "rules" && <SettingsRules owner={owner} />}
        {section === "account" && <SettingsProfile user={user} onChange={onAccount} />}
        {section === "security" && <SettingsSecurity user={user} onChange={onAccount} />}
        {section === "appearance" && <SettingsAppearance />}
        {section === "tags" && <SettingsTags sender={arg} />}
        {section === "tunnels" && <SettingsTunnels />}
        {section === "ai" && <SettingsAi />}
        {section === "activity" && <ActivityLog />}
        {section === "updates" && <SettingsUpdates />}
        {section === "about" ? <SettingsAbout /> : <Credits version={version} className="mt-4 border-t pt-4" />}
      </div>
    </div>
  )
}
