import { AtSignIcon, GlobeIcon } from "lucide-react"

import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/hooks/use-workspace"
import type { Domain } from "@/lib/api"
import { tr } from "@/lib/i18n"

function greeting() {
  const h = new Date().getHours()
  return h < 4 ? tr("Selamat malam") : h < 11 ? tr("Selamat pagi") : h < 15 ? tr("Selamat siang") : h < 19 ? tr("Selamat sore") : tr("Selamat malam")
}

const KEYS = [
  ["J", "K", tr("pindah email")],
  ["U", tr("tandai belum dibaca")],
  ["/", tr("cari apa saja")],
]

/** Tampil selama belum ada email yang dipilih. */
export function MailHome({ domains, onAddress }: { domains: Domain[]; onAddress: (address: string) => void }) {
  const { user, owner, summary, go } = useWorkspace()
  const unread = domains.reduce((n, d) => n + d.unread, 0)
  const waiting = domains
    .flatMap((d) => d.addresses)
    .filter((a) => a.unread > 0)
    .sort((a, b) => b.unread - a.unread)
    .slice(0, 6)
  return (
    <div className="h-full overflow-y-auto">
      <div className="@container mx-auto flex min-h-full max-w-2xl flex-col justify-center gap-6 p-6">
        <div>
          <h2 className="text-2xl font-semibold tracking-tight text-balance">
            {greeting()}, {user.name.split(" ")[0]}
          </h2>
          <p className="text-muted-foreground">{unread > 0 ? tr("Ada {0} email yang belum kamu baca.", unread) : domains.length > 0 ? tr("Semua email sudah dibaca.") : tr("Belum ada email yang masuk.")}</p>
        </div>

        {waiting.length > 0 && (
          <ul className="grid gap-3 @md:grid-cols-2">
            {waiting.map((a) => (
              <li key={a.address} className="@md:last:odd:col-span-2">
                <button
                  type="button"
                  onClick={() => onAddress(a.address)}
                  className="flex w-full items-center gap-3 rounded-xl border px-4 py-3 text-left text-sm transition-colors outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50"
                >
                  <AtSignIcon className="size-4 shrink-0 text-primary" aria-hidden />
                  <span className="min-w-0 flex-1 truncate" title={a.address}>
                    {a.address}
                  </span>
                  <span className="text-lg font-semibold tabular-nums">
                    {a.unread}
                    <span className="sr-only">{tr(" belum dibaca")}</span>
                  </span>
                </button>
              </li>
            ))}
          </ul>
        )}

        {/* Halaman ini khusus email. Satu-satunya pengecualian: belum ada domain sama sekali. */}
        {owner && summary?.domains.length === 0 && (
          <Button className="h-11" onClick={() => go("connect")}>
            <GlobeIcon /> {tr("Hubungkan domain pertamamu")}
          </Button>
        )}

        <ul className="hidden flex-wrap gap-x-6 gap-y-2 text-xs text-muted-foreground pointer-fine:flex" aria-label={tr("Pintasan keyboard")}>
          {KEYS.map((k) => (
            <li key={k.join()} className="flex items-center gap-1.5">
              {k.slice(0, -1).map((key) => (
                <kbd key={key} className="min-w-5 rounded border bg-muted px-1 text-center font-sans">
                  {key}
                </kbd>
              ))}
              {k.at(-1)}
            </li>
          ))}
        </ul>
      </div>
    </div>
  )
}
