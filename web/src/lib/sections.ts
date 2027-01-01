import { Building2Icon, GlobeLockIcon, HistoryIcon, LayoutDashboardIcon, ShieldIcon, UserRoundIcon, UsersIcon, type LucideIcon } from "lucide-react"

import type { Role, User } from "@/lib/api"
import type { Section } from "@/lib/health"

type Info = { id: Section; icon: LucideIcon; label: string; hint: string; roles: Role[] }

export const SECTIONS: Info[] = [
  { id: "overview", icon: LayoutDashboardIcon, label: "Ringkasan", hint: "Apakah email masuk dengan lancar", roles: ["super"] },
  { id: "workspace", icon: Building2Icon, label: "Workspace", hint: "Domain, alamat, dan pembacanya dalam satu tempat", roles: ["super", "admin"] },
  { id: "people", icon: UsersIcon, label: "Orang", hint: "Siapa saja yang punya akun. Tidak ada pendaftaran, kamu yang membuatkan.", roles: ["super", "admin"] },
  { id: "rules", icon: ShieldIcon, label: "Aturan blokir", hint: "Pengirim yang tidak kamu inginkan", roles: ["super", "admin", "user"] },
  { id: "internet", icon: GlobeLockIcon, label: "Buka dari internet", hint: "Membaca email dari mana saja, lewat alamat HTTPS sendiri", roles: ["super"] },
  { id: "account", icon: UserRoundIcon, label: "Akun saya", hint: "Alamat, password, dan verifikasi dua langkah", roles: ["super", "admin", "user"] },
  { id: "activity", icon: HistoryIcon, label: "Aktivitas", hint: "Siapa mengubah apa", roles: ["super"] },
]

const CONNECT: Info = { id: "connect", icon: Building2Icon, label: "Hubungkan domain", hint: "Ikuti langkahnya sampai email pertama masuk", roles: ["super"] }

export const sectionsFor = (user: User) => SECTIONS.filter((s) => s.roles.includes(user.role))

/** `undefined` kalau bagian itu bukan untuk peran ini. */
export const sectionInfo = (user: User, id: Section) => [...SECTIONS, CONNECT].find((s) => s.id === id && s.roles.includes(user.role))
