import type { DomainInfo, Overview, Source, Status, Summary, Tunnel, User } from "@/lib/api"
import { ago } from "@/lib/format"
import { tr } from "@/lib/i18n"

export type Section = "overview" | "workspace" | "connect" | "people" | "rules" | "activity" | "account" | "security" | "appearance" | "tunnels" | "groups" | "ai" | "tags" | "updates" | "about"

export type Tone = "ok" | "wait" | "bad" | "todo" | "off"
export type State = { tone: Tone; text: string }

export type Issue = {
  id: string
  /** error: mail is held up or could be. todo: not complete yet. */
  level: "error" | "todo"
  title: string
  text: string
  action: string
  section: Section
  /** For those who want to fix it on the server. */
  detail?: string | null
}

export const isUp = (t: Tunnel) => t.status?.state === "connected"
const isDown = (t: Tunnel) => t.enabled && (!t.readable || t.status?.state === "stopped")

/** Translates cloudflared messages into something people can act on. */
export function tunnelProblem(t: Tunnel): string | null {
  if (!t.readable) return tr("This tunnel's token can no longer be read. Paste it again.")
  if (t.status?.state !== "stopped") return null
  return /unauthorized|invalid tunnel secret|token/i.test(t.status.last_error ?? "")
    ? tr("Cloudflare refused the token. Copy it again from Cloudflare, then paste it here.")
    : tr("The tunnel stopped and is being retried. Check the server's internet connection.")
}

export function tunnelState(t: Tunnel): State {
  if (isUp(t)) return { tone: "ok", text: tr("Connected {0}", ago(t.status!.since)) }
  if (!t.enabled) return { tone: "off", text: tr("Stopped. New mail waits at Cloudflare.") }
  const problem = tunnelProblem(t)
  return problem ? { tone: "bad", text: problem } : { tone: "wait", text: tr("Connecting") }
}

export function sourceState(s: Source): State {
  if (s.renewing) return { tone: "wait", text: tr("Waiting for the new Worker code in Cloudflare. The old one still works.") }
  if (neverSeen(s)) return { tone: "todo", text: tr("Setup is not finished, so its mail does not arrive yet") }
  return { tone: "ok", text: tr("Connected, last active {0}", ago(s.last_seen!)) }
}

export function domainState(d: Pick<DomainInfo, "last_mail">): State {
  if (d.last_mail) return { tone: "ok", text: tr("Last email {0}", ago(d.last_mail)) }
  return { tone: "todo", text: tr("Has not received mail yet") }
}

/** The state of a domain and its route. A tunnel that is down matters more than the last email. */
export function domainHealth(d: Pick<DomainInfo, "source" | "last_mail">, status: Status | null): State {
  if (status?.storage === false) return { tone: "bad", text: tr("New mail is held, storage is not running") }
  const source = status?.sources?.find((s) => s.id === d.source)
  const tunnel = source && tunnelOf(source, status?.tunnels ?? [], status?.sources ?? [])
  if (tunnel && tunnel.enabled && tunnelState(tunnel).tone === "bad") return { tone: "bad", text: tr("New mail is held, tunnel {0} is down", tunnel.name) }
  if (tunnel && !tunnel.enabled) return { tone: "bad", text: tr("New mail is held, tunnel {0} is stopped", tunnel.name) }
  return domainState(d)
}

/**
 * The tunnel an account uses. Older versions did not always note it. A tunnel with a public address can serve every account;
 * without one, an account that already works uses the first tunnel, and a new one gets a tunnel nobody has claimed.
 */
export function tunnelOf(s: Source, tunnels: Tunnel[], sources: Source[]): Tunnel | undefined {
  const own = tunnels.find((t) => t.id === s.tunnel) ?? tunnels.find((t) => t.hostname)
  if (own) return own
  if (!neverSeen(s)) return tunnels[0]
  const first = sources.find((x) => x.tunnel === null)?.id === s.id
  return first ? tunnels.find((t) => !sources.some((x) => x.tunnel === t.id)) : undefined
}

const names = (items: { name: string }[]) => items.map((i) => i.name).join(", ")
export const neverSeen = (s: Source) => s.last_seen === null

/** Everything the super admin has to take care of, the most important first. */
export function findIssues(user: User, status: Status | null): Issue[] {
  if (user.role !== "super" || !status?.tunnels || !status.sources) return []
  const { tunnels, sources } = status
  const out: Issue[] = []
  if (!status.storage)
    out.push({
      id: "storage",
      level: "error",
      title: tr("Email storage is not running"),
      text: tr("New mail waits in Cloudflare until the storage is running again."),
      action: tr("Open workspace"),
      section: "workspace",
      detail: "docker compose up -d rustfs",
    })
  for (const t of tunnels.filter(isDown))
    out.push({
      id: `tunnel-${t.id}`,
      level: "error",
      title: tr("Tunnel {0} is disconnected", t.name),
      text: tunnelProblem(t) ?? "",
      action: tr("Fix"),
      section: "tunnels",
      detail: t.status?.last_error,
    })
  for (const t of tunnels.filter((t) => !t.enabled))
    out.push({
      id: `tunnel-${t.id}`,
      level: "todo",
      title: tr("Tunnel {0} is stopped", t.name),
      text: tr("Mail using this tunnel waits at Cloudflare until you start it again."),
      action: tr("Start##run"),
      section: "tunnels",
    })
  const renewing = sources.filter((s) => s.renewing)
  if (renewing.length > 0)
    out.push({
      id: "renewing",
      level: "todo",
      title: tr("New Worker code not installed yet: {0}", names(renewing)),
      text: tr("Paste the code in Cloudflare. Until then the old one keeps working."),
      action: tr("Open Cloudflare"),
      section: "tunnels",
    })
  // The first account that is not connected is already in the setup list.
  const waiting = sources.filter(neverSeen)
  if (waiting.length > 0 && waiting.length < sources.length)
    out.push({
      id: "sources",
      level: "todo",
      title: tr("{0} Cloudflare account is not connected yet|{0} Cloudflare accounts are not connected yet", waiting.length),
      text: tr("{0}. Mail for the domains in it does not arrive here yet.", names(waiting)),
      action: tr("Open Cloudflare"),
      section: "tunnels",
    })
  if (status.update)
    out.push({
      id: "update",
      level: "todo",
      title: tr("Mailto {0} is available", status.update),
      text: tr("Mail keeps arriving with the version you have now."),
      action: tr("See the update"),
      section: "updates",
    })
  if (!user.login.includes("@"))
    out.push({
      id: "login",
      level: "todo",
      title: tr("Your account has no primary email yet"),
      text: tr("You still sign in with the username \"{0}\". Change it to an email to match the others.", user.login),
      action: tr("Set primary email"),
      section: "people",
    })
  return out
}

/** All setup steps are finished. */
export const isReady = (status: Status, summary: Summary, people: Overview) =>
  summary.domains.length > 0 && !!status.tunnels?.length && people.addresses.length > 0 && summary.last_mail !== null && !!status.sources?.some((s) => !neverSeen(s))

/** One sentence about the state of mail, for Overview and the Status button. */
export function headline(status: Status, issues: Issue[], ready: boolean, last: string | null): { tone: Tone; title: string; text: string } {
  const tunnels = status.tunnels ?? []
  if (!ready) return { tone: "todo", title: tr("Mailto is not ready to receive mail yet"), text: tr("Finish the steps below. You only do this once.") }
  const lastMail = last ? tr("Last email arrived {0}.", ago(last)) : tr("No mail has arrived yet.")
  if (!status.storage || !tunnels.some(isUp)) {
    if (status.storage && tunnels.some((t) => t.status?.state === "starting"))
      return { tone: "wait", title: tr("Connecting to Cloudflare"), text: tr("This usually takes a few seconds.") }
    return {
      tone: "bad",
      title: tr("New mail is being held"),
      text: tr("Incoming mail waits in Cloudflare and is delivered once the problem is fixed."),
    }
  }
  if (issues.some((i) => i.level === "error"))
    return { tone: "todo", title: tr("Mail is arriving, but something needs fixing"), text: lastMail }
  return { tone: "ok", title: tr("Mail is flowing normally"), text: lastMail }
}
