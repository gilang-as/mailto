// File yang sama dengan tutorial di docs/, jadi yang disalin selalu sesuai versi server ini.
import code from "../../../worker/manual/worker.js?raw"
import { fillWorker } from "./cloudflare"

export const workerCode = (hostname: string, secret: string) => fillWorker(code, hostname, secret)
