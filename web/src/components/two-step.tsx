import { useState, type ReactNode } from "react"

import { CopyButton } from "@/components/copy-button"
import { Field, FormError } from "@/components/field"
import { CopyField, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { api, type TotpStart, type User } from "@/lib/api"
import { tr } from "@/lib/i18n"

export const CODE = { inputMode: "numeric", autoComplete: "one-time-code", autoCapitalize: "none", spellCheck: false, maxLength: 30, required: true } as const

function Actions({ busy, label, onCancel }: { busy: boolean; label: string; onCancel?: () => void }) {
  return (
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy}>
        {busy ? tr("Memproses...") : label}
      </Button>
      {onCancel && (
        <Button type="button" variant="outline" onClick={onCancel}>
          {tr("Batal")}
        </Button>
      )}
    </div>
  )
}

function RecoveryCodes({ codes, onDone }: { codes: string[]; onDone: () => Promise<void> }) {
  const form = useSubmit(onDone)
  return (
    <form className="flex flex-col gap-4 text-sm" onSubmit={form.submit}>
      <div>
        <h3 className="font-medium">{tr("Simpan kode cadangan ini")}</h3>
        <p className="text-muted-foreground">{tr("Untuk masuk kalau HP-mu hilang. Tiap kode sekali pakai, dan daftar ini tidak ditampilkan lagi.")}</p>
      </div>
      <ul className="grid gap-x-4 gap-y-1 rounded-lg bg-muted p-3 font-mono text-xs @sm:grid-cols-2">
        {codes.map((c) => (
          <li key={c}>{c}</li>
        ))}
      </ul>
      <FormError>{form.error}</FormError>
      <div className="flex flex-wrap gap-2">
        <CopyButton text={codes.join("\n")} label={tr("Salin semua")} />
        <Button type="submit" variant="outline" disabled={form.busy}>
          {tr("Sudah kusimpan")}
        </Button>
      </div>
    </form>
  )
}

/** Password, lalu QR dan kode pertama, lalu kode cadangan. */
export function TwoStepSetup({ login, onDone, onCancel }: { login: string; onDone: () => Promise<void>; onCancel?: () => void }) {
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const [start, setStart] = useState<TotpStart | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const form = useSubmit(async () => {
    if (!start) {
      setStart(await api.totp.start(password))
      setPassword("")
    } else setCodes((await api.totp.enable(code)).codes)
  })
  if (codes) return <RecoveryCodes codes={codes} onDone={onDone} />
  if (!start)
    return (
      <form className="flex flex-col gap-4" onSubmit={form.submit}>
        <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
        <Field
          label={tr("Passwordmu")}
          hint={tr("Untuk memastikan ini memang kamu.")}
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          autoComplete="current-password"
          required
          autoFocus
        />
        <FormError>{form.error}</FormError>
        <Actions busy={form.busy} label={tr("Lanjut")} onCancel={onCancel} />
      </form>
    )
  const { size, path } = start.qr
  return (
    <form className="flex flex-col gap-4 text-sm" onSubmit={form.submit}>
      <p>
        {tr("Pindai dengan aplikasi autentikator di HP, misalnya Google Authenticator, 2FAS, atau Aegis. Lalu ketik 6 angka yang muncul.")}
      </p>
      {/* Selalu hitam di atas putih, karena banyak pemindai tidak mengenali QR terbalik. */}
      <svg viewBox={`-4 -4 ${size + 8} ${size + 8}`} className="size-48 self-center rounded-lg border bg-white" role="img" aria-label={tr("Kode QR")} shapeRendering="crispEdges">
        <path d={path} fill="#000" />
      </svg>
      <details>
        <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{tr("Tidak bisa memindai?")}</summary>
        <div className="mt-2">
          <CopyField label={tr("Ketik kunci ini di aplikasinya")} value={start.secret} />
        </div>
      </details>
      <Field label={tr("Kode 6 angka")} {...CODE} value={code} onChange={(e) => setCode(e.target.value)} autoFocus />
      <FormError>{form.error}</FormError>
      <Actions busy={form.busy} label={tr("Nyalakan")} onCancel={onCancel} />
    </form>
  )
}

/** Mematikan atau membuat kode cadangan baru butuh password dan kode. */
function ConfirmBoth(props: { login: string; text: string; action: string; run: (password: string, code: string) => Promise<void>; onCancel: () => void }) {
  const [password, setPassword] = useState("")
  const [code, setCode] = useState("")
  const form = useSubmit(() => props.run(password, code))
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <p className="text-sm">{props.text}</p>
      <input type="text" name="username" autoComplete="username" value={props.login} readOnly hidden />
      <Field label={tr("Passwordmu")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required autoFocus />
      <Field label={tr("Kode")} hint={tr("6 angka dari HP, atau satu kode cadangan.")} {...CODE} inputMode="text" value={code} onChange={(e) => setCode(e.target.value)} />
      <FormError>{form.error}</FormError>
      <Actions busy={form.busy} label={props.action} onCancel={props.onCancel} />
    </form>
  )
}

export function TwoStep({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  const [view, setView] = useState<"on" | "off" | "codes" | null>(null)
  const [codes, setCodes] = useState<string[] | null>(null)
  const close = () => setView(null)
  const done = async () => {
    await onChange()
    setCodes(null)
    close()
  }
  const body = (): ReactNode => {
    if (codes) return <RecoveryCodes codes={codes} onDone={done} />
    if (view === "on") return <TwoStepSetup login={user.login} onDone={done} onCancel={close} />
    if (view === "off")
      return (
        <ConfirmBoth
          key="off"
          login={user.login}
          text={tr("Setelah dimatikan, password saja cukup untuk masuk.")}
          action={tr("Matikan")}
          run={async (p, c) => {
            await api.totp.disable(p, c)
            await done()
          }}
          onCancel={close}
        />
      )
    if (view === "codes")
      return (
        <ConfirmBoth
          key="codes"
          login={user.login}
          text={tr("Kode cadangan yang lama langsung tidak berlaku.")}
          action={tr("Buat kode baru")}
          run={async (p, c) => setCodes((await api.totp.codes(p, c)).codes)}
          onCancel={close}
        />
      )
    return user.totp ? (
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={() => setView("codes")}>
          {tr("Kode cadangan baru")}
        </Button>
        <Button variant="outline" onClick={() => setView("off")}>
          {tr("Matikan")}
        </Button>
      </div>
    ) : (
      <Button className="w-fit" onClick={() => setView("on")}>
        {tr("Nyalakan")}
      </Button>
    )
  }
  return (
    <>
      <p className="flex items-center gap-2 text-sm font-medium">
        <StatusIcon tone={user.totp ? "ok" : "off"} /> {user.totp ? tr("Menyala") : tr("Belum menyala")}
      </p>
      {body()}
    </>
  )
}
