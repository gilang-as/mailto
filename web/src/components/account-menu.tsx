import { ChevronsUpDownIcon, LogOutIcon } from "lucide-react"

import { FaceAvatar } from "@/components/face"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { SidebarFooter, SidebarMenu, SidebarMenuButton, SidebarMenuItem, useSidebar } from "@/components/ui/sidebar"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, SIGNED_OUT } from "@/lib/api"
import { tr } from "@/lib/i18n"
import { sectionsFor } from "@/lib/sections"

/** The profile at the bottom left. Its menu opens upwards. */
export function AccountMenu() {
  const { user, go } = useWorkspace()
  const { setOpenMobile } = useSidebar()
  const logout = useSubmit(async () => {
    await api.logout()
    dispatchEvent(new Event(SIGNED_OUT))
  })
  return (
    <SidebarFooter className="border-t group-data-[collapsible=icon]:border-t-0">
      <SidebarMenu>
        <SidebarMenuItem>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <SidebarMenuButton size="lg" aria-label={`${tr("Account")}: ${user.name}`} title={user.login}>
                <FaceAvatar user={user} size={36} live className="pointer-events-none" />
                <span className="grid min-w-0 flex-1 leading-tight group-data-[collapsible=icon]:hidden">
                  <span className="truncate font-medium">{user.name}</span>
                  <span className="truncate text-xs text-muted-foreground">{user.login}</span>
                </span>
                <ChevronsUpDownIcon className="text-muted-foreground! group-data-[collapsible=icon]:hidden" />
              </SidebarMenuButton>
            </DropdownMenuTrigger>
            <DropdownMenuContent side="top" align="start" className="min-w-56">
              <DropdownMenuLabel className="flex flex-col">
                <span className="truncate text-sm text-foreground">{user.name}</span>
                <span className="truncate font-normal">{user.login}</span>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {sectionsFor(user, "personal").map(({ icon: Icon, ...s }) => (
                <DropdownMenuItem
                  key={s.id}
                  onSelect={() => {
                    setOpenMobile(false)
                    go(s.id)
                  }}
                >
                  <Icon />
                  {s.label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem onSelect={() => void logout.submit()}>
                <LogOutIcon />
                {tr("Sign out")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </SidebarMenuItem>
      </SidebarMenu>
    </SidebarFooter>
  )
}
