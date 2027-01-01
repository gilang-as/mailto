const PLACE = '"__MAILTO_TARGETS__"'

/** Kode Worker yang sudah membawa tujuan dan secret-nya, jadi tidak ada yang perlu diisi di Cloudflare. */
export function fillWorker(code: string, hostname: string, secret: string): string {
  if (code.split(PLACE).length !== 2) throw new Error("tempat tujuan tidak ditemukan di worker.js")
  const targets = JSON.stringify([{ url: `https://${hostname}/ingest`, secret }])
  return code.replace(PLACE, () => JSON.stringify(targets))
}

export const cleanHost = (host: string) => host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")
