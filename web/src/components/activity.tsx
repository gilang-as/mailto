import { useEffect, useState } from "react"

import { FormError } from "@/components/field"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { api, type Activity } from "@/lib/api"
import { LOCALE, fromServer, tr } from "@/lib/i18n"

const PAGE = 50

const ACTIONS: Record<string, string> = {
  setup: tr("Membuat super admin pertama"),
  "user.add": tr("Membuat user"),
  "user.edit": tr("Mengubah user"),
  "user.delete": tr("Menghapus user"),
  "user.reset": tr("Memberi akses masuk baru ke"),
  "address.add": tr("Menambah alamat"),
  "address.edit": tr("Mengatur pembaca"),
  "address.rename": tr("Mengganti alamat"),
  "address.delete": tr("Menghapus alamat"),
  "domain.add": tr("Menambah domain"),
  "domain.move": tr("Memindah akun untuk domain"),
  "domain.delete": tr("Menghapus domain"),
  "tunnel.add": tr("Menambah jalur masuk"),
  "tunnel.edit": tr("Mengubah jalur masuk"),
  "tunnel.start": tr("Menjalankan jalur masuk"),
  "tunnel.restart": tr("Menyambungkan ulang jalur masuk"),
  "tunnel.stop": tr("Menghentikan jalur masuk"),
  "key.add": tr("Membuat kunci AI"),
  "key.delete": tr("Mencabut kunci AI"),
  "tunnel.delete": tr("Menghapus jalur masuk"),
  "source.add": tr("Menambah akun Cloudflare"),
  "source.edit": tr("Mengubah akun Cloudflare"),
  "source.renew": tr("Membuat secret baru untuk"),
  "source.delete": tr("Menghapus akun Cloudflare"),
  "totp.on": tr("Menyalakan verifikasi dua langkah"),
  "totp.off": tr("Mematikan verifikasi dua langkah"),
  "totp.codes": tr("Membuat kode cadangan baru"),
  "totp.reset": tr("Mematikan verifikasi dua langkah milik"),
  "inbox.open": tr("Membuka inbox dari internet di"),
  "inbox.close": tr("Menutup inbox dari internet"),
  "rule.add": tr("Memblokir untuk semua"),
  "rule.delete": tr("Membuka blokir"),
}

const time = new Intl.DateTimeFormat(LOCALE, { dateStyle: "medium", timeStyle: "short" })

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
              {a.detail && <p className="wrap-anywhere text-muted-foreground">{fromServer(a.detail)}</p>}
              <p className="text-xs wrap-anywhere text-muted-foreground">
                {a.actor} · <time dateTime={new Date(a.at * 1000).toISOString()}>{time.format(a.at * 1000)}</time>
              </p>
            </li>
          ))}
          {items.length === 0 && <li className="px-4 py-3 text-muted-foreground">{tr("Belum ada aktivitas.")}</li>}
        </ul>
      )}
      {more && (
        <Button variant="outline" className="self-center" disabled={older.busy} onClick={() => void older.submit()}>
          {tr("Lebih lama")}
        </Button>
      )}
    </section>
  )
}
