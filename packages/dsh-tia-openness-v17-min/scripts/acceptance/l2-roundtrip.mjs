/**
 * Judges one L2 round trip with the shipping comparator.
 *
 * The probe (`HMI_PROBE_MODE=l2-roundtrip`) produces `l2-before.xml` (the `none` export that was
 * handed to the import) and `l2-after.xml` (what TIA wrote back after the import). This script
 * decides the verdict with `src/hmi/read-back.ts` — the same code the L2 operators will be judged
 * by — instead of a hand-written diff, so "it round-trips" and "our comparator says it round-trips"
 * cannot drift apart.
 *
 * Usage (from the package directory):
 *
 *   node scripts/acceptance/l2-roundtrip.mjs --before <l2-before.xml> --after <l2-after.xml>
 *
 * Exit code: 0 when the verdict is `identical` or `semantically-identical` AND `totalChanges` is 0,
 * 1 otherwise. That is the acceptance criterion in `docs/HMI-L2-PRECONDITIONS.md` §6.
 */

import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { compareReadBack, readHmiShape } from '../../lib/hmi/read-back.js'

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) args[token.slice(2)] = true
    else {
      args[token.slice(2)] = next
      index += 1
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
if (typeof args.before !== 'string' || typeof args.after !== 'string') {
  console.error('usage: node scripts/acceptance/l2-roundtrip.mjs --before <xml> --after <xml> [--max-changes N]')
  process.exit(2)
}

const beforePath = resolve(args.before)
const afterPath = resolve(args.after)
const maxChanges = typeof args['max-changes'] === 'string' ? Number(args['max-changes']) : 40

/**
 * The copy is imported under a new name, and the comparator matches objects by their declared
 * name — so the root screen's name is the ONE intentional difference of this test. Everything
 * under it would otherwise be reported as 601 objects "only in before" plus the same 601 "only in
 * after". Normalising the root name back (and nothing else) leaves exactly the question the test
 * is supposed to answer: did the import change the content?
 *
 * `--keep-root-name` turns the normalisation off, to show what the raw comparison looks like.
 */
function normaliseRootName(xml, targetName) {
  const rootMatch = /<Hmi\.Screen\.Screen\s[^>]*>/.exec(xml)
  if (rootMatch === null) return xml
  const tail = xml.slice(rootMatch.index + rootMatch[0].length)
  const nameMatch = /<AttributeList>[\s\S]*?<Name>([^<]*)<\/Name>/.exec(tail)
  if (nameMatch === null) return xml
  const offset = rootMatch.index + rootMatch[0].length + nameMatch.index + nameMatch[0].length - nameMatch[1].length - '</Name>'.length
  if (xml.slice(offset, offset + nameMatch[1].length) !== nameMatch[1]) return xml
  return xml.slice(0, offset) + targetName + xml.slice(offset + nameMatch[1].length)
}

/**
 * The screen number is the other intentional difference, and it is the one the export format hides.
 *
 * A `none` export omits `<Number>` (the attribute is not part of the serialised set), while the
 * read-back of an imported screen *does* carry it, because TIA now has to store the number we
 * assigned. Comparing the two literally reports `Number` as "added by the import", which is true
 * and useless: the test asked for that number. When the before file had no `<Number>` at all,
 * drop it from the after file so the comparison stays about content.
 *
 * `--keep-number` turns this off.
 */
function dropScreenNumberWhenBeforeHadNone(beforeXml, afterXml) {
  const hasNumber = (xml) => /<AttributeList>[\s\S]*?<Number>\d+<\/Number>/.test(xml.slice(0, 4000))
  if (hasNumber(beforeXml)) return afterXml
  const root = /<Hmi\.Screen\.Screen\s[^>]*>/.exec(afterXml)
  if (root === null) return afterXml
  const tail = afterXml.slice(root.index + root[0].length)
  const list = /<AttributeList>([\s\S]*?)<\/AttributeList>/.exec(tail)
  if (list === null) return afterXml
  const number = /<Number>\d+<\/Number>\s*/.exec(list[1])
  if (number === null) return afterXml
  const start = root.index + root[0].length + list.index + list[0].indexOf(list[1]) + number.index
  return afterXml.slice(0, start) + afterXml.slice(start + number[0].length)
}

const beforeXml = readFileSync(beforePath, 'utf8')
let afterXml = readFileSync(afterPath, 'utf8')

const beforeRootName = /<Hmi\.Screen\.Screen\s[^>]*>[\s\S]*?<Name>([^<]*)<\/Name>/.exec(beforeXml)?.[1]
const afterRootName = /<Hmi\.Screen\.Screen\s[^>]*>[\s\S]*?<Name>([^<]*)<\/Name>/.exec(afterXml)?.[1]
const renamed = beforeRootName !== undefined && afterRootName !== undefined && beforeRootName !== afterRootName
if (renamed && args['keep-root-name'] !== true) {
  afterXml = normaliseRootName(afterXml, beforeRootName)
}
if (args['keep-number'] !== true) {
  afterXml = dropScreenNumberWhenBeforeHadNone(beforeXml, afterXml)
}

const report = compareReadBack(
  readHmiShape(beforePath, beforeXml),
  readHmiShape(afterPath, afterXml),
  { maxChanges },
)

const accepted = (report.verdict === 'identical' || report.verdict === 'semantically-identical') && report.totalChanges === 0

console.log(`before        : ${beforePath}`)
console.log(`after         : ${afterPath}`)
console.log(`verdict       : ${report.verdict}`)
console.log(`compared      : ${report.compared}`)
console.log(`equal         : ${report.equal}`)
console.log(`explained     : ${report.explainedByDefault}  (absences explained by a measured default)`)
console.log(`totalChanges  : ${report.totalChanges}`)
console.log(`objectsOnlyInBefore: ${report.objectsOnlyExpected.length}`)
console.log(`objectsOnlyInAfter : ${report.objectsOnlyActual.length}`)
console.log(`summary       : ${report.summary}`)

if (report.changes.length > 0) {
  console.log('\n--- changes ---')
  for (const change of report.changes) {
    console.log(`${change.kind.padEnd(20)} ${change.object}  .${change.element}.${change.property}  (line ${change.line})`)
    console.log(`  expected: ${JSON.stringify(change.expected)}`)
    console.log(`  actual  : ${JSON.stringify(change.actual)}`)
  }
  if (report.truncated) console.log(`(cut at ${maxChanges}; ${report.totalChanges} in total)`)
}
if (report.objectsOnlyExpected.length > 0) {
  console.log('\n--- objects only in the export before the import ---')
  for (const path of report.objectsOnlyExpected.slice(0, 20)) console.log(`  ${path}`)
}
if (report.objectsOnlyActual.length > 0) {
  console.log('\n--- objects only in the export after the import ---')
  for (const path of report.objectsOnlyActual.slice(0, 20)) console.log(`  ${path}`)
}

console.log(`\n${accepted ? 'ACCEPTED' : 'REJECTED'}: the L2 criterion is verdict ∈ {identical, semantically-identical} and totalChanges = 0.`)
process.exit(accepted ? 0 : 1)



