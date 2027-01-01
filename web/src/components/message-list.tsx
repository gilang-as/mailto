import { InboxIcon, MailIcon, MailOpenIcon, OctagonAlertIcon, PaperclipIcon } from "lucide-react"
import { Fragment } from "react"

import { Avatar } from "@/components/settings-parts"
import { TagChip } from "@/components/tag"
import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import type { Message, Tag } from "@/lib/api"
import { dayGroup, shortDate } from "@/lib/format"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

export function MessageList(props: {
  messages: Message[] | null
  tags: Tag[]
  selected: number | null
  filtered: boolean
  spam: boolean
  hasMore: boolean
  loadingMore: boolean
  onSelect: (message: Message) => void
  onRead: (message: Message, read: boolean) => void
  onSpam: (message: Message, spam: boolean) => void
  onMore: () => void
}) {
  if (props.messages === null) {
    return (
      <div className="flex flex-col gap-5 px-5 py-4" aria-label={tr("Memuat email")}>
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex gap-3">
            <Skeleton className="size-9 rounded-full" />
            <div className="flex flex-1 flex-col gap-1.5">
              <Skeleton className="h-3.5 w-1/2" />
              <Skeleton className="h-3 w-4/5" />
            </div>
          </div>
        ))}
      </div>
    )
  }
  if (props.messages.length === 0) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>{props.filtered ? tr("Tidak ada yang cocok") : props.spam ? tr("Tidak ada spam") : tr("Belum ada email")}</EmptyTitle>
          <EmptyDescription>
            {props.filtered
              ? tr("Ubah kata pencarian atau matikan filter belum dibaca.")
              : props.spam
                ? tr("Email yang dicurigai dipindahkan ke sini, tidak dihapus.")
                : tr("Email yang masuk ke domainmu akan muncul di sini.")}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <>
      <ul className="flex flex-col gap-0.5 px-2 pb-2">
        {props.messages.map((m, i) => (
          <Fragment key={m.seq}>
            {(i === 0 || dayGroup(props.messages![i - 1].received_at) !== dayGroup(m.received_at)) && (
              <li className="sticky top-0 z-10 -mx-2 bg-background/95 px-5 pt-3 pb-1 text-xs font-medium text-muted-foreground backdrop-blur-sm">
                {dayGroup(m.received_at)}
              </li>
            )}
            <li className="group/row relative">
              <button
                type="button"
                onClick={() => props.onSelect(m)}
                id={`email-${m.seq}`}
                aria-current={props.selected === m.seq}
                className={cn(
                  "flex w-full items-start gap-3 rounded-xl px-3 py-2.5 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                  props.selected === m.seq && "bg-accent hover:bg-accent"
                )}
              >
                <span className="relative shrink-0">
                  <Avatar name={m.from_name || m.from_addr || m.mail_from} className={props.selected === m.seq ? "bg-background" : undefined} />
                  {!m.is_read && (
                    <span className="absolute -top-0.5 -right-0.5 size-3 rounded-full border-2 border-background bg-highlight">
                      <span className="sr-only">{tr("Belum dibaca")}</span>
                    </span>
                  )}
                </span>
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="flex items-center gap-2">
                    <span className={cn("min-w-0 flex-1 truncate", !m.is_read && "font-semibold")}>
                      {m.from_name || m.from_addr || m.mail_from || tr("(pengirim kosong)")}
                    </span>
                    {m.attachments > 0 && <PaperclipIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label={tr("Ada lampiran")} />}
                    <time dateTime={m.received_at} className="shrink-0 text-xs text-muted-foreground tabular-nums">
                      {shortDate(m.received_at)}
                    </time>
                  </span>
                  <span className={cn("truncate", !m.is_read && "font-medium")}>{m.subject || tr("(tanpa subjek)")}</span>
                  <span className="truncate text-xs text-muted-foreground" title={m.rcpt_to}>
                    {tr("ke ")}
                    {m.rcpt_to}
                  </span>
                {m.tags.length > 0 && (
                  <span className="mt-1 flex w-full flex-wrap gap-1">
                    {props.tags.filter((t) => m.tags.includes(t.id)).map((t) => (
                      <TagChip key={t.id} tag={t} />
                    ))}
                  </span>
                )}
                </span>
              </button>
              {/* Tindakan cepat, hanya untuk mouse. Di HP ada di dalam emailnya. */}
              <span className="absolute right-2 bottom-2 hidden gap-1 rounded-lg border bg-background p-0.5 pointer-fine:group-focus-within/row:flex pointer-fine:group-hover/row:flex">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={m.is_read ? tr("Tandai belum dibaca") : tr("Tandai sudah dibaca")}
                  title={m.is_read ? tr("Tandai belum dibaca") : tr("Tandai sudah dibaca")}
                  onClick={() => props.onRead(m, !m.is_read)}
                >
                  {m.is_read ? <MailIcon /> : <MailOpenIcon />}
                </Button>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={m.folder === "spam" ? tr("Bukan spam") : tr("Pindahkan ke Spam")}
                  title={m.folder === "spam" ? tr("Bukan spam") : tr("Pindahkan ke Spam")}
                  onClick={() => props.onSpam(m, m.folder !== "spam")}
                >
                  {m.folder === "spam" ? <InboxIcon /> : <OctagonAlertIcon />}
                </Button>
              </span>
            </li>
          </Fragment>
        ))}
      </ul>
      {props.hasMore && (
        <div className="px-4 py-3">
          <Button variant="outline" className="w-full" onClick={props.onMore} disabled={props.loadingMore}>
            {props.loadingMore ? tr("Memuat...") : tr("Muat email lama")}
          </Button>
        </div>
      )}
    </>
  )
}
