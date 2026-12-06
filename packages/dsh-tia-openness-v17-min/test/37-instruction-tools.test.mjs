/**
 * The instruction knowledge tools (issue #21, decisions D35/D36).
 *
 * The point of these two tools is a specific failure they must prevent: a model
 * asks for `Eq` because that is what it must write into the XML, while the help
 * page is titled `CMP ==`. If the search only knew the help titles, the most
 * common comparison instruction in an S7 program would be unfindable.
 *
 * The opposite failure matters just as much and is pinned here too: `Move` and
 * `S_Move` are different instructions, `Contact` and `NContact` are different
 * elements, and `Runtime` is not `RTM`. A globally case-insensitive lookup would
 * quietly resolve `s_move` to `Move` — so case folding happens only inside a
 * declared alias group, and the alias file is validated against that rule.
 *
 * Everything runs against the **shipped** index (1466 topics) rather than a
 * fixture: a fixture would keep passing after the real data drifted.
 */

import assert from 'node:assert/strict'
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { assertOutcomeMatchesSchema, createTestContext, executeTool, findTool, renderedText } from './helpers/harness.mjs'

const instructions = await import('../lib/instruction-tools.js')
const toolsModule = await import('../lib/tools.js')

/** The tools' bodies are not exported, so they are driven through the registry. */
async function invoke(name, args) {
  const harness = createTestContext()
  try {
    // Both tools are pure-local: they never reach the controller, so a stub that
    // fails loudly is enough to prove it.
    toolsModule.registerTools(harness.ctx, {
      request: async () => {
        throw new Error(`${name} must not talk to the controller`)
      },
      status: () => ({}),
      verbose: false,
      log: { debug() {}, info() {}, warn() {}, error() {} },
    })
    const definition = findTool(harness.definitions, name)
    const value = await executeTool(definition, args, {})
    assertOutcomeMatchesSchema(definition, value)
    return { value, text: renderedText(definition, args, value) }
  } finally {
    await harness.unload()
  }
}

// ---------------------------------------------------------------- the corpus

test('the shipped index and alias table load', () => {
  const corpus = instructions.loadCorpus()
  assert.ok(corpus.index.length > 1000, `index has ${corpus.index.length} topics`)
  assert.ok(corpus.aliases.groups.length > 40, `alias table has ${corpus.aliases.groups.length} groups`)
  for (const entry of corpus.index) assert.equal(entry.tiaVersion, 'V17')
})

test('a missing index fails with the command that rebuilds it', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'dsh-instructions-'))
  try {
    assert.throws(
      () => instructions.loadCorpus(empty),
      (error) => /instructions:build/.test(error.message),
      'the error names the rebuild command',
    )
  } finally {
    await rm(empty, { recursive: true, force: true })
  }
});

// --------------------------------------------------------------- the bridge

test('an XML element name reaches the help page titled differently', () => {
  const corpus = instructions.loadCorpus()
  const hits = instructions.searchInstructions(corpus, { query: 'Eq', language: 'LAD' })
  assert.ok(hits.length > 0, 'Eq finds something')
  const equal = hits.find((hit) => hit.name === 'CMP ==')
  assert.notEqual(equal, undefined, 'Eq resolves to the page titled "CMP =="')
  assert.equal(equal.matched, 'alias')
  assert.ok(equal.xmlNames.includes('Eq'), 'the hit reports the XML name that reaches it')
});

test('the alias lookup never folds a name across different instructions', () => {
  const corpus = instructions.loadCorpus()
  const lookup = instructions.aliasLookup(corpus.aliases)

  const move = lookup.get('MOVE') ?? []
  const stringMove = lookup.get('S_MOVE') ?? []
  assert.equal(move.length, 1)
  assert.equal(stringMove.length, 1)
  assert.notEqual(move[0], stringMove[0], 'Move and S_Move are different groups')
  assert.notEqual(move[0].topic, stringMove[0].topic, 'and point at different help pages')

  // The trap: a model writing `s_move` in lower case must not be answered with
  // `Move`. The two groups stay separate because case folds only inside a group.
  const contact = lookup.get('CONTACT') ?? []
  const edge = lookup.get('NCONTACT') ?? []
  assert.equal(contact.length, 1)
  assert.equal(edge.length, 1)
  assert.notEqual(contact[0], edge[0], 'Contact and NContact are different groups')
});

test('every alias topic exists in the shipped index', () => {
  const corpus = instructions.loadCorpus()
  const byName = new Map(corpus.index.map((entry) => [entry.name.toUpperCase(), entry]))
  for (const group of corpus.aliases.groups) {
    if (group.excluded === true) continue
    assert.equal(typeof group.topic, 'string', `${group.xml} names a topic`)
    assert.ok(byName.has(group.topic.toUpperCase()), `${group.xml} -> "${group.topic}" exists`)
  }
});

test('unconfirmed rows are marked, not silently mixed in with measured ones', () => {
  const corpus = instructions.loadCorpus()
  const unconfirmed = corpus.aliases.groups.filter((group) => group.unconfirmed === true)
  for (const group of unconfirmed) {
    assert.match(group.evidence ?? '', /corpus 0 uses/, `${group.xml} says it was not observed`)
  }
  const measured = corpus.aliases.groups.filter((group) => group.unconfirmed !== true && group.excluded !== true)
  assert.ok(measured.length > unconfirmed.length, 'most rows are measured')
});

// -------------------------------------------------------------- the search

test('an exact name outranks a prefix, which outranks a summary hit', () => {
  const corpus = instructions.loadCorpus()
  const hits = instructions.searchInstructions(corpus, { query: 'TON', language: 'LAD' })
  assert.equal(hits[0].name, 'TON', 'the exact title comes first')
  assert.equal(hits[0].matched, 'name')

  // "Add" is a title, and it also appears inside the summaries of other rows.
  const add = instructions.searchInstructions(corpus, { query: 'Add' })
  assert.equal(add[0].name, 'ADD', 'exact title wins over summary mentions')
});

test('language and cpu filters narrow the result', () => {
  const corpus = instructions.loadCorpus()
  const lad = instructions.searchInstructions(corpus, { query: 'TON', language: 'LAD' })
  assert.ok(lad.length > 0)
  for (const hit of lad) assert.ok(hit.languages.includes('LAD'), `${hit.name} offers LAD`)

  const modern = instructions.searchInstructions(corpus, { query: 'TON', cpu: 'S7-1500' })
  assert.ok(modern.length > 0)
  for (const hit of modern) assert.ok(hit.cpus.includes('S7-1500'), `${hit.name} covers S7-1500`)

  const none = instructions.searchInstructions(corpus, { query: 'TON', language: 'GRAPH' })
  assert.equal(none.length, 0, 'an editor no page lists returns nothing rather than everything')
});

test('the limit is honoured and hard-capped', () => {
  const corpus = instructions.loadCorpus()
  const one = instructions.searchInstructions(corpus, { query: 'a', limit: 1 })
  assert.equal(one.length, 1)

  const huge = instructions.searchInstructions(corpus, { query: 'a', limit: 10_000 })
  assert.ok(huge.length <= instructions.HARD_LIMIT, `capped at ${instructions.HARD_LIMIT}`)
});

test('a query that matches nothing returns an empty list with a hint', async () => {
  const { value, text } = await invoke('instruction_search', { query: 'zzz-no-such-instruction' })
  assert.equal(value.ok, true)
  assert.deepEqual(value.data.hits, [])
  assert.match(text, /the XML names differ/i, 'the summary explains the two namespaces')
});

test('search returns titles and scope, never page text', async () => {
  const { value } = await invoke('instruction_search', { query: 'TON', language: 'LAD' })
  const hit = value.data.hits[0]
  assert.equal(hit.name, 'TON')
  assert.equal(typeof hit.summary, 'string')
  assert.equal(hit.paragraphs, undefined, 'no parameter table rides along')
  assert.equal(hit.description, undefined, 'no prose rides along (D40)')
});

// ---------------------------------------------------------- the document

test('a document renders the parameter table with data types', async () => {
  const { value, text } = await invoke('instruction_doc', { name: 'TON', language: 'LAD' })
  assert.equal(value.ok, true)
  assert.equal(value.data.name, 'TON')
  assert.match(text, /Parameters \(\d+\)/)
  for (const pin of ['IN', 'PT', 'Q', 'ET']) assert.match(text, new RegExp(`\\b${pin}\\b`), `${pin} is in the table`)
  assert.match(text, /TIME/, 'the data type column survives the colspan header')
});

test('a footnote printed inside the table is not offered as a pin', () => {
  const corpus = instructions.loadCorpus()

  // The V17 page for the LAD comparison prints its note in the same table, so the
  // extractor keeps it as a third "row". A model reading that row would try to wire
  // a pin literally named "As detailed above, the data types ARRAY…".
  const comparison = instructions.readPage('cmp--kop')
  assert.ok(comparison.parameters.length >= 3, 'the raw page still carries the footnote row')
  const pins = instructions.pinRows(comparison)
  assert.equal(pins.length, 2, 'only the two operands are pins')
  assert.deepEqual(pins.map((row) => row.name), ['<Operand1>', '<Operand2>'])

  // Footnotes are dropped, genuine operand placeholders are not.
  assert.equal(instructions.isFootnoteRow({ name: '<Operand1>' }), false)
  assert.equal(instructions.isFootnoteRow({ name: 'PT' }), false)
  assert.equal(instructions.isFootnoteRow({ name: '1) The DSTBLK parameter is declared as Output' }), true)
  assert.equal(instructions.isFootnoteRow({ name: 'As detailed above, the data types ARRAY …' }), true)
});

test('a document reports the pin count, not the footnote count', async () => {
  const { value, text } = await invoke('instruction_doc', { name: 'CMP ==', language: 'LAD', include: ['parameters'] })
  assert.equal(value.data.parameterCount, 2, 'two operands, footnote excluded')
  assert.doesNotMatch(text, /As detailed above/, 'the footnote never renders as a parameter')
});

test('a document accepts the XML element name as well as the help title', async () => {
  const viaHelp = await invoke('instruction_doc', { name: 'CMP ==', language: 'LAD' })
  const viaXml = await invoke('instruction_doc', { name: 'Eq', language: 'LAD' })
  assert.equal(viaXml.value.ok, true)
  assert.equal(viaXml.value.data.id, viaHelp.value.data.id, 'Eq and "CMP ==" open the same page')
  assert.match(viaXml.text, /<Part Name="Eq">/, 'the XML spelling is shown')
});

test('the example is reported as present but its text is not shipped', async () => {
  const { text } = await invoke('instruction_doc', { name: 'TON', language: 'LAD' })
  assert.match(text, /Example:/)
  assert.match(text, /not shipped with the package/, 'the licensing boundary is stated, not faked')
});

test('a missing enhancement is stated, and the model is told not to invent XML', async () => {
  // The shipped batches cover the instructions the corpus exercises plus the five
  // the operator measured by hand, so the absent case has to be asked for by name.
  // `ACOS` is a deliberate example: it has a help page and pins, but no XML note,
  // so it is one of the instructions still waiting for a lab sample.
  const { value, text } = await invoke('instruction_doc', { name: 'ACOS', language: 'LAD' })
  assert.equal(value.data.hasEnhancement, false, 'ACOS has no enhance document yet')
  assert.match(text, /none recorded yet/i)
  assert.match(text, /Do NOT invent/, 'the absence is actionable rather than silent')
});

test('a shipped enhancement replaces the empty state for its instruction', async () => {
  // Batch A (issue #22) ships these; the empty-state test above must not be the
  // only thing the suite knows about enhancement rendering. Issue #23 compiled
  // them, so the marker is `compiled` now — what this test is for is that the
  // marker reaches the model at all, not which value it holds.
  const { value, text } = await invoke('instruction_doc', { name: 'TON', language: 'LAD' })
  assert.equal(value.data.hasEnhancement, true, 'TON ships an enhance document')
  assert.equal(value.data.verified, 'compiled', 'the verified marker comes through')
  assert.match(text, /1\.0/, 'the compiled version is named')
  assert.doesNotMatch(text, /none recorded yet/i)
});

test('the TON note separates the failsafe 1.4 from the standard 1.0', async () => {
  // The note used to present 1.4 as "the other version of TON". Issue #23 measured
  // that 1.4 only exists inside F_LAD safety networks and fails to import into a
  // standard block, so the note has to say so — a model that follows the old text
  // silently produces an import that cannot succeed.
  const { text } = await invoke('instruction_doc', { name: 'TON', language: 'LAD' })
  assert.match(text, /F_LAD|failsafe|故障安全/i, 'the safety-only scope of 1.4 is stated')
  assert.match(text, /Cannot find an instruction/i, 'the measured failure is quoted')
});

test('an enhancement renders its verified marker, clearly distinguished', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-enhance-'))
  try {
    for (const name of ['index.json', 'aliases.json']) {
      const source = join(instructions.INSTRUCTIONS_DIR, name)
      await writeFile(join(directory, name), await (await import('node:fs/promises')).readFile(source, 'utf8'))
    }
    await mkdir(join(directory, 'pages'), { recursive: true })
    await writeFile(
      join(directory, 'pages', 'ton--kop.json'),
      JSON.stringify({ id: 'ton--kop', name: 'TON', summary: 'Generate on-delay', languages: ['LAD'], cpus: ['S7-1500'], parameters: [], tiaVersion: 'V17' }),
    )
    await mkdir(join(directory, 'enhance'), { recursive: true })
    await writeFile(
      join(directory, 'enhance', 'TON.md'),
      '---\ninstruction: TON\ntiaVersion: V17\npartVersion: "1.4"\nverified: compiled\nsource: lab/test\n---\n\n## Minimal XML\n<Part Name="TON" Version="1.4" />\n',
    )

    const corpus = instructions.loadCorpus(directory)
    const resolved = instructions.resolveTopic(corpus, 'TON')
    assert.notEqual(resolved, null)
    const page = instructions.readPage(resolved.entry.id, directory)
    const rendered = instructions.renderDoc(corpus, resolved.entry, page, { directory })

    assert.equal(rendered.hasEnhancement, true)
    assert.equal(rendered.verified, 'compiled')
    assert.match(rendered.text, /compiled in the instruction lab/)
    assert.match(rendered.text, /Part Version 1\.4/)
    assert.match(rendered.text, /<Part Name="TON" Version="1.4" \/>/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
});

test('export-only is never presented as verified', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-enhance-'))
  try {
    const { readFile } = await import('node:fs/promises')
    for (const name of ['index.json', 'aliases.json']) {
      await writeFile(join(directory, name), await readFile(join(instructions.INSTRUCTIONS_DIR, name), 'utf8'))
    }
    await mkdir(join(directory, 'pages'), { recursive: true })
    await writeFile(
      join(directory, 'pages', 'ton--kop.json'),
      JSON.stringify({ id: 'ton--kop', name: 'TON', summary: 'Generate on-delay', languages: ['LAD'], cpus: ['S7-1500'], parameters: [], tiaVersion: 'V17' }),
    )
    await mkdir(join(directory, 'enhance'), { recursive: true })
    await writeFile(join(directory, 'enhance', 'TON.md'), '---\nverified: export-only\npartVersion: "1.4"\n---\n\nbody\n')

    const corpus = instructions.loadCorpus(directory)
    const resolved = instructions.resolveTopic(corpus, 'TON')
    const page = instructions.readPage(resolved.entry.id, directory)
    const rendered = instructions.renderDoc(corpus, resolved.entry, page, { directory })
    assert.match(rendered.text, /never imported back into TIA/)
    assert.doesNotMatch(rendered.text, /safe to copy/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
});

test('an unverified note says it was never observed, not merely un-imported', async () => {
  // `CTD`/`CTUD` have zero occurrences in the corpus, so there is no export to
  // analyse. Rendering them as `export-only` would claim an analysis that never
  // happened; the two states have to read differently.
  const directory = await mkdtemp(join(tmpdir(), 'dsh-enhance-'))
  try {
    const { readFile } = await import('node:fs/promises')
    for (const name of ['index.json', 'aliases.json']) {
      await writeFile(join(directory, name), await readFile(join(instructions.INSTRUCTIONS_DIR, name), 'utf8'))
    }
    await mkdir(join(directory, 'pages'), { recursive: true })
    await writeFile(
      join(directory, 'pages', 'ton--kop.json'),
      JSON.stringify({ id: 'ton--kop', name: 'TON', summary: 'Generate on-delay', languages: ['LAD'], cpus: ['S7-1500'], parameters: [], tiaVersion: 'V17' }),
    )
    await mkdir(join(directory, 'enhance'), { recursive: true })
    await writeFile(join(directory, 'enhance', 'TON.md'), '---\nverified: unverified\npartVersion: "unverified"\n---\n\nbody\n')

    const corpus = instructions.loadCorpus(directory)
    const resolved = instructions.resolveTopic(corpus, 'TON')
    const page = instructions.readPage(resolved.entry.id, directory)
    const rendered = instructions.renderDoc(corpus, resolved.entry, page, { directory })
    assert.match(rendered.text, /NOT OBSERVED IN ANY EXPORT/)
    assert.doesNotMatch(rendered.text, /never imported back into TIA/, 'unverified is not export-only')
    assert.doesNotMatch(rendered.text, /safe to copy/)
  } finally {
    await rm(directory, { recursive: true, force: true })
  }
});

test('max_chars truncates loudly instead of silently', () => {
  const corpus = instructions.loadCorpus()
  const resolved = instructions.resolveTopic(corpus, 'TON', 'LAD')
  const page = instructions.readPage(resolved.entry.id)
  const rendered = instructions.renderDoc(corpus, resolved.entry, page, { maxChars: 600 })
  assert.equal(rendered.truncated, true)
  assert.match(rendered.text, /\[truncated at 600 characters of \d+/)
  assert.match(rendered.text, /hard cap/)
});

test('include narrows the sections', () => {
  const corpus = instructions.loadCorpus()
  const resolved = instructions.resolveTopic(corpus, 'TON', 'LAD')
  const page = instructions.readPage(resolved.entry.id)
  const only = instructions.renderDoc(corpus, resolved.entry, page, { include: ['parameters'] })
  assert.match(only.text, /Parameters/)
  assert.doesNotMatch(only.text, /Example:/)
  assert.doesNotMatch(only.text, /XML usage:/)
});

test('an unknown instruction fails with a name that explains both namespaces', async () => {
  const { value } = await invoke('instruction_doc', { name: 'DefinitelyNotAnInstruction' })
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'instruction_not_found')
  assert.match(value.error.message, /XML element name/)
});

test('a described need reaches the instruction, not a legacy namesake', async () => {
  // Real requests arrive as descriptions, not element names. "on-delay timer"
  // used to answer with the retired SD/SS coils; TON never appeared.
  const { value } = await invoke('instruction_search', { query: 'on-delay timer', language: 'LAD', limit: 3 })
  const hits = value.data.hits
  assert.equal(hits[0].name, '---( TON )---', 'the live instruction comes first')
  assert.ok(
    hits.slice(1).every((hit) => hit.legacy === true),
    'anything left behind an IEC timer is marked retired',
  )
});

test('a multi-word need ranks by how much of it the summary accounts for', async () => {
  // "compare equal": CMP == summarises as "Equal" (no extra words), CMP <= as
  // "Less or equal" (one word the query never asked for). Alphabetical order
  // used to put "<=" first, which answers a question nobody asked.
  const { value } = await invoke('instruction_search', { query: 'compare equal', language: 'LAD', limit: 3 })
  assert.equal(value.data.hits[0].name, 'CMP ==')
  assert.equal(value.data.hits[0].summary, 'Equal')
});

test('an older index without tocPath still searches, and claims nothing retired', async () => {
  // tocPath is optional: an index built before the field existed must not throw,
  // and must not mark anything as retired without the breadcrumbs to prove it.
  const corpus = instructions.loadCorpus()
  const stripped = {
    ...corpus,
    index: corpus.index.map(({ tocPath: _ignored, ...rest }) => rest),
  }
  const hits = instructions.searchInstructions(stripped, { query: 'on-delay timer', language: 'LAD', limit: 10 })
  assert.ok(hits.length > 0, 'the search still answers')
  assert.ok(hits.every((hit) => hit.legacy === false), 'no breadcrumbs, no retirement claim')
  assert.ok(hits.some((hit) => hit.name === '---( TON )---'), 'TON is still among the answers')
});