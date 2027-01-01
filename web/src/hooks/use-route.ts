import { useMemo, useSyncExternalStore } from "react"

import type { Section } from "@/lib/health"

/** Bagian yang dibuka disimpan setelah "#", jadi tombol kembali di browser bekerja. */
const PATHS: Record<Section, string> = {
  overview: "ringkasan",
  workspace: "workspace",
  connect: "hubungkan",
  people: "orang",
  rules: "blokir",
  account: "akun",
  security: "keamanan",
  appearance: "tampilan",
  activity: "aktivitas",
  internet: "internet",
  tags: "tag",
}

export type Route = { section: Section; arg: string | null } | null

const subscribe = (change: () => void) => {
  addEventListener("hashchange", change)
  return () => removeEventListener("hashchange", change)
}

function parse(hash: string): Route {
  const [, path, arg] = hash.match(/^#\/([a-z]+)(?:\/(.*))?$/) ?? []
  const section = (Object.keys(PATHS) as Section[]).find((s) => PATHS[s] === path)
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
