import { PaperclipIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { Skeleton } from "@/components/ui/skeleton"
import type { Message } from "@/lib/api"
import { shortDate } from "@/lib/format"
import { cn } from "@/lib/utils"

export function MessageList(props: {
  messages: Message[] | null
  selected: number | null
  filtered: boolean
  spam: boolean
  hasMore: boolean
  loadingMore: boolean
  onSelect: (message: Message) => void
  onMore: () => void
}) {
  if (props.messages === null) {
    return (
      <div className="flex flex-col gap-4 px-6 py-3" aria-label="Memuat email">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-1.5">
            <Skeleton className="h-3.5 w-1/2" />
            <Skeleton className="h-3 w-4/5" />
          </div>
        ))}
      </div>
    )
  }
  if (props.messages.length === 0) {
    return (
      <Empty className="h-full">
        <EmptyHeader>
          <EmptyTitle>{props.filtered ? "Tidak ada yang cocok" : props.spam ? "Tidak ada spam" : "Belum ada email"}</EmptyTitle>
          <EmptyDescription>
            {props.filtered
              ? "Ubah kata pencarian atau matikan filter belum dibaca."
              : props.spam
                ? "Email yang dicurigai dipindahkan ke sini, tidak dihapus."
                : "Email yang masuk ke domainmu akan muncul di sini."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <>
      <ul className="divide-y">
        {props.messages.map((m) => (
          <li key={m.seq}>
            <button
              type="button"
              onClick={() => props.onSelect(m)}
              aria-current={props.selected === m.seq}
              className={cn(
                "relative flex w-full flex-col py-1.5 pr-3 pl-6 text-left text-sm outline-none hover:bg-sidebar-accent/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
                props.selected === m.seq && "bg-sidebar-accent hover:bg-sidebar-accent"
              )}
            >
              {!m.is_read && (
                <span className="absolute top-3 left-2 size-2 rounded-full bg-highlight">
                  <span className="sr-only">Belum dibaca</span>
                </span>
              )}
              <span className="flex w-full items-center gap-2">
                <span className={cn("min-w-0 flex-1 truncate", !m.is_read && "font-semibold")}>
                  {m.from_name || m.from_addr || m.mail_from || "(pengirim kosong)"}
                </span>
                {m.attachments > 0 && (
                  <PaperclipIcon className="size-3.5 shrink-0 text-muted-foreground" aria-label="Ada lampiran" />
                )}
                <time dateTime={m.received_at} className="shrink-0 text-xs text-muted-foreground tabular-nums">
                  {shortDate(m.received_at)}
                </time>
              </span>
              <span className="flex w-full items-baseline gap-3 text-xs leading-4">
                <span className={cn("min-w-0 flex-1 truncate", !m.is_read && "font-medium")}>
                  {m.subject || "(tanpa subjek)"}
                </span>
                <span className="max-w-[45%] shrink-0 truncate text-muted-foreground" title={m.rcpt_to}>
                  <span className="sr-only">Ke </span>
                  {m.rcpt_to}
                </span>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {props.hasMore && (
        <div className="p-2">
          <Button variant="outline" className="w-full" onClick={props.onMore} disabled={props.loadingMore}>
            {props.loadingMore ? "Memuat..." : "Muat email lama"}
          </Button>
        </div>
      )}
    </>
  )
}
