import {
  ArrowLeftIcon,
  BanIcon,
  BracesIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CopyIcon,
  DownloadIcon,
  EllipsisVerticalIcon,
  FileArchiveIcon,
  ImageIcon,
  InboxIcon,
  MailIcon,
  OctagonAlertIcon,
  PrinterIcon,
  TagIcon,
  TriangleAlertIcon,
} from "lucide-react"
import { useEffect, useMemo, useState } from "react"

import { Attachments, downloadAll } from "@/components/attachments"
import { EmailFrame, PlainText, printEmail } from "@/components/email-frame"
import { ContactCards, InviteCards, VideoCard } from "@/components/message-cards"
import { MessageDetails } from "@/components/message-details"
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
import { kindOf } from "@/lib/attachments"
import { findVideos, hasRemoteMedia } from "@/lib/email-html"
import { ago, fullDate } from "@/lib/format"
import { fromServer, tr } from "@/lib/i18n"
import { flatTags, tagPath, tagTree } from "@/lib/tags"

/** On narrow screens an icon is enough for the button; screen readers still read its name. */
const LABEL = "sr-only @md:not-sr-only"

export function MessageView(props: {
  message: Message
  admin: boolean
  onBack: () => void
  /** Empty at the end of the list. */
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
  const [media, setMedia] = useState(false)
  const [details, setDetails] = useState(false)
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
  const files = content?.attachments ?? []
  const videos = useMemo(() => findVideos(`${content?.html ?? ""}\n${content?.text ?? ""}`), [content])
  const print = () =>
    content &&
    printEmail({
      title: m.subject || tr("(no subject)"),
      rows: [
        [tr("From"), content.from.join(", ") || sender],
        [tr("Delivered to"), m.rcpt_to],
        [tr("Received"), fullDate(m.received_at)],
      ],
      html: content.html,
      text: content.text,
      media,
    })

  return (
    <article className="flex h-full min-h-0 flex-col">
      <div className="flex h-[3.3125rem] shrink-0 items-center gap-1 border-b px-3.5" role="toolbar" aria-label={tr("Email actions")}>
        <Button variant="ghost" size="icon" className="@4xl:hidden" onClick={props.onBack} aria-label={tr("Back to the list")}>
          <ArrowLeftIcon />
        </Button>
        <Button variant="ghost" size="sm" onClick={() => props.onSpam(m, m.folder !== "spam")}>
          {m.folder === "spam" ? <InboxIcon /> : <OctagonAlertIcon />}
          <span className={LABEL}>{m.folder === "spam" ? tr("Not spam") : "Spam"}</span>
        </Button>
        <Button variant="ghost" size="sm" onClick={() => props.onUnread(m)}>
          <MailIcon />
          <span className={LABEL}>{tr("Unread")}</span>
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="sm">
              <TagIcon />
              <span className={LABEL}>{tr("Tags")}</span>
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-auto max-w-80 min-w-56">
            {flatTags(tagTree(tags)).map(({ tag: t, depth }) => (
              <DropdownMenuCheckboxItem
                key={t.id}
                title={tagPath(tags, t)}
                checked={m.tags.includes(t.id)}
                // The menu stays open so several can be chosen.
                onSelect={(e) => e.preventDefault()}
                onCheckedChange={(on) => props.onTag(m, t.id, on)}
              >
                <TagDot color={t.color} style={{ marginLeft: `${depth}rem` }} />
                <span className="truncate">{t.name}</span>
              </DropdownMenuCheckboxItem>
            ))}
            {tags.length > 0 && <DropdownMenuSeparator />}
            {tags.length > 0 && sender && <DropdownMenuItem onSelect={() => go("tags", sender)}>{tr("Always tag mail from this sender")}</DropdownMenuItem>}
            <DropdownMenuItem onSelect={() => go("tags")}>{tags.length > 0 ? tr("Manage tags") : tr("Create your first tag")}</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <span className="flex-1" />
        <Button variant="ghost" size="icon" aria-label={tr("Newer email")} title={tr("Newer (K)")} disabled={!props.onNewer} onClick={props.onNewer}>
          <ChevronUpIcon />
        </Button>
        <Button variant="ghost" size="icon" aria-label={tr("Older email")} title={tr("Older (J)")} disabled={!props.onOlder} onClick={props.onOlder}>
          <ChevronDownIcon />
        </Button>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={tr("Download and print")} title={tr("Download and print")}>
              <DownloadIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-80">
            <DropdownMenuItem asChild>
              <a href={`/api/messages/${seq}/raw`}>
                <DownloadIcon /> {tr("Download the original (.eml)")}
              </a>
            </DropdownMenuItem>
            {files.length > 0 && (
              <DropdownMenuItem onSelect={() => void downloadAll(seq, files).catch((e: Error) => setError(e.message))}>
                <FileArchiveIcon /> {tr("Download all attachments (.zip)")}
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={!content} onSelect={print}>
              <PrinterIcon /> {tr("Print or save as PDF")}
            </DropdownMenuItem>
            <DropdownMenuItem disabled={!content} onSelect={() => void navigator.clipboard?.writeText(content?.text ?? "").catch(() => undefined)}>
              <CopyIcon /> {tr("Copy email text")}
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button variant="ghost" size="icon" aria-label={tr("More actions")}>
              <EllipsisVerticalIcon />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="w-auto max-w-80">
            <DropdownMenuItem disabled={!content} onSelect={() => setDetails(true)}>
              <BracesIcon /> {tr("Email details")}
            </DropdownMenuItem>
            <DropdownMenuSeparator />
            {(Object.keys(targets) as BlockScope[])
              .filter((s) => props.admin || s !== "recipient")
              .map((scope) => (
                <DropdownMenuItem key={scope} variant="destructive" onSelect={() => setBlocking(scope)}>
                  <BanIcon />
                  <span className="truncate">
                    {scope === "recipient" ? tr("Close address") : tr("Block")} {targets[scope]}
                  </span>
                </DropdownMenuItem>
              ))}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="@container mx-auto flex max-w-6xl flex-col gap-4 px-4 py-5 @md:px-6">
          <header className="mx-auto flex w-full max-w-3xl flex-col gap-4">
            <h2 className="text-xl font-semibold tracking-tight text-balance wrap-anywhere">{m.subject || tr("(no subject)")}</h2>
            {m.tags.length > 0 && (
              <ul className="flex flex-wrap gap-1.5" aria-label={tr("Tags on this email")}>
                {tags.filter((t) => m.tags.includes(t.id)).map((t) => (
                  <li key={t.id} className="flex">
                    <TagChip tag={t} />
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-3 text-sm">
              <Avatar name={m.from_name || sender} className="size-10 text-base" />
              <div className="min-w-0 flex-1 basis-48">
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-medium wrap-anywhere">{m.from_name || sender || tr("(no sender)")}</span>
                  {m.verified === "pass" && <Badge variant="secondary">{tr("Verified")}</Badge>}
                  {m.verified === "fail" && <Badge variant="destructive">{tr("Possibly fake")}</Badge>}
                </p>
                <p className="text-muted-foreground wrap-anywhere">
                  {m.from_name && sender ? `${sender} ` : ""}
                  {tr("to ")}
                  {m.rcpt_to}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <time dateTime={m.received_at} title={fullDate(m.received_at)} className="text-muted-foreground">
                  {ago(m.received_at)}
                </time>
                <Button variant="outline" size="sm" disabled={!content} onClick={() => setDetails(true)}>
                  {tr("Details")}
                </Button>
              </div>
            </div>
            {reasons.length > 0 && (
              <Alert variant={m.folder === "spam" ? "destructive" : "default"}>
                <TriangleAlertIcon />
                <AlertTitle>{m.folder === "spam" ? tr("In spam because:") : tr("Be careful:")}</AlertTitle>
                <AlertDescription>
                  <ul className="list-disc pl-4">
                    {reasons.map((r) => (
                      <li key={r}>{r}</li>
                    ))}
                  </ul>
                </AlertDescription>
              </Alert>
            )}
            {files.filter((f) => kindOf(f).kind === "invite").slice(0, 3).map((f) => <InviteCards key={f.index} seq={seq} file={f} />)}
            {files.filter((f) => kindOf(f).kind === "contact").slice(0, 3).map((f) => <ContactCards key={f.index} seq={seq} file={f} />)}
            {content?.html && !media && hasRemoteMedia(content.html) && (
              <div className="flex flex-wrap items-center gap-3 rounded-xl border p-3 text-sm">
                <p className="min-w-48 flex-1 text-muted-foreground">{tr("Remote images are blocked so the sender cannot tell that you opened this email.")}</p>
                <Button variant="outline" size="sm" onClick={() => setMedia(true)}>
                  <ImageIcon /> {tr("Show images")}
                </Button>
              </div>
            )}
            {error && (
              <Alert variant="destructive">
                <AlertTitle>{tr("This email cannot be opened")}</AlertTitle>
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
          </header>
          {content ? (
            content.html ? (
              <EmailFrame key={String(media)} html={content.html} media={media} />
            ) : (
              <PlainText text={content.text} />
            )
          ) : (
            !error && (
              <div className="mx-auto flex w-full max-w-3xl flex-col gap-3 rounded-xl border p-6" aria-label={tr("Loading the email")}>
                <Skeleton className="h-4 w-4/5" />
                <Skeleton className="h-4 w-3/5" />
              </div>
            )
          )}
          {(videos.length > 0 || files.length > 0) && (
            <div className="mx-auto flex w-full max-w-3xl flex-col gap-4">
              {videos.map((v) => <VideoCard key={v.embed} video={v} />)}
              {files.length > 0 && <Attachments seq={seq} files={files} />}
            </div>
          )}
        </div>
      </div>
      {details && content && <MessageDetails message={m} content={content} onClose={() => setDetails(false)} />}
      <AlertDialog open={blocking !== null} onOpenChange={(open) => !open && setBlocking(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              {blocking === "recipient" ? tr("Close address") : tr("Block")} {blocking && targets[blocking]}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              {!props.admin
                ? tr("Future mail goes to the Spam folder.")
                : blocking === "recipient"
                  ? tr("All mail to this address will be rejected, whoever sends it.")
                  : blocking === "domain"
                    ? tr("Everyone who sends from this domain will be rejected for all users. Do not use this for shared providers such as gmail.com.")
                    : tr("Future mail from this address will be rejected for all users.")}{" "}
              {props.admin && tr("Rejected mail is not stored. ")}{tr("You can unblock it later in Block rules.")}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{tr("Cancel")}</AlertDialogCancel>
            <AlertDialogAction variant="destructive" onClick={() => blocking && props.onBlock(m, blocking)}>
              {blocking === "recipient" ? tr("Close address") : tr("Block")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </article>
  )
}
