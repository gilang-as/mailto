import { useEffect, useState } from "react"

import type { Attachment } from "@/lib/api"
import { tr } from "@/lib/i18n"

export type Kind = "image" | "video" | "audio" | "pdf" | "text" | "invite" | "contact" | "other"

// A fixed list: the type given by the sender is never used as it is, so an attachment cannot open as a web page.
const TYPES: [RegExp, Kind, string][] = [
  [/\.png$|^image\/png/i, "image", "image/png"],
  [/\.jpe?g$|^image\/jpe?g/i, "image", "image/jpeg"],
  [/\.gif$|^image\/gif/i, "image", "image/gif"],
  [/\.webp$|^image\/webp/i, "image", "image/webp"],
  [/\.avif$|^image\/avif/i, "image", "image/avif"],
  [/\.(mp4|m4v|mov)$|^video\/(mp4|quicktime)/i, "video", "video/mp4"],
  [/\.webm$|^video\/webm/i, "video", "video/webm"],
  [/\.mp3$|^audio\/mpeg/i, "audio", "audio/mpeg"],
  [/\.(m4a|aac)$|^audio\/(mp4|aac|x-m4a)/i, "audio", "audio/mp4"],
  [/\.(ogg|oga|opus)$|^audio\/ogg/i, "audio", "audio/ogg"],
  [/\.wav$|^audio\/(x-)?wav/i, "audio", "audio/wav"],
  [/\.pdf$|^application\/pdf/i, "pdf", "application/pdf"],
  [/\.ics$|^text\/calendar/i, "invite", "text/plain"],
  [/\.vcf$|^text\/(x-)?vcard/i, "contact", "text/plain"],
  [/\.(txt|csv|tsv|json|xml|md|log|ya?ml|ini|html?)$|^text\/|^application\/(json|xml)/i, "text", "text/plain"],
]

/** The file name comes first, because many senders use application/octet-stream. */
export function kindOf(a: Attachment): { kind: Kind; type: string } {
  if (a.dangerous) return { kind: "other", type: "application/octet-stream" }
  const found = TYPES.find(([r]) => r.test(a.name)) ?? TYPES.find(([r]) => r.test(a.mime))
  return found ? { kind: found[1], type: found[2] } : { kind: "other", type: "application/octet-stream" }
}

export const attachmentUrl = (seq: number, a: Attachment) => `/api/messages/${seq}/attachments/${a.index}`

export async function fetchAttachment(seq: number, a: Attachment, signal?: AbortSignal) {
  const res = await fetch(attachmentUrl(seq, a), { signal })
  if (!res.ok) throw new Error(tr("The attachment could not be loaded"))
  return res.arrayBuffer()
}

/** A temporary address in this browser, removed as soon as the preview closes. */
export function usePreviewUrl(seq: number, a: Attachment) {
  const [state, setState] = useState<{ url: string; error: string }>({ url: "", error: "" })
  useEffect(() => {
    const stop = new AbortController()
    let url = ""
    fetchAttachment(seq, a, stop.signal)
      .then((data) => {
        if (stop.signal.aborted) return
        url = URL.createObjectURL(new Blob([data], { type: kindOf(a).type }))
        setState({ url, error: "" })
      })
      .catch((e: Error) => !stop.signal.aborted && setState({ url: "", error: e.message }))
    return () => {
      stop.abort()
      if (url) URL.revokeObjectURL(url)
    }
  }, [seq, a])
  return state
}

export function useAttachmentText(seq: number, a: Attachment) {
  const [state, setState] = useState<{ text: string | null; error: string }>({ text: null, error: "" })
  useEffect(() => {
    const stop = new AbortController()
    fetchAttachment(seq, a, stop.signal)
      .then((data) => setState({ text: new TextDecoder().decode(data), error: "" }))
      .catch((e: Error) => !stop.signal.aborted && setState({ text: null, error: e.message }))
    return () => stop.abort()
  }, [seq, a])
  return state
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a")
  a.href = URL.createObjectURL(blob)
  a.download = name
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 60_000)
}
