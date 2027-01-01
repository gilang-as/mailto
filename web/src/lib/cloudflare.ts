/** Isi TARGETS di Worker. */
export const targetsText = (hostname: string, secret: string) => JSON.stringify([{ url: `https://${hostname}/ingest`, secret }])

export const cleanHost = (host: string) => host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")
