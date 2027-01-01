import type { BoopFaceAction, BoopFaceHeadShape } from "boopface"

import { tr } from "@/lib/i18n"

/** Sama dengan `Face` di server/src/users.rs. */
export type Face = {
  /** Pakai huruf depan nama, bukan wajah. */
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
  ["bot", tr("Robot pipih")],
  ["retro-bot", tr("Robot lama")],
  ["pillow", tr("Bantal")],
  ["cat", tr("Kucing")],
  ["ghost", tr("Hantu")],
  ["cloud", tr("Awan")],
  ["flower", tr("Bunga")],
  ["water", tr("Air")],
  ["fire", tr("Api")],
  ["alien", tr("Alien")],
  ["helmet", tr("Helm")],
  ["polygon", tr("Segi enam")],
]

/** Warna kepala dan mata yang kontrasnya sudah cocok. */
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
  ["idle", tr("Diam")],
  ["bored", tr("Bosan")],
  ["waiting-spin", tr("Menunggu, berputar")],
  ["waiting-wrap", tr("Menunggu, melingkar")],
  ["waiting-wave", tr("Menunggu, bergelombang")],
  ["input", tr("Mengetik")],
  ["affirm", tr("Mengiyakan")],
  ["success", tr("Berhasil")],
  ["failure", tr("Gagal")],
  ["wary", tr("Waspada")],
  ["inspect", tr("Memeriksa")],
  ["observe", tr("Mengamati")],
  ["think", tr("Berpikir")],
  ["ponder", tr("Menimbang")],
  ["bow", tr("Membungkuk")],
  ["angry", tr("Marah")],
  ["refuse", tr("Menolak")],
  ["shake", tr("Menggeleng")],
  ["surprise", tr("Kaget")],
  ["love", tr("Sayang")],
  ["wink", tr("Mengedip")],
  ["smug", tr("Bangga")],
  ["bounce", tr("Melompat")],
  ["smug-bounce", tr("Melompat bangga")],
  ["dizzy", tr("Pusing")],
  ["random", tr("Acak##ekspresi")],
  ["sleep", tr("Tidur")],
  ["fly-left", tr("Terbang ke kiri")],
  ["fly-right", tr("Terbang ke kanan")],
  ["fly-up", tr("Terbang ke atas")],
  ["fly-down", tr("Terbang ke bawah")],
  ["sneeze", tr("Bersin")],
  ["puppy-eyes", tr("Memelas")],
  ["doze", tr("Mengantuk")],
  ["beat", tr("Mendengar musik")],
]

/** Kejadian yang membuat wajahnya bereaksi, dengan ekspresi bawaannya. */
export const MOMENTS = [
  ["mail", tr("Ada email baru"), "surprise"],
  ["click", tr("Klik"), "wink"],
  ["double", tr("Klik dua kali"), "bounce"],
  ["menu", tr("Klik kanan"), "smug"],
  ["link", tr("Membuka link"), "fly-right"],
  ["select", tr("Memblok teks"), "inspect"],
  ["copy", tr("Menyalin teks"), "affirm"],
  ["typing", tr("Mengetik"), "input"],
  ["password", tr("Mengisi password"), "shake"],
  ["scroll", tr("Menggulir halaman"), "observe"],
  ["download", tr("Mengunduh file"), "fly-down"],
  ["saved", tr("Perubahan tersimpan"), "success"],
  ["error", tr("Ada yang gagal"), "failure"],
  ["suspicious", tr("Membuka email spam"), "wary"],
  ["spam", tr("Menandai spam"), "angry"],
  ["offline", tr("Internet terputus"), "puppy-eyes"],
  ["online", tr("Internet tersambung lagi"), "love"],
  ["bored", tr("Tidak ada kegiatan 1 menit"), "bored"],
  ["sleepy", tr("Tidak ada kegiatan 3 menit"), "doze"],
] as const

export type Moment = (typeof MOMENTS)[number][0]
export const NONE = "none"
export const FEEL = "mailto:feel"

/** Memberi tahu wajah yang sedang tampil bahwa sesuatu terjadi. */
export const feel = (moment: Moment) => dispatchEvent(new CustomEvent<Moment>(FEEL, { detail: moment }))

export const actionFor = (face: Face, moment: Moment) => face.reactions[moment] ?? MOMENTS.find(([id]) => id === moment)![2]

/** Wajah bawaan: orang yang sama selalu mendapat wajah yang sama. */
export function defaultFace(login: string): Face {
  let hash = 2166136261
  for (const c of login) hash = Math.imul(hash ^ c.codePointAt(0)!, 16777619) >>> 0
  const [color, eyes] = COLORS[hash % COLORS.length]
  return { letter: false, shape: SHAPES[(hash >>> 8) % SHAPES.length][0], skin: null, color, eyes, depth: true, follow: true, react: true, reactions: {} }
}

const pick = <T,>(list: readonly T[]) => list[Math.floor(Math.random() * list.length)]

/** Penampilan acak. Pengaturan reaksinya tidak ikut berubah. */
export function randomFace(face: Face, skins: readonly number[]): Face {
  const [color, eyes] = pick(COLORS)
  return { ...face, letter: false, shape: pick(SHAPES)[0], color, eyes, skin: skins.length > 0 && Math.random() < 0.6 ? pick(skins) : null }
}
