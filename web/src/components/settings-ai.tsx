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

/** Keys for AI assistants through MCP. They belong to the account itself, not even admins see them. */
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
      <Panel boxed title={tr("What the AI can do")}>
        <ul className="flex flex-col gap-2 text-sm">
          <li className="flex gap-2">
            <StatusIcon tone="ok" /> {tr("Search and read the mail you can read, including your tags.")}
          </li>
          <li className="flex gap-2">
            <StatusIcon tone="off" /> {tr("It cannot delete, mark, change settings, or read anyone else's mail.")}
          </li>
        </ul>
        <p className="text-sm text-muted-foreground">{tr("Mail the AI reads is sent to the AI service you use. Anyone holding the key can read your mail, so do not share it.")}</p>
      </Panel>

      {made && (
        <Panel boxed title={tr("Your new key")} description={tr("Shown only once. Save it now.")}>
          <CopyField label={tr("Key")} value={made} />
          <CopyField label={tr("MCP address")} value={url} />
          <CopyField label={tr("Command for Claude Code")} value={`claude mcp add --transport http mailto ${url} --header "Authorization: Bearer ${made}"`} />
          <p className="text-sm text-muted-foreground">
            {tr("For other apps, choose an HTTP MCP server, enter the address above, then add an Authorization header with Bearer and the key.")}
          </p>
          <Button variant="outline" className="w-fit" onClick={() => setMade(null)}>
            {tr("I have saved them")}
          </Button>
        </Panel>
      )}

      <Panel boxed title={tr("Create key")} description={tr("One key per app, so you can revoke them separately.")}>
        <form className="flex flex-col gap-4" onSubmit={form.submit}>
          <input type="text" name="username" autoComplete="username" value={user.login} readOnly hidden />
          <Field label={tr("App name")} placeholder="Claude Code" value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="off" required />
          <Field label={tr("Current password")} type="password" value={password} onChange={(e) => setPassword(e.target.value)} autoComplete="current-password" required />
          <FormError>{form.error}</FormError>
          <Button type="submit" className="w-fit" disabled={form.busy}>
            <KeyRoundIcon /> {tr("Create key")}
          </Button>
        </form>
      </Panel>

      <FormError>{error}</FormError>
      {keys && keys.length > 0 && (
        <Panel title={tr("Active keys")}>
          <ul className="divide-y rounded-xl border text-sm">
            {keys.map((k) => (
              <li key={k.id} className="flex items-center gap-3 px-4 py-3">
                <div className="min-w-0 flex-1">
                  <p className="font-medium wrap-anywhere">{k.name}</p>
                  <p className="text-xs text-muted-foreground">
                    {tr("Created {0}", ago(k.created_at))} · {k.last_used ? tr("last used {0}", ago(k.last_used)) : tr("never used")}
                  </p>
                </div>
                <Button
                  variant="outline"
                  className="text-destructive"
                  onClick={() =>
                    open({
                      kind: "confirm",
                      ask: {
                        title: tr("Revoke key {0}?", k.name),
                        text: tr("The app using it immediately loses access to your mail."),
                        action: tr("Revoke"),
                        run: async () => {
                          await api.deleteKey(k.id)
                          await reload()
                        },
                      },
                    })
                  }
                >
                  <Trash2Icon /> {tr("Revoke")}
                </Button>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </div>
  )
}
