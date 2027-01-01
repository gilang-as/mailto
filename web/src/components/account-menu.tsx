import { LogOutIcon, UserRoundIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { useSubmit } from "@/hooks/use-submit"
import { api, SIGNED_OUT, type User } from "@/lib/api"
import { tr } from "@/lib/i18n"

export function AccountMenu({ user, onAccount }: { user: User; onAccount: () => void }) {
  const logout = useSubmit(async () => {
    await api.logout()
    dispatchEvent(new Event(SIGNED_OUT))
  })
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="shrink-0" aria-label={tr("Akun")} title={tr("Akun")}>
          <UserRoundIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="flex flex-col">
          <span className="truncate text-sm text-foreground">{user.name}</span>
          <span className="truncate font-normal">{user.login}</span>
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        <DropdownMenuItem onSelect={onAccount}>
          <UserRoundIcon />{tr(" Akun saya")}
        </DropdownMenuItem>
        <DropdownMenuItem onSelect={() => void logout.submit()}>
          <LogOutIcon />{tr(" Keluar")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
