// Menjaga dua bahasa tetap lengkap: teks web, pesan server, dan isian {0}.
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { Glob } from "bun"
import { EN, SERVER } from "../web/src/lib/en"

const root = `${import.meta.dir}/../`
const read = (dir: string, pattern: string) => [...new Glob(pattern).scanSync(root + dir)].map((f) => readFileSync(`${root}${dir}/${f}`, "utf8"))
const web = read("web/src", "**/*.{ts,tsx}").filter((s) => !s.includes("export const EN:"))
const keys = web.flatMap((s) => [...s.matchAll(/\btr\(\s*("(?:[^"\\]|\\.)*")/g)].map((m) => (JSON.parse(m[1]) as string).trim()))

test("setiap teks web punya terjemahan, dan tidak ada terjemahan sisa", () => {
  expect(keys.length).toBeGreaterThan(500)
  expect([...new Set(keys)].filter((k) => !Object.hasOwn(EN, k))).toEqual([])
  expect(Object.keys(EN).filter((k) => !keys.includes(k))).toEqual([])
})

test("isian {0} sama di kedua bahasa", () => {
  const marks = (s: string) => [...new Set(s.match(/\{\d\}/g))].sort().join()
  for (const [id, en] of [...Object.entries(EN), ...Object.entries(SERVER)]) for (const form of en.split("|")) expect([id, marks(form)]).toEqual([id, marks(id)])
})

test("setiap pesan penolakan server punya terjemahan", () => {
  // Jawaban port ingest hanya dibaca Worker, jadi tidak diterjemahkan.
  const code = read("server/src", "!(ingest).rs").map((s) => s.split("#[cfg(test)]")[0]).join("\n")
  const found = [
    ...code.matchAll(/(?:Err|bad|reject|deny|denied|error|add|bail!|problem)\([^"\n]{0,60}"([A-Z][^"{}]+)"/g),
    ...code.matchAll(/const [A-Z_]+: &str = "([A-Z][a-z]+ [^"]+)"/g),
    ...code.matchAll(/StatusCode::[A-Z_]+,\s*"([^"{}]+)"/g),
    ...code.matchAll(/^\s*(?:Some\()?"([A-Z][a-z]+ [^"{}]+)"(?:\.into\(\))?\)?,?$/gm),
  ].map((m) => m[1])
  expect(found.length).toBeGreaterThan(50)
  expect([...new Set(found)].filter((k) => !Object.hasOwn(SERVER, k))).toEqual([])
})
