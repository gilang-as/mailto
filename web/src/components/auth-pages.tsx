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
          {props.busy ? tr("Working...") : props.action}
        </Button>
      </form>
    </Shell>
  )
}

/** Only shown when the inbox is opened from the internet by someone who must use two-step verification. */
export function TwoStepPage({ login, onDone }: { login: string; onDone: () => Promise<void> }) {
  return (
    <Shell title={tr("Turn on two-step verification")} description={tr("Required to open the inbox from the internet, so that a leaked password alone is not enough to sign in.")}>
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
      <AuthPage key="code" title={tr("Enter your code")} description={tr("Open the authenticator app on your phone.")} action={tr("Sign in")} {...form} onSubmit={form.submit}>
        <Field
          label={tr("6-digit code")}
          hint={tr("Lost your phone? Type one of your recovery codes, or ask an admin to turn off your verification.")}
          {...CODE}
          inputMode="text"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoFocus
        />
        <Button type="button" variant="ghost" className="order-last" onClick={() => setCode(null)}>
          {tr("Back")}
        </Button>
      </AuthPage>
    )
  return (
    <AuthPage
      title={tr("Sign in")}
      description={tr("No account yet? Ask your admin.")}
      action={tr("Sign in")}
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

/** Only shown after signing in with a temporary password. */
export function NewPasswordPage({ login, onDone }: { login: string; onDone: () => Promise<void> }) {
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const form = useSubmit(async () => {
    await api.changePassword(current, password)
    await onDone()
  })
  return (
    <AuthPage
      title={tr("Create your own password")}
      description={tr("The temporary password from your admin must be changed before you can open the inbox.")}
      action={tr("Save and continue")}
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      <Field
        label={tr("Temporary password")}
        type="password"
        value={current}
        onChange={(e) => setCurrent(e.target.value)}
        autoComplete="current-password"
        required
        autoFocus
      />
      <Field
        label={tr("New password")}
        hint={tr("At least 10 characters.")}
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
      title={tr("Create the super admin")}
      description={tr("Only once. After this, the setup page is closed.")}
      action={tr("Create account")}
      {...form}
      onSubmit={form.submit}
    >
      <Field
        label={tr("Setup code")}
        hint={tr("It is in the file data/setup-code.txt and in the server log.")}
        value={code}
        onChange={(e) => setCode(e.target.value)}
        autoComplete="off"
        spellCheck={false}
        required
        autoFocus
      />
      <Field label={tr("Name")} value={name} onChange={(e) => setName(e.target.value)} autoComplete="name" maxLength={100} required />
      <Field
        label="Email"
        hint={tr("Used to sign in. It can be an email outside Mailto, because your domain is added later.")}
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
        hint={tr("At least 10 characters.")}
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
      <AuthPage title={tr("This link does not work")} description={dead} action={tr("Go to sign in")} {...form} onSubmit={form.submit}>
        {null}
      </AuthPage>
    )
  }
  if (!login) return null
  return (
    <AuthPage
      title={tr("Create a password")}
      description={
        <>
          {tr("For the account ")}<strong className="text-foreground">{login}</strong>{tr(". You will sign in with this later.")}
        </>
      }
      action={tr("Save and sign in")}
      {...form}
      onSubmit={form.submit}
    >
      <input type="text" name="username" autoComplete="username" value={login} readOnly hidden />
      <Field
        label={tr("New password")}
        hint={tr("At least 10 characters.")}
        {...PASSWORD}
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        autoComplete="new-password"
        autoFocus
      />
    </AuthPage>
  )
}
