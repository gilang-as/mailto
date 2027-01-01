import { EllipsisVerticalIcon, PlusIcon } from "lucide-react"
import { useState } from "react"

import { Field, FormError } from "@/components/field"
import { Technical } from "@/components/settings-overview"
import { Confirm, CopyField, Panel, SELECT, StatusIcon, type Ask, type Tone } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from "@/components/ui/dropdown-menu"
import { Skeleton } from "@/components/ui/skeleton"
import { useSubmit } from "@/hooks/use-submit"
import { api, type Source, type Status, type Tunnel } from "@/lib/api"
import { ago } from "@/lib/format"
import { isUp, neverSeen, tunnelProblem } from "@/lib/health"

export function targetsText(hostname: string, secret: string) {
  return JSON.stringify([{ url: `https://${hostname}/ingest`, secret }])
}

export const cleanHost = (host: string) => host.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/\/.*$/, "")

export function TunnelForm({ tunnel, count, onSaved }: { tunnel: Tunnel | null; count: number; onSaved: () => Promise<void> }) {
  const [name, setName] = useState(tunnel?.name ?? (count === 0 ? "utama" : `cadangan-${count}`))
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
        label="Token dari Cloudflare"
        hint={
          tunnel
            ? "Kosongkan kalau tidak diganti."
            : "Di halaman tunnel Cloudflare, salin perintah pemasangannya. Tempel semuanya di sini, Mailto mengambil tokennya sendiri."
        }
        type="password"
        placeholder="sudo cloudflared service install eyJ..."
        value={token}
        onChange={(e) => setToken(e.target.value)}
        autoComplete="off"
        required={!tunnel}
      />
      <Field
        label="Alamat jalur"
        hint="Alamat yang kamu buat di tab Routes pada tunnel itu. Boleh diisi nanti."
        placeholder="mail-in.domainku.com"
        value={hostname}
        onChange={(e) => setHostname(e.target.value)}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
      />
      <Field label="Nama" hint="Hanya untuk kamu." value={name} onChange={(e) => setName(e.target.value)} maxLength={50} autoComplete="off" required />
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        {tunnel ? "Simpan" : "Sambungkan"}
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
        {test.busy ? "Mengetes..." : "Tes jalur"}
      </Button>
      <span role="status" className="min-w-0 flex-1">
        {result && (
          <span className="flex items-start gap-1.5">
            <StatusIcon tone={result.ok ? "ok" : "bad"} className="mt-0.5 size-4" />
            {result.ok ? "Berhasil. Mailto bisa dihubungi lewat internet." : result.problem}
          </span>
        )}
      </span>
      <FormError>{test.error}</FormError>
    </div>
  )
}

function tunnelState(t: Tunnel): { tone: Tone; text: string } {
  if (isUp(t)) return { tone: "ok", text: `Tersambung ${ago(t.status!.since)}` }
  const problem = tunnelProblem(t)
  return problem ? { tone: "bad", text: problem } : { tone: "wait", text: "Sedang menyambung" }
}

function sourceState(s: Source): { tone: Tone; text: string } {
  if (s.renewing) return { tone: "wait", text: "Menunggu secret baru dipasang di Cloudflare. Yang lama masih berlaku." }
  if (neverSeen(s)) return { tone: "off", text: "Belum terhubung. Lanjutkan lewat panduan." }
  return { tone: "ok", text: `Terhubung, terakhir aktif ${ago(s.last_seen!)}` }
}

function Menu({ label, items }: { label: string; items: { label: string; danger?: boolean; run: () => void }[] }) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="icon" aria-label={label}>
          <EllipsisVerticalIcon />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-48">
        {items.map((i) => (
          <DropdownMenuItem key={i.label} variant={i.danger ? "destructive" : "default"} onSelect={i.run}>
            {i.label}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

function SourceForm({ source, onSaved }: { source: Source | null; onSaved: (secret: string | null) => Promise<void> }) {
  const [name, setName] = useState(source?.name ?? "")
  const form = useSubmit(async () => {
    if (source) {
      await api.admin.renameSource(source.id, name)
      await onSaved(null)
    } else await onSaved((await api.admin.addSource(name)).secret)
  })
  return (
    <form className="flex flex-col gap-4" onSubmit={form.submit}>
      <Field
        label="Nama akun"
        hint="Bebas, supaya kamu ingat akun yang mana. Misalnya: Toko, Kantor."
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={50}
        autoComplete="off"
        required
      />
      <FormError>{form.error}</FormError>
      <Button type="submit" disabled={form.busy}>
        {source ? "Simpan" : "Lanjut"}
      </Button>
    </form>
  )
}

/** Secret hanya tampil sekali, jadi langsung disusun menjadi teks yang siap ditempel. */
function SecretResult({ secret, tunnels, onGuide }: { secret: string; tunnels: Tunnel[]; onGuide: () => void }) {
  const known = tunnels.filter((t) => t.hostname)
  const [host, setHost] = useState(known[0]?.hostname ?? "")
  const clean = cleanHost(host)
  return (
    <div className="flex flex-col gap-4 text-sm">
      {known.length > 1 ? (
        <label className="flex flex-col gap-1.5 font-medium">
          Lewat jalur
          <select className={SELECT} value={host} onChange={(e) => setHost(e.target.value)}>
            {known.map((t) => (
              <option key={t.id} value={t.hostname}>
                {t.hostname}
              </option>
            ))}
          </select>
        </label>
      ) : (
        known.length === 0 && (
          <Field
            label="Alamat jalur"
            hint="Diperlukan untuk menyusun teks di bawah."
            placeholder="mail-in.domainku.com"
            value={host}
            onChange={(e) => setHost(e.target.value)}
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
          />
        )
      )}
      {clean && <CopyField label="Isi TARGETS" value={targetsText(clean, secret)} />}
      <ol className="flex list-decimal flex-col gap-1 pl-5 marker:text-muted-foreground">
        <li>Di Cloudflare, buka Worker mailto-inbound.</li>
        <li>
          Buka <strong>Settings › Variables and Secrets</strong>.
        </li>
        <li>
          Isi <strong>TARGETS</strong> dengan teks di atas, jenis Secret, lalu <strong>Deploy</strong>.
        </li>
      </ol>
      <Button variant="outline" onClick={onGuide}>
        Akun ini belum punya Worker? Buka panduan
      </Button>
    </div>
  )
}

export function SettingsConnections(props: { status: Status | null; onChanged: () => Promise<void>; onGuide: () => void }) {
  const { status, onChanged, onGuide } = props
  const [tunnel, setTunnel] = useState<Tunnel | "new" | null>(null)
  const [source, setSource] = useState<Source | "new" | null>(null)
  const [secret, setSecret] = useState<string | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  if (!status?.tunnels || !status.sources) return <Skeleton className="h-48 w-full" />
  const { tunnels, sources } = status
  const last = tunnels.length === 1
  return (
    <>
      {!status.storage && (
        <div className="flex gap-3 rounded-lg border border-destructive p-3 text-sm">
          <StatusIcon tone="bad" className="size-6" />
          <div>
            <h2 className="font-medium">Penyimpanan email tidak menyala</h2>
            <p className="text-muted-foreground">Jalankan perintah ini di folder Mailto pada server. Email yang tertahan masuk sendiri setelahnya.</p>
            <code className="mt-2 block rounded bg-muted p-2 font-mono text-xs select-all">docker compose up -d rustfs</code>
          </div>
        </div>
      )}
      <Panel
        title="Jalur masuk"
        description="Jalan dari Cloudflare ke server ini, tanpa membuka port. Satu jalur cukup untuk semua akun."
        action={
          <Button variant={tunnels.length === 0 ? "default" : "outline"} onClick={() => setTunnel("new")}>
            <PlusIcon /> {tunnels.length === 0 ? "Pasang" : "Tambah"}
          </Button>
        }
      >
        <ul className="divide-y rounded-lg border">
          {tunnels.map((t) => {
            const state = tunnelState(t)
            return (
              <li key={t.id} className="flex flex-col gap-3 p-3 text-sm">
                <div className="flex items-start gap-3">
                  <StatusIcon tone={state.tone} className="size-6" />
                  <div className="min-w-0 flex-1">
                    <h3 className="font-medium wrap-anywhere">{t.name}</h3>
                    <p className="text-muted-foreground">{state.text}</p>
                    {t.hostname && <p className="wrap-anywhere text-muted-foreground">{t.hostname}</p>}
                    {t.status?.last_error && <Technical text={t.status.last_error} />}
                  </div>
                  <Menu
                    label={`Menu jalur ${t.name}`}
                    items={[
                      { label: "Ubah", run: () => setTunnel(t) },
                      {
                        label: "Hapus",
                        danger: true,
                        run: () =>
                          setAsk({
                            title: `Hapus jalur ${t.name}?`,
                            text: last
                              ? "Ini satu-satunya jalur. Email baru akan menunggu di Cloudflare sampai ada jalur lagi."
                              : "Akun yang mengirim lewat jalur ini harus diarahkan ke jalur lain dulu.",
                            action: "Hapus",
                            run: async () => {
                              await api.admin.deleteTunnel(t.id)
                              await onChanged()
                            },
                          }),
                      },
                    ]}
                  />
                </div>
                {t.hostname ? (
                  <TestTunnel tunnel={t} />
                ) : (
                  <Button variant="outline" size="sm" className="w-fit" onClick={() => setTunnel(t)}>
                    Isi alamat jalur
                  </Button>
                )}
              </li>
            )
          })}
          {tunnels.length === 0 && <li className="p-3 text-sm text-muted-foreground">Belum ada jalur. Email belum bisa sampai ke sini.</li>}
        </ul>
      </Panel>

      <Panel
        title="Akun Cloudflare"
        description="Tempat domainmu terdaftar. Tambahkan satu untuk tiap akun yang kamu punya."
        action={
          <Button variant={sources.length === 0 ? "default" : "outline"} onClick={() => setSource("new")}>
            <PlusIcon /> Tambah
          </Button>
        }
      >
        <ul className="divide-y rounded-lg border">
          {sources.map((s) => {
            const state = sourceState(s)
            return (
              <li key={s.id} className="flex items-center gap-3 p-3 text-sm">
                <StatusIcon tone={state.tone} className="size-6" />
                <div className="min-w-0 flex-1">
                  <h3 className="font-medium wrap-anywhere">{s.name}</h3>
                  <p className="text-muted-foreground">{state.text}</p>
                </div>
                <Menu
                  label={`Menu akun ${s.name}`}
                  items={[
                    { label: "Ganti nama", run: () => setSource(s) },
                    {
                      label: "Buat secret baru",
                      run: () =>
                        setAsk({
                          title: `Buat secret baru untuk ${s.name}?`,
                          text: "Secret adalah kunci yang membuktikan email datang dari akunmu. Yang lama tetap berlaku sampai yang baru dipakai, jadi tidak ada email yang tertahan.",
                          action: "Buat",
                          run: async () => {
                            setSecret((await api.admin.renewSource(s.id)).secret)
                            await onChanged()
                          },
                        }),
                    },
                    {
                      label: "Hapus",
                      danger: true,
                      run: () =>
                        setAsk({
                          title: `Hapus akun ${s.name}?`,
                          text: "Email baru dari akun ini ditolak server dan tertahan di Cloudflare. Email yang sudah masuk tetap ada.",
                          action: "Hapus",
                          run: async () => {
                            await api.admin.deleteSource(s.id)
                            await onChanged()
                          },
                        }),
                    },
                  ]}
                />
              </li>
            )
          })}
          {sources.length === 0 && <li className="p-3 text-sm text-muted-foreground">Belum ada akun.</li>}
        </ul>
        <Button variant="outline" className="w-fit" onClick={onGuide}>
          Buka panduan bergambar
        </Button>
      </Panel>

      <Dialog open={tunnel !== null} onOpenChange={(o) => !o && setTunnel(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{tunnel === "new" ? "Pasang jalur masuk" : "Ubah jalur"}</DialogTitle>
            <DialogDescription>Di Cloudflare namanya Tunnel. Tokennya disimpan terenkripsi.</DialogDescription>
          </DialogHeader>
          {tunnel && (
            <TunnelForm
              tunnel={tunnel === "new" ? null : tunnel}
              count={tunnels.length}
              onSaved={async () => {
                setTunnel(null)
                await onChanged()
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={source !== null} onOpenChange={(o) => !o && setSource(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{source === "new" ? "Tambah akun Cloudflare" : "Ganti nama akun"}</DialogTitle>
            <DialogDescription>Mailto tidak meminta password Cloudflare-mu.</DialogDescription>
          </DialogHeader>
          {source && (
            <SourceForm
              source={source === "new" ? null : source}
              onSaved={async (s) => {
                setSource(null)
                setSecret(s)
                await onChanged()
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Dialog open={secret !== null} onOpenChange={(o) => !o && setSecret(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Tempel ini di Cloudflare</DialogTitle>
            <DialogDescription>Hanya ditampilkan sekali. Kalau terlewat, buat secret baru dari menu akunnya.</DialogDescription>
          </DialogHeader>
          {secret && (
            <SecretResult
              secret={secret}
              tunnels={tunnels}
              onGuide={() => {
                setSecret(null)
                onGuide()
              }}
            />
          )}
        </DialogContent>
      </Dialog>
      <Confirm key={ask?.title} ask={ask} onClose={() => setAsk(null)} />
    </>
  )
}
