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
          title: dialog.member ? tr("Ubah orang") : tr("Tambah orang"),
          text: dialog.member ? tr("Ia hanya melihat email ke alamat miliknya.") : tr("Tulis namanya, emailnya dibuat sekalian."),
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
          title: tr("Cara masuk untuk {0}", dialog.member.name),
          text: tr("Pilih cara {0} masuk dan membuat password baru.", dialog.member.login),
          body: <AccessForm member={dialog.member} onDone={(granted) => open({ kind: "granted", granted })} />,
        }
      case "granted":
        return {
          title: tr("Kirim ke {0}", dialog.granted.name),
          text: tr("Tidak ditampilkan lagi setelah ditutup. Kirim lewat chat, bukan ke email barunya, karena ia belum bisa membukanya."),
          body: <GrantedAccess granted={dialog.granted} onAgain={() => open({ kind: "person", domain: dialog.granted.login.split("@")[1] })} />,
        }
      case "address":
        return {
          title: dialog.address ?? tr("Tambah alamat"),
          text: dialog.address ? tr("Pilih orang yang boleh membaca email ke alamat ini.") : tr("Untuk dipakai bersama, misalnya sales atau halo."),
          body: data ? <AddressForm data={data} address={dialog.address} domain={dialog.domain} onDone={onClose} /> : waiting,
        }
      case "account":
        return { title: tr("Ubah akun Cloudflare"), text: tr("Mailto tidak meminta password Cloudflare-mu."), body: <AccountForm source={dialog.source} onDone={onClose} /> }
      case "secret":
        return {
          title: tr("Tempel ini di Cloudflare"),
          text: tr("Hanya ditampilkan sekali. Kalau terlewat, buat secret baru dari menu akunnya."),
          body: <SecretResult source={dialog.source} secret={dialog.secret} />,
        }
      case "tunnel":
        return {
          title: dialog.tunnel ? tr("Jalur masuk {0}", dialog.tunnel.name) : tr("Pasang jalur masuk"),
          text: tr("Jalan dari Cloudflare ke server ini. Di Cloudflare namanya Tunnel, dan satu cukup untuk semua akun."),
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
