import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'
import { fileURLToPath } from 'node:url'

import {
  buildIndexText,
  buildReport,
  digestOf,
  inspectEntry,
  parseFrontMatter,
  readVocab,
} from './kb.mjs'

const SCRIPT = fileURLToPath(new URL('./kb.mjs', import.meta.url))
const tempRoots = []

const FINGERPRINT_A = { Code: 'a1', Comments: 'b2' }
const FINGERPRINT_B = { Code: 'c3', Comments: 'd4' }
const FINGERPRINT_X = { Interface: 'e5' }
const DIGEST_A = digestOf({ fingerprint: FINGERPRINT_A })
const DIGEST_B = digestOf({ fingerprint: FINGERPRINT_B })
const DIGEST_X = digestOf({ fingerprint: FINGERPRINT_X })

const VOCAB = `# test vocabulary
dev:*
role:plc
role:hmi
topic:*
fault:comms
fault:io
safety:std
tia:*
`

function makeWorkspace({ vocab = VOCAB, evidence = true } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kb-test-'))
  tempRoots.push(root)
  mkdirSync(join(root, 'kb'), { recursive: true })
  mkdirSync(join(root, 'source', 'PLC_1'), { recursive: true })
  if (vocab !== null) writeFileSync(join(root, 'kb', '_vocab.yml'), vocab, 'utf8')
  if (evidence) {
    const ledger = {
      schemaVersion: 1,
      device: 'PLC_1',
      objects: {
        'blocks||FB_A': { category: 'blocks', name: 'FB_A', group: '', path: 'blocks/FB_A.xml', fingerprint: FINGERPRINT_A },
        'blocks||FB_B': { category: 'blocks', name: 'FB_B', group: '', path: 'blocks/FB_B.xml', fingerprint: FINGERPRINT_B },
        'types||UDT_X': { category: 'types', name: 'UDT_X', group: '', path: 'types/UDT_X.xml', fingerprint: FINGERPRINT_X },
      },
      tombstones: [{ key: 'blocks||FB_GONE', category: 'blocks', name: 'FB_GONE' }],
    }
    writeFileSync(join(root, 'source', 'PLC_1', '_evidence.json'), JSON.stringify(ledger, null, 2), 'utf8')
  }
  return root
}

function makeEntry(overrides = {}) {
  const options = {
    title: 'FB A keeps its start interlock open',
    summary: 'FB_A must stay open for one scan after DTR requests it.',
    kind: 'program-note',
    status: 'active',
    confidence: 'verified',
    created: '2026-11-01',
    updated: '2026-11-02',
    tags: ['dev:PLC_1', 'role:plc'],
    anchors: ['dev:PLC_1', 'block:PLC_1/FB/FB_A'],
    fingerprints: [`PLC_1/FB/FB_A@${DIGEST_A}`],
    supersedes: [],
    superseded_by: [],
    body: '',
    ...overrides,
  }
  const body = options.body === ''
    ? `# ${options.title}\n\n## 结论\nFB_A needs a hold-on timer.\n\n## 依据\nsource/PLC_1/blocks/FB/FB_A.xml:1-20\n`
    : options.body
  const list = (value) => `[${value.join(', ')}]`
  const optional = []
  if (options.supersedes.length > 0) optional.push(`supersedes: ${list(options.supersedes)}`)
  if (options.superseded_by.length > 0) optional.push(`superseded_by: ${list(options.superseded_by)}`)
  return [
    '---',
    `title: ${options.title}`,
    `summary: ${options.summary}`,
    `kind: ${options.kind}`,
    `status: ${options.status}`,
    `confidence: ${options.confidence}`,
    `created: ${options.created}`,
    `updated: ${options.updated}`,
    `device: PLC_1`,
    `tags: ${list(options.tags)}`,
    `anchors: ${list(options.anchors)}`,
    `fingerprints: ${list(options.fingerprints)}`,
    ...optional,
    '---',
    '',
    body,
  ].join('\n')
}

function writeEntry(workspace, slug, text, { archived = false } = {}) {
  const dir = archived ? join(workspace, 'kb', '_archive') : join(workspace, 'kb')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, `${slug}.md`), text, 'utf8')
}

function codes(report) {
  return report.errors.map((issue) => issue.code)
}

function run(args) {
  return spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' })
}

after(() => {
  for (const root of tempRoots) {
    if (!root.startsWith(join(tmpdir(), 'kb-test-'))) throw new Error(`refusing to remove ${root}`)
    rmSync(root, { recursive: true, force: true })
  }
})

test('parseFrontMatter reads flat fields and inline lists', () => {
  const parsed = parseFrontMatter('---\ntitle: 中文标题\nanchors: [dev:PLC_1, "block:PLC_1/FB/FB_A"]\n---\n# 中文标题\n')
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.data.title, '中文标题')
  assert.deepEqual(parsed.data.anchors, ['dev:PLC_1', 'block:PLC_1/FB/FB_A'])
})

test('parseFrontMatter rejects nesting, duplicates and unclosed blocks', () => {
  const nested = parseFrontMatter('---\ntitle: x\n  nested: y\n---\n# x\n')
  assert.equal(nested.errors[0].code, 'E_FRONT_MATTER_NESTED')
  const duplicate = parseFrontMatter('---\ntitle: x\ntitle: y\n---\n# x\n')
  assert.equal(duplicate.errors[0].code, 'E_FRONT_MATTER_DUPLICATE')
  const unclosed = parseFrontMatter('---\ntitle: x\n# x\n')
  assert.equal(unclosed.errors[0].code, 'E_FRONT_MATTER_UNCLOSED')
})

test('a valid entry passes and reports its freshness as fresh', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry())
  const report = buildReport(workspace)
  assert.deepEqual(codes(report), [])
  assert.equal(report.entries.length, 1)
  assert.equal(report.entries[0].freshness.state, 'fresh')
})

test('digest is stable across fingerprint key order and sensitive to values', () => {
  const left = digestOf({ fingerprint: { Code: 'a1', Comments: 'b2' } })
  const right = digestOf({ fingerprint: { Comments: 'b2', Code: 'a1' } })
  const changed = digestOf({ fingerprint: { Code: 'a1', Comments: 'b3' } })
  assert.equal(left, right)
  assert.notEqual(left, changed)
  assert.match(left, /^[0-9a-f]{8}$/u)
})

test('missing block and tombstoned block are reported', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-nope', makeEntry({ title: 'Nope', anchors: ['block:PLC_1/FB/FB_NOPE'], fingerprints: [] }))
  writeEntry(workspace, 'fb-gone', makeEntry({ title: 'Gone', anchors: ['block:PLC_1/FB/FB_GONE'], fingerprints: [] }))
  const report = buildReport(workspace)
  assert.ok(codes(report).includes('E_ANCHOR_BLOCK_MISSING'))
  assert.ok(report.errors.some((issue) => issue.message.includes('tombstoned')))
})

test('a changed fingerprint degrades freshness to anchor-changed', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ fingerprints: ['PLC_1/FB/FB_A@deadbeef'] }))
  const report = buildReport(workspace)
  assert.deepEqual(codes(report), [])
  assert.equal(report.entries[0].freshness.state, 'anchor-changed')
})

test('a block without fingerprint warns and stays unknown', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ fingerprints: [] }))
  const report = buildReport(workspace)
  assert.deepEqual(codes(report), [])
  assert.equal(report.entries[0].freshness.state, 'unknown')
  assert.ok(report.warnings.some((issue) => issue.code === 'W_FINGERPRINT_MISSING'))
})

test('a missing device directory and an unknown tag are errors', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ anchors: ['dev:Nope', 'block:PLC_1/FB/FB_A'], tags: ['dev:PLC_1', 'role:unknown'] }))
  const report = buildReport(workspace)
  assert.ok(codes(report).includes('E_ANCHOR_DEVICE_MISSING'))
  assert.ok(codes(report).includes('E_TAG_UNKNOWN'))
})

test('free vocabulary prefixes accept any value', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ tags: ['dev:PLC_1', 'topic:any-subject', 'tia:V17'] }))
  const report = buildReport(workspace)
  assert.deepEqual(codes(report), [])
})

test('fault cases need a fault tag; more than 8 tags is an error', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ kind: 'fault-case' }))
  const report = buildReport(workspace)
  assert.ok(codes(report).includes('E_TAG_REQUIRED'))
  const many = makeWorkspace()
  writeEntry(many, 'fb-a-hold-on', makeEntry({ tags: ['dev:PLC_1', 'role:plc', 'topic:a', 'topic:b', 'topic:c', 'topic:d', 'topic:e', 'topic:f', 'topic:g'] }))
  assert.ok(codes(buildReport(many)).includes('E_TAG_COUNT'))
})

test('archived entries must live in _archive and vice versa', () => {
  const wrongPlace = makeWorkspace()
  writeEntry(wrongPlace, 'fb-a-hold-on', makeEntry({ status: 'archived' }))
  assert.ok(codes(buildReport(wrongPlace)).includes('E_ARCHIVE_PLACEMENT'))
  const wrongStatus = makeWorkspace()
  writeEntry(wrongStatus, 'fb-a-hold-on', makeEntry({ status: 'active' }), { archived: true })
  assert.ok(codes(buildReport(wrongStatus)).includes('E_ARCHIVE_PLACEMENT'))
  const correct = makeWorkspace()
  writeEntry(correct, 'fb-a-hold-on', makeEntry({ status: 'archived', confidence: 'observed' }), { archived: true })
  assert.deepEqual(codes(buildReport(correct)), [])
})

test('hypothesis requires draft; dates must be ordered; H1 must match the title', () => {
  const hypothesis = makeWorkspace()
  writeEntry(hypothesis, 'fb-a-hold-on', makeEntry({ confidence: 'hypothesis', status: 'active', body: '# FB A keeps its start interlock open\n\n## 结论\nmaybe\n' }))
  assert.ok(codes(buildReport(hypothesis)).includes('E_CONFIDENCE_DRAFT'))

  const dates = makeWorkspace()
  writeEntry(dates, 'fb-a-hold-on', makeEntry({ created: '2026-11-05', updated: '2026-11-01' }))
  assert.ok(codes(buildReport(dates)).includes('E_DATE_ORDER'))

  const heading = makeWorkspace()
  writeEntry(heading, 'fb-a-hold-on', makeEntry({ body: '# Different title\n\n## 结论\nx\n\n## 依据\ny\n' }))
  assert.ok(codes(buildReport(heading)).includes('E_H1_MISMATCH'))

  const conclusion = makeWorkspace()
  writeEntry(conclusion, 'fb-a-hold-on', makeEntry({ body: '# FB A keeps its start interlock open\n\n## 依据\nsource/x.xml:1\n' }))
  assert.ok(codes(buildReport(conclusion)).includes('E_SECTION_MISSING'))

  const evidence = makeWorkspace()
  writeEntry(evidence, 'fb-a-hold-on', makeEntry({ body: '# FB A keeps its start interlock open\n\n## 结论\nx\n' }))
  assert.ok(codes(buildReport(evidence)).includes('E_SECTION_MISSING'))
})

test('file names must be 2-6 lowercase words and not reserved', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'Bad_Name', makeEntry())
  writeEntry(workspace, 'oneword', makeEntry({ title: 'One word' }))
  const report = buildReport(workspace)
  assert.ok(codes(report).includes('E_FILENAME'))
  assert.ok(report.errors.some((issue) => issue.message.includes('2-6 words')))
})

test('supersede links must exist, be archived and point both ways', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'new-note', makeEntry({ title: 'New', supersedes: ['old-note'] }))
  writeEntry(workspace, 'old-note', makeEntry({ title: 'Old', status: 'archived', confidence: 'observed' }), { archived: true })
  const missingPair = buildReport(workspace)
  assert.ok(codes(missingPair).includes('E_SUPERSEDE_PAIR'))

  const fixed = makeWorkspace()
  writeEntry(fixed, 'new-note', makeEntry({ title: 'New', supersedes: ['old-note'] }))
  writeEntry(fixed, 'old-note', makeEntry({ title: 'Old', status: 'archived', confidence: 'observed', superseded_by: ['new-note'] }), { archived: true })
  const report = buildReport(fixed)
  assert.deepEqual(codes(report), [])
})

test('vocabulary parser understands free prefixes and rejects malformed lines', () => {
  const workspace = makeWorkspace({ vocab: 'dev:*\nrole:plc\n' })
  const vocab = readVocab(join(workspace, 'kb', '_vocab.yml'))
  assert.equal(vocab.status, 'ok')
  assert.equal(vocab.prefixes.get('dev').free, true)
  assert.ok(vocab.prefixes.get('role').values.has('plc'))

  const bad = makeWorkspace({ vocab: 'not a tag\n' })
  assert.equal(readVocab(join(bad, 'kb', '_vocab.yml')).status, 'invalid')
})

test('a missing kb/ directory is a hard error', () => {
  const root = mkdtempSync(join(tmpdir(), 'kb-test-'))
  tempRoots.push(root)
  const report = buildReport(root)
  assert.equal(report.ok, false)
  assert.deepEqual(codes(report), ['E_KB_MISSING'])
})

test('without source/ anchors are not validated and freshness is unknown', () => {
  const workspace = makeWorkspace()
  rmSync(join(workspace, 'source'), { recursive: true, force: true })
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ tags: ['dev:PLC_1', 'role:plc'] }))
  const report = buildReport(workspace)
  assert.deepEqual(codes(report), [])
  assert.ok(report.warnings.some((issue) => issue.code === 'W_SOURCE_MISSING'))
  assert.equal(report.entries[0].freshness.state, 'unknown')
})

test('buildIndexText is deterministic and groups by device', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry())
  writeEntry(workspace, 'fb-a-draft', makeEntry({ title: 'Draft note', status: 'draft', confidence: 'observed', anchors: ['block:PLC_1/FB/FB_A'], fingerprints: [] }))
  writeEntry(workspace, 'fb-a-old', makeEntry({ title: 'Old note', status: 'archived', confidence: 'observed' }), { archived: true })
  const report = buildReport(workspace)
  assert.deepEqual(codes(report), [])
  const first = buildIndexText(report.entries)
  const second = buildIndexText([...report.entries].reverse())
  assert.equal(first, second)
  assert.match(first, /^<!-- GENERATED by scripts\/kb\.mjs; do not edit -->/u)
  assert.match(first, /## PLC_1/u)
  const activeAt = first.indexOf('| active |')
  const draftAt = first.indexOf('| draft |')
  const archivedAt = first.indexOf('| archived |')
  assert.ok(activeAt < draftAt && draftAt < archivedAt)
})

test('CLI: check passes, index writes both artefacts, index --check detects staleness', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry())

  const check = run(['check', '--workspace', workspace])
  assert.equal(check.status, 0, check.stderr)
  assert.match(check.stdout, /check passed/u)

  const write = run(['index', '--workspace', workspace])
  assert.equal(write.status, 0, write.stderr)
  const indexText = readFileSync(join(workspace, 'kb', 'INDEX.md'), 'utf8')
  assert.match(indexText, /fb-a-hold-on\.md/u)
  const json = JSON.parse(readFileSync(join(workspace, '.dsh', 'kb', 'index.json'), 'utf8'))
  assert.equal(json.entries.length, 1)
  assert.equal(json.entries[0].freshness.state, 'fresh')

  const current = run(['index', '--workspace', workspace, '--check'])
  assert.equal(current.status, 0, current.stdout + current.stderr)

  writeFileSync(join(workspace, 'kb', 'fb-a-hold-on.md'), makeEntry({ summary: 'Changed summary.' }), 'utf8')
  const stale = run(['index', '--workspace', workspace, '--check'])
  assert.equal(stale.status, 1)
  assert.match(stale.stdout, /stale/u)

  const rewrite = run(['index', '--workspace', workspace])
  assert.equal(rewrite.status, 0)
  assert.equal(run(['index', '--workspace', workspace, '--check']).status, 0)
})

test('CLI: validation errors exit 1, --json is parseable, index refuses to write', () => {
  const workspace = makeWorkspace()
  writeEntry(workspace, 'fb-a-hold-on', makeEntry({ anchors: ['block:PLC_1/FB/NOPE'], fingerprints: [] }))
  const check = run(['check', '--workspace', workspace, '--json'])
  assert.equal(check.status, 1)
  const report = JSON.parse(check.stdout)
  assert.equal(report.ok, false)
  assert.ok(report.errors.some((issue) => issue.code === 'E_ANCHOR_BLOCK_MISSING'))
  const write = run(['index', '--workspace', workspace])
  assert.equal(write.status, 1)
  assert.ok(!existsSync(join(workspace, 'kb', 'INDEX.md')))
})

test('CLI: usage errors exit 2', () => {
  assert.equal(run(['--nope']).status, 2)
  assert.equal(run([]).status, 2)
})

test('inspectEntry can be used without a workspace scan', () => {
  const parsed = inspectEntry({
    slug: 'fb-a-hold-on',
    file: 'kb/fb-a-hold-on.md',
    text: makeEntry(),
    inArchive: false,
    env: {
      workspace: 'C:\\does-not-exist',
      sourceExists: false,
      vocab: { status: 'missing', prefixes: new Map() },
      evidence: () => ({ status: 'missing', objects: [], tombstones: [] }),
    },
  })
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.entry.freshness.state, 'unknown')
})
