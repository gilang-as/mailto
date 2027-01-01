import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export const AUTHOR = "Gilang Adi S"
export const YEARS = `2026-${Math.max(new Date().getFullYear(), 2027)}`
export const GITHUB = "https://github.com/gilang-as/mailto"
export const SITE = "https://apps.gilang.dev"

/** A link to another site that does not tell it the address of this inbox. */
export function Out({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn("rounded underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50", className)}>
      {children}
    </a>
  )
}

/** The copyright on the sign-in pages and below the settings pages. Not placed near email content, so it does not read as part of an email. */
export function Credits({ version, className }: { version?: string | null; className?: string }) {
  return (
    <footer className={cn("flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      <span>
        © {YEARS} {AUTHOR}
      </span>
      {version && <span>{tr("Version {0}", version)}</span>}
      <Out href={GITHUB}>GitHub</Out>
      <Out href={SITE}>apps.gilang.dev</Out>
      <span className="sr-only">{tr("Links open in a new tab")}</span>
    </footer>
  )
}
