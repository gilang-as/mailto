import { CheckIcon, EllipsisVerticalIcon, InfoIcon, LoaderCircleIcon, MinusIcon, TriangleAlertIcon } from "lucide-react"
import type { ReactNode } from "react"

import { CopyButton } from "@/components/copy-button"
import { Field, FormError } from "@/components/field"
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
import { Button } from "@/components/ui/button"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { useSubmit } from "@/hooks/use-submit"
import type { Tone } from "@/lib/health"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

export const SELECT =
  "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"

const TONES: Record<Tone, { icon: typeof CheckIcon; box: string }> = {
  ok: { icon: CheckIcon, box: "bg-emerald-600 text-white" },
  wait: { icon: LoaderCircleIcon, box: "bg-amber-400 text-black" },
  bad: { icon: TriangleAlertIcon, box: "bg-destructive text-white dark:text-black" },
  todo: { icon: InfoIcon, box: "bg-amber-400 text-black" },
  off: { icon: MinusIcon, box: "bg-muted text-muted-foreground" },
}

export function StatusIcon({ tone, className }: { tone: Tone; className?: string }) {
  const { icon: Icon, box } = TONES[tone]
  return (
    <span className={cn("flex size-5 shrink-0 items-center justify-center rounded-full", box, className)} aria-hidden>
      <Icon className={cn("size-3/5", tone === "wait" && "motion-safe:animate-spin")} strokeWidth={3} />
    </span>
  )
}

export function Panel(props: { title: string; description?: ReactNode; action?: ReactNode; boxed?: boolean; children: ReactNode }) {
  return (
    <section className={cn("flex flex-col", props.boxed ? "gap-4 rounded-xl border p-4 sm:p-5" : "gap-3")}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h2 className="font-semibold">{props.title}</h2>
          {props.description && <p className="text-sm text-muted-foreground">{props.description}</p>}
        </div>
        {props.action}
      </div>
      {props.children}
    </section>
  )
}

export function CopyField({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-end gap-2">
      <div className="min-w-0 flex-1">
        <Field label={label} readOnly value={value} onFocus={(e) => e.target.select()} />
      </div>
      <CopyButton text={value} />
    </div>
  )
}

/** The initials of a name. Always next to the name itself, unless `label` is set. */
export function Avatar({ name, label, className }: { name: string; label?: boolean; className?: string }) {
  return (
    <span
      className={cn("flex size-9 shrink-0 items-center justify-center rounded-full bg-accent text-sm font-semibold text-accent-foreground", className)}
      aria-hidden={label ? undefined : true}
      role={label ? "img" : undefined}
      aria-label={label ? name : undefined}
      title={label ? name : undefined}
    >
      {(name.trim().charAt(0) || "?").toUpperCase()}
    </span>
  )
}

/** Content that opens and closes smoothly. */
export function Collapse({ open, id, children }: { open: boolean; id?: string; children: ReactNode }) {
  return (
    <div
      id={id}
      inert={!open}
      className={cn("grid transition-[grid-template-rows] duration-200 ease-out motion-reduce:transition-none", open ? "grid-rows-[1fr]" : "grid-rows-[0fr]")}
    >
      <div className="min-h-0 overflow-hidden">{children}</div>
    </div>
  )
}

export function Technical({ text }: { text: string }) {
  return (
    <details className="mt-1 text-xs">
      <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{tr("Technical details")}</summary>
      <code className="mt-1 block rounded bg-muted p-2 font-mono wrap-anywhere">{text}</code>
    </details>
  )
}

export type MenuEntry = { label: string; danger?: boolean; run: () => void }

export function Menu({ label, items, className }: { label: string; items: MenuEntry[]; className?: string }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" className={className} aria-label={label}>
          <EllipsisVerticalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-auto min-w-48">
        {items.map((i) => (
          <DropdownMenuItem key={i.label} variant={i.danger ? "destructive" : "default"} onSelect={i.run}>
            {i.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

export type Ask = { title: string; text: string; action: string; run: () => Promise<unknown> }

/** The dialog stays open on failure, so its message can be read. */
export function Confirm({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const form = useSubmit(async () => {
    await ask?.run()
    onClose()
  })
  return (
    <AlertDialog open={ask !== null} onOpenChange={(o) => !o && onClose()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle className="wrap-anywhere">{ask?.title}</AlertDialogTitle>
          <AlertDialogDescription>{ask?.text}</AlertDialogDescription>
        </AlertDialogHeader>
        <FormError>{form.error}</FormError>
        <AlertDialogFooter>
          <AlertDialogCancel>{tr("Cancel")}</AlertDialogCancel>
          <AlertDialogAction
            disabled={form.busy}
            onClick={(e) => {
              e.preventDefault()
              void form.submit()
            }}
          >
            {ask?.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
