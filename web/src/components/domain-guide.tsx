import { CheckIcon, PlusIcon, UserPlusIcon } from "lucide-react"

import { StatusIcon } from "@/components/settings-parts"
import { B, Code, Live, Snippet, StepGuide, type Step } from "@/components/step-guide"
import { Button } from "@/components/ui/button"
import { useWorkspace } from "@/hooks/use-workspace"
import type { DomainInfo, Source } from "@/lib/api"
import { ago } from "@/lib/format"
import { neverSeen } from "@/lib/health"
import { tr } from "@/lib/i18n"

/** The addresses in this domain, created without leaving the guide. */
function Addresses({ domain }: { domain: string }) {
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

/** What each domain needs, in an account that is already set up. */
export function DomainGuide({ domain: info, source }: { domain: DomainInfo; source: Source }) {
  const { data, go } = useWorkspace()
  const domain = info.name
  const routing = [{ label: tr("Open Email Routing in Cloudflare"), href: "https://dash.cloudflare.com/?to=/:account/email-service/routing" }]
  const steps: Step[] = [
    {
      id: "addresses",
      title: tr("Add addresses"),
      why: tr("Mail to an address that is not in Mailto is rejected, so create the addresses first."),
      todo: [
        <><B>{tr("Add person")}</B>{tr(": type a name, and the email is created for you.")}</>,
        <><B>{tr("Shared address")}</B>{tr(": for mail that several people read, for example ")}<Code>{tr("hello")}</Code>.</>,
      ],
      extra: <Addresses domain={domain} />,
      done: data?.addresses.some((a) => a.domain === domain) ?? false,
    },
    {
      id: "activate",
      title: tr("Turn on the domain"),
      why: tr("Cloudflare starts receiving mail for this domain and hands all of it to the Worker."),
      // Mail arrived, so this works. Otherwise only the person knows.
      done: info.last_mail ? true : undefined,
      links: routing,
      todo: [
        <><B>{tr("Check first:")}</B>{tr(" if this domain still receives mail at Google Workspace, Zoho or cPanel, incoming mail moves to Mailto.")}</>,
        <>{tr("Click ")}<B>Onboard Domain</B>{tr(", choose the domain, then ")}<B>Done</B>.</>,
        <>{tr("Open that domain, tab ")}<B>Routing Rules</B>{tr(", and turn on ")}<B>Catch-all rule</B>.</>,
        <>{tr("Change the action from Drop to ")}<B>Send to a Worker</B>{tr(", choose ")}<Code>mailto-inbound</Code>{tr(", then ")}<B>Save</B>.</>,
        <>{tr("If there are older rules for single addresses, delete them or point them to the Worker too, because they come first.")}</>,
      ],
      frames: [
        { menu: ["Email Service", "Email Routing"], parts: [{ as: "button", text: "Onboard Domain", hit: true }], caption: tr("Click Onboard Domain.") },
        { menu: ["Email Service", "Email Routing"], parts: [{ as: "input", text: "Domain", value: domain }, { as: "row", text: "MX", value: "mx.cloudflare.net" }, { as: "button", text: "Done", hit: true }], caption: tr("Check the records, then Done.") },
        { menu: ["Email Routing", domain], parts: [{ as: "tab", text: "Routing Rules" }, { as: "toggle", text: "Catch-all rule", hit: true }], caption: tr("Turn on the catch-all rule.") },
        { menu: ["Email Routing", domain], parts: [{ as: "toggle", text: "Catch-all rule", on: true }, { as: "input", text: "Action", value: "Send to a Worker", hit: true }, { as: "input", text: "Destination", value: "mailto-inbound" }], caption: tr("Choose Send to a Worker.") },
        { menu: ["Email Routing", domain], parts: [{ as: "input", text: "Destination", value: "mailto-inbound" }, { as: "button", text: "Save", hit: true }], caption: tr("Choose mailto-inbound, then Save.") },
      ],
    },
    {
      id: "test",
      title: tr("Send a test email"),
      why: tr("Makes sure everything is connected."),
      todo: [
        <>{tr("From another account, such as Gmail, send a message to an address that is ")}<B>{tr("registered")}</B>{tr(". It should arrive within seconds.")}</>,
        <>{tr("Also send one to an address that ")}<B>{tr("does not exist")}</B>{tr(". The sender should get a failure notice saying ")}<Code>Address not found</Code>.</>,
      ],
      extra: (
        <>
          <Live ok={!!info.last_mail}>
            {info.last_mail ? (
              <>
                <B>{domain}{tr(" is connected.")}</B>{tr(" Last email arrived ")}{ago(info.last_mail)}.
              </>
            ) : (
              <>
                <B>{tr("Waiting for the first email to ")}{domain}.</B>{tr(" This page updates by itself as soon as it arrives.")}
              </>
            )}
          </Live>
          <details className="text-sm">
            <summary className="w-fit cursor-pointer font-medium">{tr("Nothing arriving?")}</summary>
            <div className="mt-3 flex flex-col gap-3">
              <p>
                {tr("In Cloudflare, open D1 › ")}<Code>mailto-queue</Code>{tr(" › Console, and run this:")}
              </p>
              <Snippet label={tr("Show the queue")} text="SELECT rcpt_to, attempts, last_error FROM queue;" />
              <dl className="grid gap-x-4 gap-y-1.5 sm:grid-cols-[14rem_1fr]">
                <dt className="font-medium">{tr("Empty queue")}</dt>
                <dd className="text-muted-foreground">{tr("The mail does not reach the Worker. Check that the catch-all rule is on and sends to the Worker.")}</dd>
                <dt className="font-medium">binding MAILTO is missing</dt>
                <dd className="text-muted-foreground">{tr("The Worker has no VPC Service with the variable name MAILTO. Add it in Bindings.")}</dd>
                <dt className="font-medium">destination_unavailable, connection_refused</dt>
                <dd className="text-muted-foreground">{tr("The VPC Service cannot reach Mailto. Check that the tunnel is connected, the host is localhost and the port is 8787.")}</dd>
                <dt className="font-medium">wrong secret</dt>
                <dd className="text-muted-foreground">{tr("The Worker runs old code. Deploy the Worker code of this account again.")}</dd>
                <dt className="font-medium">not an answer from the local server</dt>
                <dd className="text-muted-foreground">{tr("Not an answer from your server. The tunnel is down, the Service URL is wrong, or Access refused it.")}</dd>
              </dl>
            </div>
          </details>
        </>
      ),
      done: !!info.last_mail,
    },
  ]
  return (
    <>
      {neverSeen(source) && (
        <div className="flex flex-wrap items-center gap-3 rounded-xl border p-4 text-sm">
          <StatusIcon tone="todo" className="size-7" />
          <p className="min-w-40 flex-1">{tr("The account {0} is not connected yet, so mail for this domain cannot arrive.", source.name)}</p>
          <Button variant="outline" onClick={() => go("connect", `setup:${source.id}`)}>
            {tr("Set up the account")}
          </Button>
        </div>
      )}
      <StepGuide storage={`domain:${domain}`} steps={steps} finish={tr("Done")} onFinish={() => go("workspace", domain)} />
    </>
  )
}
