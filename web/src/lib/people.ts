import type { Member, Overview, Role } from "@/lib/api"
import { tr } from "@/lib/i18n"

export const ROLES: Record<Role, { label: string; hint: string }> = {
  user: { label: tr("User"), hint: tr("Reads mail at their own addresses.") },
  admin: { label: tr("Domain admin"), hint: tr("Manages people and addresses, only in the chosen domains.") },
  super: { label: "Super admin", hint: tr("Manages everything, including domains and other people's roles.") },
}

/** "Budi Santoso" becomes budi.santoso, budi, bsantoso, budisantoso. */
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

/** A primary email must belong to one person only. */
export function isTaken(data: Overview, email: string, member?: Member) {
  const address = data.addresses.find((a) => a.address === email)
  return (
    data.users.some((u) => u.login === email && u.id !== member?.id) ||
    (address !== undefined && address.users.some((login) => login !== member?.login))
  )
}

/** The name of the person behind a login, if it may be known. */
export const nameOf = (data: Overview, login: string) => data.users.find((u) => u.login === login)?.name ?? login
