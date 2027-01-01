import { PencilIcon, PlusIcon, Trash2Icon } from "lucide-react"
import { useEffect, useState } from "react"

import { Field, FormError } from "@/components/field"
import { Menu, Panel, SELECT } from "@/components/settings-parts"
import { TagChip, TagDot } from "@/components/tag"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useSubmit } from "@/hooks/use-submit"
import { useWorkspace } from "@/hooks/use-workspace"
import { api, type Tag, type TagFilter } from "@/lib/api"
import { tr } from "@/lib/i18n"
import { flatTags, MAX_TAG_DEPTH, TAG_COLORS, tagPath, tagTree, type TagColor } from "@/lib/tags"
import { cn } from "@/lib/utils"

const COLORS = Object.keys(TAG_COLORS) as TagColor[]

function TagForm({ tag, suggested, onDone }: { tag?: Tag; suggested: TagColor; onDone?: () => void }) {
  const { tags, reloadTags } = useWorkspace()
  const [parent, setParent] = useState(tag?.parent ?? null)
  const [name, setName] = useState(tag?.name ?? "")
  const [picked, setPicked] = useState<TagColor | null>(tag?.color ?? null)
  const color = picked ?? suggested
  // Dirinya dan semua yang di bawahnya tidak bisa menjadi induk, begitu juga yang membuat susunannya terlalu dalam.
  const nodes = flatTags(tagTree(tags))
  const self = nodes.find((n) => n.tag.id === tag?.id)
  const own = self ? flatTags([self]) : []
  const height = self ? Math.max(...own.map((n) => n.depth)) - self.depth + 1 : 1
  const parents = nodes.filter((n) => !own.includes(n) && n.depth + 1 + height <= MAX_TAG_DEPTH)
  const form = useSubmit(async () => {
    await api.saveTag(tag?.id ?? null, name, color, parents.some((n) => n.tag.id === parent) ? parent : null)
    await reloadTags()
    setName("")
    setPicked(null)
    onDone?.()
  })
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault()
        void form.submit()
      }}
    >
      <div className="flex gap-2">
        <Input className="h-9" value={name} onChange={(e) => setName(e.target.value)} placeholder={tr("Nama tag, misalnya Tagihan")} aria-label={tr("Nama tag")} maxLength={30} required autoFocus={!!tag} />
        {onDone && (
          <Button type="button" variant="ghost" className="h-9" onClick={onDone}>
            {tr("Batal")}
          </Button>
        )}
        <Button type="submit" className="h-9" disabled={form.busy}>
          {tag ? tr("Simpan") : tr("Buat tag")}
        </Button>
      </div>
      {parents.length > 0 && (
        <label className="flex items-center gap-3 text-sm">
          <span className="shrink-0">{tr("Di bawah tag")}</span>
          <select className={SELECT} value={parent ?? ""} onChange={(e) => setParent(e.target.value ? Number(e.target.value) : null)}>
            <option value="">{tr("Tidak ada, tag utama")}</option>
            {parents.map((n) => (
              <option key={n.tag.id} value={n.tag.id}>
                {tagPath(tags, n.tag)}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="flex flex-wrap gap-1" role="group" aria-label={tr("Warna tag")}>
        {COLORS.map((c) => (
          <button
            key={c}
            type="button"
            aria-pressed={color === c}
            aria-label={TAG_COLORS[c].label}
            title={TAG_COLORS[c].label}
            onClick={() => setPicked(c)}
            className="flex size-8 items-center justify-center rounded-full border-2 border-transparent outline-none focus-visible:ring-3 focus-visible:ring-ring/50 aria-pressed:border-foreground"
          >
            <TagDot color={c} className="size-5" />
          </button>
        ))}
      </div>
      <FormError>{form.error}</FormError>
    </form>
  )
}

function describe(f: TagFilter) {
  return [f.sender && tr("Dari {0}", f.sender), f.recipient && tr("Ke {0}", f.recipient), f.words && tr("Berisi \"{0}\"", f.words)].filter(Boolean).join(" + ")
}

/** `editing`: filter yang diubah beserta tagnya. Kosong berarti membuat yang baru. */
function FilterForm({ tags, sender: initial = "", editing, onDone }: { tags: Tag[]; sender?: string; editing?: { tag: Tag; filter: TagFilter }; onDone?: () => void }) {
  const old = editing?.filter
  const { reloadTags } = useWorkspace()
  const [addresses, setAddresses] = useState<string[]>([])
  const [tag, setTag] = useState((editing?.tag ?? tags[0]).id)
  const [sender, setSender] = useState(old?.sender ?? initial)
  const [recipient, setRecipient] = useState(old?.recipient ?? "")
  const [words, setWords] = useState(old?.words ?? "")
  const [existing, setExisting] = useState(true)
  const [result, setResult] = useState<string | null>(null)
  useEffect(() => {
    api.addresses().then(setAddresses, () => undefined)
  }, [])
  const chosen = tags.some((t) => t.id === tag) ? tag : tags[0].id
  const form = useSubmit(async () => {
    setResult(null)
    const { tagged } = await api.saveTagFilter(old?.id ?? null, chosen, { sender, recipient, words, existing })
    await reloadTags()
    if (onDone) return onDone()
    setSender("")
    setRecipient("")
    setWords("")
    setResult(existing ? tr("Filter tersimpan. {0} email lama ikut diberi tag.", tagged) : tr("Filter tersimpan untuk email berikutnya."))
  })
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault()
        void form.submit()
      }}
    >
      <div className="grid gap-4 @lg:grid-cols-2">
        <Field label={tr("Pengirim")} value={sender} onChange={(e) => setSender(e.target.value)} placeholder={tr("nama@contoh.com atau @contoh.com")} maxLength={200} />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {tr("Alamat tujuan")}
          <select className={cn(SELECT, "font-normal")} value={recipient} onChange={(e) => setRecipient(e.target.value)}>
            <option value="">{tr("Semua alamatku")}</option>
            {/* Alamat yang sudah dilepas dari akun ini tetap tampil, supaya tidak diam-diam berubah. */}
            {[...new Set([...addresses, ...(recipient ? [recipient] : [])])].map((a) => (
              <option key={a}>{a}</option>
            ))}
          </select>
        </label>
        <Field label={tr("Kata di subjek atau isi")} value={words} onChange={(e) => setWords(e.target.value)} placeholder={tr("misalnya invoice")} maxLength={200} />
        <label className="flex flex-col gap-1.5 text-sm font-medium">
          {tr("Beri tag")}
          <select className={cn(SELECT, "font-normal")} value={chosen} onChange={(e) => setTag(Number(e.target.value))}>
            {flatTags(tagTree(tags)).map(({ tag: t }) => (
              <option key={t.id} value={t.id}>
                {tagPath(tags, t)}
              </option>
            ))}
          </select>
        </label>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" className="size-4 accent-primary" checked={existing} onChange={(e) => setExisting(e.target.checked)} />
          {tr("Terapkan juga ke email yang sudah ada")}
        </label>
        <div className="ml-auto flex gap-2">
          {onDone && (
            <Button type="button" variant="ghost" className="h-9" onClick={onDone}>
              {tr("Batal")}
            </Button>
          )}
          <Button type="submit" className="h-9" disabled={form.busy || !(sender.trim() || recipient || words.trim())}>
            {old ? null : <PlusIcon />} {old ? tr("Simpan") : tr("Tambah filter")}
          </Button>
        </div>
      </div>
      {old && <p className="text-xs text-muted-foreground">{tr("Tag yang sudah terpasang di email lama tidak dilepas.")}</p>}
      <FormError>{form.error}</FormError>
      {result && (
        <p role="status" className="text-sm text-muted-foreground">
          {result}
        </p>
      )}
    </form>
  )
}

function FilterRow({ tags, tag, filter }: { tags: Tag[]; tag: Tag; filter: TagFilter }) {
  const [editing, setEditing] = useState(false)
  const { reloadTags } = useWorkspace()
  const removal = useSubmit(async () => {
    await api.deleteTagFilter(filter.id)
    await reloadTags()
  })
  if (editing)
    return (
      <li className="p-4">
        <FilterForm tags={tags} editing={{ tag, filter }} onDone={() => setEditing(false)} />
      </li>
    )
  return (
    <li className="py-2 pr-2 pl-4 text-sm">
      <div className="flex items-center gap-3">
        <span className="min-w-0 flex-1 wrap-anywhere">{describe(filter)}</span>
        <TagChip tag={tag} className="shrink-0" />
        <Button variant="ghost" size="icon" className="-mr-2" aria-label={tr("Ubah filter {0}", describe(filter))} onClick={() => setEditing(true)}>
          <PencilIcon />
        </Button>
        <Button variant="ghost" size="icon" disabled={removal.busy} aria-label={tr("Hapus filter {0}", describe(filter))} onClick={() => void removal.submit()}>
          <Trash2Icon />
        </Button>
      </div>
      <FormError>{removal.error}</FormError>
    </li>
  )
}

/** `sender`: pengirim dari email yang sedang dibuka, supaya filternya tinggal disimpan. */
export function SettingsTags({ sender }: { sender: string | null }) {
  const { tags, reloadTags, open } = useWorkspace()
  const [editing, setEditing] = useState<number | null>(null)
  const filters = tags.flatMap((tag) => tag.filters.map((filter) => ({ tag, filter })))
  return (
    <>
      <Panel boxed title={tr("Tag")} description={tr("Penanda untuk mengelompokkan email. Hanya kamu yang melihatnya.")}>
        {tags.length > 0 && (
          <ul className="divide-y rounded-xl border">
            {flatTags(tagTree(tags)).map(({ tag: t, depth }) => (
              <li key={t.id} className="text-sm">
                {editing === t.id ? (
                  <div className="p-4">
                    <TagForm tag={t} suggested={t.color} onDone={() => setEditing(null)} />
                  </div>
                ) : (
                  <div className="flex items-center gap-3 py-2 pr-2" style={{ paddingLeft: `${1 + depth * 1.5}rem` }}>
                    <TagDot color={t.color} />
                    <span className="min-w-0 flex-1 truncate font-medium">{t.name}</span>
                    <Menu
                      label={tr("Tindakan untuk {0}", t.name)}
                      items={[
                        { label: tr("Ubah"), run: () => setEditing(t.id) },
                        {
                          label: tr("Hapus"),
                          danger: true,
                          run: () =>
                            open({
                              kind: "confirm",
                              ask: {
                                title: tr("Hapus tag {0}?", t.name),
                                text: tags.some((c) => c.parent === t.id) ? tr("Filternya ikut terhapus. Tag di bawahnya naik menjadi tag utama, dan emailnya tetap ada.") : tr("Filternya ikut terhapus. Emailnya tetap ada."),
                                action: tr("Hapus"),
                                run: async () => {
                                  await api.deleteTag(t.id)
                                  await reloadTags()
                                },
                              },
                            }),
                        },
                      ]}
                    />
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
        <TagForm suggested={COLORS[tags.length % COLORS.length]} />
      </Panel>

      <Panel boxed title={tr("Filter otomatis")} description={tr("Email yang cocok langsung diberi tag saat datang. Kalau mengisi beberapa syarat, semuanya harus cocok.")}>
        {tags.length === 0 ? <p className="text-sm">{tr("Buat satu tag dulu di atas.")}</p> : <FilterForm key={sender} tags={tags} sender={sender ?? undefined} />}
        {filters.length > 0 && (
          <ul className="divide-y rounded-xl border">
            {filters.map(({ tag, filter }) => (
              <FilterRow key={filter.id} tags={tags} tag={tag} filter={filter} />
            ))}
          </ul>
        )}
      </Panel>
    </>
  )
}
