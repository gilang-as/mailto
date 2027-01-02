import { CheckIcon, ExternalLinkIcon } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"

import { CopyButton } from "@/components/copy-button"
import { GuideScene, type Frame } from "@/components/guide-scene"
import { StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

export type Step = {
  id: string
  title: string
  why: string
  /** Opens the right page in Cloudflare. */
  links?: { label: string; href: string }[]
  frames?: Frame[]
  todo?: ReactNode[]
  extra?: ReactNode
  /** What Mailto can see for itself. `undefined`: only the person knows whether it is done. */
  done?: boolean
  check?: ReactNode
}

export const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold">{children}</strong>
export const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere">{children}</code>
)

export function Snippet({ label, text, hidden }: { label: string; text: string; hidden?: boolean }) {
  return (
    <div className="flex items-center justify-between gap-3 rounded-lg border p-3 text-sm">
      <span className="min-w-0">
        <span className="block font-medium">{label}</span>
        {!hidden && <span className="block font-mono text-xs wrap-anywhere text-muted-foreground select-all">{text}</span>}
      </span>
      <CopyButton text={text} />
    </div>
  )
}

/** A line with what Mailto sees right now. */
export const Live = ({ ok, children }: { ok: boolean; children: ReactNode }) => (
  <p role="status" className="flex items-center gap-3 rounded-xl border p-4 text-sm">
    <StatusIcon tone={ok ? "ok" : "wait"} className="size-7" />
    <span>{children}</span>
  </p>
)

const readDone = (key: string): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : []
  } catch {
    return []
  }
}

/** One step at a time. Check marks are kept in this browser, and Mailto adds the ones it can see for itself. */
export function StepGuide({ storage, steps, finish, onFinish }: { storage: string; steps: Step[]; finish: string; onFinish: () => void }) {
  const key = `mailto:guide:${storage}`
  const [marked, setMarked] = useState(() => readDone(key))
  const isDone = (s: Step) => s.done ?? marked.includes(s.id)
  // Decided once, so the page does not jump to the next step as soon as something connects.
  const [current, setCurrent] = useState(() => (steps.find((s) => !isDone(s)) ?? steps[0]).id)
  const heading = useRef<HTMLHeadingElement>(null)
  const index = Math.max(0, steps.findIndex((s) => s.id === current))
  const step = steps[index]

  const go = (id: string) => {
    setCurrent(id)
    // Wait for the new step to show, then start at its heading.
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView({ block: "start" })
    })
  }
  const next = () => {
    const all = [...new Set([...marked, step.id])]
    setMarked(all)
    try {
      localStorage.setItem(key, JSON.stringify(all))
    } catch {
      // Only the check marks; the guide still works.
    }
    if (steps[index + 1]) go(steps[index + 1].id)
    else onFinish()
  }

  return (
    <div className="flex flex-col gap-6">
      <nav aria-label={tr("Steps")}>
        <ol className="flex gap-2">
          {steps.map((s, i) => (
            <li key={s.id} className="min-w-0 flex-1">
              <button
                type="button"
                aria-current={i === index ? "step" : undefined}
                aria-label={`${i + 1}. ${s.title}`}
                onClick={() => go(s.id)}
                className={cn(
                  "flex h-full w-full flex-col items-center gap-1.5 rounded-b-lg border-t-4 p-2 text-center text-xs outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 @2xl:flex-row @2xl:items-start @2xl:text-left @2xl:text-sm",
                  i === index ? "border-primary font-medium" : isDone(s) ? "border-primary/40" : "border-border text-muted-foreground"
                )}
              >
                <span
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs",
                    isDone(s) && "border-primary bg-primary text-primary-foreground"
                  )}
                >
                  {isDone(s) ? <CheckIcon className="size-3" aria-label={tr("Done")} /> : i + 1}
                </span>
                <span className="hidden min-w-0 @2xl:block">{s.title}</span>
              </button>
            </li>
          ))}
        </ol>
      </nav>

      <article className="flex min-w-0 flex-col gap-5">
        <header className="flex flex-col gap-1">
          <p className="text-sm text-muted-foreground">{tr("Step {0} of {1}", index + 1, steps.length)}</p>
          <h2 ref={heading} tabIndex={-1} className="scroll-mt-12 text-xl font-semibold outline-none">
            {step.title}
          </h2>
          <p className="text-sm text-muted-foreground">{step.why}</p>
        </header>

        {step.links && (
          <div className="flex flex-wrap gap-2">
            {step.links.map((l) => (
              <Button key={l.href} asChild variant="outline" className="w-fit">
                <a href={l.href} target="_blank" rel="noreferrer">
                  <ExternalLinkIcon /> {l.label}
                </a>
              </Button>
            ))}
          </div>
        )}

        <div className={cn("flex flex-col gap-5", step.frames && "@3xl:grid @3xl:grid-cols-2 @3xl:items-start @3xl:gap-8")}>
          <div className="flex min-w-0 flex-col gap-5">
            {step.todo && (
              <ol className="flex list-decimal flex-col gap-2.5 pl-5 text-sm marker:text-muted-foreground">
                {step.todo.map((t, i) => (
                  <li key={i}>{t}</li>
                ))}
              </ol>
            )}
            {step.extra && <div className="flex flex-col gap-3">{step.extra}</div>}
          </div>
          {step.frames && (
            <div className="order-first flex min-w-0 flex-col gap-1.5 @3xl:order-none">
              <GuideScene key={step.id} frames={step.frames} />
              <p className="text-xs text-muted-foreground">{tr("Illustration. The real Cloudflare pages may look a little different.")}</p>
            </div>
          )}
        </div>
        {step.check}

        <footer className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={index === 0} onClick={() => go(steps[index - 1].id)}>
            {tr("Back")}
          </Button>
          <Button type="button" onClick={next}>
            {index === steps.length - 1 ? finish : tr("Next step")}
          </Button>
        </footer>
      </article>
    </div>
  )
}
