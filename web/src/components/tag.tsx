import type { CSSProperties } from "react"

import type { Tag } from "@/lib/api"
import { TAG_COLORS, type TagColor } from "@/lib/tags"
import { cn } from "@/lib/utils"

export function TagDot({ color, className, style }: { color: TagColor; className?: string; style?: CSSProperties }) {
  return <span className={cn("size-2.5 shrink-0 rounded-full", TAG_COLORS[color].dot, className)} style={style} aria-hidden />
}

export function TagChip({ tag, className }: { tag: Tag; className?: string }) {
  return (
    <span className={cn("inline-flex max-w-40 items-center gap-1.5 rounded-full border bg-background px-2 py-0.5 text-xs text-foreground", className)}>
      <TagDot color={tag.color} className="size-2" />
      <span className="truncate">{tag.name}</span>
    </span>
  )
}
