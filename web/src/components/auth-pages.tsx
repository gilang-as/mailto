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
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.login(username, password)
    await onDone()
  })
  return (
    <AuthPage
      title="Masuk"
      description="Belum punya akun? Minta undangan ke admin."
      action="Masuk"
      {...form}
      onSubmit={form.submit}
    >
      <Field
        label="Username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
        autoComplete="username"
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

export function SetupPage({ onDone }: { onDone: () => Promise<void> }) {
  const [code, setCode] = useState("")
  const [name, setName] = useState("")
  const [username, setUsername] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.setup({ code, name, username, password })
    await onDone()
  })
  return (
    <AuthPage
      title="Buat akun admin"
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
        label="Username"
        value={username}
        onChange={(e) => setUsername(e.target.value)}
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
  const [username, setUsername] = useState<string | null>(null)
  const [dead, setDead] = useState<string | null>(null)
  const [password, setPassword] = useState("")
  useEffect(() => {
    api.linkInfo(token).then(
      (r) => setUsername(r.username),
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
  if (!username) return null
  return (
    <AuthPage
      title="Buat password"
      description={
        <>
          Untuk akun <strong className="text-foreground">{username}</strong>. Pakai username ini untuk masuk nanti.
        </>
      }
      action="Simpan dan masuk"
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={username} readOnly hidden />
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
