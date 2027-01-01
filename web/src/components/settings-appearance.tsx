import { CheckIcon } from "lucide-react"
import type { ReactNode } from "react"

import { Panel } from "@/components/settings-parts"
import { LANG, LANGS, setLang, tr } from "@/lib/i18n"
import { COLORS, MODES, useTheme, type Color, type Mode } from "@/lib/theme"
import { cn } from "@/lib/utils"

/** A choice shown as cards. A real radio input, so it works with the keyboard. */
function Choice(props: { group: string; checked: boolean; onChange: () => void; label: string; lang?: string; children?: ReactNode }) {
  return (
    <label className="group relative flex cursor-pointer flex-col gap-2 rounded-xl border p-2 text-sm transition-colors hover:bg-muted/50 has-checked:border-primary has-checked:ring-1 has-checked:ring-primary has-focus-visible:ring-3 has-focus-visible:ring-ring/50">
      <input type="radio" name={props.group} className="sr-only" checked={props.checked} onChange={props.onChange} />
      {props.children}
      <span className="flex min-h-5 items-center justify-between gap-2 px-1" lang={props.lang}>
        {props.label}
        {props.checked && <CheckIcon className="size-4 shrink-0 text-primary" aria-hidden />}
      </span>
    </label>
  )
}

function Window({ color, dark, className }: { color: Color; dark: boolean; className?: string }) {
  return (
    <span data-palette={color} className={cn("flex h-16 min-w-0 flex-1 overflow-hidden bg-sidebar p-1", dark && "dark", className)}>
      <span className="flex w-1/3 flex-col gap-1 p-1">
        <span className="h-2 rounded-sm bg-primary" />
        <span className="h-1 w-4/5 rounded-full bg-muted-foreground/40" />
        <span className="h-1 w-3/5 rounded-full bg-muted-foreground/40" />
      </span>
      <span className="flex flex-1 flex-col gap-1.5 rounded-md bg-background p-1.5">
        <span className="h-1.5 w-1/2 rounded-full bg-foreground/80" />
        <span className="h-1 w-full rounded-full bg-muted-foreground/40" />
        <span className="h-3 w-full rounded-sm bg-accent" />
      </span>
    </span>
  )
}

/** A small window in the colours of the theme itself. Follow the device: half light, half dark. */
function Preview({ color, mode }: { color: Color; mode: Mode }) {
  return (
    <span className="flex overflow-hidden rounded-lg border" aria-hidden>
      {mode !== "dark" && <Window color={color} dark={false} />}
      {mode !== "light" && <Window color={color} dark />}
    </span>
  )
}

export function SettingsAppearance() {
  const [theme, change] = useTheme()
  return (
    <div className="flex flex-col gap-4">
      <Panel boxed title={tr("Language")}>
        <div role="radiogroup" aria-label={tr("Language")} className="grid gap-3 @sm:grid-cols-2">
          {LANGS.map((l) => (
            <Choice key={l.id} group="lang" label={l.name} lang={l.id} checked={l.id === LANG} onChange={() => setLang(l.id)} />
          ))}
        </div>
      </Panel>
      <Panel boxed title={tr("Mode")}>
        <div role="radiogroup" aria-label={tr("Mode")} className="grid gap-3 @sm:grid-cols-3">
          {MODES.map((m) => (
            <Choice key={m.id} group="mode" label={m.name} checked={theme.mode === m.id} onChange={() => change({ ...theme, mode: m.id })}>
              <Preview color={theme.color} mode={m.id} />
            </Choice>
          ))}
        </div>
      </Panel>
      <Panel boxed title={tr("Color")}>
        <div role="radiogroup" aria-label={tr("Color")} className="grid grid-cols-2 gap-3 @sm:grid-cols-3">
          {COLORS.map((c) => (
            <Choice key={c.id} group="color" label={c.name} checked={theme.color === c.id} onChange={() => change({ ...theme, color: c.id })}>
              <Preview color={c.id} mode={theme.mode} />
            </Choice>
          ))}
        </div>
      </Panel>
    </div>
  )
}
