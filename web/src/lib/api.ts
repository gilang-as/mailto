import { feel, type Face } from "@/lib/face"
import { fromServer, tr } from "@/lib/i18n"
import type { TagColor } from "@/lib/tags"

export type Domain = {
  domain: string
  total: number
  unread: number
  addresses: { address: string; unread: number }[]
}

export type Message = {
  seq: number
  source: string
  mail_from: string
  rcpt_to: string
  domain: string
  from_name: string
  from_addr: string
  subject: string
  snippet: string
  size: number
  received_at: string
  attachments: number
  is_read: boolean
  folder: "inbox" | "spam"
  spam_score: number
  spam_reasons: string
  verified: "pass" | "fail" | "unknown"
  /** IDs of the person's own tags */
  tags: number[]
}

export type TagFilter = { id: number; sender: string; recipient: string; words: string }
export type Tag = { id: number; name: string; color: TagColor; parent: number | null; unread: number; filters: TagFilter[] }

export type Rule = {
  value: string
  action: "block" | "spam" | "allow"
  /** A super admin rule for everyone */
  global: boolean
}
export type BlockScope = "sender" | "domain" | "recipient"

export type Content = {
  from: string[]
  to: string[]
  cc: string[]
  date: string | null
  html: string | null
  text: string
  attachments: Attachment[]
  /** From the top, which is the one that was added last. */
  headers: [name: string, value: string][]
}
/** inline: an image that is already shown inside the email body. */
export type Attachment = { index: number; name: string; mime: string; size: number; dangerous: boolean; inline: boolean }

/** super: everything. admin: users and addresses in the domains they manage. */
export type Role = "super" | "admin" | "user"

export type User = {
  id: number
  /** Primary email. Old accounts may still have a username. */
  login: string
  name: string
  role: Role
  manage_domains: string[]
  create_domains: string[]
  max_addresses: number
  created_addresses: number
  /** Signed in with a temporary password and has to replace it first. */
  must_change: boolean
  /** Two-step verification is on. */
  totp: boolean
  /** `null`: the default face, made from the primary email. */
  face: Face | null
}

/** `must_totp`: opened from the internet and has to turn on two-step verification first. */
export type Session = { setup: boolean; user: User | null; must_totp: boolean; version: string | null }
/** `qr`: the black squares as an SVG path. */
export type TotpStart = { secret: string; uri: string; qr: { size: number; path: string } }
export type Member = User & { disabled: boolean; pending: boolean; addresses: string[] }
export type Overview = {
  users: Member[]
  domains: string[]
  addresses: { address: string; domain: string; users: string[]; primary: boolean; name: string }[]
}
export type UserInput = Pick<
  Member,
  "login" | "name" | "role" | "disabled" | "manage_domains" | "create_domains" | "max_addresses" | "addresses"
>
/** How someone signs in the first time. The server returns the secret only once. */
export type AccessMode = "link" | "password"
export type Access = { token: string } | { password: string }
export type Activity = { id: number; at: number; actor: string; action: string; target: string; detail: string }

export type Tunnel = {
  id: number
  name: string
  /** The address the Worker contacts. Empty if it was not filled in yet. */
  hostname: string
  /** `false` if the token has to be pasted again. */
  readable: boolean
  /** `false` if it was stopped on purpose. */
  enabled: boolean
  status: {
    state: "starting" | "connected" | "stopped"
    /** Seconds since 1970 */
    since: number
    restarts: number
    last_error: string | null
    /** Cloudflare data centres, one per connection. */
    locations: string[]
  } | null
}

/** A Cloudflare account that sends mail to this server. */
export type Source = {
  id: string
  name: string
  last_seen: number | null
  /** A new secret exists, but it is not in use yet. */
  renewing: boolean
  /** The tunnel in use. Empty means the first tunnel. */
  tunnel: number | null
}

export type Status = {
  spam_unread: number
  /** The fields below are only sent to super admins. */
  storage?: boolean
  tunnels?: Tunnel[]
  sources?: Source[]
  /** A newer version, if there is one. */
  update?: string | null
}

/** `source`: the Cloudflare account this domain is in. */
export type DomainInfo = { name: string; source: string | null; mails: number; last_mail: string | null }

/** Figures for Overview, only for super admins. */
export type Summary = {
  mails: number
  bytes: number
  last_mail: string | null
  days: { day: string; mails: number; spam: number }[]
  domains: DomainInfo[]
  users: number
  waiting: number
  server: { version: string; started: number; database: "sqlite" | "postgres"; database_bytes: number }
}

/** `install`: how Mailto was installed. `state`: of the update started from the inbox; `stuck` if nothing picked it up. */
export type Update = {
  version: string
  latest: string | null
  available: boolean
  /** `false` if GitHub could not be reached. */
  checked: boolean
  checked_at: number
  notes: string | null
  install: "docker" | "systemd" | ""
  state: "requested" | "stuck" | "running" | "done" | "failed" | null
  state_at: number | null
}

type DayStats = { day: string; mails: number; spam: number; rejected: number; bytes: number }
/** One card on the Workspace page: the last 14 days. */
export type DomainCard = DomainInfo & { bytes: number; days: DayStats[] }
type Total = { mails: number; spam: number; bytes: number; files: number; rejected: number; delay: number | null; slowest: number | null; late: number }
export type DomainStats = {
  days: DayStats[]
  hours: number[]
  total: Total
  previous: Total
  addresses: { address: string; mails: number; spam: number; last_mail: string | null; stored: number; bytes: number }[]
  verified: { name: string; count: number }[]
  reasons: { name: string; count: number }[]
  last_mail: string | null
  /** `all_bytes` is only sent to super admins. */
  storage: { mails: number; bytes: number; spam_bytes: number; file_bytes: number; largest: number; all_bytes: number | null }
}
export type ApiKey = { id: number; name: string; created_at: number; last_used: number | null }

/** `domain` can also hold one full address. */
export type Filter = { domain: string | null; q: string; unread: boolean; spam: boolean; tag: number | null }

export const PAGE = 50

/** Called when the session ends or the account is disabled. */
export const SIGNED_OUT = "mailto:signed-out"

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    if (res.status === 401 && path !== "/api/login") dispatchEvent(new Event(SIGNED_OUT))
    const body = await res.json().catch(() => null)
    if (init?.method) feel("error")
    throw new Error(body?.error ? fromServer(body.error) : tr("The server answered HTTP {0}", res.status))
  }
  if (init?.method && !path.endsWith("/read")) feel("saved")
  return res.status === 204 ? (undefined as T) : res.json()
}

const post = <T = void>(path: string, body: unknown = {}, method = "POST") =>
  request<T>(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

/** Difference from UTC in minutes */
const offset = () => -new Date().getTimezoneOffset()

export const api = {
  domains: () => request<Domain[]>("/api/domains"),
  status: () => request<Status>("/api/status"),
  message: (seq: number) =>
    request<{ message: Message; content: Content }>(`/api/messages/${seq}`),
  setRead: (seq: number, read: boolean) =>
    post(`/api/messages/${seq}/read`, { read }),
  setSpam: (seq: number, spam: boolean) => post(`/api/messages/${seq}/spam`, { spam }),
  block: (seq: number, scope: BlockScope) => post(`/api/messages/${seq}/block`, { scope }),
  setTag: (seq: number, tag: number, on: boolean) => post(`/api/messages/${seq}/tags`, { tag, on }),
  tags: () => request<Tag[]>("/api/tags"),
  saveTag: (id: number | null, name: string, color: TagColor, parent: number | null) => post<unknown>(id === null ? "/api/tags" : `/api/tags/${id}`, { name, color, parent }, id === null ? "POST" : "PUT"),
  deleteTag: (id: number) => post(`/api/tags/${id}`, {}, "DELETE"),
  saveTagFilter: (id: number | null, tag: number, f: Omit<TagFilter, "id"> & { existing: boolean }) =>
    id === null ? post<{ tagged: number }>(`/api/tags/${tag}/filters`, f) : post<{ tagged: number }>(`/api/tag-filters/${id}`, { ...f, tag }, "PUT"),
  deleteTagFilter: (id: number) => post(`/api/tag-filters/${id}`, {}, "DELETE"),
  rules: () => request<Rule[]>("/api/rules"),
  addBlock: (value: string) => post("/api/rules", { value }),
  removeRule: ({ value, global }: Rule) => post("/api/rules/remove", { value, global }),
  session: () => request<Session>("/api/session"),
  setup: (b: { code: string; email: string; name: string; password: string }) => post("/api/setup", b),
  /** The answer contains `code_needed` if the password is correct but a code is still required. */
  login: (login: string, password: string, code?: string) => post<{ code_needed: true } | undefined>("/api/login", { login, password, code }),
  logout: () => post("/api/logout"),
  linkInfo: (token: string) => post<{ login: string }>("/api/link", { token }),
  acceptLink: (token: string, password: string) => post("/api/link/accept", { token, password }),
  changePassword: (current: string, password: string) => post("/api/password", { current, password }),
  setFace: (face: Face | null) => post("/api/face", face, "PUT"),
  addresses: () => request<string[]>("/api/addresses"),
  createAddress: (address: string) => post("/api/addresses", { address }),
  keys: () => request<ApiKey[]>("/api/keys"),
  addKey: (name: string, password: string) => post<{ key: string }>("/api/keys", { name, password }),
  deleteKey: (id: number) => post(`/api/keys/${id}`, {}, "DELETE"),
  totp: {
    start: (password: string) => post<TotpStart>("/api/totp/start", { password }),
    enable: (code: string) => post<{ codes: string[] }>("/api/totp/enable", { code }),
    codes: (password: string, code: string) => post<{ codes: string[] }>("/api/totp/codes", { password, code }),
    disable: (password: string, code: string) => post("/api/totp/disable", { password, code }),
  },
  admin: {
    resetTotp: (id: number) => post(`/api/admin/users/${id}/totp`, {}, "DELETE"),
    workspaces: () => request<DomainCard[]>(`/api/admin/workspaces?offset=${offset()}`),
    workspace: (domain: string, days: number) => request<DomainStats>(`/api/admin/workspaces/${encodeURIComponent(domain)}?days=${days}&offset=${offset()}`),
    overview: () => request<Overview>("/api/admin"),
    createUser: (user: UserInput, access: AccessMode) => post<Access>("/api/admin/users", { user, access }),
    updateUser: (id: number, user: UserInput) => post(`/api/admin/users/${id}`, user, "PUT"),
    deleteUser: (id: number) => post(`/api/admin/users/${id}`, {}, "DELETE"),
    renewAccess: (id: number, access: AccessMode) => post<Access>(`/api/admin/users/${id}/access`, { access }),
    activity: (before?: number) => request<Activity[]>(`/api/admin/activity${before ? `?before=${before}` : ""}`),
    summary: () => request<Summary>(`/api/admin/overview?offset=${offset()}`),
    saveTunnel: (id: number | null, b: { name: string; hostname: string; token: string }) =>
      id === null ? post<{ id: number }>("/api/admin/tunnels", b) : post<{ id: number }>(`/api/admin/tunnels/${id}`, b, "PUT"),
    deleteTunnel: (id: number) => post(`/api/admin/tunnels/${id}`, {}, "DELETE"),
    testTunnel: (id: number) => post<{ ok: boolean; problem: string | null }>(`/api/admin/tunnels/${id}/test`),
    restartTunnel: (id: number) => post(`/api/admin/tunnels/${id}/restart`),
    stopTunnel: (id: number) => post(`/api/admin/tunnels/${id}/stop`),
    tunnelLog: (id: number) => request<{ lines: string[] }>(`/api/admin/tunnels/${id}/log`),
    addSource: (b: { name: string; tunnel: number | null; domains: string[] }) => post<{ id: string; secret: string }>("/api/admin/sources", b),
    updateSource: (id: string, b: { name: string; tunnel: number | null }) => post(`/api/admin/sources/${encodeURIComponent(id)}`, b, "PUT"),
    renewSource: (id: string) => post<{ id: string; secret: string }>(`/api/admin/sources/${encodeURIComponent(id)}/secret`),
    deleteSource: (id: string) => post(`/api/admin/sources/${encodeURIComponent(id)}`, {}, "DELETE"),
    update: (check = false) => request<Update>(`/api/admin/update${check ? "?check=true" : ""}`),
    startUpdate: () => post("/api/admin/update"),
    addDomain: (name: string, source: string | null) => post("/api/admin/domains", { name, source }),
    moveDomain: (name: string, source: string | null) => post(`/api/admin/domains/${encodeURIComponent(name)}`, { source }, "PUT"),
    deleteDomain: (name: string) => post(`/api/admin/domains/${encodeURIComponent(name)}`, {}, "DELETE"),
    addAddress: (address: string, name: string, users: number[]) => post("/api/admin/addresses", { address, name, users }),
    editAddress: (old: string, b: { address: string; name: string; users: number[] }) => post(`/api/admin/addresses/${encodeURIComponent(old)}`, b, "PUT"),
    deleteAddress: (address: string) => post(`/api/admin/addresses/${encodeURIComponent(address)}`, {}, "DELETE"),
  },
  list: (f: Filter, before?: Message) => {
    const p = new URLSearchParams()
    if (f.domain !== null) p.set("domain", f.domain)
    if (f.q) p.set("q", f.q)
    if (f.unread) p.set("unread", "true")
    if (f.spam) p.set("spam", "true")
    if (f.tag !== null) p.set("tag", String(f.tag))
    if (before) {
      p.set("before_at", before.received_at)
      p.set("before_seq", String(before.seq))
    }
    return request<Message[]>(`/api/messages?${p}`)
  },
}
