import { ChevronLeftIcon, ChevronRightIcon, MousePointer2Icon, PauseIcon, PlayIcon } from "lucide-react"
import { useEffect, useLayoutEffect, useRef, useState, type Ref } from "react"

import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

/** One part of the mock screen. `hit` marks what is clicked or filled in on that picture. */
type Part = {
  as: "button" | "input" | "row" | "tab" | "toggle" | "code" | "text"
  text: string
  value?: string
  on?: boolean
  hit?: boolean
}

export type Frame = {
  /** Where the menu is, from left to right. */
  menu: string[]
  parts: Part[]
  caption: string
}

const FRAME_MS = 3200

function PartView({ part, hit }: { part: Part; hit: Ref<HTMLSpanElement> }) {
  const ref = part.hit ? hit : undefined
  const ring = part.hit && "ring-2 ring-primary ring-offset-2 ring-offset-background"
  switch (part.as) {
    case "button":
      return (
        <span ref={ref} className={cn("w-fit rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground", ring)}>
          {part.text}
        </span>
      )
    case "tab":
      return (
        <span ref={ref} className={cn("w-fit rounded-sm border-b-2 border-primary px-2 py-1 font-medium", ring)}>
          {part.text}
        </span>
      )
    case "input":
      return (
        <span className="flex flex-col gap-1">
          <span className="text-muted-foreground">{part.text}</span>
          <span ref={ref} className={cn("min-h-7 rounded-md border bg-background px-2 py-1 font-mono break-all", ring)}>
            {part.value}
          </span>
        </span>
      )
    case "toggle":
      return (
        <span className="flex items-center gap-2">
          <span
            ref={ref}
            className={cn("flex h-5 w-9 shrink-0 items-center rounded-full p-0.5", part.on ? "justify-end bg-primary" : "bg-muted-foreground/40", ring)}
          >
            <span className="size-4 rounded-full bg-background" />
          </span>
          {part.text}
        </span>
      )
    case "code":
      return (
        <span ref={ref} className={cn("rounded-md bg-muted px-2 py-1.5 font-mono break-all whitespace-pre-wrap", ring)}>
          {part.text}
        </span>
      )
    case "row":
      return (
        <span ref={ref} className={cn("flex justify-between gap-3 rounded-md border px-2 py-1.5", ring)}>
          <span className="break-all">{part.text}</span>
          {part.value && <span className="text-right break-all text-muted-foreground">{part.value}</span>}
        </span>
      )
    case "text":
      return <span className="text-muted-foreground">{part.text}</span>
  }
}

/** Animated illustrations of the Cloudflare dashboard. They stop by themselves if the device asks for reduced motion. */
export function GuideScene({ frames }: { frames: Frame[] }) {
  const [index, setIndex] = useState(0)
  const [playing, setPlaying] = useState(() => !matchMedia("(prefers-reduced-motion: reduce)").matches)
  const stage = useRef<HTMLDivElement>(null)
  const target = useRef<HTMLSpanElement>(null)
  const cursor = useRef<HTMLSpanElement>(null)
  const frame = frames[index]

  useEffect(() => {
    if (!playing || frames.length < 2) return
    const timer = setTimeout(() => setIndex((i) => (i + 1) % frames.length), FRAME_MS)
    return () => clearTimeout(timer)
  }, [playing, index, frames.length])

  // The cursor is placed from the real position of the element, so it stays right on narrow screens.
  useLayoutEffect(() => {
    const box = stage.current
    if (!box) return
    const place = () => {
      const pointer = cursor.current
      if (!pointer) return
      const hit = target.current?.getBoundingClientRect()
      pointer.style.opacity = hit ? "1" : "0"
      if (!hit) return
      const origin = box.getBoundingClientRect()
      const x = hit.left - origin.left + Math.min(hit.width * 0.7, 120)
      const y = hit.top - origin.top + Math.min(hit.height * 0.6, 24)
      pointer.style.transform = `translate(${x}px, ${y}px)`
    }
    place()
    const observer = new ResizeObserver(place)
    observer.observe(box)
    return () => observer.disconnect()
  }, [index])

  const show = (i: number) => {
    setPlaying(false)
    setIndex((i + frames.length) % frames.length)
  }

  return (
    <figure className="@container overflow-hidden rounded-lg border">
      <div ref={stage} className="relative flex min-h-64 bg-background text-xs" aria-hidden>
        <div className="hidden w-40 shrink-0 flex-col gap-1 border-r bg-muted/50 p-3 @lg:flex">
          <span className="mb-1 font-semibold">Cloudflare</span>
          {frame.menu.map((m, i) => (
            <span
              key={m}
              style={{ marginLeft: `${i * 0.5}rem` }}
              className={cn("rounded-md px-2 py-1", i === frame.menu.length - 1 ? "bg-primary/15 font-medium" : "text-muted-foreground")}
            >
              {m}
            </span>
          ))}
        </div>
        <div key={index} className="flex min-w-0 flex-1 animate-in flex-col gap-3 p-4 duration-300 fade-in motion-reduce:animate-none">
          <span className="text-muted-foreground @lg:hidden">{frame.menu.join(" › ")}</span>
          <span className="text-sm font-semibold">{frame.menu.at(-1)}</span>
          {frame.parts.map((p, i) => (
            <PartView key={i} part={p} hit={target} />
          ))}
        </div>
        <span
          ref={cursor}
          className="pointer-events-none absolute top-0 left-0 transition-transform duration-700 ease-out motion-reduce:transition-none"
        >
          <span
            key={index}
            className="absolute -top-2 -left-2 size-5 animate-ping rounded-full bg-primary/50 [animation-delay:700ms] [animation-iteration-count:2] motion-reduce:hidden"
          />
          <MousePointer2Icon className="relative size-5 fill-foreground stroke-background drop-shadow" />
        </span>
      </div>
      <figcaption className="flex items-center gap-2 border-t bg-muted/50 p-2 text-sm">
        <p className="min-w-0 flex-1 px-1" aria-live={playing ? "off" : "polite"}>
          <span className="text-muted-foreground">
            {index + 1}/{frames.length}
          </span>{" "}
          {frame.caption}
        </p>
        {frames.length > 1 && (
          <div className="flex shrink-0">
            <Button variant="ghost" size="icon" aria-label={tr("Previous picture")} onClick={() => show(index - 1)}>
              <ChevronLeftIcon />
            </Button>
            <Button variant="ghost" size="icon" aria-label={playing ? tr("Pause animation") : tr("Play animation")} onClick={() => setPlaying(!playing)}>
              {playing ? <PauseIcon /> : <PlayIcon />}
            </Button>
            <Button variant="ghost" size="icon" aria-label={tr("Next picture")} onClick={() => show(index + 1)}>
              <ChevronRightIcon />
            </Button>
          </div>
        )}
      </figcaption>
    </figure>
  )
}
