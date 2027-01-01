import { ArrowUpRightIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { AUTHOR, GITHUB, Out, SITE, YEARS } from "@/components/credits"
import { Panel } from "@/components/settings-parts"
import { api } from "@/lib/api"
import { tr } from "@/lib/i18n"

const LINKS: [label: string, text: string, href: string][] = [
  [tr("Kode sumber"), "github.com/gilang-as/mailto", GITHUB],
  [tr("Laporkan masalah"), tr("Tulis di GitHub Issues. Jangan sertakan isi email atau password."), `${GITHUB}/issues`],
  [tr("Lisensi"), tr("MIT: bebas dipakai, diubah, dan dibagikan"), `${GITHUB}/blob/main/LICENSE`],
  [tr("Aplikasi lain dari pembuatnya"), "apps.gilang.dev", SITE],
]

export function SettingsAbout() {
  const [version, setVersion] = useState<string | null>(null)
  useEffect(() => {
    api.session().then((s) => setVersion(s.version), () => undefined)
  }, [])
  return (
    <div className="flex flex-col gap-4">
      <Panel boxed title="Mailto">
        <div className="flex items-center gap-4">
          <svg className="size-14 shrink-0" aria-hidden>
            <use href="#logo" />
          </svg>
          <div className="min-w-0 text-sm">
            <p>{tr("Inbox terima-saja untuk semua domainmu, di server sendiri.")}</p>
            <p className="text-muted-foreground">{version ? tr("Versi {0}", version) : "\u00a0"}</p>
          </div>
        </div>
      </Panel>
      <ul className="divide-y rounded-xl border">
        {LINKS.map(([label, text, href]) => (
          <li key={href}>
            <a
              href={href}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center justify-between gap-4 p-4 text-sm outline-none hover:bg-muted/50 focus-visible:ring-3 focus-visible:ring-ring/50 sm:px-5"
            >
              <span className="min-w-0">
                <span className="block font-medium">{label}</span>
                <span className="block wrap-anywhere text-muted-foreground">{text}</span>
              </span>
              <ArrowUpRightIcon className="size-4 shrink-0 text-muted-foreground" aria-label={tr("Link terbuka di tab baru")} />
            </a>
          </li>
        ))}
      </ul>
      <p className="text-center text-xs text-muted-foreground">
        © {YEARS} <Out href={SITE}>{AUTHOR}</Out>
      </p>
    </div>
  )
}
