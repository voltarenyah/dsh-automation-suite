/**
 * Is the TabIndex shift a *renumbering* (relative order kept, numbers compacted) or a
 * *reordering* (a user's tab order was actually lost)?
 *
 * That distinction decides whether an L2 operator may promise "the tab order you set survives":
 * if the order is preserved and only the numbers are compacted, the answer is yes and the
 * comparator may treat TabIndex as a normalised field; if the order changed, the answer is no and
 * this must become a documented L2 limitation.
 *
 *   node scripts/acceptance/l2-tabindex-order.mjs --before <xml> --after <xml>
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const argv = process.argv.slice(2)
const arg = (name) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : undefined
}

/** `ObjectName → TabIndex` for every object that declares one, in document order. */
function tabIndexMap(xml) {
  const map = new Map()
  const objectPattern = /<ObjectName>([^<]*)<\/ObjectName>/g
  // Walk object by object: every ObjectName is followed, within its own block, by its TabIndex.
  const blocks = xml.split('<Hmi.')
  for (const block of blocks) {
    const name = /<ObjectName>([^<]*)<\/ObjectName>/.exec(block)
    const tab = /<TabIndex>(-?\d+)<\/TabIndex>/.exec(block)
    if (name === null || tab === null) continue
    const key = name[1]
    const value = Number(tab[1])
    // Duplicate names exist (§3.9: `Bouton_11` appears twice); keep the first, then suffix.
    if (!map.has(key)) map.set(key, value)
    else {
      let suffix = 2
      while (map.has(`${key}~${suffix}`)) suffix += 1
      map.set(`${key}~${suffix}`, value)
    }
  }
  void objectPattern
  return map
}

const before = tabIndexMap(readFileSync(resolve(arg('before') ?? ''), 'utf8'))
const after = tabIndexMap(readFileSync(resolve(arg('after') ?? ''), 'utf8'))

const shared = [...before.keys()].filter((key) => after.has(key))
console.log(`objects with TabIndex: before=${before.size} after=${after.size} shared=${shared.length}`)

const beforeOrder = shared.slice().sort((a, b) => before.get(a) - before.get(b))
const afterOrder = shared.slice().sort((a, b) => after.get(a) - after.get(b))
const sameOrder = beforeOrder.every((key, index) => key === afterOrder[index])

console.log(`relative order preserved: ${sameOrder ? 'YES' : 'NO'}`)
if (!sameOrder) {
  for (let index = 0; index < beforeOrder.length; index += 1) {
    if (beforeOrder[index] === afterOrder[index]) continue
    console.log(`  position ${index}: before ${beforeOrder[index]} (${before.get(beforeOrder[index])}) vs after ${afterOrder[index]} (${after.get(afterOrder[index])})`)
    if (index > 12) break
  }
}

// The compaction rule: after[i] should be a gapless sequence in the same slots.
const afterSorted = shared.map((key) => after.get(key)).sort((a, b) => a - b)
const distinct = [...new Set(afterSorted)]
const contiguous = distinct.every((value, index) => index === 0 || value === distinct[index - 1] + 1)
console.log(`after values distinct: ${distinct.join(',')}`)
console.log(`after values contiguous: ${contiguous ? 'YES' : 'NO'}`)

const pairs = shared
  .map((key) => [before.get(key), after.get(key)])
  .filter(([from, to]) => from !== to)
const deltas = [...new Set(pairs.map(([from, to]) => from - to))]
console.log(`deltas: ${deltas.join(', ')}  (${pairs.length} object(s) renumbered)`)
