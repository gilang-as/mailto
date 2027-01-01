import { tr } from "@/lib/i18n"

/** Warna selalu didampingi nama tagnya. */
export const TAG_COLORS = {
  red: { label: tr("Merah"), dot: "bg-red-500" },
  orange: { label: tr("Oranye"), dot: "bg-orange-500" },
  yellow: { label: tr("Kuning"), dot: "bg-yellow-400" },
  green: { label: tr("Hijau"), dot: "bg-green-500" },
  teal: { label: tr("Toska"), dot: "bg-teal-500" },
  blue: { label: tr("Biru"), dot: "bg-blue-500" },
  purple: { label: tr("Ungu"), dot: "bg-purple-500" },
  pink: { label: tr("Merah muda"), dot: "bg-pink-400" },
}
export type TagColor = keyof typeof TAG_COLORS
