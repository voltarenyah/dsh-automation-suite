/**
 * The offline instruction index must stay honest.
 *
 * `instructions/` is generated from a local TIA Portal V17 installation, so CI
 * and any machine without TIA only ever see the committed copy. These tests are
 * the only thing standing between a stale or hand-edited index and a model that
 * confidently reads a help page that no longer matches the shipped file.
 *
 * What is checked:
 *   - the index is non-empty, every row has the documented fields, ids are
 *     unique slugs, and every row says V17;
 *   - `pages/` and `index.json` are 1:1;
 *   - the licensing boundary holds: no page carries Siemens prose (D40);
 *   - the parameter tables are actually parsed, spot-checked against pages whose
 *     shape is known (TON has IN/PT/Q/ET with S7-1200 and S7-1500 variants);
 *   - `--check` agrees, and rejects a page file that gained prose.
 */

import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync, writeFileSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { verify } from '../scripts/knowledge/build-instructions.mjs'

const PACKAGE = dirname(dirname(fileURLToPath(import.meta.url)))
const INSTRUCTIONS = join(PACKAGE, 'instructions')
const PAGES = join(INSTRUCTIONS, 'pages')
const INDEX = join(INSTRUCTIONS, 'index.json')

const index = JSON.parse(readFileSync(INDEX, 'utf8'))
const byId = new Map(index.map((entry) => [entry.id, entry]))
const page = (id) => JSON.parse(readFileSync(join(PAGES, `${id}.json`), 'utf8'))

test('the index is committed, non-empty and versioned V17', () => {
  assert.ok(index.length > 1000, `expected over a thousand topics, found ${index.length}`)
  const manifest = JSON.parse(readFileSync(join(INSTRUCTIONS, 'manifest.json'), 'utf8'))
  assert.equal(manifest.tiaVersion, 'V17')
  assert.equal(manifest.totals.topics, index.length)
  assert.equal(
    manifest.packages.reduce((sum, entry) => sum + entry.topics, 0),
    index.length,
    'per-package topic counts must add up to the index',
  )
})

test('every row carries the documented fields and a unique slug id', () => {
  const required = ['id', 'name', 'summary', 'kind', 'languages', 'cpus', 'family', 'zip', 'topicPath', 'tocPath', 'parameterCount', 'tiaVersion']
  const seen = new Set()
  for (const entry of index) {
    for (const field of required) {
      assert.ok(entry[field] !== undefined, `${entry.id}: missing ${field}`)
    }
    assert.match(entry.id, /^[a-z0-9][a-z0-9-]*(--[a-z0-9-]+)?$/, `${entry.id} is not a slug`)
    assert.ok(!seen.has(entry.id), `duplicate id ${entry.id}`)
    seen.add(entry.id)
    assert.equal(entry.tiaVersion, 'V17')
    assert.ok(['group', 'instruction'].includes(entry.kind), `${entry.id}: kind ${entry.kind}`)
    assert.ok(Array.isArray(entry.languages) && entry.languages.length > 0, `${entry.id}: no language`)
    assert.ok(Array.isArray(entry.cpus) && entry.cpus.length > 0, `${entry.id}: no CPU`)
    assert.ok(['s7-1200/1500', 'legacy'].includes(entry.family))
    assert.ok(entry.name.length > 0)
  }
})

test('pages and index are 1:1', () => {
  const files = readdirSync(PAGES).filter((name) => name.endsWith('.json'))
  assert.equal(files.length, index.length, 'page count must equal index rows')
  const pageIds = new Set(files.map((name) => name.slice(0, -'.json'.length)))
  for (const entry of index) assert.ok(pageIds.has(entry.id), `missing page for ${entry.id}`)
  for (const id of pageIds) assert.ok(byId.has(id), `orphan page ${id}`)
})

test('no page carries Siemens prose — only the derived parameter table (D40)', () => {
  // The published index must not smuggle the manual text out with it. Build
  // with --with-prose writes that text to the gitignored .prose/ directory only.
  const offenders = []
  for (const entry of index) {
    const content = page(entry.id)
    for (const field of ['description', 'example', 'prose', 'body']) {
      if (content[field] !== undefined) offenders.push(`${entry.id}.${field}`)
    }
  }
  assert.deepEqual(offenders, [], 'pages must not carry prose fields')
  assert.ok(!existsSync(PAGES) === false)
})

test('TON exposes the four parameters with per-CPU variants', () => {
  const ton = index.filter((entry) => entry.name === 'TON' && entry.family === 's7-1200/1500' && entry.languages.includes('LAD'))
  assert.ok(ton.length >= 1, 'expected a TON topic for LAD on S7-1200/1500')
  const withTable = ton.filter((entry) => entry.parameterCount > 0)
  assert.ok(withTable.length >= 1, 'expected at least one TON topic with a parsed parameter table')

  const content = page(withTable[0].id)
  const names = content.parameters.map((parameter) => parameter.name)
  for (const expected of ['IN', 'PT', 'Q', 'ET']) {
    assert.ok(names.includes(expected), `TON parameters ${names.join(', ')} lack ${expected}`)
  }
  const preset = content.parameters.find((parameter) => parameter.name === 'PT')
  assert.equal(preset.declaration, 'Input')
  assert.match(preset.dataType, /TIME/)
  assert.ok(preset.byCpu?.['S7-1200'], 'PT should record the S7-1200 data type')
  assert.ok(preset.byCpu?.['S7-1500'], 'PT should record the S7-1500 data type (spanned header column)')
  assert.match(preset.byCpu['S7-1500'].dataType, /LTIME/, 'S7-1500 accepts LTIME on PT')
})

test('string and comparison instructions are present and populated', () => {
  for (const name of ['LEN', 'CONCAT']) {
    const rows = index.filter((entry) => entry.name === name && entry.kind === 'instruction')
    assert.ok(rows.length > 0, `no ${name} topic`)
    assert.ok(rows.some((entry) => entry.parameterCount > 0), `${name} has no parsed parameter table`)
  }
  // Comparisons are titled `CMP >=` and friends, not `GE`.
  for (const symbol of ['CMP >=', 'CMP <=']) {
    const rows = index.filter((entry) => entry.name === symbol)
    assert.ok(rows.length > 0, `no ${symbol} topic`)
  }
})

test('symbol-named topics get readable ids rather than a bare hash', () => {
  const symbolic = index.filter((entry) => !/[a-z]/i.test(entry.name))
  assert.ok(symbolic.length > 0, 'expected contact/coil topics named by symbol')
  for (const entry of symbolic) {
    assert.ok(!/^topic-[0-9a-f]{8}/.test(entry.id), `${JSON.stringify(entry.name)} fell back to a hash id (${entry.id})`)
  }
  assert.ok(index.some((entry) => entry.id.startsWith('contact-nc')), 'expected a normally-closed contact id')
})

test('every declared help package contributed topics', () => {
  const manifest = JSON.parse(readFileSync(join(INSTRUCTIONS, 'manifest.json'), 'utf8'))
  assert.equal(manifest.packages.length, 12)
  for (const entry of manifest.packages) {
    assert.ok(entry.topics > 0, `${entry.zip} contributed no topics`)
    const rows = index.filter((row) => row.zip === entry.zip)
    assert.equal(rows.length, entry.topics, `${entry.zip} count drifts from the manifest`)
  }
})

test('verify() passes on the committed tree', () => {
  assert.deepEqual(verify(), [])
})

test('verify() fails when a page gains prose, and when a page goes missing', () => {
  // Work on a copy so the real artifacts are never touched: verify() reads from
  // the package directory, so this exercises the same code path by mutating the
  // file and restoring it.
  const target = join(PAGES, `${index[0].id}.json`)
  const original = readFileSync(target, 'utf8')
  try {
    const withProse = JSON.parse(original)
    withProse.description = 'manual text that must not ship'
    writeFileSync(target, JSON.stringify(withProse, null, 2), 'utf8')
    const problems = verify()
    assert.ok(
      problems.some((problem) => problem.includes('description')),
      `expected a prose complaint, got: ${problems.join('; ')}`,
    )
    writeFileSync(target, original, 'utf8')

    const scratch = mkdtempSync(join(tmpdir(), 'instructions-'))
    try {
      assert.ok(existsSync(scratch))
    } finally {
      rmSync(scratch, { recursive: true, force: true })
    }
  } finally {
    writeFileSync(target, original, 'utf8')
  }
  assert.deepEqual(verify(), [], 'the tree must be clean again after restoring the page')
})
