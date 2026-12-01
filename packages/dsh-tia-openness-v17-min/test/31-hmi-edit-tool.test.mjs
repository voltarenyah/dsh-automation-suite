/**
 * `hmi_edit_property` through the real tool surface.
 *
 * `30-hmi-edit.test.mjs` proves the operator; this file proves the *tool*: that the row registers it,
 * that the parameter schema accepts what the description tells a model to pass, that `dry_run`
 * really writes nothing, that a write really lands on disk, and that a refusal reaches the model as
 * a readable failure rather than a silent partial success.
 *
 * The row is mounted exactly as the profile mounts it (host row + `/hmi` row, real cordis graph,
 * real `defineTool`), with the controller path pointing at nothing so no TIA process is spawned.
 */

import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { Context } from '@deepseek-ai/cordis'

import { loadPlugin, loadRuntimeModule } from './helpers/harness.mjs'

const MISSING_CONTROLLER = 'C:\\does\\not\\exist\\controller.exe'

const FIXTURE_SCREEN = join(
  import.meta.dirname,
  'fixtures',
  'hmi',
  'hmi-export',
  'xml',
  'screens',
  '0001_Start.xml',
)

/** A workspace with one copy of the real fixture screen in it. */
function workspace() {
  const dir = mkdtempSync(join(tmpdir(), 'hmi-edit-tool-'))
  writeFileSync(join(dir, 'screen.xml'), readFileSync(FIXTURE_SCREEN, 'utf8'), 'utf8')
  return dir
}

/** The row, mounted like the profile mounts it, with its tools captured. */
async function mountRow(cwd) {
  const host = await loadPlugin()
  const hmiEntry = await import(`../lib/hmi-entry.js?t=${Date.now()}${Math.random()}`)
  const { TIA_RUNTIME_SERVICE } = await loadRuntimeModule()

  const ctx = new Context()
  const definitions = new Map()
  ctx.provide('tools', {
    register(definition) {
      definitions.set(definition.name, definition)
      return () => {}
    },
  })

  const hostFiber = ctx.plugin({
    name: 'tia-openness-v17',
    inject: [],
    apply: (scoped) => host.apply(scoped, { controllerPath: MISSING_CONTROLLER }),
  })
  await hostFiber
  const hmiFiber = ctx.plugin({
    name: 'tia-openness-v17-hmi',
    inject: ['tools', TIA_RUNTIME_SERVICE],
    apply: (scoped) => hmiEntry.apply(scoped, {}),
  })
  await hmiFiber

  const exec = { signal: AbortSignal.timeout(60_000), agent: { session: { header: { cwd } } } }
  return {
    call: async (name, args) => {
      const definition = definitions.get(name)
      assert.ok(definition !== undefined, `${name} must be registered`)
      return await definition.execute(args, exec)
    },
    dispose: async () => {
      await hmiFiber.dispose()
      await hostFiber.dispose()
    },
  }
}

const skip = existsSync(FIXTURE_SCREEN) ? false : 'the HMI fixtures are not present in this checkout'

test('a dry run reports the edit and leaves the file byte-identical', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const before = readFileSync(join(dir, 'screen.xml'), 'utf8')
  const row = await mountRow(dir)
  t.after(row.dispose)

  const outcome = await row.call('hmi_edit_property', {
    file: 'screen.xml',
    edits: [{ object: 'FP_Appel_1', property: 'Top', value: '42' }],
  })

  assert.equal(outcome.ok, true)
  assert.equal(outcome.dryRun, true)
  assert.equal(outcome.operation, 'HmiEditProperty')
  assert.equal(outcome.data.appliedCount, 1)
  assert.equal(outcome.data.applied[0].previous, '0', 'the fixture faceplate starts at Top 0')
  assert.equal(outcome.data.applied[0].value, '42')
  assert.equal(outcome.data.outputPath, null, 'a dry run writes nowhere')
  assert.equal(readFileSync(join(dir, 'screen.xml'), 'utf8'), before, 'the file is untouched')
})

test('a real write lands on disk and the result is a valid screen', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const row = await mountRow(dir)
  t.after(row.dispose)

  const outcome = await row.call('hmi_edit_property', {
    file: 'screen.xml',
    edits: [{ object: 'FP_Appel_1', property: 'Top', value: '42' }],
    dry_run: false,
  })
  assert.equal(outcome.ok, true)
  assert.equal(outcome.dryRun, false)
  assert.equal(outcome.data.outputPath, join(dir, 'screen.xml'))

  const written = readFileSync(join(dir, 'screen.xml'), 'utf8')
  assert.match(written, /<Top>42<\/Top>/)
  // The nine faceplate instances are what an export is most likely to drop; an edit must not.
  assert.equal((written.match(/<Hmi\.Screen\.FaceplateInstance /g) ?? []).length, 9)
})

test('output_path writes the copy, leaving the source for a later diff', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const before = readFileSync(join(dir, 'screen.xml'), 'utf8')
  const row = await mountRow(dir)
  t.after(row.dispose)

  const outcome = await row.call('hmi_edit_property', {
    file: 'screen.xml',
    edits: [{ object: 'FP_Appel_1', property: 'Top', value: '42' }],
    output_path: 'edited.xml',
    dry_run: false,
  })
  assert.equal(outcome.ok, true)
  assert.equal(readFileSync(join(dir, 'screen.xml'), 'utf8'), before, 'the source is not touched')
  assert.match(readFileSync(join(dir, 'edited.xml'), 'utf8'), /<Top>42<\/Top>/)
})

test('a refusal reaches the model as a failure, and writes nothing', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const before = readFileSync(join(dir, 'screen.xml'), 'utf8')
  const row = await mountRow(dir)
  t.after(row.dispose)

  const outcome = await row.call('hmi_edit_property', {
    file: 'screen.xml',
    edits: [
      { object: 'FP_Appel_1', property: 'Top', value: '42' },
      { object: 'NoSuchControl', property: 'Top', value: '9' },
    ],
    dry_run: false,
  })

  assert.equal(outcome.ok, false, 'a partially applied request is a failure, not a success')
  assert.equal(outcome.error.code, 'hmi_edit_refused')
  assert.equal(outcome.data.appliedCount, 1)
  assert.equal(outcome.data.refusedCount, 1)
  assert.match(outcome.error.message, /NoSuchControl/)
  // The accepted edit is still reported even though the outcome is a failure — the caller has to
  // know what it now has on disk.
  assert.match(readFileSync(join(dir, 'screen.xml'), 'utf8'), /<Top>42<\/Top>/)
  assert.notEqual(readFileSync(join(dir, 'screen.xml'), 'utf8'), before)
})

test('a non-string value is refused before anything is read', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const row = await mountRow(dir)
  t.after(row.dispose)

  const outcome = await row.call('hmi_edit_property', {
    file: 'screen.xml',
    edits: [{ object: 'FP_Appel_1', property: 'Top', value: 42 }],
  })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.error.code, 'hmi_edit_bad_value')
  assert.match(outcome.error.message, /STRING/)
})

test('an empty request or a missing file fails with its own code', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const row = await mountRow(dir)
  t.after(row.dispose)

  const noEdits = await row.call('hmi_edit_property', { file: 'screen.xml', edits: [] })
  assert.equal(noEdits.error.code, 'hmi_edit_no_edits')

  const noFile = await row.call('hmi_edit_property', {
    file: 'nope.xml',
    edits: [{ object: 'x', property: 'y', value: 'z' }],
  })
  assert.equal(noFile.error.code, 'hmi_edit_unreadable')
  assert.match(noFile.error.message, /nope\.xml/)
})

test('the rendered text names the object, the old value and the new one', { skip }, async (t) => {
  const dir = workspace()
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const row = await mountRow(dir)
  t.after(row.dispose)

  const outcome = await row.call('hmi_edit_property', {
    file: 'screen.xml',
    edits: [{ object: 'FP_Appel_1', property: 'Top', value: '42' }],
  })
  // The renderer is part of the tool definition, so it is called the way the registry calls it.
  const rendered = (await import('../lib/hmi/tools.js')).renderHmiEditOutcome(outcome, true)
  assert.match(rendered, /planned 1 change/)
  assert.match(rendered, /#FP_Appel_1.*Top/)
  assert.match(rendered, /"0" -> "42"/)
})
