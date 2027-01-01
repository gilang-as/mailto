import { useEffect, useState, type FormEvent, type ReactNode } from "react"

import { Field, FormError, PASSWORD } from "@/components/field"
import { ThemeMenu } from "@/components/theme-menu"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { api } from "@/lib/api"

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
    <main className="flex min-h-svh flex-col items-center justify-center gap-6 bg-sidebar p-4">
      <div className="absolute top-4 right-4">
        <ThemeMenu />
      </div>
      <div className="flex items-center gap-2.5">
        <svg className="size-9" aria-hidden>
          <use href="#logo" />
        </svg>
        <span className="text-xl font-semibold tracking-tight">Mailto</span>
      </div>
      <form
        onSubmit={props.onSubmit}
        className="flex w-full max-w-sm flex-col gap-4 rounded-xl border bg-background p-6 shadow-sm"
      >
        <div className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{props.title}</h1>
          {props.description && <p className="text-sm text-muted-foreground">{props.description}</p>}
        </div>
        {props.children}
        <FormError>{props.error}</FormError>
        <Button type="submit" disabled={props.busy}>
          {props.busy ? "Memproses..." : props.action}
        </Button>
      </form>
    </main>
  )
}

export function LoginPage({ onDone }: { onDone: () => Promise<void> }) {
  const [login, setLogin] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.login(login, password)
    await onDone()
  })
  return (
    <AuthPage
      title="Masuk"
      description="Belum punya akun? Minta ke admin."
      action="Masuk"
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
      title="Buat password sendiri"
      description="Password sementara dari admin harus diganti sebelum inbox bisa dibuka."
      action="Simpan dan lanjut"
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      <Field
        label="Password sementara"
        type="password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        autoComplete="current-password"
        required
        autoFocus
      />
      <Field
        label="Password baru"
        hint="Minimal 10 karakter."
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
      title="Buat super admin"
      description="Hanya sekali. Setelah ini halaman setup tertutup."
      action="Buat akun"
      {...form}
      onSubmit={form.submit}
    >
      <Field
        label="Kode setup"
        hint="Ada di file data/setup-code.txt dan di log server."
        value={code}
        onChange={(e) => setCode(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        required
        autoFocus
      />
      <Field label="Nama" value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} required />
      <Field
        label="Email"
        hint="Untuk masuk. Boleh email di luar Mailto, karena domainnya baru ditambahkan nanti."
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
        hint="Minimal 10 karakter."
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
      <AuthPage title="Link tidak berlaku" description={dead} action="Ke halaman masuk" {...form} onSubmit={form.submit}>
        {null}
      </AuthPage>
    )
  }
  if (!login) return null
  return (
    <AuthPage
      title="Buat password"
      description={
        <>
          Untuk akun <strong className="text-foreground">{login}</strong>. Pakai ini untuk masuk nanti.
        </>
      }
      action="Simpan dan masuk"
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      <Field
        label="Password baru"
        hint="Minimal 10 karakter."
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
        autoFocus
      />
    </AuthPage>
  )
}
