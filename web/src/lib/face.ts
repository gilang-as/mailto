import type { BoopFaceAction, BoopFaceHeadShape } from "boopface"

import { tr } from "@/lib/i18n"

/** The same as `Face` in server/src/users.rs. */
export type Face = {
  /** Use the initial of the name, not a face. */
  letter: boolean
  shape: string
  skin: number | null
  color: string
  eyes: string
  depth: boolean
  follow: boolean
  react: boolean
  reactions: Record<string, string>
}

export const SHAPES: [BoopFaceHeadShape, string][] = [
  ["original", tr("Robot")],
  ["bot", tr("Flat robot")],
  ["retro-bot", tr("Retro robot")],
  ["pillow", tr("Pillow")],
  ["cat", tr("Cat")],
  ["ghost", tr("Ghost")],
  ["cloud", tr("Cloud")],
  ["flower", tr("Flower")],
  ["water", tr("Water")],
  ["fire", tr("Fire")],
  ["alien", tr("Alien")],
  ["helmet", tr("Helmet")],
  ["polygon", tr("Hexagon")],
]

/** Head and eye colours whose contrast works together. */
export const COLORS: [color: string, eyes: string][] = [
  ["#52525b", "#86efac"],
  ["#1d4ed8", "#ffffff"],
  ["#0f766e", "#ccfbf1"],
  ["#15803d", "#f0fdf4"],
  ["#b45309", "#fef3c7"],
  ["#c2410c", "#ffffff"],
  ["#be123c", "#ffe4e6"],
  ["#be185d", "#ffffff"],
  ["#7e22ce", "#f3e8ff"],
  ["#475569", "#ffffff"],
  ["#f9a8d4", "#500724"],
  ["#fde047", "#422006"],
]

export const ACTIONS: [BoopFaceAction, string][] = [
  ["idle", tr("Idle")],
  ["bored", tr("Bored")],
  ["waiting-spin", tr("Waiting, spin")],
  ["waiting-wrap", tr("Waiting, wrap")],
  ["waiting-wave", tr("Waiting, wave")],
  ["input", tr("Typing")],
  ["affirm", tr("Affirm")],
  ["success", tr("Success")],
  ["failure", tr("Failure")],
  ["wary", tr("Wary")],
  ["inspect", tr("Inspect")],
  ["observe", tr("Observe")],
  ["think", tr("Think")],
  ["ponder", tr("Ponder")],
  ["bow", tr("Bow")],
  ["angry", tr("Angry")],
  ["refuse", tr("Refuse")],
  ["shake", tr("Shake")],
  ["surprise", tr("Surprise")],
  ["love", tr("Love")],
  ["wink", tr("Wink")],
  ["smug", tr("Smug")],
  ["bounce", tr("Bounce")],
  ["smug-bounce", tr("Smug bounce")],
  ["dizzy", tr("Dizzy")],
  ["random", tr("Random")],
  ["sleep", tr("Sleep")],
  ["fly-left", tr("Fly left")],
  ["fly-right", tr("Fly right")],
  ["fly-up", tr("Fly up")],
  ["fly-down", tr("Fly down")],
  ["sneeze", tr("Sneeze")],
  ["puppy-eyes", tr("Puppy eyes")],
  ["doze", tr("Doze")],
  ["beat", tr("Beat")],
]

/** The events the face reacts to, with their default expressions. */
export const MOMENTS = [
  ["mail", tr("New email arrives"), "surprise"],
  ["click", tr("Click"), "wink"],
  ["double", tr("Double click"), "bounce"],
  ["menu", tr("Right click"), "smug"],
  ["link", tr("Opening a link"), "fly-right"],
  ["select", tr("Selecting text"), "inspect"],
  ["copy", tr("Copying text"), "affirm"],
  ["typing", tr("Typing"), "input"],
  ["password", tr("Entering a password"), "shake"],
  ["scroll", tr("Scrolling"), "observe"],
  ["download", tr("Downloading a file"), "fly-down"],
  ["saved", tr("Changes saved"), "success"],
  ["error", tr("Something failed"), "failure"],
  ["suspicious", tr("Opening a spam email"), "wary"],
  ["spam", tr("Marking as spam"), "angry"],
  ["offline", tr("Internet disconnected"), "puppy-eyes"],
  ["online", tr("Internet back online"), "love"],
  ["bored", tr("No activity for 1 minute"), "bored"],
  ["sleepy", tr("No activity for 3 minutes"), "doze"],
] as const

export type Moment = (typeof MOMENTS)[number][0]
export const NONE = "none"
export const FEEL = "mailto:feel"

/** Tells the faces on screen that something happened. */
export const feel = (moment: Moment) => dispatchEvent(new CustomEvent<Moment>(FEEL, { detail: moment }))

export const actionFor = (face: Face, moment: Moment) => face.reactions[moment] ?? MOMENTS.find(([id]) => id === moment)![2]

/** The default face: the same person always gets the same face. */
export function defaultFace(login: string): Face {
  let hash = 2166136261
  for (const c of login) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619) >>> 0
  const [color, eyes] = COLORS[hash % COLORS.length]
  return { letter: false, shape: SHAPES[(hash >>> 8) % SHAPES.length][0], skin: null, color, eyes, depth: true, follow: true, react: true, reactions: {} }
}

const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]

/** A random look. The reaction settings do not change. */
export function randomFace(face: Face, skins: readonly number[]): Face {
  const [color, eyes] = pick(COLORS)
  return { ...face, letter: false, shape: pick(SHAPES)[0], color, eyes, skin: skins.length > 0 && Math.random() < 0.6 ? pick(skins) : null }
}
