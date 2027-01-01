import { EN, SERVER } from "@/lib/en"

export type Lang = "id" | "en"
export const LANGS: { id: Lang; name: string }[] = [
  { id: "en", name: "English" },
  { id: "id", name: "Bahasa Indonesia" },
]

const KEY = "mailto-lang"

/** Pilihan orangnya; kalau belum memilih, ikut bahasa browser. Selain Indonesia memakai Inggris. */
function detect(): Lang {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === "id" || saved === "en") return saved
  } catch {
    // Penyimpanan diblokir: ikut browser.
  }
  return /^(id|in)\b/i.test(navigator.language) ? "id" : "en"
}

export const LANG = detect()
/** Untuk tanggal dan angka. Inggris mengikuti negara di browser, misalnya en-GB. */
export const LOCALE = navigator.languages.find((l) => l.toLowerCase().startsWith(LANG)) ?? LANG
document.documentElement.lang = LANG

/** Halaman dimuat ulang, jadi teks yang dihitung sekali saat start ikut berganti. */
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
 * Menerjemahkan teks UI. Tulis teks Indonesianya, lalu tambahkan Inggrisnya di `en.ts`:
 * `tr("Hapus {0}?", name)`. Spasi di awal dan akhir dipertahankan. `##` memisahkan keterangan arti, tidak ditampilkan.
 */
export function tr(text: string, ...args: unknown[]): string {
  const key = text.trim()
  let found = key.split("##")[0]
  if (LANG === "en") {
    const [one, many = one] = (EN[key] ?? found).split("|")
    found = String(args[0]) === "1" ? one : many
  }
  return text.slice(0, text.length - text.trimStart().length) + fill(found, args) + (key ? text.slice(text.trimEnd().length) : "")
}

const patterns = Object.entries(SERVER)
  .filter(([k]) => k.includes("{0}"))
  .map(([k, v]) => [new RegExp(`^${k.replace(/[.*+?^$()|[\]\\]/g, "\\$&").replace(/\{\d\}/g, "(.+)")}$`), v] as const)

function one(text: string): string | undefined {
  if (Object.hasOwn(SERVER, text)) return SERVER[text]
  for (const [pattern, en] of patterns) {
    const m = pattern.exec(text)
    if (m) return fill(en, m.slice(1))
  }
}

/** Teks dari server. Yang tidak dikenal ditampilkan apa adanya. */
export function fromServer(text: string): string {
  if (LANG === "id") return text
  // Catatan aktivitas bisa berisi beberapa perubahan yang dipisah koma.
  return Object.hasOwn(SERVER, text) ? SERVER[text] : text.split(", ").every((t) => one(t)) ? text.split(", ").map(one).join(", ") : (one(text) ?? text)
}
