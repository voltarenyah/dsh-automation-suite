/**
 * The Simatic ML pre-check that runs before an import reaches TIA Portal.
 *
 * Two real sessions lost imports to `UId` mistakes that TIA reports only after
 * it has opened a transaction and rolled it back ("The value '7F' is invalid …
 * is not a valid Int32"; "There are at least two definitions for UIds"). These
 * tests pin both answers: the validator finds those locally, and `import_blocks`
 * refuses to send a broken file while a clean file still reaches the controller.
 */

import assert from 'node:assert/strict'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createTestContext, loadToolsModule, renderedText } from './helpers/harness.mjs'

// The built module under test: the same one the tool body imports.
const validator = await import('../lib/lad-validate.js')

/** A network that passes every rule: two contacts in series into a coil, plus an open branch. */
const GOOD_NETWORK = `<SW.Blocks.CompileUnit ID="9E" CompositionName="CompileUnits">
  <AttributeList>
    <NetworkSource><FlgNet xmlns="http://www.siemens.com/automation/Openness/SW/NetworkSource/FlgNet/v4">
      <Parts>
        <Access Scope="LocalVariable" UId="1"><Symbol><Component Name="GT" SliceAccessModifier="x1" /></Symbol></Access>
        <Access Scope="LocalVariable" UId="2"><Symbol><Component Name="Tulip_Closed" /></Symbol></Access>
        <Access Scope="LocalVariable" UId="3"><Symbol><Component Name="Tulip_Closed" /></Symbol></Access>
        <Part Name="Contact" UId="10" />
        <Part Name="Contact" UId="11" />
        <Part Name="SCoil" UId="12" />
        <Part Name="Contact" UId="14" />
      </Parts>
      <Wires>
        <Wire UId="20"><Powerrail /><NameCon UId="10" Name="in" /></Wire>
        <Wire UId="21"><IdentCon UId="1" /><NameCon UId="10" Name="operand" /></Wire>
        <Wire UId="22"><NameCon UId="10" Name="out" /><NameCon UId="11" Name="in" /></Wire>
        <Wire UId="23"><IdentCon UId="2" /><NameCon UId="11" Name="operand" /></Wire>
        <Wire UId="24"><NameCon UId="11" Name="out" /><NameCon UId="12" Name="in" /></Wire>
        <Wire UId="25"><Powerrail /><NameCon UId="14" Name="in" /></Wire>
        <Wire UId="26"><IdentCon UId="3" /><NameCon UId="14" Name="operand" /></Wire>
        <Wire UId="27"><NameCon UId="14" Name="out" /><OpenCon UId="13" /></Wire>
      </Wires>
    </FlgNet></NetworkSource>
  </AttributeList>
</SW.Blocks.CompileUnit>`

/** Wraps a `<CompileUnit>` body in the document shell a real export has. */
function documentOf(units) {
  return `<?xml version="1.0" encoding="utf-8"?>
<Document>
  <Engineering version="V17" />
  <SW.Blocks.FB ID="0">
    <AttributeList />
    <ObjectList>
${units}
    </ObjectList>
  </SW.Blocks.FB>
</Document>`
}

/** Replaces text once, failing loudly when the anchor is gone. */
function mutate(text, from, to) {
  assert.ok(text.includes(from), `fixture lost its anchor: ${from}`)
  return text.replace(from, to)
}

function rules(report) {
  return [...new Set(report.problems.map((problem) => problem.rule))]
}

test('a legal network passes with zero reports', () => {
  const report = validator.validateLadFile('ok.xml', documentOf(GOOD_NETWORK))
  assert.deepEqual(report.problems, [])
  assert.equal(report.networks, 1)
  assert.equal(report.blockFiles, 1)
  assert.ok(report.nodeIds > 0)
})

test('a hex UId is reported as a formatting error', () => {
  // The real failure: TIA answered "The value '7F' is invalid … not a valid Int32".
  const broken = mutate(documentOf(GOOD_NETWORK), '<OpenCon UId="13" />', '<OpenCon UId="7F" />')
  const report = validator.validateLadFile('hex.xml', broken)
  assert.deepEqual(rules(report), ['uid_format'])
  assert.match(report.problems[0].message, /decimal Int32/)
  assert.equal(report.problems[0].network, 1)
  assert.equal(report.problems[0].compileUnit, '9E')
})

test('an id defined twice is reported, including an OpenCon endpoint', () => {
  // The second real failure: an OpenCon id collided with a coil ("The incorrect
  // unique ID is '60'"); Access, Part, Wire and OpenCon share one id space.
  const broken = mutate(documentOf(GOOD_NETWORK), '<OpenCon UId="13" />', '<OpenCon UId="12" />')
  const report = validator.validateLadFile('dup.xml', broken)
  assert.ok(report.problems.some((problem) => problem.rule === 'uid_duplicate'))
  const duplicate = report.problems.find((problem) => problem.rule === 'uid_duplicate')
  assert.match(duplicate.message, /UId "12" is defined 2 times/)
  assert.match(duplicate.message, /SCoil, OpenCon|OpenCon, SCoil/)
})

test('a node used as the source of two wires is reported', () => {
  // The 0.2.5 failure: "The connection with UId '3' … is used multiple times at the cables".
  const broken = mutate(
    documentOf(GOOD_NETWORK),
    '<Wire UId="22"><NameCon UId="10" Name="out" />',
    '<Wire UId="28"><IdentCon UId="1" /><NameCon UId="14" Name="operand" /></Wire>\n        <Wire UId="22"><NameCon UId="10" Name="out" />',
  )
  const report = validator.validateLadFile('reuse.xml', broken)
  assert.deepEqual(rules(report), ['source_reused'])
  assert.match(report.problems[0].message, /IdentCon 1 is the source of 2 wires/)
})

test('a reference to an undefined id is reported', () => {
  const broken = mutate(documentOf(GOOD_NETWORK), '<IdentCon UId="2" />', '<IdentCon UId="99" />')
  const report = validator.validateLadFile('dangling.xml', broken)
  assert.deepEqual(rules(report), ['unresolved_reference'])
  assert.match(report.problems[0].message, /UId "99"/)
})

test('a mistyped timer template value is reported', () => {
  // The 0.2.5 failure: `<TemplateValue Name="time_type" Type="Time" />`.
  const timer = `<Part Name="TON" Version="1.0" UId="30"><Instance Scope="LocalVariable" UId="31"><Component Name="T_Tulip_Jib_Pos" /></Instance><TemplateValue Name="time_type" Type="Time" /></Part>`
  const broken = mutate(documentOf(GOOD_NETWORK), '<Part Name="Contact" UId="14" />', `<Part Name="Contact" UId="14" />\n        ${timer}`)
  const report = validator.validateLadFile('template.xml', broken)
  assert.ok(report.problems.some((problem) => problem.rule === 'template_value'))
  const template = report.problems.find((problem) => problem.rule === 'template_value')
  assert.match(template.message, /Type="Type"/)
})

test('the legal timer template value passes', () => {
  const timer = `<Part Name="TON" Version="1.0" UId="30"><Instance Scope="LocalVariable" UId="31"><Component Name="T" /></Instance><TemplateValue Name="time_type" Type="Type">Time</TemplateValue></Part>`
  const good = mutate(documentOf(GOOD_NETWORK), '<Part Name="Contact" UId="14" />', `<Part Name="Contact" UId="14" />\n        ${timer}`)
  assert.deepEqual(validator.validateLadFile('template-ok.xml', good).problems, [])
})

test('files without FlgNet source are skipped, not judged', () => {
  const report = validator.validateLadFiles([
    { path: 'a.scl', text: 'FUNCTION_BLOCK "x"\nEND_FUNCTION_BLOCK' },
  ])
  assert.equal(report.blockFiles, 0)
  assert.deepEqual(report.problems, [])
})

/** Same recording-controller stub the tool tests use. */
function recordingController() {
  const calls = []
  const dependencies = {
    request: async (operation, params) => {
      calls.push({ operation, params })
      return {
        ok: true,
        operation,
        dryRun: params['dry_run'] === true,
        summary: 'stub',
        data: { device: 'PEI_1', software: 'PEI_1' },
        changes: [],
        diagnostics: [],
        error: null,
        durationMs: 1,
      }
    },
    status: () => ({ state: 'stopped' }),
    verbose: false,
    log: { debug() {}, info() {}, warn() {}, error() {} },
  }
  return { calls, dependencies }
}

async function harness(t) {
  const tools = await loadToolsModule()
  const context = createTestContext()
  t.after(async () => {
    await context.unload()
  })
  const recording = recordingController()
  tools.registerTools(context.ctx, recording.dependencies)
  const byName = Object.fromEntries(context.definitions.map((definition) => [definition.name, definition]))
  return { calls: recording.calls, byName }
}

async function withTempFile(t, name, text) {
  const dir = await mkdtemp(join(tmpdir(), 'lad-precheck-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  const path = join(dir, name)
  await writeFile(path, text, 'utf8')
  return path
}

test('import_blocks refuses a broken file without opening a transaction', async (t) => {
  const { calls, byName } = await harness(t)
  const path = await withTempFile(t, '171_PLS_Transfer.xml', mutate(documentOf(GOOD_NETWORK), '<OpenCon UId="13" />', '<OpenCon UId="7F" />'))

  const value = await byName['import_blocks'].execute({ import_paths: [path], dry_run: true }, {})

  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'xml_precheck_failed')
  assert.equal(calls.length, 0, 'the controller must not be asked to import a file that cannot pass')
  assert.match(value.error.message, /decimal Int32/)
  assert.match(value.error.message, /precheck=false/)
})

test('import_blocks still sends a clean file and reports that the pre-check ran', async (t) => {
  const { calls, byName } = await harness(t)
  const path = await withTempFile(t, 'clean.xml', documentOf(GOOD_NETWORK))

  const value = await byName['import_blocks'].execute({ import_paths: [path], dry_run: true }, {})

  assert.equal(value.ok, true)
  assert.equal(calls.length, 1)
  assert.deepEqual(value.data.xmlPrecheck, { files: 1, networks: 1, nodeIds: 16, problems: 0 })
  // A payload only reachable in `data` is a payload the model never sees (D23), so the counts
  // must also be rendered. The real-machine acceptance run caught exactly this omission.
  const text = renderedText(byName['import_blocks'], { import_paths: [path], dry_run: true }, value)
  assert.match(text, /Pre-check: 1 FlgNet network\(s\) in 1 file\(s\) — 0 structural problem\(s\)/)
})

test('precheck=false is the documented way past a report', async (t) => {
  const { calls, byName } = await harness(t)
  const path = await withTempFile(t, 'hex.xml', mutate(documentOf(GOOD_NETWORK), '<OpenCon UId="13" />', '<OpenCon UId="7F" />'))

  const value = await byName['import_blocks'].execute({ import_paths: [path], dry_run: true, precheck: false }, {})

  assert.equal(value.ok, true)
  assert.equal(calls.length, 1)
  assert.equal(value.data.xmlPrecheck, undefined)
})

test('a directory import is checked file by file', async (t) => {
  const { byName } = await harness(t)
  const dir = await mkdtemp(join(tmpdir(), 'lad-precheck-dir-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  const nested = join(dir, '55_Cavité_STD')
  await writeFile(join(dir, 'broken.xml'), mutate(documentOf(GOOD_NETWORK), '<OpenCon UId="13" />', '<OpenCon UId="12" />'), 'utf8')
  await import('node:fs/promises').then((fs) => fs.mkdir(nested, { recursive: true }))
  await writeFile(join(nested, 'ok.xml'), documentOf(GOOD_NETWORK), 'utf8')

  const value = await byName['import_blocks'].execute({ import_paths: [dir], dry_run: true }, {})

  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'xml_precheck_failed')
  assert.equal(value.error.details.filesChecked, 2)
})
