import { useEffect, useState } from "react"

import { FormError } from "@/components/field"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { api, type Activity } from "@/lib/api"

const PAGE = 50

const ACTIONS: Record<string, string> = {
  setup: "Membuat super admin pertama",
  "user.add": "Membuat user",
  "user.edit": "Mengubah user",
  "user.delete": "Menghapus user",
  "user.reset": "Memberi akses masuk baru ke",
  "address.add": "Menambah alamat",
  "address.edit": "Mengatur pembaca",
  "address.delete": "Menghapus alamat",
  "domain.add": "Menambah domain",
  "domain.move": "Memindah akun untuk domain",
  "domain.delete": "Menghapus domain",
  "tunnel.add": "Menambah jalur masuk",
  "tunnel.edit": "Mengubah jalur masuk",
  "tunnel.delete": "Menghapus jalur masuk",
  "source.add": "Menambah akun Cloudflare",
  "source.edit": "Mengubah akun Cloudflare",
  "source.renew": "Membuat secret baru untuk",
  "source.delete": "Menghapus akun Cloudflare",
  "totp.on": "Menyalakan verifikasi dua langkah",
  "totp.off": "Mematikan verifikasi dua langkah",
  "totp.codes": "Membuat kode cadangan baru",
  "totp.reset": "Mematikan verifikasi dua langkah milik",
  "inbox.open": "Membuka inbox dari internet di",
  "inbox.close": "Menutup inbox dari internet",
  "rule.add": "Memblokir untuk semua",
  "rule.delete": "Membuka blokir",
}

const time = new Intl.DateTimeFormat("id-ID", { dateStyle: "medium", timeStyle: "short" })

export function ActivityLog() {
  const [items, setItems] = useState<Activity[] | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [more, setMore] = useState(false)
  useEffect(() => {
    api.admin.activity().then(
      (page) => {
        setItems(page)
        setMore(page.length === PAGE)
      },
      (e: Error) => setError(e.message)
    )
  }, [])
  const older = useSubmit(async () => {
    const page = await api.admin.activity(items?.at(-1)?.id)
    setItems([...(items ?? []), ...page])
    setMore(page.length === PAGE)
  })
  return (
    <section className="flex flex-col gap-3">
      <FormError>{error ?? older.error}</FormError>
      {items && (
        <ul className="divide-y rounded-xl border text-sm">
          {items.map((a) => (
            <li key={a.id} className="flex flex-col gap-0.5 px-4 py-3">
              <p className="wrap-anywhere">
                {ACTIONS[a.action] ?? a.action} <strong className="font-medium">{a.target.replace(/^from:/, "")}</strong>
              </p>
              {a.detail && <p className="wrap-anywhere text-muted-foreground">{a.detail}</p>}
              <p className="text-xs wrap-anywhere text-muted-foreground">
                {a.actor} · <time dateTime={new Date(a.at * 1000).toISOString()}>{time.format(a.at * 1000)}</time>
              </p>
            </li>
          ))}
          {items.length === 0 && <li className="px-4 py-3 text-muted-foreground">Belum ada aktivitas.</li>}
        </ul>
      )}
      {more && (
        <Button variant="outline" className="self-center" disabled={older.busy} onClick={() => void older.submit()}>
          Lebih lama
        </Button>
      )}
    </section>
  )
}
