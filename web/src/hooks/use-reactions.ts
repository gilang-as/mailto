import { useEffect } from "react"

import { feel } from "@/lib/face"

/** Klik ditunda sebentar: bisa jadi klik dua kali, atau kejadian lain yang lebih berarti. */
const DOUBLE_MS = 260

/**
 * Mengikuti yang dilakukan orang di satu dokumen: halaman ini, atau isi email di dalam iframe. Isi yang diketik, disalin, dan
 * dipilih tidak dibaca.
 */
export function watch(doc: Document) {
  let click = 0
  let selecting = 0
  let doubled = 0
  // Elemen dari iframe bukan instance dari kelas di jendela ini, jadi jangan pakai instanceof.
  const near = (e: Event, selector: string) => {
    const t = e.target as Element | null
    return t && "closest" in t ? t.closest(selector) : null
  }
  const on: [string, (e: Event) => void][] = [
    [
      "click",
      (e) => {
        clearTimeout(click)
        const link = near(e, "a[href]")
        if (link?.hasAttribute("download") || /\/raw$|\/attachments\//.test(link?.getAttribute("href") ?? "")) return feel("download")
        if (link) return feel("link")
        if (!near(e, "input, textarea, select") && (doc.getSelection()?.isCollapsed ?? true)) click = window.setTimeout(() => feel("click"), DOUBLE_MS)
      },
    ],
    [
      "dblclick",
      () => {
        clearTimeout(click)
        clearTimeout(selecting)
        // Klik dua kali juga memblok satu kata; itu bukan kejadian tersendiri.
        doubled = performance.now()
        feel("double")
      },
    ],
    ["contextmenu", () => feel("menu")],
    ["copy", () => feel("copy")],
    [
      "selectionchange",
      () => {
        clearTimeout(selecting)
        selecting = window.setTimeout(() => {
          if (!(doc.getSelection()?.isCollapsed ?? true) && performance.now() - doubled > 1000) feel("select")
        }, 400)
      },
    ],
    ["input", (e) => feel(near(e, "input[type=password]") ? "password" : "typing")],
    ["focusin", (e) => near(e, "input[type=password]") && feel("password")],
    ["scroll", () => feel("scroll")],
  ]
  for (const [name, run] of on) doc.addEventListener(name, run, { passive: true, capture: true })
  return () => {
    clearTimeout(click)
    clearTimeout(selecting)
    for (const [name, run] of on) doc.removeEventListener(name, run, { capture: true })
  }
}

/** Dipasang sekali di inbox. */
export function useReactions() {
  useEffect(() => {
    const stop = watch(document)
    let timers: number[] = []
    const active = () => {
      timers.forEach(clearTimeout)
      timers = [window.setTimeout(() => feel("bored"), 60_000), window.setTimeout(() => feel("sleepy"), 180_000)]
    }
    const offline = () => feel("offline")
    const online = () => feel("online")
    active()
    addEventListener("pointermove", active, { passive: true })
    addEventListener("keydown", active, { passive: true })
    addEventListener("offline", offline)
    addEventListener("online", online)
    return () => {
      stop()
      timers.forEach(clearTimeout)
      removeEventListener("pointermove", active)
      removeEventListener("keydown", active)
      removeEventListener("offline", offline)
      removeEventListener("online", online)
    }
  }, [])
}
