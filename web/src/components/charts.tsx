import { useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react"

import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

/** The main part uses the theme colour, the second part grey. Both are always named in the legend and the tooltip. */
const FILLS = ["bg-primary", "bg-muted-foreground/60"]

export type Column = { label: string; values: number[] }

/** Stacked bars. One Tab stop for the whole chart; the left and right arrows choose the bar. */
export function Columns(props: {
  title: string
  names: string[]
  data: Column[]
  format: (n: number) => string
  height?: string
  empty: string
  /** The heading of the first column in the table. */
  unit: string
  children?: ReactNode
}) {
  const { data, names, format } = props
  const [at, setAt] = useState<number | null>(null)
  const sums = data.map((d) => d.values.reduce((a, b) => a + b, 0))
  const max = Math.max(...sums, 0)
  const point = (e: PointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect()
    setAt(Math.min(data.length - 1, Math.max(0, Math.floor(((e.clientX - box.left) / box.width) * data.length))))
  }
  const key = (e: KeyboardEvent) => {
    const step = { ArrowLeft: -1, ArrowRight: 1 }[e.key]
    if (!step) return
    e.preventDefault()
    setAt((i) => Math.min(data.length - 1, Math.max(0, (i ?? data.length - 1) + (i === null ? 0 : step))))
  }
  const text = (d: Column) => names.map((n, i) => `${n} ${format(d.values[i])}`).join(", ")
  return (
    <figure className="flex min-w-0 flex-col gap-3">
      <figcaption className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
        <span className="text-sm font-medium">{props.title}</span>
        {names.length > 1 && (
          <span className="flex gap-3 text-xs text-muted-foreground">
            {names.map((n, i) => (
              <span key={n} className="flex items-center gap-1.5">
                <span className={cn("size-2.5 rounded-xs", FILLS[i])} aria-hidden /> {n}
              </span>
            ))}
          </span>
        )}
      </figcaption>
      <div>
        <div className="mb-1 text-xs text-muted-foreground tabular-nums">{max > 0 ? format(max) : "\u00a0"}</div>
        <div
          role="group"
          tabIndex={0}
          aria-label={tr("{0}. Use the left and right arrow keys to read the values.", props.title)}
          className={cn("relative flex touch-pan-y items-end border-y border-t-border/50 outline-none focus-visible:ring-3 focus-visible:ring-ring/50", props.height ?? "h-40")}
          onPointerMove={point}
          onPointerDown={point}
          onPointerLeave={() => setAt(null)}
          onKeyDown={key}
          onBlur={() => setAt(null)}
        >
          {max === 0 && <p className="absolute inset-0 flex items-center justify-center text-sm text-muted-foreground">{props.empty}</p>}
          {data.map((d, i) => (
            <div key={i} className={cn("flex h-full min-w-0 flex-1 flex-col-reverse items-center gap-px", at === i && "bg-muted")}>
              {d.values.map(
                (v, s) =>
                  v > 0 && (
                    <div
                      key={s}
                      className={cn("w-[72%] max-w-7 shrink-0 last:rounded-t", FILLS[s])}
                      style={{ height: `max(2px, calc(${(v / max) * 100}% - 1px))` }}
                    />
                  )
              )}
            </div>
          ))}
          {at !== null && data[at] && (
            <div
              role="status"
              className="pointer-events-none absolute bottom-full z-10 mb-1 w-max max-w-56 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
              style={at < data.length / 2 ? { left: `${(at / data.length) * 100}%` } : { right: `${((data.length - 1 - at) / data.length) * 100}%` }}
            >
              <p className="mb-1 font-medium">{data[at].label}</p>
              {names.map((n, i) => (
                <p key={n} className="flex items-center gap-1.5 tabular-nums">
                  <span className={cn("size-2 rounded-xs", FILLS[i])} aria-hidden />
                  <span className="text-muted-foreground">{n}</span> <span className="ml-auto pl-3 font-medium">{format(data[at].values[i])}</span>
                </p>
              ))}
            </div>
          )}
        </div>
        <div className="mt-1 flex justify-between text-xs text-muted-foreground">
          <span>{data[0]?.label}</span>
          <span>{data.at(-1)?.label}</span>
        </div>
      </div>
      {props.children}
      <details className="text-sm">
        <summary className="w-fit cursor-pointer text-xs text-muted-foreground hover:text-foreground">{tr("Show the numbers")}</summary>
        <div className="mt-2 max-h-64 overflow-y-auto">
          <table className="w-full max-w-sm text-left text-xs tabular-nums">
            <thead>
              <tr className="border-b">
                <th className="py-1 font-medium">{props.unit}</th>
                {names.map((n) => (
                  <th key={n} className="py-1 text-right font-medium">
                    {n}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {data.map((d, i) => (
                <tr key={i} className="border-b last:border-0" aria-label={`${d.label}: ${text(d)}`}>
                  <td className="py-1">{d.label}</td>
                  {d.values.map((v, s) => (
                    <td key={s} className="py-1 text-right">
                      {format(v)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </figure>
  )
}

/** A mini chart without axes. Its figures are already written on the card. */
export function Spark({ values, label }: { values: number[]; label: string }) {
  const max = Math.max(...values, 1)
  return (
    <div role="img" aria-label={label} className="flex h-12 items-end gap-0.5 border-b">
      {values.map((v, i) => (
        <span key={i} className={cn("flex-1 rounded-t-xs", v > 0 ? "bg-primary" : "bg-transparent")} style={{ height: v > 0 ? `max(2px, ${(v / max) * 100}%)` : 0 }} />
      ))}
    </div>
  )
}

/** Compares several things, the largest at the top. */
export function Bars({ items, format }: { items: { name: string; value: number; note?: string }[]; format: (n: number) => string }) {
  const max = Math.max(...items.map((i) => i.value), 1)
  return (
    <ul className="flex flex-col gap-3 text-sm">
      {items.map((i) => (
        <li key={i.name} className="flex flex-col gap-1">
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 wrap-anywhere">{i.name}</span>
            <span className="shrink-0 tabular-nums">
              <span className="font-medium">{format(i.value)}</span>
              {i.note && <span className="text-muted-foreground"> · {i.note}</span>}
            </span>
          </span>
          <span className="h-1.5 rounded-full bg-muted" aria-hidden>
            <span className="block h-full rounded-full bg-primary" style={{ width: `${(i.value / max) * 100}%` }} />
          </span>
        </li>
      ))}
    </ul>
  )
}
