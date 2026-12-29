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

export type Rule = { value: string; action: "block" | "spam" | "allow" }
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

export type Status = {
  storage: boolean
  spam_unread: number
  sources: string[]
  tunnels: {
    name: string
    state: "starting" | "connected" | "stopped"
    restarts: number
    last_error: string | null
  }[]
}

export type Filter = { domain: string | null; q: string; unread: boolean; spam: boolean }

export const PAGE = 50

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(path, init)
  if (!res.ok) {
    const body = await res.json().catch(() => null)
    throw new Error(body?.error ?? `Server menjawab HTTP ${res.status}`)
  }
  return res.status === 204 ? (undefined as T) : res.json()
}

const post = (path: string, body: unknown) =>
  request<void>(path, {
    method: "POST",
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
  removeRule: (value: string) => post("/api/rules/remove", { value }),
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
