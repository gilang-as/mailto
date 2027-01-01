// Keeps both languages complete: web text, server messages and the {0} placeholders.
import { expect, test } from "bun:test"
import { readFileSync } from "node:fs"
import { Glob } from "bun"
import { ID, SERVER } from "../web/src/lib/id"

const root = `${import.meta.dir}/../`
const read = (dir: string, pattern: string) => [...new Glob(pattern).scanSync(root + dir)].map((f) => readFileSync(`${root}${dir}/${f}`, "utf8"))
const web = read("web/src", "**/*.{ts,tsx}").filter((s) => !s.includes("export const ID:"))
const keys = web.flatMap((s) => [...s.matchAll(/\btr\(\s*("(?:[^"\\]|\\.)*")/g)].map((m) => (JSON.parse(m[1]) as string).trim()))

test("every web text has a translation, and no translation is left over", () => {
  expect(keys.length).toBeGreaterThan(500)
  expect([...new Set(keys)].filter((k) => !Object.hasOwn(ID, k))).toEqual([])
  expect(Object.keys(ID).filter((k) => !keys.includes(k))).toEqual([])
})

test("both languages use the same {0} placeholders", () => {
  const marks = (s: string) => [...new Set(s.match(/\{\d\}/g))].sort().join()
  for (const [en, id] of [...Object.entries(ID), ...Object.entries(SERVER)]) for (const form of en.split("|")) expect([en, marks(form)]).toEqual([en, marks(id)])
})

test("every rejection message of the server has a translation", () => {
  // Only the Worker reads the answers of the ingest port, so they are not translated.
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
