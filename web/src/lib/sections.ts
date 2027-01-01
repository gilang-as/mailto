import {
  Building2Icon,
  BotIcon,
  CircleArrowUpIcon,
  HistoryIcon,
  InfoIcon,
  LayoutDashboardIcon,
  LockKeyholeIcon,
  PaletteIcon,
  ShieldIcon,
  TagsIcon,
  UserRoundIcon,
  UsersIcon,
  UsersRoundIcon,
  WaypointsIcon,
  type LucideIcon,
} from "lucide-react"

import type { Role, User } from "@/lib/api"
import type { Section } from "@/lib/health"
import { tr } from "@/lib/i18n"

/** personal: someone's own settings, for everyone. workspace: for managers. */
export type Area = "personal" | "workspace"
type Info = { id: Section; area: Area; icon: LucideIcon; label: string; hint: string; roles: Role[] }

const ALL: Role[] = ["super", "admin", "user"]

export const SECTIONS: Info[] = [
  { id: "overview", area: "workspace", icon: LayoutDashboardIcon, label: tr("Overview"), hint: tr("Is mail arriving normally?"), roles: ["super"] },
  { id: "workspace", area: "workspace", icon: Building2Icon, label: "Workspace", hint: tr("How each domain is doing. Click one to see everything."), roles: ["super", "admin"] },
  { id: "tunnels", area: "workspace", icon: WaypointsIcon, label: tr("Tunnels"), hint: tr("How mail travels from Cloudflare to this server."), roles: ["super"] },
  { id: "people", area: "workspace", icon: UsersIcon, label: tr("People"), hint: tr("Everyone with an account. There is no sign-up, you create the accounts."), roles: ["super", "admin"] },
  { id: "groups", area: "workspace", icon: UsersRoundIcon, label: tr("Groups"), hint: tr("Addresses several people read, such as tech or cs"), roles: ["super", "admin"] },
  { id: "rules", area: "workspace", icon: ShieldIcon, label: tr("Block rules"), hint: tr("Senders rejected for everyone"), roles: ["super"] },
  { id: "activity", area: "workspace", icon: HistoryIcon, label: tr("Activity"), hint: tr("Who changed what"), roles: ["super"] },
  { id: "updates", area: "workspace", icon: CircleArrowUpIcon, label: tr("Updates"), hint: tr("Which version runs here, and whether there is a newer one"), roles: ["super"] },
  { id: "account", area: "personal", icon: UserRoundIcon, label: tr("Profile"), hint: tr("Who you are in Mailto, and the addresses you read"), roles: ALL },
  { id: "security", area: "personal", icon: LockKeyholeIcon, label: tr("Security"), hint: tr("How you sign in"), roles: ALL },
  { id: "appearance", area: "personal", icon: PaletteIcon, label: tr("Language & appearance"), hint: tr("Language and colors, only in this browser"), roles: ALL },
  { id: "tags", area: "personal", icon: TagsIcon, label: tr("Tags and filters"), hint: tr("Group your mail, also automatically"), roles: ALL },
  { id: "ai", area: "personal", icon: BotIcon, label: tr("AI access"), hint: tr("Let an AI assistant read your mail through MCP"), roles: ALL },
  // Blocks by anyone but a super admin only apply to themselves.
  { id: "rules", area: "personal", icon: ShieldIcon, label: tr("Blocked senders"), hint: tr("Senders you do not want to hear from"), roles: ["admin", "user"] },
  { id: "about", area: "personal", icon: InfoIcon, label: tr("About Mailto"), hint: tr("Version, license and author"), roles: ALL },
]

const CONNECT: Info = { id: "connect", area: "workspace", icon: Building2Icon, label: tr("Connect a domain"), hint: tr("Follow the steps until the first email arrives"), roles: ["super"] }

export const sectionsFor = (user: User, area?: Area) => SECTIONS.filter((s) => s.roles.includes(user.role) && (!area || s.area === area))

/** `undefined` if the section is not for this role. */
export const sectionInfo = (user: User, id: Section) => [...SECTIONS, CONNECT].find((s) => s.id === id && s.roles.includes(user.role))
