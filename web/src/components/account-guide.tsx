import { useState } from "react"

import { TestTunnel, TunnelForm } from "@/components/connection-forms"
import { Field, FormError } from "@/components/field"
import { SELECT } from "@/components/settings-parts"
import { B, Code, Live, Snippet, StepGuide, type Step } from "@/components/step-guide"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Source, type Tunnel } from "@/lib/api"
import { cleanHost } from "@/lib/cloudflare"
import { isUp, neverSeen, tunnelOf, tunnelState } from "@/lib/health"
import { tr } from "@/lib/i18n"
import { workerCode } from "@/lib/worker-code"

const DASH = "https://dash.cloudflare.com/?to=/:account"

/** Saves the public address of a tunnel, for those who do not use the private route. */
function HostForm({ tunnel, onChanged }: { tunnel: Tunnel | undefined; onChanged: () => Promise<void> }) {
  const [host, setHost] = useState(tunnel?.hostname ?? "")
  const form = useSubmit(async () => {
    if (!tunnel) return
    await api.admin.saveTunnel(tunnel.id, { name: tunnel.name, hostname: cleanHost(host), token: "" })
    await onChanged()
  })
  const saved = !!tunnel?.hostname && tunnel.hostname === cleanHost(host)
  return (
    <form className="flex flex-col gap-3" onSubmit={form.submit}>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label={tr("Tunnel address")}
            placeholder={tr("mail-in.example.com")}
            value={host}
            onChange={(e) => setHost(e.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <Button type="submit" disabled={form.busy || !tunnel || saved}>
          {saved ? tr("Saved") : tr("Save")}
        </Button>
      </div>
      {!tunnel && <p className="text-sm text-destructive">{tr("Add the tunnel in the previous step first.")}</p>}
      <FormError>{form.error}</FormError>
      {saved && <TestTunnel tunnel={tunnel} />}
    </form>
  )
}

function CodeForm({ source, onSecret }: { source: Source; onSecret: (v: string) => void }) {
  const { reload } = useWorkspace()
  const form = useSubmit(async () => {
    onSecret((await api.admin.renewSource(source.id)).secret)
    await reload()
  })
  return (
    <form className="flex flex-col gap-3" onSubmit={form.submit}>
      <FormError>{form.error}</FormError>
      <Button type="submit" className="w-fit" disabled={form.busy}>
        {tr("Prepare the code for {0}", source.name)}
      </Button>
    </form>
  )
}

/** The tunnel of this account: the one in use, a new one, or one that is already here. */
function TunnelStep({ source, tunnel, tunnels }: { source: Source; tunnel: Tunnel | undefined; tunnels: Tunnel[] }) {
  const { reload } = useWorkspace()
  const [adding, setAdding] = useState(false)
  const assign = async (id: number) => {
    await api.admin.updateSource(source.id, { name: source.name, tunnel: id })
    setAdding(false)
    await reload()
  }
  const [picked, setPicked] = useState(0)
  const choose = useSubmit(() => assign(picked))
  const others = tunnels.filter((t) => t.id !== tunnel?.id)
  return (
    <>
      {tunnel && (
        <Live ok={isUp(tunnel)}>
          <B>{tunnel.name}</B>: {tunnelState(tunnel).text}
        </Live>
      )}
      {(!tunnel || adding) && (
        <div className="rounded-xl border p-4">
          <TunnelForm tunnel={null} suggestion={source.name} onSaved={assign} />
        </div>
      )}
      {(others.length > 0 || (tunnel && !adding)) && (
        <details className="text-sm">
          <summary className="w-fit cursor-pointer text-muted-foreground hover:text-foreground">{tr("Use another tunnel")}</summary>
          <div className="mt-3 flex flex-col items-start gap-3">
            {others.length > 0 && (
              <form className="flex w-full max-w-md gap-2" onSubmit={choose.submit}>
                <select className={SELECT} aria-label={tr("Tunnel used")} value={picked || ""} onChange={(e) => setPicked(Number(e.target.value))} required>
                  <option value="">{tr("Choose a tunnel")}</option>
                  {others.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
                <Button type="submit" variant="outline" disabled={choose.busy}>
                  {tr("Use")}
                </Button>
              </form>
            )}
            <FormError>{choose.error}</FormError>
            {tunnel && !adding && (
              <Button type="button" variant="outline" onClick={() => setAdding(true)}>
                {tr("Add a new one")}
              </Button>
            )}
          </div>
        </details>
      )}
    </>
  )
}

function Bindings({ isPublic }: { isPublic: boolean }) {
  const rows = [
    ["R2 bucket", "BUCKET", "mailto-pending"],
    ["D1 database", "DB", "mailto-queue"],
    ...(isPublic ? [] : [["VPC Service", "MAILTO", "mailto"]]),
  ]
  return (
    <div className="overflow-x-auto rounded-xl border">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-muted-foreground">
          <tr className="border-b">
            <th className="px-3 py-2 font-medium">{tr("Choose##binding")}</th>
            <th className="px-3 py-2 font-medium">Variable name</th>
            <th className="px-3 py-2 font-medium">{tr("Connect to")}</th>
          </tr>
        </thead>
        <tbody className="divide-y">
          {rows.map(([kind, name, value]) => (
            <tr key={name}>
              <td className="px-3 py-2 font-medium">{kind}</td>
              <td className="px-3 py-2"><Code>{name}</Code></td>
              <td className="px-3 py-2"><Code>{value}</Code></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Everything a Cloudflare account needs, once: its tunnel, the route to it, storage and the Worker. */
export function AccountGuide({ source, secret, onSecret }: { source: Source; secret: string; onSecret: (v: string) => void }) {
  const { status, summary, reload, go } = useWorkspace()
  const tunnels = status?.tunnels ?? []
  const tunnel = tunnelOf(source, tunnels, status?.sources ?? [])
  const [wantsPublic, setWantsPublic] = useState(false)
  /** A tunnel without an address is reached privately, through a VPC Service. */
  const isPublic = wantsPublic || !!tunnel?.hostname
  const connected = !neverSeen(source) && !source.renewing
  const hasDomain = summary?.domains.some((d) => d.source === source.id)

  const steps: Step[] = [
    {
      id: "tunnel",
      title: tr("Add a tunnel"),
      why: tr("A tunnel is the way from Cloudflare to this server, without opening a port. Mailto runs it for you."),
      links: [{ label: tr("Open Tunnels in Cloudflare"), href: `${DASH}/tunnels` }],
      todo: [
        <>{tr("In Cloudflare, make sure the right account is open.")}</>,
        <>{tr("Click ")}<B>Create Tunnel</B>{tr(", name it ")}<Code>mailto</Code>{tr(", then create it.")}</>,
        <>{tr("An install command appears. ")}<B>{tr("Copy that command")}</B>{tr(", but do not run it.")}</>,
        <>{tr("Paste it below and click ")}<B>{tr("Connect")}</B>.</>,
      ],
      frames: [
        { menu: ["Networking", "Tunnels"], parts: [{ as: "text", text: tr("No tunnels yet") }, { as: "button", text: "Create Tunnel", hit: true }], caption: tr("Click Create Tunnel.") },
        { menu: ["Networking", "Tunnels"], parts: [{ as: "input", text: "Tunnel name", value: "mailto", hit: true }, { as: "button", text: "Create Tunnel" }], caption: tr("Enter a name, then create it.") },
        { menu: ["Networking", "Tunnels"], parts: [{ as: "text", text: "Install and Run" }, { as: "code", text: "sudo cloudflared service install" }, { as: "code", text: "eyJhIjoiNWFiNGU5Zi4uLg...", hit: true }], caption: tr("Copy the command, do not run it.") },
      ],
      extra: <TunnelStep source={source} tunnel={tunnel} tunnels={tunnels} />,
      done: !!tunnel && isUp(tunnel),
    },
    isPublic
      ? {
          id: "route",
          title: tr("Open the route"),
          why: tr("The Worker sends mail to this public address. Only mail delivery answers there, and only with a secret."),
          links: [{ label: tr("Open Tunnels in Cloudflare"), href: `${DASH}/tunnels` }],
          todo: [
            <>{tr("Open the tunnel, tab ")}<B>Routes › Add route › Published application</B>.</>,
            <>{tr("Enter a one-level subdomain, for example ")}<Code>mail-in</Code>{tr(", then choose your domain.")}</>,
            <>Service URL: <Code>http://127.0.0.1:8787</Code>{tr(". Not 8788, because that is your inbox.")}</>,
            <>{tr("Enter the address below, then click ")}<B>{tr("Test tunnel")}</B>.</>,
          ],
          frames: [
            { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "tab", text: "Routes" }, { as: "button", text: "Add route", hit: true }], caption: tr("In the Routes tab, click Add route.") },
            { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "row", text: "Published application", hit: true }, { as: "row", text: "Tunnel CIDR" }], caption: tr("Choose Published application.") },
            { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "input", text: "Subdomain", value: "mail-in", hit: true }, { as: "input", text: "Service URL", value: "http://127.0.0.1:8787" }, { as: "button", text: "Add route" }], caption: tr("Port 8787, then Add route.") },
          ],
          extra: (
            <>
              <Snippet label="Service URL" text="http://127.0.0.1:8787" />
              <HostForm key={tunnel?.id} tunnel={tunnel} onChanged={reload} />
              {!tunnel?.hostname && (
                <Button type="button" variant="link" className="h-auto w-fit p-0" onClick={() => setWantsPublic(false)}>
                  {tr("Use the private route instead")}
                </Button>
              )}
            </>
          ),
        }
      : {
          id: "route",
          title: tr("Open the route"),
          why: tr("A VPC Service lets the Worker reach this server through the tunnel, without a public address. It is free while Cloudflare has it in beta."),
          links: [{ label: tr("Open Workers VPC in Cloudflare"), href: `${DASH}/workers/vpc` }],
          todo: [
            <>{tr("Open the tab ")}<B>Services</B>{tr(", then click ")}<B>Create</B>.</>,
            <>{tr("Name it ")}<Code>mailto</Code>{tr(" and choose the tunnel you just created.")}</>,
            <>Host <Code>localhost</Code>{tr(", type ")}<B>HTTP</B>{tr(", HTTP port ")}<Code>8787</Code>{tr(". Not 8788, because that is your inbox.")}</>,
            <>{tr("Click ")}<B>Create service</B>.</>,
          ],
          frames: [
            { menu: ["Workers VPC", "Services"], parts: [{ as: "tab", text: "Services" }, { as: "button", text: "Create", hit: true }], caption: tr("In the Services tab, click Create.") },
            { menu: ["Workers VPC", "Services"], parts: [{ as: "input", text: "Name", value: "mailto", hit: true }, { as: "input", text: "Tunnel", value: "mailto" }], caption: tr("Enter a name and choose the tunnel.") },
            { menu: ["Workers VPC", "Services"], parts: [{ as: "input", text: "Host or IP address", value: "localhost", hit: true }, { as: "input", text: "HTTP port", value: "8787" }, { as: "button", text: "Create service" }], caption: tr("Host localhost, port 8787, then create it.") },
          ],
          extra: (
            <Button type="button" variant="link" className="h-auto w-fit p-0" onClick={() => setWantsPublic(true)}>
              {tr("Use a public address instead")}
            </Button>
          ),
        },
    {
      id: "storage",
      title: tr("Create the storage"),
      why: tr("Mail waits here while this server is offline, and is deleted once it has arrived."),
      links: [
        { label: tr("Open R2"), href: `${DASH}/r2/overview` },
        { label: tr("Open D1"), href: `${DASH}/workers/d1` },
      ],
      todo: [
        <>{tr("In R2, click ")}<B>Create bucket</B>{tr(" and name it ")}<Code>mailto-pending</Code>{tr(". Do not enable public access.")}</>,
        <>{tr("The first time, Cloudflare asks for a payment method. There is a free monthly allowance.")}</>,
        <>{tr("In D1, click ")}<B>Create Database</B>{tr(" and name it ")}<Code>mailto-queue</Code>{tr(". Leave it empty.")}</>,
      ],
      frames: [
        { menu: ["Storage & databases", "R2"], parts: [{ as: "button", text: "Create bucket", hit: true }], caption: tr("Click Create bucket.") },
        { menu: ["Storage & databases", "R2"], parts: [{ as: "input", text: "Bucket name", value: "mailto-pending", hit: true }, { as: "button", text: "Create bucket" }], caption: tr("Enter this exact name, then create it.") },
        { menu: ["Storage & databases", "D1 SQL database"], parts: [{ as: "button", text: "Create Database", hit: true }], caption: tr("Click Create Database.") },
        { menu: ["Storage & databases", "D1 SQL database"], parts: [{ as: "input", text: "Name", value: "mailto-queue", hit: true }, { as: "button", text: "Create" }], caption: tr("Enter this exact name, then Create.") },
      ],
      extra: (
        <div className="flex flex-col gap-3">
          <Snippet label={tr("Bucket name")} text="mailto-pending" />
          <Snippet label={tr("Database name")} text="mailto-queue" />
        </div>
      ),
    },
    {
      id: "worker",
      title: tr("Create the Worker"),
      why: tr("The Worker receives mail from Cloudflare and passes it to this server."),
      links: [{ label: tr("Open Workers in Cloudflare"), href: `${DASH}/workers-and-pages` }],
      todo: [
        <>{tr("Click ")}<B>Create application</B>{tr(", then choose ")}<B>Start with Hello World!</B></>,
        <>{tr("Name it ")}<Code>mailto-inbound</Code>{tr(", then ")}<B>Deploy</B>.</>,
        <>{tr("In the Worker, open the tab ")}<B>Bindings</B>{tr(" and click ")}<B>Add binding</B>{tr(" for each row in the table below.")}</>,
        ...(isPublic ? [] : [<>{tr("Choose ")}<B>VPC Service</B>{tr(", not VPC Network.")}</>]),
      ],
      frames: [
        { menu: ["Workers & Pages"], parts: [{ as: "button", text: "Create application", hit: true }], caption: tr("Click Create application.") },
        { menu: ["Workers & Pages"], parts: [{ as: "row", text: "Start with Hello World!", value: "Get started", hit: true }, { as: "row", text: "Select a template" }], caption: tr("Choose Hello World.") },
        { menu: ["Workers & Pages"], parts: [{ as: "input", text: "Worker name", value: "mailto-inbound" }, { as: "button", text: "Deploy", hit: true }], caption: tr("Enter the name, then Deploy.") },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "tab", text: "Bindings" }, { as: "button", text: "Add binding", hit: true }], caption: tr("In the Bindings tab, click Add binding.") },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "text", text: "R2 bucket" }, { as: "input", text: "Variable name", value: "BUCKET", hit: true }, { as: "input", text: "R2 bucket", value: "mailto-pending" }], caption: tr("All capitals. Repeat for the other rows.") },
      ],
      extra: (
        <>
          <Snippet label={tr("Worker name")} text="mailto-inbound" />
          <Bindings isPublic={isPublic} />
        </>
      ),
    },
    {
      id: "deploy",
      title: tr("Deploy the Worker"),
      why: tr("The code is made for this account and already contains its secret, so there is nothing to fill in."),
      links: [{ label: tr("Open Workers in Cloudflare"), href: `${DASH}/workers-and-pages` }],
      todo: [
        <>{tr("Copy the code below.")}</>,
        <>{tr("In the Worker, click ")}<B>Edit code</B>{tr(". Delete ")}<B>{tr("everything")}</B>{tr(", paste, then click ")}<B>Deploy</B>.</>,
        <>{tr("Open ")}<B>Settings › Triggers › Cron Triggers</B>{tr(" and add both schedules below.")}</>,
        <>{tr("In ")}<B>Settings › Domains & Routes</B>{tr(", turn off ")}<Code>workers.dev</Code>{tr(". This Worker does not need a web address.")}</>,
      ],
      frames: [
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "button", text: "Edit code", hit: true }], caption: tr("Click Edit code.") },
        { menu: ["mailto-inbound", "Edit code"], parts: [{ as: "code", text: 'return new Response("Hello World!")', hit: true }], caption: tr("Select all, then delete.") },
        { menu: ["mailto-inbound", "Edit code"], parts: [{ as: "code", text: '// src/relay.ts\nvar PREFIX = "pending/";\n...' }, { as: "button", text: "Deploy", hit: true }], caption: tr("Paste the Mailto code, then Deploy.") },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Cron Triggers" }, { as: "row", text: "* * * * *" }, { as: "input", text: "Cron expression", value: "17 * * * *", hit: true }], caption: tr("Add both schedules.") },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Domains & Routes" }, { as: "toggle", text: "workers.dev", hit: true }], caption: tr("Turn off workers.dev.") },
      ],
      extra: (
        <>
          {isPublic && !tunnel?.hostname ? (
            <HostForm key={tunnel?.id} tunnel={tunnel} onChanged={reload} />
          ) : secret ? (
            <>
              <Snippet label={tr("Worker code")} text={workerCode(isPublic ? tunnel!.hostname : "", secret)} hidden />
              <p className="text-sm text-muted-foreground">{tr("This code contains a secret, so do not share it.")}</p>
            </>
          ) : (
            <CodeForm source={source} onSecret={onSecret} />
          )}
          <div className="flex flex-col gap-3">
            <Snippet label={tr("Schedule 1")} text="* * * * *" />
            <Snippet label={tr("Schedule 2")} text="17 * * * *" />
          </div>
        </>
      ),
      done: connected,
      check: (
        <Live ok={connected}>
          {connected ? (
            <B>{tr("The Worker is connected.")}</B>
          ) : (
            <>
              <B>{tr("Waiting for the Worker.")}</B> {tr("It reports here within a few minutes after you deploy it and add the schedules.")}
            </>
          )}
        </Live>
      ),
    },
  ]
  return (
    <StepGuide
      storage={`account:${source.id}`}
      // A Worker that reports here proves the steps before it.
      steps={connected ? steps.map((s) => ({ ...s, done: s.done ?? true })) : steps}
      finish={hasDomain ? tr("Done") : tr("Add the first domain")}
      onFinish={() => (hasDomain ? go("tunnels", source.id) : go("connect", `account:${source.id}`))}
    />
  )
}
