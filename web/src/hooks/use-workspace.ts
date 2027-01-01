import { createContext, useContext } from "react"

import type { Ask } from "@/components/settings-parts"
import type { Access, Member, Overview, Source, Status, Summary, Tag, Tunnel, User } from "@/lib/api"
import type { Issue, Section } from "@/lib/health"

export type Granted = { name: string; login: string; access: Access }

/** All dialogs open from one place, so they can be called from a menu, the quick search or any page. */
export type DialogState =
  | { kind: "person"; member?: Member; domain?: string; address?: string }
  | { kind: "access"; member: Member }
  | { kind: "granted"; granted: Granted }
  | { kind: "address"; domain?: string; address?: string }
  | { kind: "account"; source: Source }
  | { kind: "secret"; source: Source; secret: string }
  | { kind: "tunnel"; tunnel?: Tunnel }
  | { kind: "confirm"; ask: Ask }

export type Workspace = {
  user: User
  /** The version that runs here */
  version: string | null
  /** Super admin */
  owner: boolean
  /** Super admin or domain admin */
  manager: boolean
  /** The people and addresses they may manage. Empty until loaded, and always empty for ordinary users. */
  data: Overview | null
  /** Only for super admins. */
  summary: Summary | null
  status: Status | null
  issues: Issue[]
  /** The person's own tags */
  tags: Tag[]
  reloadTags: () => Promise<void>
  error: string | null
  reload: () => Promise<void>
  open: (dialog: DialogState) => void
  go: (section: Section, arg?: string) => void
}

export const WorkspaceContext = createContext<Workspace | null>(null)

export function useWorkspace() {
  const value = useContext(WorkspaceContext)
  if (!value) throw new Error("WorkspaceContext is missing")
  return value
}
