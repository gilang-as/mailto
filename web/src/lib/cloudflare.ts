const PLACE = '"__MAILTO_TARGETS__"'

/** The Worker code with its target and secret already inside, so nothing has to be filled in at Cloudflare. */
export function fillWorker(code: string, hostname: string, secret: string): string {
  if (code.split(PLACE).length !== 2) throw new Error("the place for the target was not found in worker.js")
  const targets = JSON.stringify([{ url: `https://${hostname}/ingest`, secret }])
  return code.replace(PLACE, () => JSON.stringify(targets))
}

export const cleanHost = (host: string) => host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")
