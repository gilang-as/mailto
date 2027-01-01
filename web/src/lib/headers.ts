// Membaca header email untuk mencari tahu kenapa sebuah email telat, ditolak, atau dianggap spam.
export type Header = [name: string, value: string]

const all = (headers: Header[], name: string) => headers.filter(([n]) => n.toLowerCase() === name).map(([, v]) => v)
export const header = (headers: Header[], name: string) => all(headers, name.toLowerCase())[0] ?? ""

export type Check = { method: "SPF" | "DKIM" | "DMARC"; result: string; detail: string }

/** Hanya hasil dari Cloudflare yang dipercaya: header lain dengan nama sama bisa ditulis pengirimnya sendiri. */
export function authentication(headers: Header[]): Check[] {
  const parts = header(headers, "authentication-results").replace(/\([^()]*\)/g, "").split(";").map((p) => p.trim())
  if (parts[0]?.toLowerCase() !== "mx.cloudflare.net") return []
  return parts.slice(1).flatMap((p) => {
    const m = p.match(/^(spf|dkim|dmarc)=(\w+)\s*(.*)$/i)
    return m ? [{ method: m[1].toUpperCase() as Check["method"], result: m[2].toLowerCase(), detail: m[3].trim() }] : []
  })
}

export type Hop = { from: string; by: string; with: string; at: Date | null; /** Detik sejak server sebelumnya. */ delay: number | null }

/** Server yang dilewati, dari pengirim sampai Cloudflare. */
export function route(headers: Header[]): Hop[] {
  let before: Date | null = null
  return all(headers, "received").reverse().map((v) => {
    const semi = v.lastIndexOf(";")
    const info = (semi < 0 ? v : v.slice(0, semi)).replace(/\s+/g, " ")
    const date = new Date(semi < 0 ? "" : v.slice(semi + 1).replace(/\([^()]*\)/g, "").trim())
    const at = Number.isNaN(date.getTime()) ? null : date
    const word = (name: string) => info.match(new RegExp(`(?:^|\\s)${name}\\s+([^\\s;]+)`, "i"))?.[1] ?? ""
    const delay = at && before ? (at.getTime() - before.getTime()) / 1000 : null
    if (at) before = at
    return { from: word("from"), by: word("by"), with: word("with"), at, delay }
  })
}
