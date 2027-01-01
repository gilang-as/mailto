import { useEffect } from "react"

import { feel } from "@/lib/face"

/** A click waits a moment: it may be a double click, or another event that means more. */
const DOUBLE_MS = 260

/**
 * Follows what people do in one document: this page, or the email body inside the iframe. What is typed, copied and
 * selected is not read.
 */
export function watch(doc: Document) {
  let click = 0
  let selecting = 0
  let doubled = 0
  // Elements from the iframe are not instances of the classes in this window, so do not use instanceof.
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
        // A double click also selects a word; that is not an event of its own.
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

/** Installed once in the inbox. */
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
