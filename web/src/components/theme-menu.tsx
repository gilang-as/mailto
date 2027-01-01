import { MonitorIcon, MoonIcon, PaletteIcon, SunIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { tr } from "@/lib/i18n"
import { COLORS, MODES, useTheme, type Color, type Mode } from "@/lib/theme"

const ICONS = { light: SunIcon, dark: MoonIcon, system: MonitorIcon }

export function ThemeMenu() {
  const [theme, change] = useTheme()
  // Menu tetap terbuka supaya pilihannya bisa dibandingkan.
  const stay = (e: Event) => e.preventDefault()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="shrink-0" aria-label={tr("Ganti tema")} title={tr("Ganti tema")}>
          <PaletteIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-52">
        <DropdownMenuLabel>{tr("Mode")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme.mode} onValueChange={(v) => change({ ...theme, mode: v as Mode })}>
          {MODES.map((m) => {
            const Icon = ICONS[m.id]
            return (
              <DropdownMenuRadioItem key={m.id} value={m.id} onSelect={stay}>
                <Icon /> {m.name}
              </DropdownMenuRadioItem>
            )
          })}
        </DropdownMenuRadioGroup>
        <DropdownMenuSeparator />
        <DropdownMenuLabel>{tr("Warna")}</DropdownMenuLabel>
        <DropdownMenuRadioGroup value={theme.color} onValueChange={(v) => change({ ...theme, color: v as Color })}>
          {COLORS.map((c) => (
            <DropdownMenuRadioItem key={c.id} value={c.id} onSelect={stay}>
              <span data-palette={c.id} className="size-4 shrink-0 rounded-full bg-primary" aria-hidden /> {c.name}
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
