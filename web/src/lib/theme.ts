export type Palette = "sakura" | "spring" | "winter" | "summer" | "fall" | "java"
export type Theme = { mode: "light" | "dark" | "system"; light: Palette; dark: Palette }

declare global {
  interface Window {
    /** Dari public/theme.js */
    mailtoTheme: { read: () => Theme; save: (theme: Theme) => void }
  }
}

export const PALETTES: { id: Palette; name: string }[] = [
  { id: "sakura", name: "Sakura" },
  { id: "spring", name: "Spring" },
  { id: "winter", name: "Winter" },
  { id: "summer", name: "Summer" },
  { id: "fall", name: "Fall" },
  { id: "java", name: "Java" },
]
