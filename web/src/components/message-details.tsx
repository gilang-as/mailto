import { DownloadIcon } from "lucide-react"
import { useEffect, useState, type ReactNode } from "react"

import { CopyButton } from "@/components/copy-button"
import { StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Skeleton } from "@/components/ui/skeleton"
import type { Content, Message } from "@/lib/api"
import { duration, fileSize, fullDate } from "@/lib/format"
import { authentication, header, route } from "@/lib/headers"
import { fromServer, tr } from "@/lib/i18n"

const RAW_CHARS = 300_000
/** Jam dengan detik dan zona, karena keterlambatan dihitung dari sini. */
const exact = (d: Date) => d.toISOString().replace("T", " ").replace(/\.\d+Z$/, " UTC")

function Rows({ rows }: { rows: [label: string, value: ReactNode][] }) {
  return (
    <dl className="grid gap-x-4 gap-y-2 sm:grid-cols-[10rem_1fr]">
      {rows
        .filter(([, v]) => v !== "" && v !== null)
        .map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-muted-foreground">{k}</dt>
            <dd className="min-w-0 wrap-anywhere max-sm:mb-1">{v}</dd>
          </div>
        ))}
    </dl>
  )
}

function Summary({ m, content }: { m: Message; content: Content }) {
  const h = (name: string) => header(content.headers, name)
  return (
    <Rows
      rows={[
        [tr("Dari"), content.from.join(", ")],
        [tr("Pengirim amplop"), m.mail_from || tr("(kosong, biasanya pemberitahuan otomatis)")],
        ["Reply-To", h("reply-to")],
        ["Return-Path", h("return-path")],
        [tr("Ditujukan ke"), content.to.join(", ")],
        ["Cc", content.cc.join(", ")],
        [tr("Masuk ke"), m.rcpt_to],
        [tr("Subjek"), m.subject],
        [tr("Ditulis"), content.date ? `${fullDate(content.date)} (${exact(new Date(content.date))})` : ""],
        [tr("Diterima"), `${fullDate(m.received_at)} (${exact(new Date(m.received_at))})`],
        ["Message-ID", h("message-id")],
        [tr("Dikirim dengan"), h("x-mailer") || h("user-agent")],
        [tr("Jenis isi"), h("content-type")],
        [tr("Ukuran"), `${fileSize(m.size)} (${m.size} byte)`],
        [tr("Akun Cloudflare"), m.source],
        [tr("Nomor di Mailto"), String(m.seq)],
      ]}
    />
  )
}

const MEANING = {
  SPF: tr("Server pengirimnya diizinkan oleh domainnya"),
  DKIM: tr("Isinya ditandatangani dan tidak berubah di jalan"),
  DMARC: tr("Alamat Dari yang kamu lihat memang milik pengirimnya"),
}

function Trust({ m, content }: { m: Message; content: Content }) {
  const checks = authentication(content.headers)
  const reasons = m.spam_reasons.split("\n").filter(Boolean).map(fromServer)
  return (
    <div className="flex flex-col gap-5">
      {checks.length === 0 ? (
        <p>{tr("Cloudflare tidak mencatat hasil pemeriksaan untuk email ini.")}</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {checks.map((c, i) => (
            <li key={i} className="flex gap-3 rounded-lg border p-3">
              <StatusIcon tone={c.result === "pass" ? "ok" : c.result === "fail" ? "bad" : "off"} />
              <div className="min-w-0 flex-1">
                <p>
                  <strong className="font-semibold">{c.method}</strong> {c.result === "pass" ? tr("lolos") : c.result === "fail" ? tr("gagal") : c.result}
                </p>
                <p className="text-muted-foreground">{MEANING[c.method]}</p>
                {c.detail && <code className="mt-1 block font-mono text-xs wrap-anywhere">{c.detail}</code>}
              </div>
            </li>
          ))}
        </ul>
      )}
      <Rows
        rows={[
          [tr("Nilai spam"), tr("{0} (masuk Spam mulai 5)", m.spam_score)],
          [tr("Nilai Cloudflare"), header(content.headers, "x-cf-spamh-score")],
          [tr("Alasannya"), reasons.length > 0 ? reasons.join(", ") : tr("Tidak ada yang mencurigakan")],
        ]}
      />
    </div>
  )
}

function Journey({ m, content }: { m: Message; content: Content }) {
  const hops = route(content.headers)
  const last = hops.findLast((h) => h.at)?.at
  const wait = last ? (new Date(m.received_at).getTime() - last.getTime()) / 1000 : null
  return (
    <div className="flex flex-col gap-4">
      <p className="text-muted-foreground">{tr("Dari server pengirim sampai Cloudflare. Jamnya ditulis oleh tiap server, jadi selisih kecil bisa saja minus.")}</p>
      {hops.length === 0 && <p>{tr("Tidak ada catatan perjalanan di email ini.")}</p>}
      <ol className="flex flex-col">
        {hops.map((h, i) => (
          <li key={i} className="relative flex gap-3 pb-4 last:pb-0">
            <span className="absolute top-6 bottom-0 left-3 w-px bg-border" aria-hidden />
            <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-accent text-xs font-medium tabular-nums">{i + 1}</span>
            <div className="min-w-0 flex-1">
              <p className="wrap-anywhere">
                {h.from && <>{h.from} → </>}
                <strong className="font-medium">{h.by || tr("(tidak ditulis)")}</strong>
              </p>
              <p className="text-xs text-muted-foreground">
                {[h.at && exact(h.at), h.with, h.delay !== null && (h.delay < 60 ? tr("{0} detik", h.delay) : duration(h.delay))].filter(Boolean).join(" · ")}
              </p>
            </div>
          </li>
        ))}
        <li className="flex gap-3">
          <StatusIcon tone="ok" className="size-6" />
          <div className="min-w-0 flex-1">
            <p>{tr("Diterima Mailto di Cloudflare")}</p>
            <p className="text-xs text-muted-foreground">
              {[exact(new Date(m.received_at)), wait !== null && wait >= 0 && duration(Math.round(wait))].filter(Boolean).join(" · ")}
            </p>
          </div>
        </li>
      </ol>
    </div>
  )
}

function Headers({ content }: { content: Content }) {
  const [find, setFind] = useState("")
  const q = find.trim().toLowerCase()
  const shown = content.headers.filter(([k, v]) => `${k}: ${v}`.toLowerCase().includes(q))
  return (
    <div className="flex flex-col gap-3">
      <div className="flex gap-2">
        <Input value={find} onChange={(e) => setFind(e.target.value)} placeholder={tr("Cari di header")} aria-label={tr("Cari di header")} />
        <CopyButton text={shown.map(([k, v]) => `${k}: ${v}`).join("\n")} />
      </div>
      {shown.length === 0 && <p>{tr("Tidak ada yang cocok")}</p>}
      <dl className="divide-y rounded-lg border font-mono text-xs">
        {shown.map(([k, v], i) => (
          <div key={i} className="grid gap-x-4 gap-y-0.5 px-3 py-2 sm:grid-cols-[12rem_1fr]">
            <dt className="font-semibold wrap-anywhere">{k}</dt>
            <dd className="min-w-0 wrap-anywhere">{v}</dd>
          </div>
        ))}
      </dl>
    </div>
  )
}

function Raw({ seq }: { seq: number }) {
  const [text, setText] = useState<string | null>(null)
  const [error, setError] = useState("")
  useEffect(() => {
    const stop = new AbortController()
    fetch(`/api/messages/${seq}/raw`, { signal: stop.signal })
      .then(async (r) => (r.ok ? setText(await r.text()) : setError(tr("Email tidak bisa dibuka"))))
      .catch(() => !stop.signal.aborted && setError(tr("Email tidak bisa dibuka")))
    return () => stop.abort()
  }, [seq])
  if (error) return <p className="text-destructive">{error}</p>
  if (text === null) return <Skeleton className="h-60 w-full" />
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <CopyButton text={text} />
        <Button variant="outline" asChild>
          <a href={`/api/messages/${seq}/raw`}>
            <DownloadIcon /> {tr("Unduh email asli (.eml)")}
          </a>
        </Button>
      </div>
      <pre className="overflow-x-auto rounded-lg border bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap">
        {text.slice(0, RAW_CHARS)}
        {text.length > RAW_CHARS && `\n\n${tr("Terpotong. Unduh filenya untuk melihat semuanya.")}`}
      </pre>
    </div>
  )
}

const TABS = [
  ["summary", tr("Ringkasan##email")],
  ["trust", tr("Keaslian")],
  ["route", tr("Perjalanan")],
  ["headers", tr("Semua header")],
  ["raw", tr("Kode asli")],
] as const

/** Semua yang tercatat tentang satu email, untuk mencari masalah. */
export function MessageDetails({ message: m, content, onClose }: { message: Message; content: Content; onClose: () => void }) {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("summary")
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex h-[85svh] flex-col sm:max-w-3xl">
        <DialogHeader className="pr-10">
          <DialogTitle>{tr("Detail email")}</DialogTitle>
          <DialogDescription className="truncate">{m.subject || tr("(tanpa subjek)")}</DialogDescription>
        </DialogHeader>
        <div className="flex max-w-full shrink-0 self-start overflow-x-auto rounded-lg border p-0.5" role="group" aria-label={tr("Bagian detail")}>
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className="shrink-0 rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:font-medium"
            >
              {label}
            </button>
          ))}
        </div>
        <div className="-mx-4 min-h-0 flex-1 overflow-y-auto px-4">
          {tab === "summary" && <Summary m={m} content={content} />}
          {tab === "trust" && <Trust m={m} content={content} />}
          {tab === "route" && <Journey m={m} content={content} />}
          {tab === "headers" && <Headers content={content} />}
          {tab === "raw" && <Raw seq={m.seq} />}
        </div>
      </DialogContent>
    </Dialog>
  )
}
