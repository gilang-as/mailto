import { useEffect, useState, type FormEvent, type ReactNode } from "react"

import { Credits } from "@/components/credits"
import { Field, FormError, PASSWORD } from "@/components/field"
import { LanguageMenu } from "@/components/language-menu"
import { ThemeMenu } from "@/components/theme-menu"
import { CODE, TwoStepSetup } from "@/components/two-step"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { api } from "@/lib/api"
import { tr } from "@/lib/i18n"

function Shell({ title, description, children }: { title: string; description?: ReactNode; children: ReactNode }) {
  return (
    <main className="@container flex min-h-svh flex-col items-center justify-center gap-6 bg-sidebar p-4">
      <div className="absolute top-4 right-4 flex gap-2">
        <LanguageMenu />
        <ThemeMenu />
      </div>
      <div className="flex items-center gap-2.5">
        <svg className="size-9" aria-hidden>
          <use href="#logo" />
        </svg>
        <span className="text-xl font-semibold tracking-tight">Mailto</span>
      </div>
      <div className="flex w-full max-w-sm flex-col gap-4 rounded-xl border bg-background p-6 shadow-sm">
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{title}</h1>
          {description && <p className="text-sm text-muted-foreground">{description}</p>}
        </div>
        {children}
      </div>
      <Credits />
    </main>
  )
}

function AuthPage(props: {
  title: string
  description?: ReactNode
  action: string
  error: string | null
  busy: boolean
  onSubmit: (e: FormEvent) => void
  children: ReactNode
}) {
  return (
    <Shell title={props.title} description={props.description}>
      <form onSubmit={props.onSubmit} className="flex flex-col gap-4">
        {props.children}
        <FormError>{props.error}</FormError>
        <Button type="submit" disabled={props.busy}>
          {props.busy ? tr("Memproses...") : props.action}
        </Button>
      </form>
    </Shell>
  )
}

/** Hanya muncul saat inbox dibuka dari internet oleh orang yang wajib memakai dua langkah. */
export function TwoStepPage({ login, onDone }: { login: string; onDone: () => Promise<void> }) {
  return (
    <Shell title={tr("Nyalakan verifikasi dua langkah")} description={tr("Wajib untuk membuka inbox dari internet, supaya password yang bocor saja tidak cukup untuk masuk.")}>
      <TwoStepSetup login={login} onDone={onDone} />
    </Shell>
  )
}

export function LoginPage({ onDone }: { onDone: () => Promise<void> }) {
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const [code, setCode] = useState<string | null>(null)
  const form = useSubmit(async () => {
    const reply = await api.login(login, password, code ?? undefined)
    if (reply?.code_needed) setCode("")
    else await onDone()
  })
  if (code !== null)
    return (
      <AuthPage key="kode" title={tr("Masukkan kode")} description={tr("Buka aplikasi autentikator di HP-mu.")} action={tr("Masuk")} {...form} onSubmit={form.submit}>
        <Field
          label={tr("Kode 6 angka")}
          hint={tr("HP hilang? Ketik salah satu kode cadanganmu, atau minta admin mematikan verifikasinya.")}
          {...CODE}
          inputMode="text"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        <Button type="button" variant="ghost" className="order-last" onClick={() => setCode(null)}>
          {tr("Kembali")}
        </Button>
      </AuthPage>
    )
  return (
    <AuthPage
      title={tr("Masuk")}
      description={tr("Belum punya akun? Minta ke admin.")}
      action={tr("Masuk")}
      {...form}
      onSubmit={form.submit}
    >
      <Field
        label="Email"
        value={login}
        onChange={(e) => setLogin(e.target.value)}
        autoComplete="username"
        inputMode="email"
        autoCapitalize="none"
        spellCheck={false}
        required
        autoFocus
      />
      <Field
        label="Password"
        type="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="current-password"
        required
      />
    </AuthPage>
  )
}

/** Hanya muncul setelah masuk dengan password sementara. */
export function NewPasswordPage({ login, onDone }: { login: string; onDone: () => Promise<void> }) {
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.changePassword(current, password)
    await onDone()
  })
  return (
    <AuthPage
      title={tr("Buat password sendiri")}
      description={tr("Password sementara dari admin harus diganti sebelum inbox bisa dibuka.")}
      action={tr("Simpan dan lanjut")}
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      <Field
        label={tr("Password sementara")}
        type="password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        autoComplete="current-password"
        required
        autoFocus
      />
      <Field
        label={tr("Password baru")}
        hint={tr("Minimal 10 karakter.")}
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
      />
    </AuthPage>
  )
}

export function SetupPage({ onDone }: { onDone: () => Promise<void> }) {
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [email, setEmail] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.setup({ code, name, email, password })
    await onDone()
  })
  return (
    <AuthPage
      title={tr("Buat super admin")}
      description={tr("Hanya sekali. Setelah ini halaman setup tertutup.")}
      action={tr("Buat akun")}
      {...form}
      onSubmit={form.submit}
    >
      <Field
        label={tr("Kode setup")}
        hint={tr("Ada di file data/setup-code.txt dan di log server.")}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        required
        autoFocus
      />
      <Field label={tr("Nama")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} required />
      <Field
        label="Email"
        hint={tr("Untuk masuk. Boleh email di luar Mailto, karena domainnya baru ditambahkan nanti.")}
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        autoComplete="username"
        autoCapitalize="none"
        spellCheck={false}
        required
      />
      <Field
        label="Password"
        hint={tr("Minimal 10 karakter.")}
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
      />
    </AuthPage>
  )
}

export function InvitePage({ token, onDone }: { token: string; onDone: () => void }) {
  const [login, setLogin] = useState<string | null>(null)
  const [dead, setDead] = useState<string | null>(null)
  const [password, setPassword] = useState("")
  useEffect(() => {
    api.linkInfo(token).then(
      (r) => setLogin(r.login),
      (e: Error) => setDead(e.message)
    )
  }, [token])
  const form = useSubmit(async () => {
    if (!dead) await api.acceptLink(token, password)
    onDone()
  })
  if (dead) {
    return (
      <AuthPage title={tr("Link tidak berlaku")} description={dead} action={tr("Ke halaman masuk")} {...form} onSubmit={form.submit}>
        {null}
      </AuthPage>
    )
  }
  if (!login) return null
  return (
    <AuthPage
      title={tr("Buat password")}
      description={
        <>
          {tr("Untuk akun ")}<strong className="text-foreground">{login}</strong>{tr(". Pakai ini untuk masuk nanti.")}
        </>
      }
      action={tr("Simpan dan masuk")}
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      <Field
        label={tr("Password baru")}
        hint={tr("Minimal 10 karakter.")}
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
        autoFocus
      />
    </AuthPage>
  )
}
