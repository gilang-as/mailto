import { CheckIcon, InfoIcon, LoaderCircleIcon, MinusIcon, PlusIcon, TriangleAlertIcon } from "lucide-react"
import { useState, type ReactNode } from "react"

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
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { cn } from "@/lib/utils"

export const SELECT =
  "h-9 w-full rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-60"

export type Tone = "ok" | "wait" | "bad" | "todo" | "off"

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

export function Panel(props: { title: string; description?: ReactNode; action?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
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

export function AddForm(props: { label: string; placeholder: string; suffix?: string; onAdd: (value: string) => Promise<void> }) {
  const [value, setValue] = useState("")
  const form = useSubmit(async () => {
    await props.onAdd(value.trim())
    setValue("")
  })
  return (
    <form className="flex flex-col gap-1.5" onSubmit={form.submit}>
      <div className="flex items-center gap-2">
        <Input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder={props.placeholder}
          aria-label={props.label}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
          required
        />
        {props.suffix && <span className="max-w-[45%] shrink-0 truncate text-sm text-muted-foreground">{props.suffix}</span>}
        <Button type="submit" disabled={form.busy}>
          <PlusIcon /> Tambah
        </Button>
      </div>
      <FormError>{form.error}</FormError>
    </form>
  )
}

export type Ask = { title: string; text: string; action: string; run: () => Promise<unknown> }

/** Dialog tetap terbuka kalau gagal, supaya pesannya terbaca. */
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
          <AlertDialogCancel>Batal</AlertDialogCancel>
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
