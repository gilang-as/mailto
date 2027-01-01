import { BoopFace } from "boopface/react"
import type { BoopFace as Element, BoopFaceAction } from "boopface"
import { useEffect, useRef, useState } from "react"

import { Avatar } from "@/components/settings-parts"
import type { User } from "@/lib/api"
import { ACTIONS, actionFor, defaultFace, FEEL, SHAPES, type Face, type Moment } from "@/lib/face"
import { cn } from "@/lib/utils"

/** Events that repeat quickly do not cut off the expression that is showing. */
const QUIET: Partial<Record<Moment, number>> = { click: 2500, scroll: 8000, password: 5000, select: 2500 }
const LASTS_MS = 2200

/** Plays one expression, then goes back to idle. Typing and waiting do not stop by themselves. */
export function playFace(el: Element, action: string) {
  const known = ACTIONS.find(([a]) => a === action)?.[0]
  if (!known) return () => undefined
  const quiet = (p: unknown) => void Promise.resolve(p).catch(() => undefined)
  let stop = () => {}
  if (known === "input") {
    quiet(el.input(true))
    stop = () => quiet(el.input(false))
  } else if (known.startsWith("waiting-")) {
    quiet(el.startWaiting({ variant: known.slice(8) as "spin" }))
    stop = () => void el.stopWaiting()
  } else quiet(el.play(known as BoopFaceAction))
  const timer = window.setTimeout(stop, LASTS_MS)
  return () => clearTimeout(timer)
}

type Pointer = { x: number; y: number; active: boolean; influence: number; lastMove: number }

/**
 * BoopFace only follows the cursor up to 2.55 times its size, so the small avatar in the menu hardly ever looks at it. Here
 * the direction is computed from anywhere on the screen. This uses an internal part of the library, whose version is pinned in
 * package.json: if its shape changes, the original behaviour is used.
 */
function followAnywhere(el: Element) {
  const inner = el as unknown as { _pointer?: Pointer; _pointerFollowEnabled?: boolean; _boredRoutine?: unknown; _resumeFrames?: () => void; _onPointerMove?: (e: PointerEvent) => void }
  const pointer = inner._pointer
  if (!pointer || !inner._onPointerMove) return
  inner._onPointerMove = (e) => {
    if (inner._pointerFollowEnabled === false) return
    const r = el.getBoundingClientRect()
    const dx = e.clientX - r.left - r.width / 2
    const dy = e.clientY - r.top - r.height / 2
    const far = Math.max(Math.hypot(dx, dy), 200)
    // 48 and 34 are the furthest the eyes can look.
    pointer.x = (dx / far) * 48
    pointer.y = (dy / far) * 34
    pointer.active = true
    pointer.influence = 1
    // The library stops looking 0.9 seconds after this time; extended so it does not turn away as soon as the cursor is still.
    pointer.lastMove = performance.now() + 4000
    inner._boredRoutine = null
    inner._resumeFrames?.()
  }
}

/** A face that follows the cursor. With `live` it also reacts to what happens on the page. */
export function FaceView({ face, size, live, className, onReady }: { face: Face; size: number; live?: boolean; className?: string; onReady?: (el: Element) => void }) {
  const [el, setEl] = useState<Element | null>(null)
  const latest = useRef(face)
  useEffect(() => {
    latest.current = face
  }, [face])
  useEffect(() => {
    if (!el || !live) return
    const last = new Map<Moment, number>()
    let cancel = () => {}
    const run = (e: Event) => {
      const moment = (e as CustomEvent<Moment>).detail
      if (!latest.current.react || document.hidden) return
      const now = performance.now()
      // A plain click loses to the event it causes, for example opening spam or saving.
      if (moment === "click" && [...last].some(([m, at]) => m !== "click" && now - at < 1200)) return
      if (now - (last.get(moment) ?? -Infinity) < (QUIET[moment] ?? 0)) return
      last.set(moment, now)
      const action = actionFor(latest.current, moment)
      cancel()
      cancel = playFace(el, action)
    }
    addEventListener(FEEL, run)
    return () => {
      cancel()
      removeEventListener(FEEL, run)
    }
  }, [el, live])
  const shape = SHAPES.find(([s]) => s === face.shape)?.[0] ?? "original"
  return (
    <span className={cn("flex shrink-0 items-center justify-center", className)} aria-hidden>
      <BoopFace
        size={size}
        view={face.depth ? "3d" : "2d"}
        headShape={shape}
        skin={face.skin ?? undefined}
        color={face.color}
        eyeColor={face.eyes}
        pointerFollow={face.follow}
        antenna={size >= 64}
        autoSleep={live ? 300_000 : 0}
        onReady={(ready) => {
          followAnywhere(ready)
          setEl(ready)
          onReady?.(ready)
        }}
      />
    </span>
  )
}

/** Someone's avatar: their face, or an initial if that is what they chose. */
export function FaceAvatar({ user, size, live, className }: { user: Pick<User, "name" | "login" | "face">; size: number; live?: boolean; className?: string }) {
  const face = user.face ?? defaultFace(user.login)
  return (
    <span className={cn("flex shrink-0 items-center justify-center", className)}>
      {face.letter ? (
        <span style={{ width: size, height: size }} className="flex">
          <Avatar name={user.name} className="size-full text-[length:inherit]" />
        </span>
      ) : (
        <FaceView face={face} size={size} live={live} />
      )}
    </span>
  )
}
