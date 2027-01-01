import type { BoopFace as Element, BoopFaceSkinSeries } from "boopface"
import { DicesIcon, RotateCcwIcon } from "lucide-react"
import { useEffect, useRef, useState } from "react"

import { FaceView, playFace } from "@/components/face"
import { FormError } from "@/components/field"
import { Avatar, SELECT } from "@/components/settings-parts"
import { Button } from "@/components/ui/button"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useSubmit } from "@/hooks/use-submit"
import { api, type User } from "@/lib/api"
import { ACTIONS, actionFor, COLORS, defaultFace, MOMENTS, NONE, randomFace, SHAPES, type Face } from "@/lib/face"
import { tr } from "@/lib/i18n"
import { cn } from "@/lib/utils"

const TABS = [
  ["shape", tr("Bentuk")],
  ["color", tr("Warna")],
  ["skin", tr("Motif")],
  ["play", tr("Ekspresi")],
  ["react", tr("Reaksi")],
] as const
type Skins = { series: readonly BoopFaceSkinSeries[]; info: Record<string, { titleEn: string; base: readonly string[] }> }

const CHIP =
  "rounded-lg border px-3 py-1.5 text-left text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-primary aria-pressed:bg-accent aria-pressed:font-medium"
const SWATCH =
  "size-10 rounded-full border outline-none hover:scale-110 focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:ring-2 aria-pressed:ring-primary aria-pressed:ring-offset-2 aria-pressed:ring-offset-background motion-safe:transition-transform"

function Check({ checked, onChange, children }: { checked: boolean; onChange: (on: boolean) => void; children: string }) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="size-4 accent-primary" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  )
}

/** Mengatur wajah sendiri. Contohnya langsung berubah, tetapi baru berlaku setelah disimpan. */
export function FaceEditor({ user, onSaved, onClose }: { user: User; onSaved: () => Promise<void>; onClose: () => void }) {
  const [face, setFace] = useState<Face>(user.face ?? defaultFace(user.login))
  const [tab, setTab] = useState<(typeof TABS)[number][0]>("shape")
  const [skins, setSkins] = useState<Skins>({ series: [], info: {} })
  const el = useRef<Element | null>(null)
  const stop = useRef<() => void>(() => undefined)
  useEffect(() => {
    void import("boopface").then((m) => setSkins({ series: m.SKIN_SERIES, info: m.SKINS }), () => undefined)
    return () => stop.current()
  }, [])
  const change = (part: Partial<Face>) => setFace((f) => ({ ...f, letter: false, ...part }))
  const play = (action: string) => {
    stop.current()
    if (el.current) stop.current = playFace(el.current, action)
  }
  const save = useSubmit(async () => {
    await api.setFace(face)
    await onSaved()
    onClose()
  })
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="flex max-h-[90svh] flex-col sm:max-w-2xl">
        <DialogHeader className="pr-10">
          <DialogTitle>{tr("Ubah wajah")}</DialogTitle>
          <DialogDescription>{tr("Coba elus dahinya, tarik kepalanya, atau tekan agak lama.")}</DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap items-center justify-center gap-4 rounded-xl border bg-muted/40 p-4">
          <div className="flex size-36 items-center justify-center">
            {face.letter ? (
              <Avatar name={user.name} className="size-28 text-5xl" />
            ) : (
              <FaceView
                face={face}
                size={128}
                onReady={(ready) => {
                  el.current = ready
                }}
              />
            )}
          </div>
          <div className="flex flex-col items-stretch gap-2">
            <Button onClick={() => setFace((f) => randomFace(f, skins.series.flatMap((s) => s.skins.map(Number))))}>
              <DicesIcon /> {tr("Buatkan acak")}
            </Button>
            <Button variant="outline" onClick={() => setFace(defaultFace(user.login))}>
              <RotateCcwIcon /> {tr("Wajah bawaan")}
            </Button>
            <Check checked={face.letter} onChange={(letter) => change({ letter })}>
              {tr("Pakai huruf saja")}
            </Check>
          </div>
        </div>
        <div className="flex max-w-full shrink-0 self-start overflow-x-auto rounded-lg border p-0.5" role="group" aria-label={tr("Bagian wajah")}>
          {TABS.map(([id, label]) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              onClick={() => setTab(id)}
              className="shrink-0 rounded-md px-2.5 py-1 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset aria-pressed:bg-accent aria-pressed:font-medium"
            >
              {label}
            </button>
          ))}
        </div>
        <div className="-mx-4 h-60 min-h-32 shrink overflow-y-auto px-4 py-1">
          {tab === "shape" && (
            <div className="flex flex-col gap-4">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {SHAPES.map(([id, label]) => (
                  <button key={id} type="button" className={CHIP} aria-pressed={!face.letter && face.shape === id} onClick={() => change({ shape: id })}>
                    {label}
                  </button>
                ))}
              </div>
              <Check checked={face.depth} onChange={(depth) => change({ depth })}>
                {tr("Tiga dimensi, kepalanya ikut menoleh")}
              </Check>
            </div>
          )}
          {tab === "color" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-3 p-1">
                {COLORS.map(([color, eyes]) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={tr("Warna {0}", color)}
                    aria-pressed={!face.letter && face.skin === null && face.color === color}
                    onClick={() => change({ color, eyes, skin: null })}
                    className={cn(SWATCH, "flex items-center justify-center gap-1")}
                    style={{ background: color }}
                  >
                    {[0, 1].map((i) => (
                      <span key={i} className="h-3 w-1.5 rounded-full" style={{ background: eyes }} />
                    ))}
                  </button>
                ))}
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2">
                  <input type="color" className="h-8 w-12 rounded border" value={face.color} onChange={(e) => change({ color: e.target.value, skin: null })} />
                  {tr("Warna kepala")}
                </label>
                <label className="flex items-center gap-2">
                  <input type="color" className="h-8 w-12 rounded border" value={face.eyes} onChange={(e) => change({ eyes: e.target.value })} />
                  {tr("Warna mata")}
                </label>
              </div>
            </div>
          )}
          {tab === "skin" && (
            <div className="flex flex-col gap-4">
              <button type="button" className={cn(CHIP, "self-start")} aria-pressed={face.skin === null} onClick={() => change({ skin: null })}>
                {tr("Tanpa motif")}
              </button>
              {skins.series.map((s) => (
                <section key={s.id} className="flex flex-col gap-2">
                  <h3 className="text-sm font-medium">{s.titleEn}</h3>
                  <div className="flex flex-wrap gap-3 p-1">
                    {s.skins.map((n) => (
                      <button
                        key={n}
                        type="button"
                        title={skins.info[n].titleEn}
                        aria-label={skins.info[n].titleEn}
                        aria-pressed={face.skin === Number(n)}
                        onClick={() => change({ skin: Number(n) })}
                        className={SWATCH}
                        style={{ background: `linear-gradient(145deg, ${[...skins.info[n].base, skins.info[n].base[0]].slice(0, Math.max(2, skins.info[n].base.length)).join(", ")})` }}
                      />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
          {tab === "play" && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {ACTIONS.map(([id, label]) => (
                <button key={id} type="button" className={CHIP} disabled={face.letter} onClick={() => play(id)}>
                  {label}
                </button>
              ))}
            </div>
          )}
          {tab === "react" && (
            <div className="flex flex-col gap-4">
              <div className="flex flex-wrap gap-x-6 gap-y-2">
                <Check checked={face.follow} onChange={(follow) => change({ follow })}>
                  {tr("Mengikuti kursor")}
                </Check>
                <Check checked={face.react} onChange={(react) => change({ react })}>
                  {tr("Bereaksi pada yang kamu lakukan")}
                </Check>
              </div>
              {face.react && (
                <ul className="divide-y rounded-lg border text-sm">
                  {MOMENTS.map(([id, label]) => (
                    <li key={id} className="flex items-center justify-between gap-3 px-3 py-2">
                      <label htmlFor={`react-${id}`}>{label}</label>
                      <select
                        id={`react-${id}`}
                        className={cn(SELECT, "w-44 shrink-0")}
                        value={actionFor(face, id)}
                        onChange={(e) => {
                          change({ reactions: { ...face.reactions, [id]: e.target.value } })
                          play(e.target.value)
                        }}
                      >
                        <option value={NONE}>{tr("Tidak bereaksi")}</option>
                        {ACTIONS.map(([a, name]) => (
                          <option key={a} value={a}>
                            {name}
                          </option>
                        ))}
                      </select>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
        <FormError>{save.error}</FormError>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            {tr("Batal")}
          </Button>
          <Button disabled={save.busy} onClick={() => void save.submit()}>
            {tr("Simpan")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
