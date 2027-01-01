import { useMemo, useSyncExternalStore } from "react"

import type { Section } from "@/lib/health"

/** Bagian yang dibuka disimpan setelah "#", jadi tombol kembali di browser bekerja. */
const PATHS: Record<Section, string> = {
  overview: "overview",
  workspace: "workspace",
  connect: "connect",
  people: "people",
  rules: "blocked",
  account: "account",
  security: "security",
  appearance: "appearance",
  activity: "activity",
  tunnels: "tunnels",
  groups: "groups",
  ai: "ai",
  tags: "tags",
  about: "about",
}

/** Alamat dari versi lama, supaya tautan yang sudah disimpan orang tetap bekerja. */
const OLD_PATHS: Record<string, Section> = {
  ringkasan: "overview",
  hubungkan: "connect",
  orang: "people",
  blokir: "rules",
  akun: "account",
  keamanan: "security",
  tampilan: "appearance",
  aktivitas: "activity",
  tag: "tags",
}

export type Route = { section: Section; arg: string | null } | null

const subscribe = (change: () => void) => {
  addEventListener("hashchange", change)
  return () => removeEventListener("hashchange", change)
}

function parse(hash: string): Route {
  const [, path, arg] = hash.match(/^#\/([a-z]+)(?:\/(.*))?$/) ?? []
  const section = (Object.keys(PATHS) as Section[]).find((s) => PATHS[s] === path) ?? (Object.hasOwn(OLD_PATHS, path ?? "") ? OLD_PATHS[path] : undefined)
  if (!section) return null
  try {
    return { section, arg: arg ? decodeURIComponent(arg) : null }
  } catch {
    return { section, arg: null }
  }
}

export function goTo(section: Section | null, arg?: string) {
  if (section) location.hash = `#/${PATHS[section]}${arg ? `/${encodeURIComponent(arg)}` : ""}`
  else if (location.hash) {
    history.pushState(null, "", location.pathname)
    dispatchEvent(new HashChangeEvent("hashchange"))
  }
}

export function useRoute() {
  const hash = useSyncExternalStore(subscribe, () => location.hash)
  return useMemo(() => parse(hash), [hash])
}
