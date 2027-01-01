import type { Tag } from "@/lib/api"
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

/** Sama dengan batas di server. */
export const MAX_TAG_DEPTH = 3
export type TagNode = { tag: Tag; depth: number; children: TagNode[] }

export function tagTree(tags: Tag[], parent: number | null = null, depth = 0): TagNode[] {
  return tags.filter((t) => t.parent === parent).map((tag) => ({ tag, depth, children: tagTree(tags, tag.id, depth + 1) }))
}

/** Urut dari atas ke bawah, anak tepat di bawah induknya. */
export const flatTags = (nodes: TagNode[]): TagNode[] => nodes.flatMap((n) => [n, ...flatTags(n.children)])

/** Nama lengkap beserta induknya, untuk daftar pilihan. */
export function tagPath(tags: Tag[], tag: Tag): string {
  const parent = tags.find((t) => t.id === tag.parent)
  return parent ? `${tagPath(tags, parent)} › ${tag.name}` : tag.name
}
