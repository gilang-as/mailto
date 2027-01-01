import {
  ArrowLeftIcon,
  BanIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  ImageIcon,
  InboxIcon,
  MailIcon,
  OctagonAlertIcon,
  PaperclipIcon,
  TagIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { useEffect, useState } from "react"

import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Avatar } from "@/components/settings-parts"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuCheckboxItem, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { TagChip, TagDot } from "@/components/tag"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type BlockScope, type Content, type Message } from "@/lib/api"
import { ago, fileSize, fullDate } from "@/lib/format"
import { fromServer, tr } from "@/lib/i18n"
import { flatTags, tagPath, tagTree } from "@/lib/tags"

/** Email dirender di iframe tanpa script. Gambar dari internet diblokir sampai diizinkan. */
function emailDocument(html: string, images: boolean) {
  const img = images ? "data: https:" : "data:"
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src ${img}; style-src 'unsafe-inline'"><meta name="referrer" content="no-referrer"><base target="_blank"><style>body{margin:20px 24px;font:14px/1.5 system-ui,sans-serif;color:#111;background:#fff;overflow-wrap:anywhere}img{max-width:100%}</style>${html}`
}

const hasRemoteImages = (html: string) => /(src|background)\s*=\s*["']?\s*https?:|url\(\s*["']?\s*https?:/i.test(html)

/** Di layar sempit tombolnya cukup ikon; namanya tetap dibaca pembaca layar. */
const LABEL = "sr-only @md:not-sr-only"

export function MessageView(props: {
  message: Message
  admin: boolean
  onBack: () => void
  /** Kosong kalau sudah di ujung daftar. */
  onNewer?: () => void
  onOlder?: () => void
  onUnread: (message: Message) => void
  onTag: (message: Message, tag: number, on: boolean) => void
  onSpam: (message: Message, spam: boolean) => void
  onBlock: (message: Message, scope: BlockScope) => void
}) {
  const { seq } = props.message
  const { tags, go } = useWorkspace()
  const [content, setContent] = useState<Content | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [images, setImages] = useState(false)
  const [blocking, setBlocking] = useState<BlockScope | null>(null)

  useEffect(() => {
    let active = true
    api
      .message(seq)
      .then((r) => active && setContent(r.content))
      .catch((e: Error) => active && setError(e.message))
    return () => {
      active = false
    }
  }, [seq])

  const m = props.message
  const sender = m.from_addr || m.mail_from
  const targets: Record<BlockScope, string> = {
    sender,
    domain: `@${sender.split("@").at(-1)}`,
    recipient: m.rcpt_to,
  }
  const reasons = m.spam_reasons.split("\n").filter(Boolean).map(fromServer)
  const from = content?.from.join(", ") || m.from_addr || m.mail_from

  return (
    <article className="flex h-full min-h-0 flex-col">
      <div className="flex h-12 shrink-0 items-center gap-1 border-b px-3.5" role="toolbar" aria-label={tr("Tindakan email")}>
        <Button variant="ghost" size="icon" className="@4xl:hidden" onClick={props.onBack} aria-label={tr("Kembali ke daftar")}>
          <ArrowLeftIcon />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => props.onSpam(m, m.folder !== "spam")}>
          {m.folder === "spam" ? <InboxIcon /> : <OctagonAlertIcon />}
          <span className={LABEL}>{m.folder === "spam" ? tr("Bukan spam") : "Spam"}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => props.onUnread(m)}>
          <MailIcon />
          <span className={LABEL}>{tr("Belum dibaca")}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <TagIcon />
              <span className={LABEL}>{tr("Tag")}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto max-w-80 min-w-56">
            {flatTags(tagTree(tags)).map(({ tag: t, depth }) => (
              <DropdownMenuCheckboxItem
                key={t.id}
                title={tagPath(tags, t)}
                checked={m.tags.includes(t.id)}
                // Menu tetap terbuka supaya bisa memilih beberapa.
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => props.onTag(m, t.id, on)}
              >
                <TagDot color={t.color} style={{ marginLeft: `${depth}rem` }} />
                <span className="truncate">{t.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
            {tags.length > 0 && <DropdownMenuSeparator />}
            {tags.length > 0 && sender && <DropdownMenuItem onSelect={() => go("tags", sender)}>{tr("Beri tag otomatis untuk pengirim ini")}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => go("tags")}>{tags.length > 0 ? tr("Atur tag") : tr("Buat tag pertamamu")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="flex-1" />
        <Button variant="ghost" size="icon" aria-label={tr("Email lebih baru")} title={tr("Lebih baru (K)")} disabled={!props.onNewer} onClick={props.onNewer}>
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon" aria-label={tr("Email lebih lama")} title={tr("Lebih lama (J)")} disabled={!props.onOlder} onClick={props.onOlder}>
          <ChevronDownIcon />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={tr("Tindakan lain")}>
              <EllipsisVerticalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-80">
            <DropdownMenuItem asChild>
              <a href={`/api/messages/${seq}/raw`}>
                <DownloadIcon />{tr(" Unduh email asli (.eml)")}
              </a>
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {(Object.keys(targets) as BlockScope[])
              .filter((s) => props.admin || s !== "recipient")
              .map((scope) => (
                <DropdownMenuItem key={scope} variant="destructive" onSelect={() => setBlocking(scope)}>
                  <BanIcon />
                  <span className="truncate">
                    {scope === "recipient" ? tr("Tutup alamat") : tr("Blokir")} {targets[scope]}
                  </span>
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <header className="flex max-h-[60%] shrink-0 flex-col gap-3 overflow-y-auto border-b px-6 py-5">
        <h2 className="text-xl font-semibold tracking-tight text-balance wrap-anywhere">{m.subject || tr("(tanpa subjek)")}</h2>
        {m.tags.length > 0 && (
          <ul className="flex flex-wrap gap-1.5" aria-label={tr("Tag email ini")}>
            {tags.filter((t) => m.tags.includes(t.id)).map((t) => (
              <li key={t.id} className="flex">
                <TagChip tag={t} />
              </li>
            ))}
          </ul>
        )}
        <div className="flex items-start gap-3 text-sm">
          <Avatar name={m.from_name || sender} className="size-10 text-base" />
          <div className="min-w-0 flex-1">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-medium wrap-anywhere">{m.from_name || sender || tr("(pengirim kosong)")}</span>
              {m.verified === "pass" && <Badge variant="secondary">{tr("Terverifikasi")}</Badge>}
              {m.verified === "fail" && <Badge variant="destructive">{tr("Mungkin palsu")}</Badge>}
            </p>
            <details className="text-muted-foreground">
              <summary className="w-fit max-w-full cursor-pointer wrap-anywhere hover:text-foreground">{tr("ke ")}{m.rcpt_to}</summary>
              <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 rounded-lg border p-3 text-foreground [&_dd]:min-w-0 [&_dd]:wrap-anywhere [&_dt]:text-muted-foreground">
                <dt>{tr("Dari")}</dt>
                <dd>{from}</dd>
                <dt>{tr("Masuk ke")}</dt>
                <dd>{m.rcpt_to}</dd>
                {content && content.cc.length > 0 && (
                  <>
                    <dt>Cc</dt>
                    <dd>{content.cc.join(", ")}</dd>
                  </>
                )}
                <dt>{tr("Diterima")}</dt>
                <dd>{fullDate(m.received_at)}</dd>
              </dl>
            </details>
          </div>
          <time dateTime={m.received_at} title={fullDate(m.received_at)} className="shrink-0 text-muted-foreground">
            {ago(m.received_at)}
          </time>
        </div>
        {reasons.length > 0 && (
          <Alert variant={m.folder === "spam" ? "destructive" : "default"}>
            <TriangleAlertIcon />
            <AlertTitle>{m.folder === "spam" ? tr("Masuk spam karena:") : tr("Perlu hati-hati:")}</AlertTitle>
            <AlertDescription>
              <ul className="list-disc pl-4">
                {reasons.map((r) => (
                  <li key={r}>{r}</li>
                ))}
              </ul>
            </AlertDescription>
          </Alert>
        )}
        {content && content.attachments.length > 0 && (
          <ul className="flex flex-wrap gap-2" aria-label={tr("Lampiran")}>
            {content.attachments.map((a) => (
              <li key={a.index} className="max-w-full">
                <Button variant="outline" size="sm" className="max-w-full" asChild>
                  <a href={`/api/messages/${seq}/attachments/${a.index}`}>
                    {a.dangerous ? <TriangleAlertIcon className="text-destructive" /> : <PaperclipIcon />}
                    <span className="truncate">{a.name}</span>
                    {a.dangerous && <span className="text-destructive">{tr("Berisiko")}</span>}
                    <span className="text-muted-foreground">{fileSize(a.size)}</span>
                  </a>
                </Button>
              </li>
            ))}
          </ul>
        )}
        {content?.html && !images && hasRemoteImages(content.html) && (
          <div className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <span>{tr("Gambar dari internet diblokir agar pengirim tidak tahu email ini dibuka.")}</span>
            <Button variant="outline" size="sm" onClick={() => setImages(true)}>
              <ImageIcon />{tr(" Tampilkan gambar")}
            </Button>
          </div>
        )}
      </header>
      {error ? (
        <div className="px-6 py-5">
          <Alert variant="destructive">
            <AlertTitle>{tr("Email tidak bisa dibuka")}</AlertTitle>
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        </div>
      ) : !content ? (
        <div className="flex flex-col gap-3 px-6 py-5" aria-label={tr("Memuat isi email")}>
          <Skeleton className="h-4 w-4/5" />
          <Skeleton className="h-4 w-3/5" />
        </div>
      ) : content.html ? (
        <iframe
          title={tr("Isi email")}
          className="min-h-0 w-full flex-1 bg-white"
          sandbox="allow-popups allow-popups-to-escape-sandbox"
          srcDoc={emailDocument(content.html, images)}
        />
      ) : (
        <pre className="min-h-0 flex-1 overflow-auto px-6 py-5 font-sans text-sm break-words whitespace-pre-wrap">{content.text || tr("(email tanpa isi)")}</pre>
      )}
      <AlertDialog open={blocking !== null} onOpenChange={(open) => !open && setBlocking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              {blocking === "recipient" ? tr("Tutup alamat") : tr("Blokir")} {blocking && targets[blocking]}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {!props.admin
                ? tr("Email berikutnya masuk ke folder Spam.")
                : blocking === "recipient"
                  ? tr("Semua email ke alamat ini akan ditolak, dari siapa pun pengirimnya.")
                  : blocking === "domain"
                    ? tr("Semua pengirim dari domain ini akan ditolak untuk semua user. Jangan pakai untuk penyedia umum seperti gmail.com.")
                    : tr("Email berikutnya dari alamat ini akan ditolak untuk semua user.")}{" "}
              {props.admin && tr("Email yang ditolak tidak tersimpan. ")}{tr("Blokir bisa dibuka lagi di Aturan blokir.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("Batal")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => blocking && props.onBlock(m, blocking)}>
              {blocking === "recipient" ? tr("Tutup alamat") : tr("Blokir")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  )
}
