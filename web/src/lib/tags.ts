import type { Tag } from "@/lib/api"
import { tr } from "@/lib/i18n"

/** The colour always comes with the name of the tag. */
export const TAG_COLORS = {
  red: { label: tr("Red"), dot: "bg-red-500" },
  orange: { label: tr("Orange"), dot: "bg-orange-500" },
  yellow: { label: tr("Yellow"), dot: "bg-yellow-400" },
  green: { label: tr("Green"), dot: "bg-green-500" },
  teal: { label: tr("Teal"), dot: "bg-teal-500" },
  blue: { label: tr("Blue"), dot: "bg-blue-500" },
  purple: { label: tr("Purple"), dot: "bg-purple-500" },
  pink: { label: tr("Pink"), dot: "bg-pink-400" },
}
export type TagColor = keyof typeof TAG_COLORS

/** The same as the limit on the server. */
export const MAX_TAG_DEPTH = 3
export type TagNode = { tag: Tag; depth: number; children: TagNode[] }

export function tagTree(tags: Tag[], parent: number | null = null, depth = 0): TagNode[] {
  return tags.filter((t) => t.parent === parent).map((tag) => ({ tag, depth, children: tagTree(tags, tag.id, depth + 1) }))
}

/** Ordered from top to bottom, children right below their parent. */
export const flatTags = (nodes: TagNode[]): TagNode[] => nodes.flatMap((n) => [n, ...flatTags(n.children)])

/** The full name including its parents, for selection lists. */
export function tagPath(tags: Tag[], tag: Tag): string {
  const parent = tags.find((t) => t.id === tag.parent)
  return parent ? `${tagPath(tags, parent)} › ${tag.name}` : tag.name
}
