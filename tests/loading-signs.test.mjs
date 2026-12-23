import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import test from 'node:test'

const root = new URL('../src/', import.meta.url)
// Plain strings are right here: the ring turns right beside them.
const besideRing = ['กำลังโหลดแผนที่…', 'กำลังหารถ…', 'กำลังหาคนขับ…', 'กำลังเลิกทำ…']

test('every waiting text ("กำลัง…") is shown with the turning ring', () => {
  const still = []
  let found = 0
  for (const file of readdirSync(root, { recursive: true }).filter(name => name.endsWith('.tsx'))) {
    const text = readFileSync(new URL(file.replaceAll('\\', '/'), root), 'utf8')
    for (const match of text.matchAll(/กำลัง[^'"`<>{}\n]*…/g)) {
      found++
      const before = text.slice(Math.max(0, match.index - 60), match.index)
      if (!/<(Busy|Loading)( [a-z]+)?>$/.test(before) && !besideRing.includes(match[0])) still.push(`${file}: ${match[0]}`)
    }
  }
  assert.ok(found > 40, `found ${found}`)
  assert.deepEqual(still, [])
})
