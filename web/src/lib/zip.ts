// ZIP tanpa kompresi, cukup untuk mengunduh semua lampiran sekaligus. Lampiran umumnya sudah terkompresi.
const TABLE = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1
  return n
})
function crc32(data: Uint8Array) {
  let c = 0xffffffff
  for (const b of data) c = TABLE[(c ^ b) & 255] ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

/** Nama file tanpa folder, dan tidak ada yang kembar. */
export function uniqueNames(names: string[]) {
  const used = new Set<string>()
  return names.map((raw) => {
    const name = raw.replace(/[/\\:*?"<>|]/g, "_").replace(/^\.+/, "_") || "file"
    const dot = name.lastIndexOf(".")
    const [base, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, ""]
    let out = name
    for (let n = 2; used.has(out.toLowerCase()); n++) out = `${base} (${n})${ext}`
    used.add(out.toLowerCase())
    return out
  })
}

export function zip(files: { name: string; data: Uint8Array<ArrayBuffer> }[]): Blob {
  const names = uniqueNames(files.map((f) => f.name))
  const parts: Uint8Array<ArrayBuffer>[] = []
  const index: Uint8Array<ArrayBuffer>[] = []
  let offset = 0
  files.forEach(({ data }, i) => {
    const name = new TextEncoder().encode(names[i])
    const crc = crc32(data)
    // Bagian yang sama di kedua catatan: versi, nama UTF-8, tanpa kompresi, tanggal 1 Januari 1980.
    const common = (v: DataView, at: number) => {
      v.setUint16(at, 20, true)
      v.setUint16(at + 2, 0x0800, true)
      v.setUint16(at + 8, 0x21, true)
      v.setUint32(at + 10, crc, true)
      v.setUint32(at + 14, data.length, true)
      v.setUint32(at + 18, data.length, true)
      v.setUint16(at + 22, name.length, true)
    }
    const local = new DataView(new ArrayBuffer(30))
    local.setUint32(0, 0x04034b50, true)
    common(local, 4)
    const central = new DataView(new ArrayBuffer(46))
    central.setUint32(0, 0x02014b50, true)
    central.setUint16(4, 20, true)
    common(central, 6)
    central.setUint32(42, offset, true)
    parts.push(new Uint8Array(local.buffer), name, data)
    index.push(new Uint8Array(central.buffer), name)
    offset += 30 + name.length + data.length
  })
  const size = index.reduce((n, p) => n + p.length, 0)
  const end = new DataView(new ArrayBuffer(22))
  end.setUint32(0, 0x06054b50, true)
  end.setUint16(8, files.length, true)
  end.setUint16(10, files.length, true)
  end.setUint32(12, size, true)
  end.setUint32(16, offset, true)
  return new Blob([...parts, ...index, new Uint8Array(end.buffer)], { type: "application/zip" })
}
