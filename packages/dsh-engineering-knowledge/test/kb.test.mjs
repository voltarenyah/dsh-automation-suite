import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, test } from 'node:test'

import { resolveConfig } from '../lib/config.js'
import { buildIndexText, digestOf, loadKb } from '../lib/kb.js'
import { parseFrontMatter, serializeEntry } from '../lib/frontmatter.js'
import { proposeTool, reindexTool, recallTool, readTool, setStatusTool } from '../lib/tools.js'

const roots = []
const FP_A = { Code: 'a1', Comments: 'b2' }
const FP_B = { Code: 'c3', Comments: 'd4' }

function makeWorkspace() {
  const root = mkdtempSync(join(tmpdir(), 'kb-plugin-test-'))
  roots.push(root)
  mkdirSync(join(root, 'source', 'PEI_1'), { recursive: true })
  writeLedger(root, { 'blocks||FB_A': { category: 'blocks', name: 'FB_A', group: '', fingerprint: FP_A }, 'blocks||FB_B': { category: 'blocks', name: 'FB_B', group: '', fingerprint: FP_B } })
  return root
}

function writeLedger(root, objects, tombstones = []) {
  writeFileSync(join(root, 'source', 'PEI_1', '_evidence.json'), JSON.stringify({ schemaVersion: 1, device: 'PEI_1', objects, tombstones }, null, 2), 'utf8')
}

function deps() {
  const log = { info() {}, warn() {}, error() {}, debug() {}, }
  log.child = () => log
  return { config: resolveConfig({}), log }
}

function execFor(workspace) {
  return { signal: new AbortController().signal, agent: { session: { header: { cwd: workspace } } } }
}

function outcome(result) {
  return result
}

after(() => {
  for (const root of roots) {
    if (!root.startsWith(join(tmpdir(), 'kb-plugin-test-'))) throw new Error(`refusing to remove ${root}`)
    rmSync(root, { recursive: true, force: true })
  }
})

test('front matter round-trips through serializeEntry', () => {
  const data = {
    title: '标题 Title',
    summary: 'one line',
    kind: 'program-note',
    status: 'draft',
    confidence: 'observed',
    created: '2026-11-29',
    updated: '2026-11-29',
    device: 'PEI_1',
    tags: ['dev:PEI_1', 'role:plc'],
    anchors: ['dev:PEI_1', 'block:PEI_1/FB/FB_A'],
    fingerprints: [`PEI_1/FB/FB_A@${digestOf({ fingerprint: FP_A })}`],
    evidence: ['source/PEI_1/blocks/FB_A.xml:1-2'],
  }
  const body = '# 标题 Title\n\n## 结论\nok\n'
  const parsed = parseFrontMatter(serializeEntry(data, body))
  assert.deepEqual(parsed.errors, [])
  assert.equal(parsed.data.title, '标题 Title')
  assert.deepEqual(parsed.data.tags, ['dev:PEI_1', 'role:plc'])
  assert.equal(parsed.body.trim(), body.trim())
})

test('reindex bootstraps kb/ and writes both artefacts', async () => {
  const workspace = makeWorkspace()
  const result = outcome(await reindexTool(deps()).execute({}, execFor(workspace)))
  assert.equal(result.ok, true)
  assert.ok(existsSync(join(workspace, 'kb', 'README.md')))
  assert.ok(existsSync(join(workspace, 'kb', '_vocab.yml')))
  assert.ok(existsSync(join(workspace, 'kb', 'INDEX.md')))
  assert.ok(existsSync(join(workspace, '.dsh', 'kb', 'index.json')))
})

test('kb_propose writes a draft with a matching fingerprint; recall and read find it', async () => {
  const workspace = makeWorkspace()
  await reindexTool(deps()).execute({}, execFor(workspace))
  const proposed = outcome(await proposeTool(deps()).execute({
    slug: 'fb-a-timer-note',
    title: 'FB A timer note',
    summary: 'FB_A needs a hold-on timer; the TON instance is not reused.',
    kind: 'program-note',
    confidence: 'verified',
    anchors: ['dev:PEI_1', 'block:PEI_1/FB/FB_A'],
    tags: ['dev:PEI_1', 'role:plc'],
    evidence: ['source/PEI_1/blocks/FB_A.xml:1-2'],
    conclusion: 'Use S_IEC_Timer[0] for the hold-on delay.',
    justification: 'XML line 1 shows the array element.',
  }, execFor(workspace)))
  assert.equal(proposed.ok, true, JSON.stringify(proposed))
  const text = readFileSync(join(workspace, 'kb', 'fb-a-timer-note.md'), 'utf8')
  assert.match(text, /status: draft/u)
  assert.match(text, /fingerprints: \[PEI_1\/FB\/FB_A@[0-9a-f]{8}\]/u)

  const recalled = outcome(await recallTool(deps()).execute({ anchors: ['FB_A'] }, execFor(workspace)))
  assert.equal(recalled.ok, true)
  assert.equal(recalled.data.hits.length, 1)
  assert.equal(recalled.data.hits[0].slug, 'fb-a-timer-note')

  const read = outcome(await readTool(deps()).execute({ slug: 'fb-a-timer-note', section: '结论' }, execFor(workspace)))
  assert.equal(read.ok, true)
  assert.ok(read.details.some((line) => line.includes('hold-on delay')))
})

test('kb_set_status promotes a draft and archives it into _archive', async () => {
  const workspace = makeWorkspace()
  await reindexTool(deps()).execute({}, execFor(workspace))
  await proposeTool(deps()).execute({
    slug: 'fb-a-timer-note',
    title: 'FB A timer note',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['dev:PEI_1', 'block:PEI_1/FB/FB_A'],
    tags: ['dev:PEI_1', 'role:plc'],
    conclusion: 'conclusion',
  }, execFor(workspace))
  const promoted = outcome(await setStatusTool(deps()).execute({ slug: 'fb-a-timer-note', status: 'active' }, execFor(workspace)))
  assert.equal(promoted.ok, true)
  assert.match(readFileSync(join(workspace, 'kb', 'fb-a-timer-note.md'), 'utf8'), /status: active/u)

  const archived = outcome(await setStatusTool(deps()).execute({ slug: 'fb-a-timer-note', status: 'archived' }, execFor(workspace)))
  assert.equal(archived.ok, true)
  assert.ok(existsSync(join(workspace, 'kb', '_archive', 'fb-a-timer-note.md')))
  assert.ok(!existsSync(join(workspace, 'kb', 'fb-a-timer-note.md')))

  const defaultRecall = outcome(await recallTool(deps()).execute({ anchors: ['FB_A'] }, execFor(workspace)))
  assert.equal(defaultRecall.data.hits.length, 0)
  const withArchived = outcome(await recallTool(deps()).execute({ anchors: ['FB_A'], include_archived: true }, execFor(workspace)))
  assert.equal(withArchived.data.hits.length, 1)
})

test('a changed ledger marks the entry anchor-changed', async () => {
  const workspace = makeWorkspace()
  await reindexTool(deps()).execute({}, execFor(workspace))
  await proposeTool(deps()).execute({
    slug: 'fb-a-timer-note',
    title: 'FB A timer note',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['block:PEI_1/FB/FB_A'],
    tags: ['dev:PEI_1', 'role:plc'],
    conclusion: 'conclusion',
  }, execFor(workspace))
  writeLedger(workspace, { 'blocks||FB_A': { category: 'blocks', name: 'FB_A', fingerprint: { Code: 'zz', Comments: 'yy' } } })
  const read = outcome(await readTool(deps()).execute({ slug: 'fb-a-timer-note' }, execFor(workspace)))
  assert.equal(read.data.freshness.state, 'anchor-changed')
})

test('kb_propose refuses unknown tags, missing blocks and taken slugs', async () => {
  const workspace = makeWorkspace()
  await reindexTool(deps()).execute({}, execFor(workspace))
  const badTag = outcome(await proposeTool(deps()).execute({
    slug: 'bad-tag-note',
    title: 'Bad tag',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['dev:PEI_1'],
    tags: ['dev:PEI_1', 'safety:maybe'],
    conclusion: 'conclusion',
  }, execFor(workspace)))
  assert.equal(badTag.ok, false)
  assert.equal(badTag.error.code, 'kb_invalid')

  const missingBlock = outcome(await proposeTool(deps()).execute({
    slug: 'missing-block-note',
    title: 'Missing block',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['block:PEI_1/FB/NOPE'],
    tags: ['dev:PEI_1', 'role:plc'],
    conclusion: 'conclusion',
  }, execFor(workspace)))
  assert.equal(missingBlock.ok, false)

  await proposeTool(deps()).execute({
    slug: 'taken-slug-note',
    title: 'Taken',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['dev:PEI_1'],
    tags: ['dev:PEI_1', 'role:plc'],
    conclusion: 'conclusion',
  }, execFor(workspace))
  const taken = outcome(await proposeTool(deps()).execute({
    slug: 'taken-slug-note',
    title: 'Taken again',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['dev:PEI_1'],
    tags: ['dev:PEI_1', 'role:plc'],
    conclusion: 'more',
  }, execFor(workspace)))
  assert.equal(taken.ok, false)
  assert.equal(taken.error.code, 'kb_slug_taken')

  const appended = outcome(await proposeTool(deps()).execute({
    slug: 'taken-slug-note',
    title: 'Taken',
    summary: 'short',
    kind: 'program-note',
    confidence: 'observed',
    anchors: ['dev:PEI_1'],
    tags: ['dev:PEI_1', 'role:plc'],
    conclusion: 'new evidence',
    append: true,
  }, execFor(workspace)))
  assert.equal(appended.ok, true)
  assert.match(readFileSync(join(workspace, 'kb', 'taken-slug-note.md'), 'utf8'), /## 补充（/u)
})

test('recall ranks anchor hits above keyword-only hits and returns cards, not bodies', async () => {
  const workspace = makeWorkspace()
  await reindexTool(deps()).execute({}, execFor(workspace))
  for (const [slug, anchors, title] of [
    ['anchor-hit-note', ['block:PEI_1/FB/FB_A'], 'Timer thing'],
    ['keyword-hit-note', ['block:PEI_1/FB/FB_B'], 'Timer thing'],
  ]) {
    await proposeTool(deps()).execute({
      slug,
      title,
      summary: 'timer',
      kind: 'program-note',
      confidence: 'observed',
      anchors,
      tags: ['dev:PEI_1', 'role:plc'],
      conclusion: 'conclusion',
    }, execFor(workspace))
  }
  const recalled = outcome(await recallTool(deps()).execute({ query: 'timer', anchors: ['FB_A'] }, execFor(workspace)))
  assert.equal(recalled.ok, true)
  assert.equal(recalled.data.hits[0].slug, 'anchor-hit-note')
  const cardText = recalled.details.join('\n')
  assert.match(cardText, /why:/u)
  assert.doesNotMatch(cardText, /## 结论/u)
})

test('loading a workspace without kb/ reports E_KB_MISSING', () => {
  const workspace = makeWorkspace()
  const repo = loadKb(workspace, resolveConfig({}))
  assert.deepEqual(repo.errors.map((issue) => issue.code), ['E_KB_MISSING'])
})
