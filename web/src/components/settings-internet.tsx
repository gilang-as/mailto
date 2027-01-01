import { ExternalLinkIcon } from "lucide-react"
import { useState, type ReactNode } from "react"

import { Field, FormError } from "@/components/field"
import { CopyField, StatusIcon } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Skeleton } from "@/components/ui/skeleton"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api } from "@/lib/api"
import { cleanHost } from "@/lib/cloudflare"
import { isUp } from "@/lib/health"
import { cn } from "@/lib/utils"
import { fromServer, tr } from "@/lib/i18n"

function Step(props: { number: number; title: string; done: boolean; locked?: boolean; children: ReactNode }) {
  return (
    <li className={cn("flex gap-4 p-4 sm:p-5", props.locked && "text-muted-foreground")}>
      {props.done ? (
        <StatusIcon tone="ok" className="size-8" />
      ) : (
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full border text-sm font-medium">{props.number}</span>
      )}
      <div className="flex min-w-0 flex-1 flex-col gap-3 text-sm">
        <h2 className="pt-1 text-base font-semibold">
          {props.title}
          {props.done && <span className="sr-only">{tr(" (selesai)")}</span>}
        </h2>
        {props.children}
      </div>
    </li>
  )
}

export function SettingsInternet() {
  const { user, status, go, open, reload } = useWorkspace()
  const [typed, setTyped] = useState<string | null>(null)
  const [result, setResult] = useState<{ ok: boolean; problem: string | null } | null>(null)
  const inbox = status?.inbox
  const save = useSubmit(async () => {
    setResult(null)
    await api.admin.setInbox(cleanHost(typed ?? ""), inbox?.require_all ?? false)
    await reload()
    setTyped(null)
  })
  const policy = useSubmit(async () => {
    await api.admin.setInbox(inbox!.host, !inbox!.require_all)
    await reload()
  })
  const test = useSubmit(async () => {
    setResult(null)
    setResult(await api.admin.testInbox())
  })
  if (!inbox || !status.tunnels) return <Skeleton className="h-64 w-full" />

  const tunnel = status.tunnels.some(isUp)
  const host = typed ?? inbox.host
  const saved = inbox.host !== "" && cleanHost(host) === inbox.host
  const [sub, ...rest] = inbox.host.split(".")
  return (
    <>
      <section className="flex flex-wrap items-center gap-4 rounded-xl border p-4 sm:p-5" role="status">
        <StatusIcon tone={inbox.host ? "ok" : "off"} className="size-8" />
        <div className="min-w-48 flex-1">
          <h2 className="text-lg font-semibold wrap-anywhere">{inbox.host || tr("Hanya bisa dibuka dari jaringan sendiri")}</h2>
          <p className="text-sm text-muted-foreground">
            {inbox.host ? tr("Alamat ini diizinkan membuka inbox. Admin wajib memakai verifikasi dua langkah.") : tr("Ikuti empat langkah ini supaya inbox bisa dibuka dari mana saja.")}
          </p>
        </div>
        {inbox.host && (
          <Button
            variant="outline"
            onClick={() =>
              open({
                kind: "confirm",
                ask: {
                  title: tr("Tutup inbox dari internet?"),
                  text: tr("Inbox hanya bisa dibuka dari jaringan sendiri. Email tetap masuk seperti biasa. Pastikan kamu masih bisa membukanya dari sana."),
                  action: tr("Tutup"),
                  run: async () => {
                    await api.admin.setInbox("", false)
                    await reload()
                    setResult(null)
                  },
                },
              })
            }
          >
            {tr("Tutup")}
          </Button>
        )}
      </section>

      <ol className="divide-y rounded-xl border">
        <Step number={1} title={tr("Nyalakan verifikasi dua langkah")} done={user.totp}>
          <p className="text-muted-foreground">{tr("Dari internet siapa pun bisa mencoba menebak password, jadi akunmu perlu kunci kedua.")}</p>
          {!user.totp && (
            <Button className="w-fit" onClick={() => go("security")}>
              {tr("Buka Keamanan")}
            </Button>
          )}
        </Step>

        <Step number={2} title={tr("Tentukan alamatnya")} done={saved} locked={!user.totp}>
          <form className="flex max-w-lg flex-col gap-3" onSubmit={save.submit}>
            <div className="flex items-end gap-2">
              <div className="min-w-0 flex-1">
                <Field
                  label={tr("Alamat inbox")}
                  placeholder={tr("inbox.domainku.com")}
                  value={host}
                  onChange={(e) => setTyped(e.target.value)}
                  disabled={!user.totp}
                  autoCapitalize="none"
                  autoComplete="off"
                  spellCheck={false}
                  required
                />
              </div>
              <Button type="submit" disabled={!user.totp || saved || save.busy}>
                {saved ? tr("Tersimpan") : tr("Simpan")}
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">{tr("Harus berbeda dari alamat jalur email, dan domainnya ada di akun Cloudflare tempat tunnel dibuat.")}</p>
            <FormError>{save.error}</FormError>
          </form>
        </Step>

        <Step number={3} title={tr("Tambahkan di Cloudflare")} done={result?.ok === true} locked={!inbox.host}>
          {inbox.host ? (
            <>
              <ol className="flex list-decimal flex-col gap-1.5 pl-5">
                <li>
                  {tr("Buka ")}<strong>Networking › Tunnels</strong>{tr(", pilih tunnel yang dipakai Mailto.")}
                </li>
                <li>
                  Tab <strong>Routes › Add route › Published application</strong>.
                </li>
                <li>
                  Subdomain <strong>{sub}</strong>, domain <strong className="wrap-anywhere">{rest.join(".")}</strong>.
                </li>
                <li>
                  {tr("Isi Service URL di bawah, lalu ")}<strong>Add route</strong>{tr(". Jangan ubah route email yang sudah ada.")}
                </li>
              </ol>
              <div className="max-w-lg">
                <CopyField label="Service URL" value="http://127.0.0.1:8788" />
              </div>
              <Button variant="outline" className="w-fit" asChild>
                <a href="https://dash.cloudflare.com/?to=/:account/tunnels" target="_blank" rel="noreferrer">
                  <ExternalLinkIcon />{tr(" Buka di Cloudflare")}
                </a>
              </Button>
              {!tunnel && <p>{tr("Jalur masuk sedang tidak tersambung. Sambungkan dulu dari Workspace.")}</p>}
            </>
          ) : (
            <p>{tr("Langkahnya muncul setelah alamatnya disimpan.")}</p>
          )}
        </Step>

        <Step number={4} title={tr("Tes")} done={result?.ok === true} locked={!inbox.host}>
          <p className="text-muted-foreground">{tr("Mailto membuka alamatnya sendiri dari internet.")}</p>
          <Button variant="outline" className="w-fit" disabled={!inbox.host || test.busy} onClick={() => void test.submit()}>
            {test.busy ? tr("Mengetes...") : tr("Tes alamat")}
          </Button>
          <div role="status">
            {result && (
              <p className="flex items-start gap-2">
                <StatusIcon tone={result.ok ? "ok" : "bad"} /> <span>{result.ok ? tr("Berhasil. Link undangan baru memakai alamat ini.") : fromServer(result.problem ?? "")}</span>
              </p>
            )}
          </div>
          <FormError>{test.error}</FormError>
        </Step>
      </ol>

      {inbox.host && (
        <section className="flex flex-col gap-3 rounded-xl border p-4 text-sm sm:p-5">
          <label className="flex cursor-pointer items-start gap-3">
            <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={inbox.require_all} disabled={policy.busy} onChange={() => void policy.submit()} />
            <span>
              <span className="block font-medium">{tr("Wajibkan dua langkah untuk semua orang")}</span>
              <span className="block text-muted-foreground">
                {tr("Saat membuka dari internet, orang yang belum menyalakannya diminta memasangnya dulu. Untuk admin selalu wajib.")}
              </span>
            </span>
          </label>
          <FormError>{policy.error}</FormError>
        </section>
      )}
    </>
  )
}
