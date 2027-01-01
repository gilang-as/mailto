import { KeyRoundIcon, Trash2Icon } from "lucide-react"
import { useState } from "react"

import { Field, FormError } from "@/components/field"
import { CopyField, Panel, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useLive } from "@/hooks/use-live"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api } from "@/lib/api"
import { ago } from "@/lib/format"
import { tr } from "@/lib/i18n"

/** Kunci untuk asisten AI lewat MCP. Milik akun sendiri, bahkan admin tidak melihatnya. */
export function SettingsAi() {
  const { user, open } = useWorkspace()
  const { value: keys, error, reload } = useLive(api.keys)
  const [name, setName] = useState("")
  const [password, setPassword] = useState("")
  const [made, setMade] = useState<string | null>(null)
  const form = useSubmit(async () => {
    const { key } = await api.addKey(name, password)
    setMade(key)
    setName("")
    setPassword("")
    await reload()
  })
  const url = `${location.origin}/mcp`
  return (
    <div className="flex flex-col gap-4">
      <Panel boxed title={tr("Yang bisa dilakukan AI")}>
        <ul className="flex flex-col gap-2 text-sm">
          <li className="flex gap-2">
            <StatusIcon tone="ok" /> {tr("Mencari dan membaca email yang bisa kamu baca, termasuk tagmu.")}
          </li>
          <li className="flex gap-2">
            <StatusIcon tone="off" /> {tr("Tidak bisa menghapus, menandai, mengubah pengaturan, atau membaca email orang lain.")}
          </li>
        </ul>
        <p className="text-sm text-muted-foreground">{tr("Isi email yang dibaca AI terkirim ke layanan AI yang kamu pakai. Siapa pun yang memegang kuncinya bisa membaca emailmu, jadi jangan dibagikan.")}</p>
      </Panel>

      {made && (
        <Panel boxed title={tr("Kunci barumu")} description={tr("Hanya ditampilkan sekali. Simpan sekarang.")}>
          <CopyField label={tr("Kunci")} value={made} />
          <CopyField label={tr("Alamat MCP")} value={url} />
          <CopyField label={tr("Perintah untuk Claude Code")} value={`claude mcp add --transport http mailto ${url} --header "Authorization: Bearer ${made}"`} />
          <p className="text-sm text-muted-foreground">
            {tr("Untuk aplikasi lain, pilih server MCP jenis HTTP, isi alamat di atas, lalu tambahkan header Authorization berisi Bearer dan kuncinya.")}
          </p>
          <Button variant="outline" className="w-fit" onClick={() => setMade(null)}>
            {tr("Sudah kusimpan")}
          </Button>
        </Panel>
      )}

      <Panel boxed title={tr("Buat kunci")} description={tr("Satu kunci untuk satu aplikasi, supaya bisa dicabut sendiri-sendiri.")}>
        <form className="flex flex-col gap-4" onSubmit={form.submit}>
          <input type="text" name="username" autoComplete="username" value={user.login} readOnly hidden />
          <Field label={tr("Nama aplikasi")} placeholder="Claude Code" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="off" required />
          <Field label={tr("Password sekarang")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          <FormError>{form.error}</FormError>
          <Button type="submit" className="w-fit" disabled={form.busy}>
            <KeyRoundIcon /> {tr("Buat kunci")}
          </Button>
        </form>
      </Panel>

      <FormError>{error}</FormError>
      {keys && keys.length > 0 && (
        <Panel title={tr("Kunci yang aktif")}>
          <ul className="divide-y rounded-xl border text-sm">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium wrap-anywhere">{k.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {tr("Dibuat {0}", ago(k.created_at))} · {k.last_used ? tr("terakhir dipakai {0}", ago(k.last_used)) : tr("belum pernah dipakai")}
                  </p>
                </div>
                <Button
                  variant="outline"
                  className="text-destructive"
                  onClick={() =>
                    open({
                      kind: "confirm",
                      ask: {
                        title: tr("Cabut kunci {0}?", k.name),
                        text: tr("Aplikasi yang memakainya langsung tidak bisa membaca emailmu lagi."),
                        action: tr("Cabut"),
                        run: async () => {
                          await api.deleteKey(k.id)
                          await reload()
                        },
                      },
                    })
                  }
                >
                  <Trash2Icon /> {tr("Cabut")}
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}
