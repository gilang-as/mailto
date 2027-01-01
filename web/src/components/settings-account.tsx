import { PencilIcon, SmileIcon } from "lucide-react"
import { useEffect, useState } from "react"

import { Field, FormError, PASSWORD } from "@/components/field"
import { FaceAvatar } from "@/components/face"
import { FaceEditor } from "@/components/face-editor"
import { Panel, StatusIcon } from "@/components/settings-parts"
import { TwoStep } from "@/components/two-step"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type User } from "@/lib/api"
import { ROLES } from "@/lib/people"
import { tr } from "@/lib/i18n"

const SELECT =
  "h-8 min-w-0 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"

function Addresses({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  const [addresses, setAddresses] = useState<string[] | null>(null)
  const [loadError, setLoadError] = useState<string | null>(null)
  const [local, setLocal] = useState("")
  const [domain, setDomain] = useState((user.role === "user" ? user.create_domains : user.manage_domains)[0] ?? "")
  useEffect(() => {
    api.addresses().then(setAddresses, (e: Error) => setLoadError(e.message))
  }, [])
  const form = useSubmit(async () => {
    await api.createAddress(`${local}@${domain}`)
    setLocal("")
    setAddresses(await api.addresses())
    await onChange()
  })
  const manager = user.role !== "user"
  const domains = manager ? user.manage_domains : user.create_domains
  const left = user.max_addresses - user.created_addresses
  const allowed = domains.length > 0 && (manager || user.max_addresses > 0)
  return (
    <>
      {allowed && (
        <form className="flex flex-col gap-2" onSubmit={form.submit}>
          <div className="flex items-center gap-1.5">
            <Input
              value={local}
              onChange={(e) => setLocal(e.target.value)}
              placeholder={tr("name")}
              aria-label={tr("Address name")}
              autoCapitalize="none"
              spellCheck={false}
              required
            />
            <span aria-hidden>@</span>
            <select className={`${SELECT} w-2/5 shrink-0`} aria-label="Domain" value={domain} onChange={(e) => setDomain(e.target.value)}>
              {domains.map((d) => (
                <option key={d}>{d}</option>
              ))}
            </select>
            <Button type="submit" disabled={form.busy || (!manager && left <= 0)}>
              {tr("Create")}
            </Button>
          </div>
          {!manager && (
            <p className="text-xs text-muted-foreground">
              {left > 0 ? tr("You can create {0} more address.|You can create {0} more addresses.", left) : tr("You have reached your address limit.")}
            </p>
          )}
        </form>
      )}
      <FormError>{form.error ?? loadError}</FormError>
      {addresses?.length === 0 && (
        <p className="text-sm text-muted-foreground">
          {tr("No addresses yet.")}
          {!allowed && tr(" Ask an admin to give you one.")}
        </p>
      )}
      <ul className="divide-y rounded-lg border text-sm empty:hidden">
        {addresses?.map((a) => (
          <li key={a} className="px-3 py-2 break-all">
            {a}
            {a === user.login && <span className="text-muted-foreground">{tr(" · primary email")}</span>}
          </li>
        ))}
      </ul>
    </>
  )
}

function Password({ user }: { user: User }) {
  const [current, setCurrent] = useState("")
  const [password, setPassword] = useState("")
  const [done, setDone] = useState(false)
  const [editing, setEditing] = useState(false)
  const form = useSubmit(async () => {
    setDone(false)
    await api.changePassword(current, password)
    setCurrent("")
    setPassword("")
    setDone(true)
    setEditing(false)
  })
  return (
    <Panel
      boxed
      title="Password"
      description={tr("After you change it, your other signed-in devices are signed out.")}
      action={
        !editing && (
          <Button
            variant="outline"
            onClick={() => {
              setDone(false)
              setEditing(true)
            }}
          >
            {tr("Change password")}
          </Button>
        )
      }
    >
      {done && (
        <p role="status" className="flex items-center gap-2 text-sm">
          <StatusIcon tone="ok" /> {tr("Your password has been changed.")}
        </p>
      )}
      {editing && (
        <form className="flex flex-col gap-4" onSubmit={form.submit}>
          <input type="text" name="username" autoComplete="username" value={user.login} readOnly hidden />
          <Field
            label={tr("Current password")}
            type="password"
            required
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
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
          <FormError>{form.error}</FormError>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" disabled={form.busy}>
              {tr("Save")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setEditing(false)}>
              {tr("Cancel")}
            </Button>
          </div>
        </form>
      )}
    </Panel>
  )
}

export function SettingsSecurity({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  return (
    <div className="flex flex-col gap-4">
      <Panel boxed title={tr("Two-step verification")} description={tr("Signing in needs a code from your phone as well as your password.")}>
        <TwoStep user={user} onChange={onChange} />
      </Panel>
      <Password user={user} />
    </div>
  )
}

export function SettingsProfile({ user, onChange }: { user: User; onChange: () => Promise<void> }) {
  const { owner, data, open, go } = useWorkspace()
  const member = data?.users.find((u) => u.id === user.id)
  const [editing, setEditing] = useState(false)
  return (
    <div className="flex flex-col gap-4">
      <section className="overflow-hidden rounded-xl border">
        <div className="h-20 bg-linear-to-r from-primary/25 via-accent to-primary/10" aria-hidden />
        <div className="flex flex-col gap-4 p-4 pt-0 sm:p-5 sm:pt-0">
          <div className="-mt-11 flex items-end justify-between gap-4">
            <FaceAvatar user={user} size={88} live className="rounded-3xl bg-background p-1 text-3xl" />
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="outline" onClick={() => setEditing(true)}>
                <SmileIcon /> {tr("Edit face")}
              </Button>
              {owner && member && (
                <Button variant="outline" onClick={() => open({ kind: "person", member })}>
                  <PencilIcon /> {tr("Edit")}
                </Button>
              )}
            </div>
          </div>
          <div className="min-w-0">
            <h2 className="text-xl font-semibold wrap-anywhere">{user.name}</h2>
            <p className="wrap-anywhere text-muted-foreground">{user.login}</p>
          </div>
          <dl className="grid gap-4 border-t pt-4 text-sm @md:grid-cols-2">
            <div>
              <dt className="text-muted-foreground">{tr("Role")}</dt>
              <dd className="font-medium">{ROLES[user.role].label}</dd>
              <dd className="text-xs text-muted-foreground">{user.role === "admin" ? user.manage_domains.join(", ") : ROLES[user.role].hint}</dd>
            </div>
            <div>
              <dt className="text-muted-foreground">{tr("Two-step verification")}</dt>
              <dd className="flex items-center gap-2 font-medium">
                <StatusIcon tone={user.totp ? "ok" : "off"} className="size-4" /> {user.totp ? tr("On") : tr("Off")}
              </dd>
              <dd>
                <button
                  type="button"
                  className="rounded text-xs text-primary underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50"
                  onClick={() => go("security")}
                >
                  {tr("Open Security")}
                </button>
              </dd>
            </div>
          </dl>
          {!owner && <p className="text-xs text-muted-foreground">{tr("Your name and primary email are managed by an admin.")}</p>}
        </div>
      </section>
      {editing && <FaceEditor user={user} onSaved={onChange} onClose={() => setEditing(false)} />}
      <Panel boxed title={tr("My addresses")} description={tr("Mail to these addresses arrives in your inbox.")}>
        <Addresses user={user} onChange={onChange} />
      </Panel>
    </div>
  )
}
