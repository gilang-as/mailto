// The same file as the tutorial, so what people copy always matches this server version.
import code from "../../../worker/manual/worker.js?raw"
import { fillWorker } from "./cloudflare"

export const workerCode = (hostname: string, secret: string) => fillWorker(code, hostname, secret)
