import { Trash2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { AddForm, Confirm, Panel, type Ask } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { api, type Overview, type Summary, type User } from "@/lib/api"
import { ago } from "@/lib/format"

export function SettingsAddresses(props: { self: User; data: Overview; onChanged: () => Promise<void>; onGuide: () => void; onPeople: () => void }) {
  const { self, data, onChanged } = props
  const owner = self.role === "super"
  const [ask, setAsk] = useState<Ask | null>(null)
  const [domains, setDomains] = useState<Summary["domains"] | null>(null)
  useEffect(() => {
    // Hanya keterangan tambahan, jadi kegagalannya tidak perlu ditampilkan.
    if (owner) api.admin.summary().then((s) => setDomains(s.domains), () => undefined)
  }, [owner, data])

  const lastMail = (name: string) => {
    const found = domains?.find((d) => d.name === name)
    if (!found) return null
    return found.last_mail ? (
      `Email terakhir ${ago(found.last_mail)}`
    ) : (
      <>
        Belum pernah menerima email.{" "}
        <button type="button" className="underline underline-offset-4" onClick={props.onGuide}>
          Cara menghubungkan
        </button>
      </>
    )
  }

  return (
    <>
      {owner && (
        <Panel title="Tambah domain" description="Domain yang kamu punya di Cloudflare, tanpa www.">
          <AddForm
            label="Domain baru"
            placeholder="domainku.com"
            onAdd={async (v) => {
              await api.admin.addDomain(v)
              await onChanged()
            }}
          />
        </Panel>
      )}
      {data.domains.length === 0 && <p className="text-sm text-muted-foreground">Belum ada domain.</p>}
      {data.domains.map((d) => {
        const addresses = data.addresses.filter((a) => a.domain === d)
        return (
          <section key={d} className="flex flex-col rounded-lg border" aria-label={d}>
            <div className="flex items-center gap-2 border-b p-3">
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold wrap-anywhere">{d}</h2>
                <p className="text-sm text-muted-foreground">
                  {addresses.length} alamat{owner && domains && <> · {lastMail(d)}</>}
                </p>
              </div>
              {owner && addresses.length === 0 && (
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={`Hapus domain ${d}`}
                  onClick={() =>
                    setAsk({
                      title: `Hapus domain ${d}?`,
                      text: "Email baru ke domain ini ditolak. Pengaturan di Cloudflare tidak ikut berubah.",
                      action: "Hapus",
                      run: async () => {
                        await api.admin.deleteDomain(d)
                        await onChanged()
                      },
                    })
                  }
                >
                  <Trash2Icon />
                </Button>
              )}
            </div>
            <ul className="divide-y">
              {addresses.map((a) => (
                <li key={a.address} className="flex items-center gap-2 px-3 py-2 text-sm">
                  <div className="min-w-0 flex-1">
                    <p className="font-medium wrap-anywhere">{a.address}</p>
                    <p className="wrap-anywhere text-muted-foreground">
                      {a.primary ? "Email utama" : a.users.length > 0 ? `Dibaca oleh ${a.users.join(", ")}` : "Email masuk, tapi belum ada yang bisa membacanya"}
                    </p>
                  </div>
                  {a.users.length === 0 && (
                    <Button variant="outline" size="sm" onClick={props.onPeople}>
                      Pilih orang
                    </Button>
                  )}
                  {!a.primary && (
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={`Hapus ${a.address}`}
                      onClick={() =>
                        setAsk({
                          title: `Hapus ${a.address}?`,
                          text: "Email baru ke alamat ini ditolak. Email lama tidak terlihat lagi sampai alamatnya kamu buat ulang.",
                          action: "Hapus",
                          run: async () => {
                            await api.admin.deleteAddress(a.address)
                            await onChanged()
                          },
                        })
                      }
                    >
                      <Trash2Icon />
                    </Button>
                  )}
                </li>
              ))}
            </ul>
            <div className="border-t p-3">
              <AddForm
                label={`Alamat baru di ${d}`}
                placeholder="nama"
                suffix={`@${d}`}
                onAdd={async (v) => {
                  await api.admin.addAddress(v.includes("@") ? v : `${v}@${d}`)
                  await onChanged()
                }}
              />
            </div>
          </section>
        )
      })}
      <Confirm key={ask?.title} ask={ask} onClose={() => setAsk(null)} />
    </>
  )
}
