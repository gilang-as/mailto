import { DownloadIcon, EyeIcon, FileArchiveIcon, FileIcon, FileTextIcon, ImageIcon, MusicIcon, TriangleAlertIcon, UserIcon, VideoIcon, CalendarIcon } from "lucide-react"
import { useState } from "react"

import { Panel } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { useSubmit } from "@/hooks/use-submit"
import type { Attachment } from "@/lib/api"
import { attachmentUrl, fetchAttachment, kindOf, saveBlob, useAttachmentText, usePreviewUrl, type Kind } from "@/lib/attachments"
import { fileSize } from "@/lib/format"
import { tr } from "@/lib/i18n"
import { zip } from "@/lib/zip"

const ICONS: Record<Kind, typeof FileIcon> = {
  image: ImageIcon,
  video: VideoIcon,
  audio: MusicIcon,
  pdf: FileTextIcon,
  text: FileTextIcon,
  invite: CalendarIcon,
  contact: UserIcon,
  other: FileIcon,
}
/** Large images are not fetched until asked for. */
const THUMB_BYTES = 3_000_000
const THUMBS = 8
const TEXT_CHARS = 200_000

const canPreview = (a: Attachment) => kindOf(a).kind !== "other"

function Thumb({ seq, file }: { seq: number; file: Attachment }) {
  const { url } = usePreviewUrl(seq, file)
  return url ? <img src={url} alt="" className="size-full object-cover" /> : <ImageIcon className="size-5 text-muted-foreground" aria-hidden />
}

function TextPreview({ seq, file }: { seq: number; file: Attachment }) {
  const { text, error } = useAttachmentText(seq, file)
  if (error) return <p className="text-destructive">{error}</p>
  if (text === null) return <Skeleton className="h-40 w-full" />
  return (
    <pre className="max-h-[70svh] overflow-auto rounded-lg border bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
      {text.slice(0, TEXT_CHARS)}
      {text.length > TEXT_CHARS && `\n\n${tr("Cut short. Download the file to see all of it.")}`}
    </pre>
  )
}

function MediaPreview({ seq, file }: { seq: number; file: Attachment }) {
  const { url, error } = usePreviewUrl(seq, file)
  const { kind } = kindOf(file)
  const [broken, setBroken] = useState(false)
  if (error || broken) return <p>{error || tr("This browser cannot show it. Download the file to open it.")}</p>
  if (!url) return <Skeleton className="h-60 w-full" />
  const fail = () => setBroken(true)
  if (kind === "image") return <img src={url} alt={file.name} onError={fail} className="mx-auto max-h-[75svh] max-w-full rounded-lg object-contain" />
  if (kind === "video") return <video src={url} controls autoPlay onError={fail} className="mx-auto max-h-[75svh] max-w-full rounded-lg" />
  if (kind === "audio") return <audio src={url} controls autoPlay onError={fail} className="w-full" />
  return <iframe src={url} title={file.name} className="h-[75svh] w-full rounded-lg border" />
}

function Preview({ seq, file, onClose }: { seq: number; file: Attachment; onClose: () => void }) {
  const { kind } = kindOf(file)
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="sm:max-w-4xl">
        <DialogHeader className="pr-10">
          <DialogTitle className="leading-snug wrap-anywhere">{file.name}</DialogTitle>
          <DialogDescription className="flex flex-wrap items-center gap-3">
            {fileSize(file.size)}
            <a href={attachmentUrl(seq, file)}>{tr("Download")}</a>
          </DialogDescription>
        </DialogHeader>
        {kind === "image" || kind === "video" || kind === "audio" || kind === "pdf" ? <MediaPreview seq={seq} file={file} /> : <TextPreview seq={seq} file={file} />}
      </DialogContent>
    </Dialog>
  )
}

/** Fetches them one by one, then saves them as one ZIP file. */
export async function downloadAll(seq: number, files: Attachment[]) {
  const all = []
  for (const f of files) all.push({ name: f.name, data: new Uint8Array(await fetchAttachment(seq, f)) })
  saveBlob(zip(all), tr("attachments-{0}.zip", seq))
}

export function Attachments({ seq, files }: { seq: number; files: Attachment[] }) {
  const [open, setOpen] = useState<Attachment | null>(null)
  const [showInline, setShowInline] = useState(false)
  const save = useSubmit(() => downloadAll(seq, files))
  const inline = files.filter((f) => f.inline)
  const shown = showInline ? files : files.filter((f) => !f.inline)
  const thumbs = new Set(shown.filter((f) => kindOf(f).kind === "image" && f.size <= THUMB_BYTES).slice(0, THUMBS))
  return (
    <Panel
      boxed
      title={tr("Attachments")}
      description={tr("{0} file, {1}|{0} files, {1}", files.length, fileSize(files.reduce((n, f) => n + f.size, 0)))}
      action={
        files.length > 1 && (
          <Button variant="outline" size="sm" disabled={save.busy} onClick={() => void save.submit()}>
            <FileArchiveIcon /> {save.busy ? tr("Preparing...") : tr("Download all")}
          </Button>
        )
      }
    >
      {save.error && <p className="text-sm text-destructive">{save.error}</p>}
      <ul className="grid gap-3 @lg:grid-cols-2">
        {shown.map((f) => {
          const Icon = f.dangerous ? TriangleAlertIcon : ICONS[kindOf(f).kind]
          const info = (
            <>
              <span className="flex size-12 shrink-0 items-center justify-center overflow-hidden rounded-lg bg-muted">
                {thumbs.has(f) ? <Thumb seq={seq} file={f} /> : <Icon className={f.dangerous ? "size-5 text-destructive" : "size-5 text-muted-foreground"} aria-hidden />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate font-medium" title={f.name}>
                  {f.name}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {f.dangerous && <span className="text-destructive">{tr("Risky, do not open")} · </span>}
                  {fileSize(f.size)}
                </span>
              </span>
            </>
          )
          return (
            <li key={f.index} className="flex min-w-0 items-center gap-1 rounded-xl border p-2 text-sm">
              {canPreview(f) ? (
                <button
                  type="button"
                  className="group flex min-w-0 flex-1 items-center gap-3 rounded-lg text-left outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  aria-label={tr("View {0}", f.name)}
                  onClick={() => setOpen(f)}
                >
                  {info}
                  <EyeIcon className="size-4 shrink-0 text-muted-foreground group-hover:text-foreground" aria-hidden />
                </button>
              ) : (
                <span className="flex min-w-0 flex-1 items-center gap-3">{info}</span>
              )}
              <Button variant="ghost" size="icon" asChild>
                <a href={attachmentUrl(seq, f)} aria-label={tr("Download {0}", f.name)} title={tr("Download")}>
                  <DownloadIcon />
                </a>
              </Button>
            </li>
          )
        })}
      </ul>
      {inline.length > 0 && !showInline && (
        <Button variant="ghost" size="sm" className="w-fit" onClick={() => setShowInline(true)}>
          <ImageIcon /> {tr("Show {0} image from the message|Show {0} images from the message", inline.length)}
        </Button>
      )}
      {open && <Preview seq={seq} file={open} onClose={() => setOpen(null)} />}
    </Panel>
  )
}
