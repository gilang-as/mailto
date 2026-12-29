export type Domain = { domain: string; total: number; unread: number }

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
}

export type Rule = {
  value: string
  action: "block" | "spam" | "allow"
  /** Aturan admin untuk semua user */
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
  attachments: { index: number; name: string; mime: string; size: number; dangerous: boolean }[]
}

export type User = {
  id: number
  username: string
  name: string
  admin: boolean
  create_domains: string[]
  max_addresses: number
  created_addresses: number
}

export type Session = { setup: boolean; user: User | null }
export type Member = User & { disabled: boolean; pending: boolean; addresses: string[] }
export type Overview = {
  users: Member[]
  domains: string[]
  addresses: { address: string; domain: string; users: string[] }[]
}
export type UserInput = Pick<
  Member,
  "username" | "name" | "admin" | "disabled" | "create_domains" | "max_addresses" | "addresses"
>

export type Status = {
  spam_unread: number
  /** Kolom berikut hanya dikirim ke admin. */
  storage?: boolean
  sources?: string[]
  tunnels?: {
    name: string
    state: "starting" | "connected" | "stopped"
    restarts: number
    last_error: string | null
  }[]
}

export type Filter = { domain: string | null; q: string; unread: boolean; spam: boolean }

export const PAGE = 50

/** Dipanggil saat sesi habis atau akun dinonaktifkan. */
export const SIGNED_OUT = "mailto:signed-out"

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    if (res.status === 401 && path !== "/api/login") dispatchEvent(new Event(SIGNED_OUT))
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? `Server menjawab HTTP ${res.status}`)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

const post = <T = void>(path: string, body: unknown = {}, method = "POST") =>
  request<T>(path, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })

export const api = {
  domains: () => request<Domain[]>("/api/domains"),
  status: () => request<Status>("/api/status"),
  message: (seq: number) =>
    request<{ message: Message; content: Content }>(`/api/messages/${seq}`),
  setRead: (seq: number, read: boolean) =>
    post(`/api/messages/${seq}/read`, { read }),
  setSpam: (seq: number, spam: boolean) => post(`/api/messages/${seq}/spam`, { spam }),
  block: (seq: number, scope: BlockScope) => post(`/api/messages/${seq}/block`, { scope }),
  rules: () => request<Rule[]>("/api/rules"),
  addBlock: (value: string) => post("/api/rules", { value }),
  removeRule: ({ value, global }: Rule) => post("/api/rules/remove", { value, global }),
  session: () => request<Session>("/api/session"),
  setup: (b: { code: string; username: string; name: string; password: string }) => post("/api/setup", b),
  login: (username: string, password: string) => post("/api/login", { username, password }),
  logout: () => post("/api/logout"),
  linkInfo: (token: string) => post<{ username: string }>("/api/link", { token }),
  acceptLink: (token: string, password: string) => post("/api/link/accept", { token, password }),
  changePassword: (current: string, password: string) => post("/api/password", { current, password }),
  addresses: () => request<string[]>("/api/addresses"),
  createAddress: (address: string) => post("/api/addresses", { address }),
  admin: {
    overview: () => request<Overview>("/api/admin"),
    createUser: (user: UserInput) => post<{ token: string }>("/api/admin/users", user),
    updateUser: (id: number, user: UserInput) => post(`/api/admin/users/${id}`, user, "PUT"),
    deleteUser: (id: number) => post(`/api/admin/users/${id}`, {}, "DELETE"),
    renewLink: (id: number) => post<{ token: string }>(`/api/admin/users/${id}/link`),
    addDomain: (name: string) => post("/api/admin/domains", { name }),
    deleteDomain: (name: string) => post(`/api/admin/domains/${encodeURIComponent(name)}`, {}, "DELETE"),
    addAddress: (address: string) => post("/api/admin/addresses", { address }),
    deleteAddress: (address: string) => post(`/api/admin/addresses/${encodeURIComponent(address)}`, {}, "DELETE"),
  },
  list: (f: Filter, before?: Message) => {
    const p = new URLSearchParams()
    if (f.domain !== null) p.set("domain", f.domain)
    if (f.q) p.set("q", f.q)
    if (f.unread) p.set("unread", "true")
    if (f.spam) p.set("spam", "true")
    if (before) {
      p.set("before_at", before.received_at)
      p.set("before_seq", String(before.seq))
    }
    return request<Message[]>(`/api/messages?${p}`)
  },
}
