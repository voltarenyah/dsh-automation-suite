/**
 * The `[dsh …]` network annotations (issue #24, decisions D37–D39).
 *
 * Three properties matter and each is pinned here:
 *
 * 1. *Only our lines go.* A user's own note on a network is a piece of review
 *    history the operator wrote; no path in this tool may delete it, including
 *    when it sits in the same `<Text>` as an annotation or starts with a
 *    lookalike prefix.
 * 2. *Annotations accumulate.* D39 says a network edited three times carries
 *    three lines; the tool lists and removes them individually rather than
 *    keeping only the newest.
 * 3. *The XML keeps its shape.* The pre-check in `lad-validate.ts` is what stands
 *    between an edit and a TIA transaction, so a cleared file has to still pass
 *    it — and a `<Text>` that held only annotations must come back as `<Text />`,
 *    the form TIA writes itself.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { assertOutcomeMatchesSchema, createTestContext, findTool, renderedText } from './helpers/harness.mjs'

// The built modules under test.
const comments = await import('../lib/network-comments.js')
const validator = await import('../lib/lad-validate.js')
const toolsModule = await import('../lib/tools.js')

const CULTURES = ['de-DE', 'en-GB', 'zh-CN']

/** One `<MultilingualTextItem>`; an empty value becomes `<Text />`, as TIA writes it. */
function item(id, culture, value) {
  const body = value === '' ? '<Text />' : `<Text>${value}</Text>`
  return `<MultilingualTextItem ID="${id}" CompositionName="Items">
              <AttributeList>
                <Culture>${culture}</Culture>
                ${body}
              </AttributeList>
            </MultilingualTextItem>`
}

/** The `Comment` and `Title` pair every `CompileUnit` carries. */
function texts(commentByCulture, titleByCulture = {}) {
  let next = 0x0d
  const block = (composition, values) => {
    const items = CULTURES.map((culture) => item((next++).toString(16).toUpperCase(), culture, values[culture] ?? '')).join('')
    return `<MultilingualText ID="${(next++).toString(16).toUpperCase()}" CompositionName="${composition}">
            <ObjectList>${items}</ObjectList>
          </MultilingualText>`
  }
  return `${block('Comment', commentByCulture)}${block('Title', titleByCulture)}`
}

/**
 * One `CompileUnit` with a real FlgNet, so the pre-check has something to judge.
 *
 * `contact`, `coil`, `edge` and `open` are the ids; the caller picks `open` so a
 * fixture can leave the network complete (and therefore pre-check clean).
 */
function network(id, commentByCulture, titleByCulture = {}) {
  return `<SW.Blocks.CompileUnit ID="${id}" CompositionName="CompileUnits">
          <AttributeList>
            <NetworkSource><FlgNet xmlns="http://www.siemens.com/automation/Openness/SW/NetworkSource/FlgNet/v4">
              <Parts>
                <Access Scope="GlobalVariable" UId="1"><Symbol><Component Name="Start" /></Symbol></Access>
                <Access Scope="GlobalVariable" UId="2"><Symbol><Component Name="Run" /></Symbol></Access>
                <Part Name="Contact" UId="10" />
                <Part Name="Coil" UId="11" />
              </Parts>
              <Wires>
                <Wire UId="20"><Powerrail /><NameCon UId="10" Name="in" /></Wire>
                <Wire UId="21"><IdentCon UId="1" /><NameCon UId="10" Name="operand" /></Wire>
                <Wire UId="22"><NameCon UId="10" Name="out" /><NameCon UId="11" Name="in" /></Wire>
                <Wire UId="23"><IdentCon UId="2" /><NameCon UId="11" Name="operand" /></Wire>
              </Wires>
            </FlgNet></NetworkSource>
            <ProgrammingLanguage>LAD</ProgrammingLanguage>
          </AttributeList>
          <ObjectList>${texts(commentByCulture, titleByCulture)}</ObjectList>
        </SW.Blocks.CompileUnit>`
}

function documentOf(units, block = 'FB') {
  return `<?xml version="1.0" encoding="utf-8"?>
<Document>
  <Engineering version="V17" />
  <SW.Blocks.${block} ID="0">
    <AttributeList><Name>Annotated</Name><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
    <ObjectList>
${units}
    </ObjectList>
  </SW.Blocks.${block}>
</Document>`
}

/** Wraps one network into a complete document. */
function fileWithNetwork(commentByCulture, titleByCulture = {}) {
  return documentOf(network('0B', commentByCulture, titleByCulture))
}

const ANNOTATION = '[dsh 2026-12-01 14:20 · 起停逻辑改为带延时确认]'
const USER_NOTE = 'E. TURK - 15 November 2024 - V3.7.0'

// ------------------------------------------------------------------- reading

test('a network annotation is read with its block, network, culture and text', () => {
  const text = fileWithNetwork({ 'zh-CN': ANNOTATION })
  const scan = comments.readNetworkComments('A.xml', text)

  assert.equal(scan.compileUnits, 1)
  assert.equal(scan.withoutComment, 0)
  assert.equal(scan.comments.length, 1)
  assert.deepEqual(
    { ...scan.comments[0], file: undefined },
    { file: undefined, compileUnit: '0B', network: 1, culture: 'zh-CN', text: ANNOTATION, dsh: true },
  )
})

test('the Title is reported as a title, never as a comment', () => {
  const text = fileWithNetwork({}, { 'zh-CN': '起停' })
  const scan = comments.readNetworkComments('A.xml', text)

  assert.deepEqual(scan.comments, [], 'a Title is not a Comment: writing there would overwrite the heading')
})

test('several annotated lines in one network are listed individually', () => {
  const three = [ANNOTATION, '[dsh 2026-12-02 09:05 · 补充故障复位]', '[dsh 2026-12-03 16:40 · 按评审意见回退]'].join('\n')
  const scan = comments.readNetworkComments('A.xml', fileWithNetwork({ 'zh-CN': three }))

  assert.equal(scan.comments.length, 3, 'accumulation (D39): three edits leave three lines')
  assert.deepEqual(
    scan.comments.map((comment) => comment.text),
    three.split('\n'),
  )
  assert.ok(scan.comments.every((comment) => comment.dsh))
})

test('a network without a Comment element is counted, not reported as annotated', () => {
  const text = documentOf(`<SW.Blocks.CompileUnit ID="0B" CompositionName="CompileUnits">
          <AttributeList><NetworkSource /><ProgrammingLanguage>LAD</ProgrammingLanguage></AttributeList>
        </SW.Blocks.CompileUnit>`)
  const scan = comments.readNetworkComments('A.xml', text)

  assert.equal(scan.compileUnits, 1)
  assert.equal(scan.withoutComment, 1)
  assert.deepEqual(scan.comments, [])
})

test('a user line that only looks like an annotation is not ours', () => {
  assert.equal(comments.isDshComment('[dshx] not ours'), false)
  assert.equal(comments.isDshComment('[DSH 2026-01-01 · uppercase]'), false, 'the prefix is lower case')
  assert.equal(comments.isDshComment('  [dsh 2026-01-01 · indented]'), true, 'indentation is not a way out')
  assert.equal(comments.isDshComment('see [dsh 2026-01-01]'), false, 'a mention mid-line is prose')
})

test('entities in a comment are decoded, so a summary reads as text', () => {
  const scan = comments.readNetworkComments('A.xml', fileWithNetwork({ 'en-GB': 'a &lt; b &amp;&amp; c &gt; d' }))
  assert.equal(scan.comments[0].text, 'a < b && c > d')
})

// ------------------------------------------------------------------- clearing

test('removing annotations keeps the user line that shares the same Text', () => {
  const text = fileWithNetwork({ 'en-GB': `${USER_NOTE}\n${ANNOTATION}` })
  const removal = comments.removeDshComments(text)

  assert.deepEqual(removal.removed, [ANNOTATION])
  assert.equal(removal.kept, 1)
  assert.equal(removal.changed, true)
  assert.ok(removal.text.includes(USER_NOTE), 'the operator note survives')
  assert.ok(!removal.text.includes('[dsh '), 'no annotation survives')

  const after = comments.readNetworkComments('A.xml', removal.text)
  assert.deepEqual(
    after.comments.map((comment) => [comment.text, comment.dsh]),
    [[USER_NOTE, false]],
  )
})

test('a user can write anything, including lines that mention dsh, and keep them', () => {
  const kept = ['TODO: confirm with the customer', 'raised a [dsh ticket] last week', '[DSH] uppercase is prose']
  const text = fileWithNetwork({ 'en-GB': [...kept, ANNOTATION].join('\n') })
  const removal = comments.removeDshComments(text)

  const survivors = comments.readNetworkComments('A.xml', removal.text).comments.map((comment) => comment.text)
  assert.deepEqual(survivors, kept, 'every non-prefixed line is user history and must survive verbatim')
})

test('a Text that held only annotations becomes an empty element, keeping the XML shape', () => {
  const text = fileWithNetwork({ 'zh-CN': ANNOTATION })
  const removal = comments.removeDshComments(text)

  assert.equal(removal.changed, true)
  assert.ok(/<Text \/>/.test(removal.text), 'the element stays, in the empty form TIA writes')
  assert.ok(!/<Text><\/Text>/.test(removal.text), 'an empty pair is not the shape TIA produces')
  assert.ok(removal.text.includes('<Culture>zh-CN</Culture>'), 'the language item itself stays')
  assert.equal(comments.readNetworkComments('A.xml', removal.text).comments.length, 0)
})

test('accumulated annotations are removed together, one recorded line each', () => {
  const lines = [ANNOTATION, '[dsh 2026-12-02 09:05 · 补充故障复位]']
  const removal = comments.removeDshComments(fileWithNetwork({ 'zh-CN': lines.join('\n') }))

  assert.equal(removal.removed.length, 2)
  assert.deepEqual(removal.removed, lines)
})

test('a document with no annotations is returned unchanged, byte for byte', () => {
  const text = fileWithNetwork({ 'en-GB': USER_NOTE })
  const removal = comments.removeDshComments(text)

  assert.equal(removal.changed, false)
  assert.equal(removal.text, text, 'nothing is reformatted when nothing is removed')
})

test('only the Comment is touched; a Title and a block-level Comment are left alone', () => {
  const blockComment = ANNOTATION // Deliberately the same text: only position may decide.
  const text = documentOf(
    `${network('0B', { 'zh-CN': ANNOTATION }, { 'zh-CN': 'Network title' })}
          <MultilingualText ID="A0" CompositionName="Comment"><ObjectList>
            ${item('A1', 'zh-CN', blockComment)}
          </ObjectList></MultilingualText>`,
  )
  const removal = comments.removeDshComments(text)

  assert.equal(removal.removed.length, 1)
  assert.ok(removal.text.includes('Network title'), 'the network title is untouched')
  assert.ok(
    removal.text.includes(`<Text>${blockComment}</Text>`),
    'the block-level comment is a different element and stays',
  )
})

test('a cleared file still passes the structural pre-check', () => {
  const text = fileWithNetwork({ 'zh-CN': `${USER_NOTE}\n${ANNOTATION}` })
  const before = validator.validateLadFile('A.xml', text)
  const after = validator.validateLadFile('A.xml', comments.removeDshComments(text).text)

  assert.deepEqual(after.problems, [], 'removal may not introduce a structural problem')
  assert.equal(after.networks, before.networks)
  assert.equal(after.nodeIds, before.nodeIds, 'the network itself is untouched')
})

test('neighbouring networks keep their own annotations', () => {
  const text = documentOf(
    `${network('0B', { 'zh-CN': ANNOTATION })}${network('0C', { 'zh-CN': '[dsh 2026-12-04 10:00 · 第二条]' })}`,
  )
  const scan = comments.readNetworkComments('A.xml', text)
  assert.deepEqual(
    scan.comments.map((comment) => comment.network),
    [1, 2],
  )

  const removal = comments.removeDshComments(text)
  assert.equal(removal.removed.length, 2)
  assert.equal(comments.readNetworkComments('A.xml', removal.text).comments.length, 0)
})

// ---------------------------------------------------------------- the tool

/** A controller that fails the test if anything reaches it: this tool is local. */
function localOnlyDependencies(log = []) {
  return {
    request: async () => {
      throw new Error('network_comments must never reach the controller')
    },
    status: () => ({}),
    verbose: false,
    log: {
      debug: (message) => log.push(['debug', message]),
      info: (message) => log.push(['info', message]),
      warn: (message) => log.push(['warn', message]),
      error: (message) => log.push(['error', message]),
    },
  }
}

async function toolHarness(log = []) {
  const harness = createTestContext()
  const names = toolsModule.registerTools(harness.ctx, localOnlyDependencies(log))
  const definition = findTool(harness.definitions, 'network_comments')
  return { harness, definition, names }
}

test('the tool is registered and never maps onto a controller operation', async () => {
  const { harness, names } = await toolHarness()
  assert.ok(names.includes('network_comments'))
  assert.equal(harness.registered().includes('network_comments'), true)
})

test('list reports annotations and their user neighbours without writing', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'Annotated.xml')
  await writeFile(file, fileWithNetwork({ 'zh-CN': `${USER_NOTE}\n${ANNOTATION}` }), 'utf8')
  const before = await readFile(file, 'utf8')

  const { definition } = await toolHarness()
  const value = await definition.execute({ action: 'list', file }, {})

  assertOutcomeMatchesSchema(definition, value)
  assert.equal(value.ok, true)
  assert.equal(value.dryRun, true)
  assert.equal(value.data.annotations, 1)
  assert.equal(value.data.userComments, 1)
  assert.equal(value.data.items[0].network, 1)
  assert.equal(value.data.items[0].culture, 'zh-CN')
  assert.equal(await readFile(file, 'utf8'), before, 'list must not touch the file')

  const text = renderedText(definition, { action: 'list', file }, value)
  assert.match(text, /1 "\[dsh "\) annotation|1 "\[dsh " annotation/, 'the summary names what it found')
  assert.match(text, /annotation line\(s\)/)
})

test('remove defaults to a dry run and writes nothing until asked', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'Annotated.xml')
  await writeFile(file, fileWithNetwork({ 'zh-CN': ANNOTATION }), 'utf8')
  const before = await readFile(file, 'utf8')

  const { definition } = await toolHarness()
  const value = await definition.execute({ action: 'remove', file }, {})

  assertOutcomeMatchesSchema(definition, value)
  assert.equal(value.dryRun, true)
  assert.equal(value.data.annotationsRemoved, 1)
  assert.equal(await readFile(file, 'utf8'), before, 'dry_run defaults to true')

  const written = await definition.execute({ action: 'remove', file, dry_run: false }, {})
  assertOutcomeMatchesSchema(definition, written)
  assert.equal(written.dryRun, false)
  assert.equal(written.changes.length, 1)
  assert.equal(written.changes[0].action, 'removed')

  const after = await readFile(file, 'utf8')
  assert.ok(!after.includes('[dsh '), 'the annotation is gone from disk')
  assert.ok(/<Text \/>/.test(after), 'the Text element survives as an empty element')
})

test('remove keeps every user line, and a re-run finds nothing left to do', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'Annotated.xml')
  await writeFile(file, fileWithNetwork({ 'en-GB': `${USER_NOTE}\n${ANNOTATION}` }), 'utf8')

  const { definition } = await toolHarness()
  const first = await definition.execute({ action: 'remove', file, dry_run: false }, {})
  assert.equal(first.data.userCommentsKept, 1)

  const text = await readFile(file, 'utf8')
  assert.ok(text.includes(USER_NOTE), 'the operator note is still there')
  assert.equal(comments.readNetworkComments(file, text).comments.filter((comment) => comment.dsh).length, 0)

  const second = await definition.execute({ action: 'remove', file, dry_run: false }, {})
  assert.equal(second.data.annotationsRemoved, 0, 'the second pass has nothing to remove')
  assert.equal(second.data.userCommentsKept, 1)
})

test('network narrows both the report and the removal', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'Two.xml')
  await writeFile(
    file,
    documentOf(`${network('0B', { 'zh-CN': ANNOTATION })}${network('0C', { 'zh-CN': '[dsh 2026-12-04 10:00 · 第二条]' })}`),
    'utf8',
  )

  const { definition } = await toolHarness()
  const listed = await definition.execute({ action: 'list', file, network: 2 }, {})
  assert.equal(listed.data.annotations, 1)
  assert.equal(listed.data.items[0].network, 2)

  await definition.execute({ action: 'remove', file, network: 2, dry_run: false }, {})
  const left = comments.readNetworkComments(file, await readFile(file, 'utf8'))
  assert.deepEqual(
    left.comments.map((comment) => comment.network),
    [1],
    'only the requested network was cleared',
  )
})

test('all_blocks walks the exported tree and reports every annotated block', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const source = join(dir, 'source', 'PLC_1', 'blocks')
  const group = join(source, 'Motors')
  await (await import('node:fs/promises')).mkdir(group, { recursive: true })
  await writeFile(join(source, 'Main.xml'), fileWithNetwork({ 'zh-CN': ANNOTATION }), 'utf8')
  await writeFile(join(group, 'FB_Motor.xml'), fileWithNetwork({ 'zh-CN': '[dsh 2026-12-05 08:00 · 电机使能]' }), 'utf8')

  const { definition } = await toolHarness()
  const value = await definition.execute({ action: 'list', source_dir: source, all_blocks: true }, {})
  assert.equal(value.data.files, 2)
  assert.equal(value.data.annotations, 2)

  await definition.execute({ action: 'remove', source_dir: source, all_blocks: true, dry_run: false }, {})
  for (const path of [join(source, 'Main.xml'), join(group, 'FB_Motor.xml')]) {
    const text = await readFile(path, 'utf8')
    assert.ok(!text.includes('[dsh '), `${path} is clean`)
    assert.deepEqual(validator.validateLadFile(path, text).problems, [], `${path} still passes the pre-check`)
  }
})

test('a request with nothing to read fails with an actionable code, not an empty success', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const missing = join(dir, 'nothing-here')

  const { definition } = await toolHarness()
  const value = await definition.execute({ action: 'list', source_dir: missing }, {})

  assertOutcomeMatchesSchema(definition, value)
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'no_files_found')
  assert.match(value.summary, /export_blocks/, 'the failure tells the caller what to do first')
})

test('a request with no workspace to resolve against is refused, not guessed', async () => {
  const { definition } = await toolHarness()
  // No exec.agent, so the session has no cwd: a relative path cannot be placed.
  const value = await definition.execute({ action: 'list', source_dir: 'source' }, {})

  assertOutcomeMatchesSchema(definition, value)
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'scope_unavailable')
})

test('a file that holds no CompileUnit is skipped rather than reported as an empty block', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'dsh-comments-'))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const file = join(dir, 'Data.xml')
  await writeFile(
    file,
    `<?xml version="1.0" encoding="utf-8"?>
<Document><Engineering version="V17" />
  <SW.Blocks.GlobalDB ID="0"><AttributeList><Name>Data</Name></AttributeList></SW.Blocks.GlobalDB>
</Document>`,
    'utf8',
  )

  const { definition } = await toolHarness()
  const value = await definition.execute({ action: 'list', file }, {})

  assert.equal(value.ok, true)
  assert.equal(value.data.files, 0, 'a data block has no networks to annotate')
  assert.equal(value.data.compileUnits, 0)
})
