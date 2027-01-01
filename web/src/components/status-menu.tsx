import { ArrowRightIcon } from "lucide-react"

import { StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useWorkspace } from "@/hooks/use-workspace"
import { headline, isReady } from "@/lib/health"
import { tr } from "@/lib/i18n"

/** Keadaan email di semua halaman, hanya untuk super admin. */
export function StatusMenu() {
  const { status, issues, summary, data, go } = useWorkspace()
  if (!status?.tunnels || !status.sources || !summary || !data) return null
  const head = headline(status, issues, isReady(status, summary, data), summary.last_mail)
  const tone = head.tone === "ok" && issues.length > 0 ? "todo" : head.tone
  const label = `${tr("Status")}: ${head.title}${issues.length > 0 ? `, ${issues.length}${tr(" perlu perhatian")}` : ""}`
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" className="h-9 shrink-0 px-2" aria-label={label} title={head.title}>
          <StatusIcon tone={tone} />
          {issues.length > 0 && <span className="tabular-nums">{issues.length}</span>}
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-80 max-w-[calc(100vw-2rem)] p-2">
        <DropdownMenuLabel className="flex items-start gap-3 p-2">
          <StatusIcon tone={head.tone} className="size-7" />
          <span className="flex min-h-7 flex-col justify-center">
            <span className="text-sm text-foreground">{head.title}</span>
            {(head.tone === "bad" || head.tone === "wait") && <span className="font-normal">{head.text}</span>}
          </span>
        </DropdownMenuLabel>
        {issues.length > 0 && <DropdownMenuSeparator />}
        {issues.map((i) => (
          <DropdownMenuItem key={i.id} className="items-start gap-3 p-2" onSelect={() => go(i.section)}>
            <StatusIcon tone={i.level === "error" ? "bad" : "todo"} />
            <span className="min-w-0 flex-1">
              <span className="block font-medium wrap-anywhere">{i.title}</span>
              <span className="block text-xs wrap-anywhere text-muted-foreground">{i.text}</span>
              <span className="mt-1 block text-xs font-medium text-primary">{i.action}</span>
            </span>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem className="justify-between p-2" onSelect={() => go("overview")}>
          {tr("Buka Ringkasan")}
          <ArrowRightIcon />
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
