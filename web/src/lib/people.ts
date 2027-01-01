import type { Member, Overview, Role } from "@/lib/api"
import { tr } from "@/lib/i18n"

export const ROLES: Record<Role, { label: string; hint: string }> = {
  user: { label: tr("Orang biasa"), hint: tr("Membaca email di alamat miliknya.") },
  admin: { label: tr("Admin domain"), hint: tr("Mengurus orang dan alamat, hanya di domain yang dipilih.") },
  super: { label: "Super admin", hint: tr("Mengatur semuanya, termasuk domain dan peran orang lain.") },
}

/** "Budi Santoso" menjadi budi.santoso, budi, bsantoso, budisantoso. */
export function suggestNames(name: string): string[] {
  const words = name
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean)
  if (words.length === 0) return []
  const [first, last] = [words[0], words[words.length - 1]]
  return [...new Set(words.length === 1 ? [first] : [`${first}.${last}`, first, `${first[0]}${last}`, `${first}${last}`])].map((n) => n.slice(0, 64))
}

/** Email utama harus milik satu orang saja. */
export function isTaken(data: Overview, email: string, member?: Member) {
  const address = data.addresses.find((a) => a.address === email)
  return (
    data.users.some((u) => u.login === email && u.id !== member?.id) ||
    (address !== undefined && address.users.some((login) => login !== member?.login))
  )
}

/** Nama orang untuk sebuah login, kalau boleh diketahui. */
export const nameOf = (data: Overview, login: string) => data.users.find((u) => u.login === login)?.name ?? login
