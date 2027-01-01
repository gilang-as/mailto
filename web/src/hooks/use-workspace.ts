import { createContext, useContext } from "react"

import type { Ask } from "@/components/settings-parts"
import type { Access, Member, Overview, Source, Status, Summary, Tag, Tunnel, User } from "@/lib/api"
import type { Issue, Section } from "@/lib/health"

export type Granted = { name: string; login: string; access: Access }

/** Semua dialog dibuka dari satu tempat, jadi bisa dipanggil dari menu, pencarian cepat, atau halaman mana pun. */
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
  /** Super admin */
  owner: boolean
  /** Super admin atau admin domain */
  manager: boolean
  /** Orang dan alamat yang boleh diurus. Kosong sampai dimuat, dan selalu kosong untuk user biasa. */
  data: Overview | null
  /** Hanya untuk super admin. */
  summary: Summary | null
  status: Status | null
  issues: Issue[]
  /** Tag milik sendiri */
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
  if (!value) throw new Error("WorkspaceContext belum dipasang")
  return value
}
