import { ArrowUpRightIcon, RefreshCwIcon } from "lucide-react"
import { useCallback, useEffect, useState } from "react"

import { Out } from "@/components/credits"
import { CopyButton } from "@/components/copy-button"
import { FormError } from "@/components/field"
import { Panel, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Update } from "@/lib/api"
import { ago } from "@/lib/format"
import type { Tone } from "@/lib/health"
import { tr } from "@/lib/i18n"

const DOCKER = "docker compose pull && docker compose up -d"
const SOURCE = "git pull && docker compose up -d --build"
const busy = (u: Update) => u.state === "requested" || u.state === "running"

function headline(u: Update): { tone: Tone; title: string; text: string } {
  if (busy(u)) return { tone: "wait", title: tr("Updating Mailto"), text: tr("This takes a few minutes. New mail waits in Cloudflare in the meantime, and this page reloads by itself.") }
  if (u.available) return { tone: "todo", title: tr("Version {0} is available", u.latest), text: tr("You are using version {0}.", u.version) }
  if (!u.checked) return { tone: "off", title: tr("Version {0}", u.version), text: tr("Could not check for a newer version. Check the server's internet connection.") }
  if (!u.latest) return { tone: "ok", title: tr("Version {0}", u.version), text: tr("There is no official release to compare with yet.") }
  return { tone: "ok", title: tr("Mailto is up to date"), text: tr("You are using version {0}.", u.version) }
}

function Command({ text }: { text: string }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="min-w-0 flex-1 rounded-lg bg-muted px-3 py-2 font-mono text-sm wrap-anywhere">{text}</code>
      <CopyButton text={text} />
    </div>
  )
}

/** The version that runs here. On a VM a button installs the new one, in Docker the image is replaced outside the app. */
export function SettingsUpdates() {
  const { open } = useWorkspace()
  const [update, setUpdate] = useState<Update | null>(null)
  const [error, setError] = useState<string | null>(null)
  const load = useCallback(
    (check = false) =>
      api.admin.update(check).then((u) => {
        setUpdate(u)
        setError(null)
      }),
    []
  )
  useEffect(() => {
    load().catch((e: Error) => setError(e.message))
  }, [load])

  const waiting = update !== null && busy(update)
  const version = update?.version
  useEffect(() => {
    if (!waiting) return
    const timer = setInterval(() => {
      api.admin.update().then(
        // The new version brings its own web files.
        (u) => (u.version !== version ? location.reload() : setUpdate(u)),
        // Mailto restarts during the update, so it does not answer for a moment.
        () => undefined
      )
    }, 3000)
    return () => clearInterval(timer)
  }, [waiting, version])
  const check = useSubmit(() => load(true))

  if (!update) return error ? <FormError>{error}</FormError> : <Skeleton className="h-40 w-full" />
  const head = headline(update)
  const start = async () => {
    await api.admin.startUpdate()
    await load()
  }
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-wrap items-start gap-4 rounded-xl border p-4 sm:p-5">
        <div className="flex min-w-56 flex-1 items-start gap-3" role="status">
          <StatusIcon tone={head.tone} className="mt-0.5 size-8" />
          <div>
            <h2 className="text-xl font-semibold text-balance">{head.title}</h2>
            <p className="text-sm text-muted-foreground">{head.text}</p>
            {update.checked && update.latest && !waiting && (
              <p className="mt-1 text-xs text-muted-foreground">
                {tr("Checked {0}", ago(update.checked_at))}
                {update.notes && (
                  <>
                    {" · "}
                    <Out href={update.notes} className="underline">
                      {tr("What is new in {0}", update.latest)}
                      <ArrowUpRightIcon className="ml-0.5 inline size-3" aria-label={tr("Links open in a new tab")} />
                    </Out>
                  </>
                )}
              </p>
            )}
          </div>
        </div>
        {!waiting && (
          <Button variant="outline" disabled={check.busy} onClick={() => void check.submit()}>
            <RefreshCwIcon className={check.busy ? "motion-safe:animate-spin" : undefined} />
            {tr("Check now")}
          </Button>
        )}
      </section>
      <FormError>{check.error}</FormError>

      {(update.state === "failed" || update.state === "stuck") && update.available && (
        <Panel
          boxed
          title={update.state === "failed" ? tr("The last update did not succeed") : tr("The update did not start")}
          description={tr("Your mail is safe. See the reason on the server with this command, then try again.")}
        >
          <Command text="sudo journalctl -u mailto-update -n 50" />
        </Panel>
      )}

      {update.available && !waiting && update.install === "systemd" && (
        <Panel boxed title={tr("Update from here")} description={tr("Mailto downloads the official release, backs up its database if it is on this server, and restarts. If the new version does not start, the old one comes back.")}>
          <div className="flex flex-wrap items-center gap-3">
            <Button
              onClick={() =>
                open({
                  kind: "confirm",
                  ask: {
                    title: tr("Update to version {0}?", update.latest),
                    text: tr("The inbox cannot be opened for a moment while it restarts. New mail waits in Cloudflare and arrives afterwards."),
                    action: tr("Update now"),
                    run: start,
                  },
                })
              }
            >
              {tr("Update now")}
            </Button>
          </div>
        </Panel>
      )}

      {update.available && update.install !== "systemd" && (
        <Panel
          boxed
          title={update.install === "docker" ? tr("Update the Docker image") : tr("Update the source code")}
          description={tr("Back up first, then run this on the server in the folder with compose.yml. Mail and settings stay.")}
        >
          <Command text={update.install === "docker" ? DOCKER : SOURCE} />
          {update.install === "docker" && <p className="text-sm text-muted-foreground">{tr("If MAILTO_IMAGE in .env names a specific version, change it to {0} first.", `v${update.latest}`)}</p>}
        </Panel>
      )}
    </div>
  )
}
