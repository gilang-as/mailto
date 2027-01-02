import { CheckIcon, ExternalLinkIcon, PlusIcon, UserPlusIcon } from "lucide-react"
import { useRef, useState, type ReactNode } from "react"

import { CopyButton } from "@/components/copy-button"
import { Field, FormError } from "@/components/field"
import { GuideScene, type Frame } from "@/components/guide-scene"
import { TestTunnel, TunnelForm } from "@/components/connection-forms"
import { SELECT, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type DomainInfo, type Source, type Tunnel } from "@/lib/api"
import { cleanHost } from "@/lib/cloudflare"
import { workerCode } from "@/lib/worker-code"
import { ago } from "@/lib/format"
import { isUp, neverSeen, tunnelOf } from "@/lib/health"
import { cn } from "@/lib/utils"
import { tr } from "@/lib/i18n"

const STORAGE = "mailto:panduan-cloudflare"

type Group = string
const GROUPS: { name: Group; hint: string }[] = [
  { name: tr("Tunnel##short"), hint: tr("Only once") },
  { name: tr("Account"), hint: tr("Once per Cloudflare account") },
  { name: "Domain", hint: tr("Once per domain") },
]

type Step = {
  id: string
  group: Group
  title: string
  why: string
  link?: string
  todo: ReactNode[]
  frames?: Frame[]
  extra?: ReactNode
  check?: ReactNode
}

const readDone = (key: string): string[] => {
  try {
    const value: unknown = JSON.parse(localStorage.getItem(key) ?? "[]")
    return Array.isArray(value) ? value.filter((v) => typeof v === "string") : []
  } catch {
    return []
  }
}

const B = ({ children }: { children: ReactNode }) => <strong className="font-semibold">{children}</strong>
const Code = ({ children }: { children: ReactNode }) => (
  <code className="rounded bg-muted px-1 py-0.5 font-mono text-[0.9em] wrap-anywhere">{children}</code>
)

function Snippet({ label, text, hidden }: { label: string; text: string; hidden?: boolean }) {
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className="text-sm font-medium">{label}</span>
        <CopyButton text={text} />
      </div>
      {!hidden && (
        <pre className="max-h-48 overflow-auto rounded-lg border bg-muted p-3 font-mono text-xs wrap-anywhere whitespace-pre-wrap select-all">
          {text}
        </pre>
      )}
    </div>
  )
}

/** Saves the address for the first tunnel, so it can be tested right away. */
function HostForm({ tunnel, host, onHost, onChanged }: { tunnel: Tunnel | undefined; host: string; onHost: (v: string) => void; onChanged: () => Promise<void> }) {
  const form = useSubmit(async () => {
    if (!tunnel) return
    await api.admin.saveTunnel(tunnel.id, { name: tunnel.name, hostname: cleanHost(host), token: "" })
    await onChanged()
  })
  const saved = tunnel !== undefined && tunnel.hostname !== "" && tunnel.hostname === cleanHost(host)
  return (
    <form className="flex flex-col gap-3" onSubmit={form.submit}>
      <div className="flex items-end gap-2">
        <div className="min-w-0 flex-1">
          <Field
            label={tr("Tunnel address")}
            placeholder={tr("mail-in.example.com")}
            value={host}
            onChange={(e) => onHost(e.target.value)}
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
      {!tunnel && <p className="text-sm text-destructive">{tr("Add the tunnel's token in the previous step first.")}</p>}
      <FormError>{form.error}</FormError>
      {saved && <TestTunnel tunnel={tunnel} />}
    </form>
  )
}

/** A VPC Service only reaches a tunnel in its own Cloudflare account, so each account needs its own. */
function TunnelChoice({ source, tunnel, tunnels }: { source: Source; tunnel: Tunnel | undefined; tunnels: Tunnel[] }) {
  const { reload, open } = useWorkspace()
  const [error, setError] = useState("")
  const choose = async (id: number) => {
    setError("")
    try {
      await api.admin.updateSource(source.id, { name: source.name, tunnel: id })
      await reload()
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    }
  }
  return (
    <div className="flex flex-col gap-3 rounded-xl border p-4 text-sm">
      <label className="flex flex-col gap-1.5 font-medium">
        {tr("Tunnel in the account {0}", source.name)}
        <select className={SELECT} value={tunnel?.id ?? ""} onChange={(e) => void choose(Number(e.target.value))}>
          {tunnels.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </select>
      </label>
      <p className="text-muted-foreground">{tr("The tunnel must be in the same Cloudflare account as this domain. If it is not there yet, add one from that account.")}</p>
      <FormError>{error}</FormError>
      <Button type="button" variant="outline" className="w-fit" onClick={() => open({ kind: "tunnel" })}>
        <PlusIcon /> {tr("Add tunnel")}
      </Button>
    </div>
  )
}

function SecretForm({ source, onSecret }: { source: Source; onSecret: (v: string) => void }) {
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

/** An address in this domain, created without leaving the guide. */
function DomainPeople({ domain }: { domain: string }) {
  const { data, open } = useWorkspace()
  const addresses = data?.addresses.filter((a) => a.domain === domain) ?? []
  return (
    <div className="flex flex-col gap-3">
      {addresses.length > 0 && (
        <ul className="flex flex-wrap gap-1.5 text-sm">
          {addresses.map((a) => (
            <li key={a.address} className="flex max-w-full items-center gap-1 rounded-full border px-2.5 py-0.5">
              <CheckIcon className="size-3.5 shrink-0" aria-hidden />
              <span className="truncate">{a.address}</span>
            </li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant={addresses.length === 0 ? "default" : "outline"} onClick={() => open({ kind: "person", domain })}>
          <UserPlusIcon />{tr(" Add person")}
        </Button>
        <Button type="button" variant="outline" onClick={() => open({ kind: "address", domain })}>
          <PlusIcon />{tr(" Add shared address")}
        </Button>
      </div>
    </div>
  )
}

/** Only shows the steps that are not done: tunnels and accounts that already work are skipped. */
export function CloudflareGuide(props: { domain: DomainInfo; source: Source; secret: string; onSecret: (v: string) => void }) {
  const { source, secret, onSecret } = props
  const { status, reload: onChanged, go: openSection } = useWorkspace()
  const storage = `${STORAGE}:${props.domain.name}`
  const [done, setDone] = useState(() => readDone(storage))
  const [current, setCurrent] = useState<string | null>(null)
  const [typed, setHost] = useState<string | null>(null)
  const heading = useRef<HTMLHeadingElement>(null)

  const save = (next: string[]) => {
    setDone(next)
    try {
      localStorage.setItem(storage, JSON.stringify(next))
    } catch {
      // Only the check marks; the guide still works.
    }
  }

  const tunnels = status?.tunnels ?? []
  const tunnel = tunnelOf(source, tunnels)
  const host = typed ?? tunnel?.hostname ?? ""
  const hostname = cleanHost(host)
  const domain = props.domain.name
  /** A tunnel without an address is reached privately, through a VPC Service. */
  const [wantsPublic, setWantsPublic] = useState(false)
  const isPublic = wantsPublic || !!tunnel?.hostname
  const connected = tunnels.filter(isUp).map((t) => t.name)
  const hostForm = <HostForm tunnel={tunnel} host={host} onHost={setHost} onChanged={onChanged} />
  // Decided once when it opens, so steps do not disappear as soon as they are done.
  const [skip] = useState(() => [
    ...(tunnel && isUp(tunnel) ? ["tunnel", "token", ...(tunnel.hostname ? ["route"] : [])] : []),
    ...(!neverSeen(source) ? ["vpc", "r2", "d1", "worker", "bindings", "code", "cron"] : []),
  ])

  const go = (id: string) => {
    setCurrent(id)
    // Wait for the new step to show, then start at its heading.
    requestAnimationFrame(() => {
      heading.current?.focus({ preventScroll: true })
      heading.current?.scrollIntoView({ block: "start" })
    })
  }

  const all: Step[] = [
    {
      id: "tunnel",
      group: tr("Tunnel##short"),
      title: tr("Create a tunnel"),
      why: tr("A tunnel is the way from Cloudflare to this server, without opening a port. Each Cloudflare account has its own."),
      link: "https://dash.cloudflare.com/?to=/:account/tunnels",
      todo: [
        <>{tr("Open ")}<B>Networking › Tunnels</B>{tr(", click ")}<B>Create Tunnel</B>.</>,
        <>{tr("Give it a name, for example ")}<Code>mailto</Code>{tr(", then ")}<B>Create Tunnel</B>.</>,
        <>{tr("An install command appears. ")}<B>{tr("Copy that command")}</B>{tr(", but do not run it. You will paste it into Mailto.")}</>,
      ],
      frames: [
        { menu: ["Networking", "Tunnels"], parts: [{ as: "text", text: tr("No tunnels yet") }, { as: "button", text: "Create Tunnel", hit: true }], caption: tr("Click Create Tunnel.") },
        { menu: ["Networking", "Tunnels"], parts: [{ as: "input", text: "Tunnel name", value: "mailto", hit: true }, { as: "button", text: "Create Tunnel" }], caption: tr("Enter a name, then create it.") },
        { menu: ["Networking", "Tunnels"], parts: [{ as: "text", text: "Install and Run" }, { as: "code", text: "sudo cloudflared service install" }, { as: "code", text: "eyJhIjoiNWFiNGU5Zi4uLg...", hit: true }], caption: tr("Copy the command, do not run it.") },
      ],
    },
    {
      id: "token",
      group: tr("Tunnel##short"),
      title: tr("Paste it into Mailto"),
      why: tr("Mailto runs the tunnel itself, so there is nothing to install on the server."),
      todo: [
        <>{tr("Paste the command you copied into the field below.")}</>,
        <>{tr("Click ")}<B>{tr("Connect")}</B>{tr(", then wait until it says connected.")}</>,
      ],
      extra: tunnels.length === 0 && <TunnelForm tunnel={null} count={0} onSaved={onChanged} />,
      check: connected.length > 0 ? <>{tr("Connected now: ")}<B>{connected.join(", ")}</B>.</> : <>{tr("Nothing is connected yet. This updates by itself once the token is correct.")}</>,
    },
    {
      id: "route",
      group: tr("Tunnel##short"),
      title: tr("Point a hostname to Mailto"),
      why: tr("The Worker will send mail to this address."),
      link: "https://dash.cloudflare.com/?to=/:account/tunnels",
      todo: [
        <>{tr("Open the tunnel, tab ")}<B>Routes › Add route › Published application</B>.</>,
        <>{tr("Enter a one-level subdomain, for example ")}<Code>mail-in</Code>{tr(", then choose your domain.")}</>,
        <>Service URL: <Code>http://127.0.0.1:8787</Code>{tr(". Not 8788, because that is your inbox.")}</>,
      ],
      frames: [
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "tab", text: "Routes" }, { as: "button", text: "Add route", hit: true }], caption: tr("In the Routes tab, click Add route.") },
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "row", text: "Published application", hit: true }, { as: "row", text: "Tunnel CIDR" }], caption: tr("Choose Published application.") },
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "input", text: "Subdomain", value: "mail-in", hit: true }, { as: "input", text: "Domain", value: domain }], caption: tr("Enter a subdomain and choose a domain.") },
        { menu: ["Networking", "Tunnels", "mailto"], parts: [{ as: "input", text: "Service URL", value: "http://127.0.0.1:8787", hit: true }, { as: "button", text: "Add route" }], caption: tr("Port 8787, then Add route.") },
      ],
      extra: (
        <>
          <Snippet label="Service URL" text="http://127.0.0.1:8787" />
          {hostForm}
          {wantsPublic && !tunnel?.hostname && (
            <Button
              type="button"
              variant="link"
              className="h-auto w-fit p-0"
              onClick={() => {
                setWantsPublic(false)
                go("vpc")
              }}
            >
              {tr("Use the private route instead")}
            </Button>
          )}
        </>
      ),
      check: <>{tr("Save the address, then click ")}<B>{tr("Test tunnel")}</B>{tr(". It should succeed.")}</>,
    },
    {
      id: "vpc",
      group: tr("Account"),
      title: tr("Create a private route to Mailto"),
      why: tr("A VPC Service lets the Worker reach this server through the tunnel, without a public address. It is free while Cloudflare has it in beta."),
      link: "https://dash.cloudflare.com/?to=/:account/workers/vpc",
      todo: [
        <>{tr("Open ")}<B>Workers VPC</B>{tr(", tab ")}<B>Services</B>{tr(", click ")}<B>Create</B>.</>,
        <>{tr("Name it ")}<Code>mailto</Code>{tr(" and choose the tunnel ")}{tunnel ? <B>{tunnel.name}</B> : tr("you added to Mailto")}.</>,
        <>Host <Code>localhost</Code>{tr(", type ")}<B>HTTP</B>{tr(", HTTP port ")}<Code>8787</Code>{tr(". Not 8788, because that is your inbox.")}</>,
        <>{tr("Click ")}<B>Create service</B>.</>,
      ],
      frames: [
        { menu: ["Workers VPC", "Services"], parts: [{ as: "tab", text: "Services" }, { as: "button", text: "Create", hit: true }], caption: tr("In the Services tab, click Create.") },
        { menu: ["Workers VPC", "Services"], parts: [{ as: "input", text: "Name", value: "mailto", hit: true }, { as: "input", text: "Tunnel", value: tunnel?.name ?? "mailto" }], caption: tr("Enter a name and choose the tunnel.") },
        { menu: ["Workers VPC", "Services"], parts: [{ as: "input", text: "Host or IP address", value: "localhost", hit: true }, { as: "input", text: "HTTP port", value: "8787" }, { as: "button", text: "Create service" }], caption: tr("Host localhost, port 8787, then create it.") },
      ],
      extra: (
        <>
          <Snippet label="Host" text="localhost" />
          <Snippet label="HTTP port" text="8787" />
          {tunnels.length > 0 && <TunnelChoice source={source} tunnel={tunnel} tunnels={tunnels} />}
          <Button
            type="button"
            variant="link"
            className="h-auto w-fit p-0"
            onClick={() => {
              setWantsPublic(true)
              go("route")
            }}
          >
            {tr("Use a public address instead")}
          </Button>
        </>
      ),
    },
    {
      id: "r2",
      group: tr("Account"),
      title: tr("Create an R2 bucket"),
      why: tr("R2 holds mail temporarily while this server is offline."),
      link: "https://dash.cloudflare.com/?to=/:account/r2/overview",
      todo: [
        <>{tr("Make sure the right account is open in the dashboard.")}</>,
        <>{tr("Open ")}<B>Storage & databases › R2</B>{tr(". If asked, complete the checkout. There is a free monthly allowance.")}</>,
        <>{tr("Click ")}<B>Create bucket</B>{tr(", name it ")}<Code>mailto-pending</Code>{tr(". Do not enable public access.")}</>,
      ],
      frames: [
        { menu: ["Storage & databases", "R2"], parts: [{ as: "text", text: tr("The first time, complete the checkout first") }, { as: "button", text: "Create bucket", hit: true }], caption: tr("Click Create bucket.") },
        { menu: ["Storage & databases", "R2"], parts: [{ as: "input", text: "Bucket name", value: "mailto-pending", hit: true }, { as: "button", text: "Create bucket" }], caption: tr("Enter this exact name, then create it.") },
      ],
      extra: <Snippet label={tr("Bucket name")} text="mailto-pending" />,
    },
    {
      id: "d1",
      group: tr("Account"),
      title: tr("Create a D1 database"),
      why: tr("D1 keeps track of mail that has not reached your server yet."),
      link: "https://dash.cloudflare.com/?to=/:account/workers/d1",
      todo: [
        <>{tr("Open ")}<B>Storage & databases › D1 SQL database</B>{tr(", click ")}<B>Create Database</B>{tr(", name it ")}<Code>mailto-queue</Code>.</>,
        <>{tr("Leave it empty. The Worker creates its own tables.")}</>,
      ],
      frames: [
        { menu: ["Storage & databases", "D1 SQL database"], parts: [{ as: "button", text: "Create Database", hit: true }], caption: tr("Click Create Database.") },
        { menu: ["Storage & databases", "D1 SQL database"], parts: [{ as: "input", text: "Name", value: "mailto-queue", hit: true }, { as: "button", text: "Create" }], caption: tr("Enter this exact name, then Create.") },
      ],
      extra: <Snippet label={tr("Database name")} text="mailto-queue" />,
    },
    {
      id: "worker",
      group: tr("Account"),
      title: tr("Create the Worker"),
      why: tr("The Worker receives mail from Cloudflare and passes it to this server."),
      link: "https://dash.cloudflare.com/?to=/:account/workers-and-pages",
      todo: [
        <>{tr("Open ")}<B>Workers & Pages</B>{tr(", click ")}<B>Create application</B>.</>,
        <>{tr("Choose ")}<B>Start with Hello World! › Get started</B>.</>,
        <>{tr("Name it ")}<Code>mailto-inbound</Code>{tr(", then ")}<B>Deploy</B>.</>,
      ],
      frames: [
        { menu: ["Workers & Pages"], parts: [{ as: "button", text: "Create application", hit: true }], caption: tr("Click Create application.") },
        { menu: ["Workers & Pages"], parts: [{ as: "row", text: "Start with Hello World!", value: "Get started", hit: true }, { as: "row", text: "Select a template" }], caption: tr("Choose Hello World.") },
        { menu: ["Workers & Pages"], parts: [{ as: "input", text: "Worker name", value: "mailto-inbound" }, { as: "button", text: "Deploy", hit: true }], caption: tr("Enter the name, then Deploy.") },
      ],
      extra: <Snippet label={tr("Worker name")} text="mailto-inbound" />,
    },
    {
      id: "bindings",
      group: tr("Account"),
      title: isPublic ? tr("Connect R2 and D1") : tr("Connect R2, D1 and the private route"),
      why: isPublic ? tr("So the Worker can use that bucket and database.") : tr("So the Worker can use that bucket and database, and reach this server."),
      todo: [
        <>{tr("In the Worker, open the tab ")}<B>Bindings › Add binding</B>.</>,
        <>{tr("Choose ")}<B>R2 bucket</B>. Variable name <Code>BUCKET</Code>, bucket <Code>mailto-pending</Code>.</>,
        <>{tr("Add another one, choose ")}<B>D1 database</B>. Variable name <Code>DB</Code>, database <Code>mailto-queue</Code>.</>,
        !isPublic && (
          <>{tr("Add another one, choose ")}<B>VPC Service</B>{tr(", not VPC Network")}. Variable name <Code>MAILTO</Code>, service <Code>mailto</Code>.</>
        ),
      ].filter(Boolean),
      frames: [
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "tab", text: "Bindings" }, { as: "button", text: "Add binding", hit: true }], caption: tr("In the Bindings tab, click Add binding.") },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "text", text: "R2 bucket" }, { as: "input", text: "Variable name", value: "BUCKET", hit: true }, { as: "input", text: "R2 bucket", value: "mailto-pending" }], caption: tr("BUCKET, all capitals.") },
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "text", text: "D1 database" }, { as: "input", text: "Variable name", value: "DB", hit: true }, { as: "input", text: "D1 database", value: "mailto-queue" }], caption: tr("Repeat for DB.") },
        ...(isPublic
          ? []
          : [{ menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "text" as const, text: "VPC Service" }, { as: "input" as const, text: "Variable name", value: "MAILTO", hit: true }, { as: "input" as const, text: "VPC service", value: "mailto" }], caption: tr("And for MAILTO.") }]),
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "tab", text: "Bindings" }, { as: "row", text: "BUCKET", value: "mailto-pending" }, { as: "row", text: "DB", value: "mailto-queue" }, ...(isPublic ? [] : [{ as: "row" as const, text: "MAILTO", value: "mailto" }])], caption: isPublic ? tr("You should end up with these two rows.") : tr("You should end up with these three rows.") },
      ],
    },
    {
      id: "code",
      group: tr("Account"),
      title: tr("Paste the Worker code"),
      why: isPublic
        ? tr("This code already contains the tunnel address and the secret for this account, so there is nothing else to fill in.")
        : tr("This code already contains the secret for this account, so there is nothing else to fill in."),
      todo: [
        <>{tr("In the Worker, click ")}<B>Edit code</B>.</>,
        <>{tr("Delete ")}<B>{tr("everything")}</B>{tr(" in it, then paste the code from the button below.")}</>,
        <>{tr("Click ")}<B>Deploy</B>.</>,
      ],
      frames: [
        { menu: ["Workers & Pages", "mailto-inbound"], parts: [{ as: "button", text: "Edit code", hit: true }], caption: tr("Click Edit code.") },
        { menu: ["mailto-inbound", "Edit code"], parts: [{ as: "code", text: 'return new Response("Hello World!")', hit: true }], caption: tr("Select all, then delete.") },
        { menu: ["mailto-inbound", "Edit code"], parts: [{ as: "code", text: '// src/relay.ts\nvar PREFIX = "pending/";\n...' }, { as: "button", text: "Deploy", hit: true }], caption: tr("Paste the Mailto code, then Deploy.") },
      ],
      extra: isPublic && !hostname ? (
        hostForm
      ) : secret ? (
        <>
          <Snippet label={tr("Worker code")} text={workerCode(isPublic ? hostname : "", secret)} hidden />
          <p role="status" className="text-sm">
            {tr("The code is ready to copy and is only for this account. Do not share it, because it contains a secret.")}
          </p>
        </>
      ) : (
        <SecretForm source={source} onSecret={onSecret} />
      ),
    },
    {
      id: "cron",
      group: tr("Account"),
      title: tr("Add the schedules"),
      why: tr("These schedules resend waiting mail. Without them, mail that arrives while your server is offline is never delivered."),
      todo: [
        <>{tr("In the Worker, open ")}<B>Settings › Triggers › Cron Triggers</B>.</>,
        <>{tr("Add both schedules below, one at a time.")}</>,
        <>{tr("In ")}<B>Settings › Domains & Routes</B>{tr(", turn off ")}<Code>workers.dev</Code>{tr(". This Worker does not need a web address.")}</>,
      ],
      frames: [
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Cron Triggers" }, { as: "input", text: "Cron expression", value: "* * * * *", hit: true }], caption: tr("First schedule: every minute.") },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Cron Triggers" }, { as: "row", text: "* * * * *" }, { as: "input", text: "Cron expression", value: "17 * * * *", hit: true }], caption: tr("Second schedule: every hour.") },
        { menu: ["mailto-inbound", "Settings"], parts: [{ as: "text", text: "Domains & Routes" }, { as: "toggle", text: "workers.dev", hit: true }], caption: tr("Turn off workers.dev.") },
      ],
      extra: (
        <>
          <Snippet label={tr("Schedule 1")} text="* * * * *" />
          <Snippet label={tr("Schedule 2")} text="17 * * * *" />
        </>
      ),
    },
    {
      id: "register",
      group: "Domain",
      title: tr("Who uses this domain?"),
      why: tr("Mail to an address that is not in Mailto is rejected, so create the addresses first."),
      todo: [
        <><B>{tr("Add person")}</B>{tr(": type a name, and the email is created for you.")}</>,
        <><B>{tr("Shared address")}</B>{tr(": for mail that several people read, for example ")}<Code>{tr("hello")}</Code>.</>,
      ],
      extra: <DomainPeople domain={domain} />,
    },
    {
      id: "onboard",
      group: "Domain",
      title: tr("Turn on Email Routing"),
      why: tr("Cloudflare starts receiving mail for this domain."),
      link: "https://dash.cloudflare.com/?to=/:account/email-service/routing",
      todo: [
        <><B>{tr("Check first:")}</B>{tr(" if this domain still receives mail at Google Workspace, Zoho or cPanel, incoming mail moves to Mailto.")}</>,
        <>{tr("Open ")}<B>Compute › Email Service › Email Routing</B>{tr(", click ")}<B>Onboard Domain</B>.</>,
        <>{tr("Choose the domain, check the DNS records that will be added, then ")}<B>Done</B>.</>,
      ],
      frames: [
        { menu: ["Compute", "Email Service", "Email Routing"], parts: [{ as: "button", text: "Onboard Domain", hit: true }], caption: tr("Click Onboard Domain.") },
        { menu: ["Compute", "Email Service", "Email Routing"], parts: [{ as: "input", text: "Domain", value: domain, hit: true }], caption: tr("Choose the domain.") },
        { menu: ["Compute", "Email Service", "Email Routing"], parts: [{ as: "row", text: "MX", value: "mx.cloudflare.net" }, { as: "row", text: "TXT", value: "v=spf1 ..." }, { as: "button", text: "Done", hit: true }], caption: tr("Check the records, then Done.") },
      ],
    },
    {
      id: "catchall",
      group: "Domain",
      title: tr("Send all mail to the Worker"),
      why: tr("The catch-all receives every address in the domain. Mailto decides which ones are accepted."),
      link: "https://dash.cloudflare.com/?to=/:account/email-service/routing",
      todo: [
        <>{tr("Open that domain, tab ")}<B>Routing Rules</B>.</>,
        <>{tr("Turn on ")}<B>Catch-all rule</B>.</>,
        <>Action <B>Send to a Worker</B>{tr(", choose ")}<Code>mailto-inbound</Code>{tr(", then ")}<B>Save</B>.</>,
        <>{tr("If there are older rules for single addresses, delete them or point them to the Worker too, because they come first.")}</>,
      ],
      frames: [
        { menu: ["Email Routing", domain], parts: [{ as: "tab", text: "Routing Rules" }, { as: "toggle", text: "Catch-all rule", hit: true }], caption: tr("Turn on the catch-all rule.") },
        { menu: ["Email Routing", domain], parts: [{ as: "toggle", text: "Catch-all rule", on: true }, { as: "input", text: "Action", value: "Send to a Worker", hit: true }], caption: tr("Choose Send to a Worker.") },
        { menu: ["Email Routing", domain], parts: [{ as: "input", text: "Destination", value: "mailto-inbound" }, { as: "button", text: "Save", hit: true }], caption: tr("Choose mailto-inbound, then Save.") },
      ],
    },
    {
      id: "test",
      group: "Domain",
      title: tr("Send a test email"),
      why: tr("Makes sure everything is connected."),
      todo: [
        <>{tr("From another account, such as Gmail, send a message to an address that is ")}<B>{tr("registered")}</B>{tr(". It should arrive within seconds.")}</>,
        <>{tr("Also send one to an address that ")}<B>{tr("does not exist")}</B>{tr(". The sender should get a failure notice saying ")}<Code>Address not found</Code>.</>,
      ],
      extra: (
        <>
          <p role="status" className="flex items-center gap-3 rounded-xl border p-4 text-sm">
            <StatusIcon tone={props.domain.last_mail ? "ok" : "wait"} className="size-7" />
            {props.domain.last_mail ? (
              <span>
                <B>{domain}{tr(" is connected.")}</B>{tr(" Last email arrived ")}{ago(props.domain.last_mail)}.
              </span>
            ) : (
              <span>
                <B>{tr("Waiting for the first email to ")}{domain}.</B>{tr(" This page updates by itself as soon as it arrives.")}
              </span>
            )}
          </p>
          <p className="text-sm">
            {tr("Nothing arriving? Run this in D1 › ")}<Code>mailto-queue</Code> › Console:
          </p>
          <Snippet label={tr("Show the queue")} text="SELECT rcpt_to, attempts, last_error FROM queue;" />
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]">
            <dt className="font-medium">wrong secret</dt>
            <dd className="text-muted-foreground">{tr("Wrong secret. The Worker runs old code. In Tunnels, choose Worker code on this account, then paste the new one.")}</dd>
            <dt className="font-medium">not an answer from the local server</dt>
            <dd className="text-muted-foreground">{tr("Not an answer from your server. The tunnel is down, the Service URL is wrong, or Access refused it.")}</dd>
            <dt className="font-medium">binding MAILTO is missing</dt>
            <dd className="text-muted-foreground">{tr("The Worker has no VPC Service with the variable name MAILTO. Add it in Bindings.")}</dd>
            <dt className="font-medium">destination_unavailable, connection_refused</dt>
            <dd className="text-muted-foreground">{tr("The VPC Service cannot reach Mailto. Check that the tunnel is connected, the host is localhost and the port is 8787.")}</dd>
            <dt className="font-medium">{tr("Empty queue")}</dt>
            <dd className="text-muted-foreground">{tr("The mail does not reach the Worker. Check the catch-all.")}</dd>
          </dl>
        </>
      ),
    },
  ]

  const steps = all.filter((s) => !skip.includes(s.id) && s.id !== (isPublic ? "vpc" : "route"))
  const groups = GROUPS.filter((g) => steps.some((s) => s.group === g.name))
  const first = steps.find((s) => !done.includes(s.id)) ?? steps[0]
  const index = Math.max(0, steps.findIndex((s) => s.id === (current ?? first.id)))
  const step = steps[index]

  const next = () => {
    save([...new Set([...done, step.id])])
    const following = steps[index + 1]
    if (following) go(following.id)
    else openSection("workspace", domain)
  }

  return (
    <div className="flex flex-col gap-4 @3xl:grid @3xl:grid-cols-[14rem_1fr] @3xl:items-start @3xl:gap-8">
      <select
        className="h-9 rounded-lg border border-input bg-background px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 @3xl:hidden"
        aria-label={tr("Choose a step")}
        value={step.id}
        onChange={(e) => go(e.target.value)}
      >
        {groups.map((g) => (
          <optgroup key={g.name} label={`${g.name} (${g.hint.toLowerCase()})`}>
            {steps.filter((s) => s.group === g.name).map((s) => (
              <option key={s.id} value={s.id}>
                {done.includes(s.id) ? "✓ " : ""}
                {steps.indexOf(s) + 1}. {s.title}
              </option>
            ))}
          </optgroup>
        ))}
      </select>
      <nav className="hidden flex-col gap-4 @3xl:flex" aria-label={tr("Steps")}>
        {groups.map((g) => (
          <div key={g.name}>
            <p className="px-2 text-sm font-semibold">
              {g.name} <span className="text-xs font-normal text-muted-foreground">{g.hint}</span>
            </p>
            <ol className="mt-1 flex flex-col">
              {steps.filter((s) => s.group === g.name).map((s) => (
                <li key={s.id}>
                  <button
                    type="button"
                    aria-current={s.id === step.id ? "step" : undefined}
                    onClick={() => go(s.id)}
                    className={cn(
                      "flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50",
                      s.id === step.id && "bg-muted font-medium"
                    )}
                  >
                    <span
                      className={cn(
                        "flex size-5 shrink-0 items-center justify-center rounded-full border text-xs",
                        done.includes(s.id) && "border-primary bg-primary text-primary-foreground"
                      )}
                    >
                      {done.includes(s.id) ? <CheckIcon className="size-3" aria-label={tr("Done")} /> : steps.indexOf(s) + 1}
                    </span>
                    {s.title}
                  </button>
                </li>
              ))}
            </ol>
          </div>
        ))}
      </nav>

      <article className="flex min-w-0 flex-col gap-5">
        <header className="flex flex-col gap-1">
          {index === 0 && skip.length > 1 && (
            <p className="mb-2 flex items-center gap-2 rounded-lg bg-muted p-3 text-sm">
              <StatusIcon tone="ok" />
              <span>
                {[tunnel && skip.includes("tunnel") && tr("Tunnel"), skip.includes("worker") && tr("{0} account", source.name)].filter(Boolean).join(tr(" and ")) || tr("Part of this")}{tr(" already set up. Only ")}{steps.length}{tr(" steps left.")}
              </span>
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            {tr("Step ")}{index + 1}{tr(" of ")}{steps.length} · {step.group}
          </p>
          <h2 ref={heading} tabIndex={-1} className="scroll-mt-12 text-xl font-semibold outline-none">
            {step.title}
          </h2>
          <p className="text-sm text-muted-foreground">{step.why}</p>
        </header>

        {step.frames && (
          <div className="flex flex-col gap-1.5">
            <GuideScene key={step.id} frames={step.frames} />
            <p className="text-xs text-muted-foreground">{tr("Illustration. The real Cloudflare pages may look a little different.")}</p>
          </div>
        )}

        <ol className="flex list-decimal flex-col gap-2 pl-5 text-sm marker:text-muted-foreground">
          {step.todo.map((t, i) => (
            <li key={i}>{t}</li>
          ))}
        </ol>
        {step.link && (
          <Button asChild variant="outline" className="w-fit">
            <a href={step.link} target="_blank" rel="noreferrer">
              <ExternalLinkIcon />{tr(" Open in Cloudflare")}
            </a>
          </Button>
        )}
        {step.extra && <div className="flex flex-col gap-4">{step.extra}</div>}
        {step.check && (
          <p className="rounded-lg border bg-muted/50 p-3 text-sm">
            <B>{tr("Check:")}</B> {step.check}
          </p>
        )}

        <footer className="flex flex-wrap items-center gap-2 border-t pt-4">
          <Button type="button" variant="outline" disabled={index === 0} onClick={() => go(steps[index - 1].id)}>
            {tr("Back")}
          </Button>
          <Button type="button" onClick={next}>
            {index === steps.length - 1 ? tr("Done") : tr("Done, continue")}
          </Button>
        </footer>
      </article>
    </div>
  )
}
