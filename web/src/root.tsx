import { useCallback, useEffect, useState } from "react"

import App from "@/App"
import { InvitePage, LoginPage, NewPasswordPage, SetupPage, TwoStepPage } from "@/components/auth-pages"
import { Button } from "@/components/ui/button"
import { api, SIGNED_OUT, type Session } from "@/lib/api"
import { hideSplash } from "@/lib/splash"
import { tr } from "@/lib/i18n"

// The token is in the part after "#", so it is never sent to the server in a URL or written to a log.
/** Links from old versions use "undangan". */
const readInvite = () => location.hash.match(/^#(?:invite|undangan)=([0-9a-f]{64})$/)?.[1] ?? null

export function Root() {
  const [session, setSession] = useState<Session | null>(null)
  const [invite, setInvite] = useState(readInvite)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const s = await api.session()
      setSession(s)
      setError(null)
      if (!s.user || s.user.must_change || s.must_totp) hideSplash() // otherwise it closes once the email list is ready
    } catch (e) {
      setError((e as Error).message)
      hideSplash()
    }
  }, [])

  useEffect(() => {
    void Promise.resolve().then(load)
    const signedOut = () => setSession({ setup: false, user: null, must_totp: false, version: null })
    const hash = () => setInvite(readInvite())
    addEventListener(SIGNED_OUT, signedOut)
    addEventListener("hashchange", hash)
    return () => {
      removeEventListener(SIGNED_OUT, signedOut)
      removeEventListener("hashchange", hash)
    }
  }, [load])

  const leaveInvite = () => {
    history.replaceState(null, "", location.pathname)
    setInvite(null)
    void load()
  }

  useEffect(() => {
    if (invite) hideSplash()
  }, [invite])

  if (error) {
    return (
      <main className="flex min-h-svh flex-col items-center justify-center gap-4 p-6 text-center">
        <p role="alert">
          {tr("Could not reach the server:")} {error}
        </p>
        <Button onClick={() => void load()}>{tr("Try again")}</Button>
      </main>
    )
  }
  if (!session) return null
  if (session.setup) return <SetupPage onDone={load} />
  if (invite) return <InvitePage key={invite} token={invite} onDone={leaveInvite} />
  if (!session.user) return <LoginPage onDone={load} />
  if (session.user.must_change) return <NewPasswordPage login={session.user.login} onDone={load} />
  if (session.must_totp) return <TwoStepPage login={session.user.login} onDone={load} />
  return <App key={session.user.id} user={session.user} version={session.version} onAccount={load} />
}
