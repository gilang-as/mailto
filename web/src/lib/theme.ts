import { useSyncExternalStore } from "react"

import { tr } from "@/lib/i18n"

export type Mode = "light" | "dark" | "system"
export type Color = "default" | "sakura" | "spring" | "winter" | "summer" | "fall" | "java"
export type Theme = { mode: Mode; color: Color }

declare global {
  interface Window {
    /** From public/theme.js */
    mailtoTheme: { read: () => Theme; save: (theme: Theme) => void }
  }
}

export const MODES: { id: Mode; name: string }[] = [
  { id: "light", name: tr("Light") },
  { id: "dark", name: tr("Dark") },
  { id: "system", name: tr("Same as device") },
]

export const COLORS: { id: Color; name: string }[] = [
  { id: "default", name: tr("Default") },
  { id: "sakura", name: "Sakura" },
  { id: "spring", name: "Spring" },
  { id: "winter", name: "Winter" },
  { id: "summer", name: "Summer" },
  { id: "fall", name: "Fall" },
  { id: "java", name: "Java" },
]

let current = window.mailtoTheme.read()
const listeners = new Set<() => void>()
const subscribe = (run: () => void) => {
  listeners.add(run)
  return () => void listeners.delete(run)
}

function change(next: Theme) {
  window.mailtoTheme.save(next)
  current = next
  listeners.forEach((run) => run())
}

/** Used by the menu at the top and the appearance page, so both are always the same. */
export const useTheme = () => [useSyncExternalStore(subscribe, () => current), change] as const
