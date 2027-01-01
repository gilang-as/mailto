import type { ReactNode } from "react"

import { AddressForm } from "@/components/address-form"
import { AccountForm, SecretResult, TunnelDetails, TunnelForm } from "@/components/connection-forms"
import { AccessForm, GrantedAccess, PersonForm } from "@/components/person-form"
import { Confirm } from "@/components/settings-parts"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { Skeleton } from "@/components/ui/skeleton"
import { useWorkspace, type DialogState } from "@/hooks/use-workspace"
import { tr } from "@/lib/i18n"

export function WorkspaceDialogs({ dialog, onClose }: { dialog: DialogState | null; onClose: () => void }) {
  const { data, status, reload, open } = useWorkspace()
  if (!dialog) return null
  if (dialog.kind === "confirm") return <Confirm key={dialog.ask.title} ask={dialog.ask} onClose={onClose} />

  const waiting = <Skeleton className="h-40 w-full" />
  const view = (): { title: string; text: string; body: ReactNode } => {
    switch (dialog.kind) {
      case "person":
        return {
          title: dialog.member ? tr("Edit person") : tr("Add person"),
          text: dialog.member ? tr("They only see mail sent to their own addresses.") : tr("Type a name, and the email is created with it."),
          body: data ? (
            <PersonForm
              data={data}
              member={dialog.member}
              domain={dialog.domain}
              address={dialog.address}
              onDone={(granted) => (granted ? open({ kind: "granted", granted }) : onClose())}
            />
          ) : (
            waiting
          ),
        }
      case "access":
        return {
          title: tr("Sign-in access for {0}", dialog.member.name),
          text: tr("Choose how {0} signs in and creates a new password.", dialog.member.login),
          body: <AccessForm member={dialog.member} onDone={(granted) => open({ kind: "granted", granted })} />,
        }
      case "granted":
        return {
          title: tr("Send to {0}", dialog.granted.name),
          text: tr("This is not shown again after you close it. Send it by chat, not to the new email, because they cannot open that yet."),
          body: <GrantedAccess granted={dialog.granted} onAgain={() => open({ kind: "person", domain: dialog.granted.login.split("@")[1] })} />,
        }
      case "address":
        return {
          title: dialog.address ? tr("Edit {0}", dialog.address) : tr("Create group"),
          text: tr("One address read by several people, such as tech or cs."),
          body: data ? <AddressForm data={data} address={dialog.address} domain={dialog.domain} onDone={onClose} /> : waiting,
        }
      case "account":
        return { title: tr("Edit Cloudflare account"), text: tr("Mailto never asks for your Cloudflare password."), body: <AccountForm source={dialog.source} onDone={onClose} /> }
      case "secret":
        return {
          title: tr("Paste this in Cloudflare"),
          text: tr("Shown only once. If you miss it, click Worker code again in Tunnels."),
          body: <SecretResult source={dialog.source} secret={dialog.secret} />,
        }
      case "tunnel":
        return {
          title: dialog.tunnel ? tr("Tunnel {0}", dialog.tunnel.name) : tr("Add a tunnel"),
          text: tr("The way from Cloudflare to this server. One is enough for all accounts."),
          body: dialog.tunnel ? (
            <TunnelDetails tunnel={dialog.tunnel} onDone={onClose} />
          ) : (
            <TunnelForm
              tunnel={null}
              count={status?.tunnels?.length ?? 0}
              onSaved={async () => {
                onClose()
                await reload()
              }}
            />
          ),
        }
    }
  }
  const { title, text, body } = view()
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[92svh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle className="pr-6 wrap-anywhere">{title}</DialogTitle>
          <DialogDescription>{text}</DialogDescription>
        </DialogHeader>
        {body}
      </DialogContent>
    </Dialog>
  )
}
