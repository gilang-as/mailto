import { Building2Icon, GlobeLockIcon, HistoryIcon, LayoutDashboardIcon, ShieldIcon, UserRoundIcon, UsersIcon, type LucideIcon } from "lucide-react"

import type { Role, User } from "@/lib/api"
import type { Section } from "@/lib/health"
import { tr } from "@/lib/i18n"

type Info = { id: Section; icon: LucideIcon; label: string; hint: string; roles: Role[] }

export const SECTIONS: Info[] = [
  { id: "overview", icon: LayoutDashboardIcon, label: tr("Ringkasan"), hint: tr("Apakah email masuk dengan lancar"), roles: ["super"] },
  { id: "workspace", icon: Building2Icon, label: "Workspace", hint: tr("Domain, alamat, dan pembacanya dalam satu tempat"), roles: ["super", "admin"] },
  { id: "people", icon: UsersIcon, label: tr("Orang"), hint: tr("Siapa saja yang punya akun. Tidak ada pendaftaran, kamu yang membuatkan."), roles: ["super", "admin"] },
  { id: "rules", icon: ShieldIcon, label: tr("Aturan blokir"), hint: tr("Pengirim yang tidak kamu inginkan"), roles: ["super", "admin", "user"] },
  { id: "internet", icon: GlobeLockIcon, label: tr("Buka dari internet"), hint: tr("Membaca email dari mana saja, lewat alamat HTTPS sendiri"), roles: ["super"] },
  { id: "account", icon: UserRoundIcon, label: tr("Akun saya"), hint: tr("Alamat, password, dan verifikasi dua langkah"), roles: ["super", "admin", "user"] },
  { id: "activity", icon: HistoryIcon, label: tr("Aktivitas"), hint: tr("Siapa mengubah apa"), roles: ["super"] },
]

const CONNECT: Info = { id: "connect", icon: Building2Icon, label: tr("Hubungkan domain"), hint: tr("Ikuti langkahnya sampai email pertama masuk"), roles: ["super"] }

export const sectionsFor = (user: User) => SECTIONS.filter((s) => s.roles.includes(user.role))

/** `undefined` kalau bagian itu bukan untuk peran ini. */
export const sectionInfo = (user: User, id: Section) => [...SECTIONS, CONNECT].find((s) => s.id === id && s.roles.includes(user.role))
