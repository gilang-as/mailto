import { useEffect, useMemo, useRef, useState } from "react"

import { watch } from "@/hooks/use-reactions"
import { emailDocument, escapeHtml } from "@/lib/email-html"
import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const MIN_ZOOM = 0.45

/** Isi yang lebih sempit dari halamannya ditaruh di tengah, termasuk kalau terbungkus beberapa lapis. */
function centre(body: HTMLElement) {
  const place = (el: Element) => {
    if (!("style" in el) || el.getBoundingClientRect().width >= (el.parentElement?.clientWidth ?? 0) - 1) return
    ;(el as HTMLElement).style.setProperty("margin-left", "auto", "important")
    ;(el as HTMLElement).style.setProperty("margin-right", "auto", "important")
  }
  const shown = (el: Element) => [...el.children].filter((c) => c.getBoundingClientRect().height > 0)
  const bare = (el: Element) => [...el.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && n.textContent?.trim())
  let at: Element = body
  for (let depth = 0; depth < 30; depth++) {
    const inside = shown(at)
    if (inside.length !== 1 || bare(at)) {
      inside.filter((c) => c.tagName === "TABLE").forEach(place)
      return
    }
    place(inside[0])
    at = inside[0]
  }
}

/** Email tampil setinggi isinya di tengah halaman. Yang memang lebar memakai seluruh tempat, lalu diperkecil kalau masih tidak muat. */
export function EmailFrame({ html, media }: { html: string; media: boolean }) {
  const frame = useRef<HTMLIFrameElement>(null)
  const observer = useRef<ResizeObserver | null>(null)
  const [wide, setWide] = useState(false)
  const source = useMemo(() => emailDocument(html, media), [html, media])
  useEffect(() => () => observer.current?.disconnect(), [])

  const ready = () => {
    const el = frame.current
    const doc = el?.contentDocument
    if (!el || !doc?.body) return
    const { body, documentElement: root } = doc
    observer.current?.disconnect()
    let width = 0
    let widened = false
    const fit = () => {
      if (el.clientWidth !== width) {
        width = el.clientWidth
        body.style.zoom = "1"
        let need = Math.max(root.scrollWidth, body.scrollWidth)
        if (need > width + 1) {
          // Jarak kanannya tidak ikut terhitung di lebar gulir.
          need += parseFloat(getComputedStyle(body).paddingRight) || 0
          if (!widened) {
            widened = true
            setWide(true)
          }
          body.style.zoom = String(Math.max(MIN_ZOOM, width / need))
        }
      }
      const bar = root.scrollWidth > el.clientWidth + 1 ? 16 : 0
      const height = Math.ceil(root.getBoundingClientRect().height) + bar
      if (Math.abs(height - el.clientHeight) > 1) el.style.height = `${height}px`
    }
    centre(body)
    fit()
    observer.current = new ResizeObserver(fit)
    observer.current.observe(root)
    observer.current.observe(el)
    // Wajahnya tetap mengikuti kursor dan bereaksi di atas isi email.
    watch(doc)
    doc.addEventListener("pointermove", (e) => {
      const at = el.getBoundingClientRect()
      dispatchEvent(new PointerEvent("pointermove", { clientX: at.left + e.clientX, clientY: at.top + e.clientY, pointerType: e.pointerType, pointerId: e.pointerId }))
    }, { passive: true })
    // Pintasan J, K, dan U tetap bekerja setelah isi emailnya diklik.
    doc.addEventListener("keydown", (e) => window.dispatchEvent(new KeyboardEvent("keydown", { key: e.key, metaKey: e.metaKey, ctrlKey: e.ctrlKey, altKey: e.altKey })))
  }

  return (
    <div className={cn("mx-auto w-full overflow-hidden rounded-xl border bg-white", !wide && "max-w-3xl")}>
      <iframe
        ref={frame}
        title={tr("Isi email")}
        className="block h-40 w-full"
        // Tanpa allow-scripts. allow-same-origin hanya supaya tingginya bisa diukur dari sini.
        sandbox="allow-same-origin allow-popups allow-popups-to-escape-sandbox"
        srcDoc={source}
        onLoad={ready}
      />
    </div>
  )
}

const LINKS = /(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]}'])|([\w.+-]+@[\w-]+(?:\.[\w-]+)+)/g

/** Teks biasa, dengan alamat web dan email yang bisa diklik. */
export function PlainText({ text }: { text: string }) {
  const parts: React.ReactNode[] = []
  let last = 0
  for (const m of text.matchAll(LINKS)) {
    parts.push(
      text.slice(last, m.index),
      <a key={m.index} href={m[1] ?? `mailto:${m[2]}`} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-3">
        {m[0]}
      </a>
    )
    last = m.index + m[0].length
  }
  return (
    <div className="mx-auto w-full max-w-3xl rounded-xl border bg-card p-5 text-sm leading-relaxed wrap-anywhere whitespace-pre-wrap sm:p-6">
      {text ? [...parts, text.slice(last)] : tr("(email tanpa isi)")}
    </div>
  )
}

/** Dicetak dari dokumen tersendiri, jadi menu dan tombol tidak ikut. Di dialognya bisa disimpan sebagai PDF. */
export function printEmail(email: { title: string; rows: [string, string][]; html: string | null; text: string; media: boolean }) {
  const rows = email.rows.map(([k, v]) => `<div><b>${escapeHtml(k)}:</b> ${escapeHtml(v)}</div>`).join("")
  const intro = `<div style="font:13px/1.5 system-ui,sans-serif;color:#111;border-bottom:1px solid #ccc;padding-bottom:12px;margin-bottom:16px"><h1 style="font-size:18px;margin:0 0 8px">${escapeHtml(email.title)}</h1>${rows}</div>`
  const frame = document.createElement("iframe")
  frame.setAttribute("sandbox", "allow-same-origin allow-modals")
  frame.style.cssText = "position:fixed;left:-10000px;width:800px;height:1000px"
  frame.srcdoc = emailDocument(email.html ?? `<pre style="font:inherit">${escapeHtml(email.text)}</pre>`, email.media, intro)
  frame.onload = () => {
    const win = frame.contentWindow
    if (!win) return
    win.addEventListener("afterprint", () => frame.remove())
    win.focus()
    win.print()
  }
  document.body.append(frame)
}
