import { CheckIcon, MonitorIcon, PaletteIcon } from "lucide-react"
import { useState } from "react"

import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { PALETTES, type Palette, type Theme } from "@/lib/theme"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

const MODES = [
  { id: "dark", name: tr("Gelap") },
  { id: "light", name: tr("Terang") },
] as const

/** Contoh warna memakai token tema itu sendiri. */
function Swatch({ palette, dark }: { palette: Palette; dark: boolean }) {
  return (
    <span
      data-palette={palette}
      className={cn("flex size-5 shrink-0 overflow-hidden rounded-full border", dark && "dark")}
      aria-hidden
    >
      <span className="w-1/2 bg-sidebar" />
      <span className="w-1/2 bg-primary" />
    </span>
  )
}

export function ThemeMenu() {
  const [theme, setTheme] = useState<Theme>(() => window.mailtoTheme.read())
  const change = (next: Theme) => {
    window.mailtoTheme.save(next)
    setTheme(next)
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="outline" size="icon" className="shrink-0" aria-label={tr("Ganti tema")} title={tr("Ganti tema")}>
          <PaletteIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        {MODES.map((mode) => (
          <DropdownMenuGroup key={mode.id} className="grid grid-cols-2">
            <DropdownMenuLabel className="col-span-2">{mode.name}</DropdownMenuLabel>
            {PALETTES.map((p) => {
              const active = theme.mode === mode.id && theme[mode.id] === p.id
              return (
                <DropdownMenuItem
                  key={p.id}
                  role="menuitemradio"
                  aria-checked={active}
                  onSelect={(e) => {
                    e.preventDefault() // menu tetap terbuka supaya tema bisa dibandingkan
                    change({ ...theme, mode: mode.id, [mode.id]: p.id })
                  }}
                >
                  <Swatch palette={p.id} dark={mode.id === "dark"} />
                  {p.name}
                  {active && <CheckIcon className="ml-auto" />}
                </DropdownMenuItem>
              )
            })}
          </DropdownMenuGroup>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          role="menuitemradio"
          aria-checked={theme.mode === "system"}
          onSelect={(e) => {
            e.preventDefault()
            change({ ...theme, mode: "system" })
          }}
        >
          <MonitorIcon />
          <span className="flex flex-col">
            {tr("Sistem")}
            <span className="text-xs text-muted-foreground">
              {tr("Terang ")}{PALETTES.find((p) => p.id === theme.light)?.name}{tr(", gelap")}{" "}
              {PALETTES.find((p) => p.id === theme.dark)?.name}
            </span>
          </span>
          {theme.mode === "system" && <CheckIcon className="ml-auto" />}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
