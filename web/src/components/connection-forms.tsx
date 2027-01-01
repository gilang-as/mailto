import { useState } from "react"

import { CopyButton } from "@/components/copy-button"
import { Field, FormError } from "@/components/field"
import { SELECT, StatusIcon, Technical, type Ask } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Source, type Tunnel } from "@/lib/api"
import { cleanHost } from "@/lib/cloudflare"
import { workerCode } from "@/lib/worker-code"
import { tunnelOf, tunnelState } from "@/lib/health"
import { fromServer, tr } from "@/lib/i18n"

export function TunnelForm({ tunnel, count, onSaved }: { tunnel: Tunnel | null; count: number; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(tunnel?.name ?? (count === 0 ? "main" : tr("backup-{0}", count)))
  const [hostname, setHostname] = useState(tunnel?.hostname ?? "")
  const [token, setToken] = useState("")
  const form = useSubmit(async () => {
    await api.admin.saveTunnel(tunnel?.id ?? null, { name, hostname, token })
    setToken("")
    await onSaved()
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <Field
        label={tr("Token from Cloudflare")}
        hint={
          tunnel
            ? tr("Leave empty to keep the current one.")
            : tr("On the tunnel page in Cloudflare, copy the install command. Paste all of it here, and Mailto takes out the token itself.")
        }
        type="password"
        placeholder="sudo cloudflared service install eyJ..."
        value={token}
        onChange={(e) => setToken(e.target.value)}
        autoComplete="off"
        required={!tunnel}
      />
      {/* A new tunnel has no address yet: it is created in Cloudflare after the tunnel, and TunnelAddress asks for it. */}
      {tunnel && (
        <Field
          label={tr("Tunnel address")}
          hint={tr("The address you created in the tunnel's Routes tab.")}
          placeholder={tr("mail-in.example.com")}
          value={hostname}
          onChange={(e) => setHostname(e.target.value)}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
        />
      )}
      <Field label={tr("Name")} hint={tr("Only for you.")} value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="off" required />
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        {tunnel ? tr("Save") : tr("Connect")}
      </Button>
    </form>
  )
}

/** The step after adding a tunnel: the address the Worker sends mail to. */
export function TunnelAddress({ tunnel, onSaved }: { tunnel: Tunnel; onSaved: () => Promise<void> }) {
  const [hostname, setHostname] = useState("")
  const form = useSubmit(async () => {
    await api.admin.saveTunnel(tunnel.id, { name: tunnel.name, hostname: cleanHost(hostname), token: "" })
    await onSaved()
  })
  return (
    <form className="flex flex-col gap-3 rounded-xl border p-4 text-sm" onSubmit={form.submit}>
      <div className="flex items-start gap-3">
        <StatusIcon tone="todo" className="size-6" />
        <div>
          <h3 className="font-medium">{tr("One step left: give this tunnel an address")}</h3>
          <p className="text-muted-foreground">{tr("Cloudflare sends mail to this address.")}</p>
        </div>
      </div>
      <ol className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground">
        <li>
          {tr("In Cloudflare, open the tunnel, tab ")}<strong>Routes › Add route › Published application</strong>.
        </li>
        <li>
          {tr("Enter a one-level subdomain, for example ")}<code>mail-in</code>{tr(", then choose your domain.")}
        </li>
        <li>
          Service URL: <code>http://127.0.0.1:8787</code>
        </li>
        <li>{tr("Enter the address you just created:")}</li>
      </ol>
      <Field
        label={tr("Tunnel address")}
        placeholder={tr("mail-in.example.com")}
        value={hostname}
        onChange={(e) => setHostname(e.target.value)}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        required
      />
      <FormError>{form.error}</FormError>
      <Button type="submit" className="w-fit" disabled={form.busy}>
        {tr("Save")}
      </Button>
    </form>
  )
}

export function TestTunnel({ tunnel }: { tunnel: Tunnel }) {
  const [result, setResult] = useState<{ ok: boolean; problem: string | null } | null>(null)
  const test = useSubmit(async () => {
    setResult(null)
    setResult(await api.admin.testTunnel(tunnel.id))
  })
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <Button type="button" variant="outline" size="sm" disabled={test.busy} onClick={() => void test.submit()}>
        {test.busy ? tr("Testing...") : tr("Test tunnel")}
      </Button>
      <span role="status" className="min-w-0 flex-1">
        {result && (
          <span className="flex items-start gap-1.5">
            <StatusIcon tone={result.ok ? "ok" : "bad"} className="mt-0.5 size-4" />
            {result.ok ? tr("It works. Mailto can be reached over the internet.") : fromServer(result.problem ?? "")}
          </span>
        )}
      </span>
      <FormError>{test.error}</FormError>
    </div>
  )
}

export const deleteTunnel = (tunnel: Tunnel, count: number, reload: () => Promise<void>): Ask => ({
  title: tr("Delete tunnel {0}?", tunnel.name),
  text:
    count === 1
      ? tr("This is the only tunnel. New mail will wait in Cloudflare until there is another one.")
      : tr("Accounts that send through this tunnel must be moved to another one first."),
  action: tr("Delete"),
  run: async () => {
    await api.admin.deleteTunnel(tunnel.id)
    await reload()
  },
})

/** An existing tunnel: its state, test and settings. */
export function TunnelDetails({ tunnel, onDone }: { tunnel: Tunnel; onDone: () => void }) {
  const { status, reload, open } = useWorkspace()
  const tunnels = status?.tunnels ?? []
  // Its state changes while the dialog is open.
  const live = tunnels.find((t) => t.id === tunnel.id) ?? tunnel
  const state = tunnelState(live)
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex items-start gap-2 rounded-lg border p-3">
        <StatusIcon tone={state.tone} />
        <div className="min-w-0 flex-1">
          <p role="status">{state.text}</p>
          {live.status?.last_error && <Technical text={live.status.last_error} />}
        </div>
      </div>
      {live.hostname && <TestTunnel tunnel={live} />}
      <TunnelForm
        tunnel={tunnel}
        count={tunnels.length}
        onSaved={async () => {
          onDone()
          await reload()
        }}
      />
      <Button
        variant="ghost"
        className="text-destructive"
        onClick={() => open({ kind: "confirm", ask: deleteTunnel(tunnel, tunnels.length, reload) })}
      >
        {tr("Delete tunnel")}
      </Button>
    </div>
  )
}

export function AccountForm({ source, onDone }: { source: Source; onDone: () => void }) {
  const { status, reload, open } = useWorkspace()
  const tunnels = status?.tunnels ?? []
  const [name, setName] = useState(source.name)
  const [tunnel, setTunnel] = useState(String(tunnelOf(source, tunnels)?.id ?? ""))
  const form = useSubmit(async () => {
    await api.admin.updateSource(source.id, { name, tunnel: tunnel ? Number(tunnel) : null })
    onDone()
    await reload()
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <Field
        label={tr("Account name")}
        hint={tr("Anything that helps you remember which one it is.")}
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={50}
        autoComplete="off"
        required
      />
      {tunnels.length > 0 && (
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {tr("Tunnel used")}
          <select className={SELECT} value={tunnel} onChange={(e) => setTunnel(e.target.value)}>
            {tunnels.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
                {t.hostname && ` (${t.hostname})`}
              </option>
            ))}
          </select>
          <span className="text-xs font-normal text-muted-foreground">
            {tr("This is a note in Mailto. If you change it, also paste new Worker code in Cloudflare.")}
          </span>
        </label>
      )}
      <FormError>{form.error}</FormError>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" className="flex-1" disabled={form.busy}>
          {tr("Save")}
        </Button>
        <Button type="button" variant="outline" onClick={() => open({ kind: "tunnel" })}>
          {tr("Add another tunnel")}
        </Button>
      </div>
    </form>
  )
}

/** The secret exists only once, so it is turned into code that is ready to paste right away. */
export function SecretResult({ source, secret }: { source: Source; secret: string }) {
  const { status } = useWorkspace()
  const [host, setHost] = useState(tunnelOf(source, status?.tunnels ?? [])?.hostname ?? "")
  const [known] = useState(host !== "")
  const clean = cleanHost(host)
  return (
    <div className="flex flex-col gap-4 text-sm">
      {!known && (
        <Field
          label={tr("Tunnel address")}
          hint={tr("Needed to prepare the code.")}
          placeholder={tr("mail-in.example.com")}
          value={host}
          onChange={(e) => setHost(e.target.value)}
          autoCapitalize="none"
          autoComplete="off"
          spellCheck={false}
        />
      )}
      {clean && (
        <div className="flex items-center justify-between gap-2 rounded-lg border p-3">
          <span className="font-medium">{tr("Worker code")}</span>
          <CopyButton text={workerCode(clean, secret)} />
        </div>
      )}
      <ol className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground">
        <li>{tr("In Cloudflare, open the Worker mailto-inbound.")}</li>
        <li>
          {tr("Click ")}<strong>Edit code</strong>{tr(", delete everything, then paste.")}
        </li>
        <li>
          {tr("Click ")}<strong>Deploy</strong>.
        </li>
      </ol>
      <p className="text-xs text-muted-foreground">{tr("The old code keeps working until this one is in use. It contains a secret, so do not share it.")}</p>
    </div>
  )
}
