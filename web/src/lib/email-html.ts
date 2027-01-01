// Email is content from someone else. Three layers: cleaned here, a CSP inside its document, and an iframe without script permission.
const DROP = "script,iframe,frame,frameset,object,embed,applet,base,link,meta,animate,set"
const LINK = /^\s*(https?:|mailto:|tel:|sms:)/i

const clean = (html: string) => {
  const doc = new DOMParser().parseFromString(html, "text/html")
  doc.querySelectorAll(DROP).forEach((e) => e.remove())
  for (const el of doc.querySelectorAll("*")) {
    for (const { name } of [...el.attributes]) if (/^on|^(srcdoc|formaction|action|ping)$/i.test(name)) el.removeAttribute(name)
    for (const name of ["href", "xlink:href"]) {
      const href = el.getAttribute(name)
      if (href === null) continue
      if (LINK.test(href)) {
        el.setAttribute("target", "_blank")
        el.setAttribute("rel", "noopener noreferrer")
      } else if (href.trim().startsWith("#")) el.setAttribute("target", "_self")
      else el.removeAttribute(name)
    }
  }
  return doc
}

export const hasRemoteMedia = (html: string) => /(src|srcset|poster|background)\s*=\s*["']?\s*(https?:)?\/\/|url\(\s*["']?\s*(https?:)?\/\//i.test(html)

const ESC: Record<string, string> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }
export const escapeHtml = (s: string) => s.replace(/[&<>"]/g, (c) => ESC[c])

/** `media`: images and videos from the internet may load. `intro`: only for printing. */
export function emailDocument(html: string, media: boolean, intro = "") {
  const doc = clean(html)
  const remote = media ? " https:" : ""
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:${remote}; media-src data:${remote}; style-src 'unsafe-inline'; upgrade-insecure-requests"><meta name="referrer" content="no-referrer"><style>body{padding:24px;font:14px/1.6 system-ui,sans-serif;color:#111;background:#fff}@media(max-width:480px){body{padding:16px}}</style>`
  // After the styles of the email, so the height of the page can always be measured.
  const tail = `<style>html,body{height:auto!important;min-height:0!important;margin:0!important;color-scheme:light}html{overflow-y:hidden}body{overflow-wrap:break-word}img,video{max-width:100%}pre{white-space:pre-wrap}</style>`
  doc.head.insertAdjacentHTML("afterbegin", head)
  doc.head.insertAdjacentHTML("beforeend", tail)
  if (intro) doc.body.insertAdjacentHTML("afterbegin", intro)
  return `<!doctype html>${doc.documentElement.outerHTML}`
}

export type Video = { url: string; embed: string; site: string }

/** YouTube and Vimeo videos linked in the email. */
export function findVideos(source: string): Video[] {
  const text = source.replaceAll("&amp;", "&")
  const found = new Map<string, Video>()
  for (const m of text.matchAll(/https?:\/\/(?:www\.|m\.)?(?:youtube\.com\/(?:watch\?(?:[^\s"'<>]*&)?v=|shorts\/|live\/|embed\/)|youtu\.be\/)([\w-]{11})(?![\w-])/gi))
    found.set(m[1], { url: `https://www.youtube.com/watch?v=${m[1]}`, embed: `https://www.youtube-nocookie.com/embed/${m[1]}?autoplay=1`, site: "YouTube" })
  for (const m of text.matchAll(/https?:\/\/(?:www\.|player\.)?vimeo\.com\/(?:video\/)?(\d{6,12})(?!\d)/gi))
    found.set(m[1], { url: `https://vimeo.com/${m[1]}`, embed: `https://player.vimeo.com/video/${m[1]}?autoplay=1&dnt=1`, site: "Vimeo" })
  return [...found.values()].slice(0, 4)
}
