import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"

export const AUTHOR = "Gilang Adi S"
export const YEARS = `2026-${Math.max(new Date().getFullYear(), 2027)}`
export const GITHUB = "https://github.com/gilang-as/mailto"
export const SITE = "https://apps.gilang.dev"

/** Link keluar tanpa memberi tahu alamat inbox ini ke situs tujuannya. */
export function Out({ href, children, className }: { href: string; children: React.ReactNode; className?: string }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className={cn("rounded underline-offset-4 outline-none hover:text-foreground hover:underline focus-visible:ring-3 focus-visible:ring-ring/50", className)}>
      {children}
    </a>
  )
}

/** Hak cipta di halaman masuk dan di bawah halaman pengaturan. Tidak dipasang di dekat isi email, supaya tidak terbaca sebagai bagian emailnya. */
export function Credits({ className }: { className?: string }) {
  return (
    <footer className={cn("flex flex-wrap items-center justify-center gap-x-4 gap-y-1 text-xs text-muted-foreground", className)}>
      <span>
        © {YEARS} {AUTHOR}
      </span>
      <Out href={GITHUB}>GitHub</Out>
      <Out href={SITE}>apps.gilang.dev</Out>
      <span className="sr-only">{tr("Link terbuka di tab baru")}</span>
    </footer>
  )
}
