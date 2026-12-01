/**
 * Ad-hoc analysis of one round trip: what changed, grouped by property, with the TabIndex
 * pattern called out because that is the one difference the first real round trip produced.
 *
 * Not an acceptance script — `l2-roundtrip.mjs` decides the verdict. This one explains it.
 *
 *   node scripts/acceptance/l2-explain.mjs --before <xml> --after <xml>
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { compareReadBack, readHmiShape } from '../../lib/hmi/read-back.js'

const argv = process.argv.slice(2)
const arg = (name) => {
  const index = argv.indexOf(`--${name}`)
  return index >= 0 && argv[index + 1] !== undefined ? argv[index + 1] : undefined
}

const beforePath = resolve(arg('before') ?? '')
const afterPath = resolve(arg('after') ?? '')

function rootName(xml) {
  const match = /<Hmi\.Screen\.Screen\s[^>]*>[\s\S]*?<Name>([^<]*)<\/Name>/.exec(xml)
  return match?.[1]
}

function normaliseRootName(xml, target) {
  const root = /<Hmi\.Screen\.Screen\s[^>]*>/.exec(xml)
  if (root === null) return xml
  const tail = xml.slice(root.index + root[0].length)
  const name = /<AttributeList>[\s\S]*?<Name>([^<]*)<\/Name>/.exec(tail)
  if (name === null) return xml
  const offset = root.index + root[0].length + name.index + name[0].length - name[1].length - '</Name>'.length
  return xml.slice(0, offset) + target + xml.slice(offset + name[1].length)
}

const beforeXml = readFileSync(beforePath, 'utf8')
let afterXml = readFileSync(afterPath, 'utf8')
const beforeName = rootName(beforeXml)
const afterName = rootName(afterXml)
if (beforeName !== undefined && afterName !== undefined && beforeName !== afterName) {
  afterXml = normaliseRootName(afterXml, beforeName)
}

const report = compareReadBack(readHmiShape(beforePath, beforeXml), readHmiShape(afterPath, afterXml), {
  maxChanges: 5000,
})

console.log(`root name   : ${beforeName} (imported as ${afterName})`)
console.log(`verdict     : ${report.verdict}`)
console.log(`compared    : ${report.compared}  equal: ${report.equal}`)
console.log(`totalChanges: ${report.totalChanges}`)

const grouped = new Map()
for (const change of report.changes) {
  const key = `${change.kind} ${change.element}.${change.property}`
  grouped.set(key, (grouped.get(key) ?? 0) + 1)
}
console.log('\n--- grouped ---')
for (const [key, count] of [...grouped].sort((a, b) => b[1] - a[1])) console.log(`  ${String(count).padStart(4)} x ${key}`)

const tabIndex = report.changes.filter((change) => change.property === 'TabIndex')
if (tabIndex.length > 0) {
  const pairs = tabIndex.map((change) => [Number(change.expected), Number(change.actual)])
  const deltas = new Set(pairs.map(([from, to]) => from - to))
  const after = pairs.map(([, to]) => to).sort((a, b) => a - b)
  console.log('\n--- TabIndex ---')
  console.log(`  pairs        : ${pairs.map(([from, to]) => `${from}->${to}`).join(' ')}`)
  console.log(`  distinct deltas: ${[...deltas].join(', ')}`)
  console.log(`  after sorted : ${after.join(',')}`)
  console.log(`  contiguous   : ${after.every((value, index) => index === 0 || value === after[index - 1] + 1)}`)
  console.log(`  min after    : ${after[0]}`)
}

const number = report.changes.filter((change) => change.property === 'Number')
if (number.length > 0) {
  console.log('\n--- Number ---')
  for (const change of number) console.log(`  ${change.kind}: expected ${JSON.stringify(change.expected)} actual ${JSON.stringify(change.actual)}`)
}

const others = report.changes.filter((change) => change.property !== 'TabIndex' && change.property !== 'Number')
if (others.length > 0) {
  console.log('\n--- everything else ---')
  for (const change of others.slice(0, 40)) {
    console.log(`  ${change.kind} ${change.object}.${change.element}.${change.property}: ${JSON.stringify(change.expected)} -> ${JSON.stringify(change.actual)}`)
  }
} else {
  console.log('\n--- everything else: none ---')
}
