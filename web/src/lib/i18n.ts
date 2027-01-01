import { ID, SERVER } from "@/lib/id"

export type Lang = "id" | "en"
export const LANGS: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "id", name: "Bahasa Indonesia" },
]

const KEY = "mailto-lang"

/** The person's choice, or the browser language if they have not chosen. Anything but Indonesian becomes English. */
function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === "id" || saved === "en") return saved
  } catch {
    // Storage is blocked: follow the browser.
  }
  return /^(id|in)\b/i.test(navigator.language) ? "id" : "en"
}

export const LANG = detect()
/** For dates and numbers. English follows the country set in the browser, for example en-GB. */
export const LOCALE = navigator.languages.find((l) => l.toLowerCase().startsWith(LANG)) ?? LANG
document.documentElement.lang = LANG

/** Reloads the page, so text that is computed once at startup changes too. */
export function setLang(lang: Lang) {
  if (lang === LANG) return
  try {
    localStorage.setItem(KEY, lang)
  } catch {
    return
  }
  location.reload()
}

const fill = (text: string, args: unknown[]) => text.replace(/\{(\d)\}/g, (_, i: string) => String(args[Number(i)] ?? ""))

/**
 * Translates UI text. Write the English text in the code and add the Indonesian in `id.ts`: `tr("Delete {0}?", name)`.
 * "one|many" is chosen by the first value. Leading and trailing spaces are kept. `##` starts a note about the meaning, which is not shown.
 */
export function tr(text: string, ...args: unknown[]): string {
  const key = text.trim()
  const [one, many = one] = key.split("##")[0].split("|")
  const found = LANG === "id" && Object.hasOwn(ID, key) ? ID[key] : String(args[0]) === "1" ? one : many
  return text.slice(0, text.length - text.trimStart().length) + fill(found, args) + (key ? text.slice(text.trimEnd().length) : "")
}

type Table = { exact: Map<string, string>; patterns: [RegExp, string][] }

function table(pairs: [string, string][]): Table {
  return {
    exact: new Map(pairs),
    patterns: pairs
      .filter(([k]) => k.includes("{0}"))
      .map(([k, v]) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d\}/g, "(.+)")}$`), v]),
  }
}

// Older versions stored activity notes and spam reasons in Indonesian, so English needs the opposite direction.
const messages = table(LANG === "id" ? Object.entries(SERVER) : Object.entries(SERVER).map(([en, id]) => [id, en]))

function translate(text: string): string | undefined {
  const exact = messages.exact.get(text)
  if (exact !== undefined) return exact
  for (const [pattern, to] of messages.patterns) {
    const m = pattern.exec(text)
    if (m) return fill(to, m.slice(1))
  }
}

/** Text from the server. Anything unknown is shown as it is. */
export function fromServer(text: string): string {
  const exact = messages.exact.get(text)
  if (exact !== undefined) return exact
  // An activity note can hold several changes separated by commas.
  const parts = text.split(", ").map(translate)
  return parts.every((p) => p !== undefined) ? parts.join(", ") : (translate(text) ?? text)
}
