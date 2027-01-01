import {
  Building2Icon,
  GlobeLockIcon,
  HistoryIcon,
  LayoutDashboardIcon,
  LockKeyholeIcon,
  PaletteIcon,
  ShieldIcon,
  TagsIcon,
  UserRoundIcon,
  UsersIcon,
  type LucideIcon,
} from "lucide-react"

import type { Role, User } from "@/lib/api"
import type { Section } from "@/lib/health"
import { tr } from "@/lib/i18n"

/** personal: pengaturan diri sendiri, untuk semua orang. workspace: untuk pengelola. */
export type Area = "personal" | "workspace"
type Info = { id: Section; area: Area; icon: LucideIcon; label: string; hint: string; roles: Role[] }

const ALL: Role[] = ["super", "admin", "user"]

export const SECTIONS: Info[] = [
  { id: "overview", area: "workspace", icon: LayoutDashboardIcon, label: tr("Ringkasan"), hint: tr("Apakah email masuk dengan lancar"), roles: ["super"] },
  { id: "workspace", area: "workspace", icon: Building2Icon, label: "Workspace", hint: tr("Domain, alamat, dan pembacanya dalam satu tempat"), roles: ["super", "admin"] },
  { id: "people", area: "workspace", icon: UsersIcon, label: tr("Orang"), hint: tr("Siapa saja yang punya akun. Tidak ada pendaftaran, kamu yang membuatkan."), roles: ["super", "admin"] },
  { id: "rules", area: "workspace", icon: ShieldIcon, label: tr("Aturan blokir"), hint: tr("Pengirim yang ditolak untuk semua orang"), roles: ["super"] },
  { id: "internet", area: "workspace", icon: GlobeLockIcon, label: tr("Buka dari internet"), hint: tr("Membaca email dari mana saja, lewat alamat HTTPS sendiri"), roles: ["super"] },
  { id: "activity", area: "workspace", icon: HistoryIcon, label: tr("Aktivitas"), hint: tr("Siapa mengubah apa"), roles: ["super"] },
  { id: "account", area: "personal", icon: UserRoundIcon, label: tr("Profil"), hint: tr("Siapa kamu di Mailto, dan alamat yang kamu baca"), roles: ALL },
  { id: "security", area: "personal", icon: LockKeyholeIcon, label: tr("Keamanan"), hint: tr("Cara kamu masuk"), roles: ALL },
  { id: "appearance", area: "personal", icon: PaletteIcon, label: tr("Tampilan##halaman"), hint: tr("Bahasa dan warna, hanya di browser ini"), roles: ALL },
  { id: "tags", area: "personal", icon: TagsIcon, label: tr("Tag dan filter"), hint: tr("Mengelompokkan email, juga secara otomatis"), roles: ALL },
  // Blokir dari selain super admin hanya berlaku untuk dirinya sendiri.
  { id: "rules", area: "personal", icon: ShieldIcon, label: tr("Pengirim diblokir"), hint: tr("Pengirim yang tidak kamu inginkan"), roles: ["admin", "user"] },
]

const CONNECT: Info = { id: "connect", area: "workspace", icon: Building2Icon, label: tr("Hubungkan domain"), hint: tr("Ikuti langkahnya sampai email pertama masuk"), roles: ["super"] }

export const sectionsFor = (user: User, area?: Area) => SECTIONS.filter((s) => s.roles.includes(user.role) && (!area || s.area === area))

/** `undefined` kalau bagian itu bukan untuk peran ini. */
export const sectionInfo = (user: User, id: Section) => [...SECTIONS, CONNECT].find((s) => s.id === id && s.roles.includes(user.role))
