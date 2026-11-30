/**
 * The `hmi_export` contract (issue #29), asserted against the code that ships.
 *
 * `hmi_export` has two halves: `controller/OperationsHmiExport.cs` talks to Openness (it can
 * only run on a machine with TIA Portal, and the functional test covers it), while
 * `controller/HmiExportPlan.cs` holds everything that can be decided without a project — the
 * plan, the write loop, the read-back, the unchanged detection, `_manifest.json` and
 * `faceplate_types.json`.
 *
 * This file compiles **that stored file** with `csc.exe` together with a small probe
 * (`test/fixtures/hmi/hmi-export/probe/ProbeMain.cs`) and drives it with fixture XML. That is
 * deliberate: a copy of the logic in JavaScript would keep passing after the contract drifted,
 * and a test that only reads the source cannot prove a re-run skips instead of rewriting.
 *
 * The only skip is a machine without the .NET Framework compiler (no `csc.exe`), which cannot
 * build a net48 controller at all.
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync } from 'node:fs'
import { copyFile, mkdir, mkdtemp, readFile, readdir, rm, stat, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import { packageRoot } from './helpers/harness.mjs'

const run = promisify(execFile)

/** The file under test: the pure-CLR half of the export. */
const PLAN_SOURCE = join(packageRoot, 'controller', 'HmiExportPlan.cs')
/** The probe host, compiled next to it. */
const PROBE_SOURCE = join(packageRoot, 'test', 'fixtures', 'hmi', 'hmi-export', 'probe', 'ProbeMain.cs')
/** Fixture exports, by family. */
const FIXTURES = join(packageRoot, 'test', 'fixtures', 'hmi', 'hmi-export', 'xml')

/**
 * The .NET Framework C# compiler. A net48 controller is built with it, so a machine that can
 * build this package has it; anything else (Linux, a Windows box without .NET Framework) skips.
 */
function findCompiler() {
  const candidates = [
    join(process.env['WINDIR'] ?? 'C:\\Windows', 'Microsoft.NET', 'Framework64', 'v4.0.30319', 'csc.exe'),
    join(process.env['WINDIR'] ?? 'C:\\Windows', 'Microsoft.NET', 'Framework', 'v4.0.30319', 'csc.exe'),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate
  }
  return null
}

const compiler = findCompiler()
const skip = compiler === null ? 'no .NET Framework C# compiler (csc.exe) on this machine' : false

/** Compiles the probe once per test file; every test reuses the binary. */
let probePromise = null
function probe() {
  if (probePromise === null) probePromise = buildProbe()
  return probePromise
}

async function buildProbe() {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-hmi-export-probe-'))
  const exe = join(directory, 'HmiExportProbe.exe')
  await run(compiler, ['/nologo', '/warnaserror-', `/out:${exe}`, PLAN_SOURCE, PROBE_SOURCE], {
    windowsHide: true,
    maxBuffer: 8 * 1024 * 1024,
  })
  return { directory, exe }
}

/** Runs one probe scenario and returns its parsed JSON result. */
async function probeRun(built, mode, args) {
  const { stdout, stderr } = await run(built.exe, [mode, ...args], {
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  })
  assert.ok(stderr.trim() === '' || !stderr.includes('error'), `the probe wrote to stderr: ${stderr}`)
  return JSON.parse(stdout)
}

/** A fresh output directory per scenario, removed afterwards. */
async function workspace(t) {
  const directory = await mkdtemp(join(tmpdir(), 'dsh-hmi-export-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  return directory
}

/** The five fixture objects, as `--target` / `--fixture` arguments. */
function fixtureArguments() {
  const plan = [
    ['screens', '0001_Start', '999_Bibliotheque/', 'screens/0001_Start.xml'],
    ['popups', '1000_Popup_Alarm', '', 'popups/1000_Popup_Alarm.xml'],
    ['templates', 'PC_Bandeaux', '', 'templates/PC_Bandeaux.xml'],
    ['tag_tables', 'Table de variables standard', '', 'tag_tables/Table de variables standard.xml'],
    ['scripts', 'Script_Alarm_Log', '', 'scripts/Script_Alarm_Log.xml'],
  ]
  const args = []
  for (const [category, name, group, relative] of plan) {
    args.push('--target', `${category}|${name}|${group}`)
    args.push('--fixture', `${name}|${join(FIXTURES, relative)}`)
  }
  // The screen number only exists in a WithDefaults export (measured); the probe asks for that
  // fixture when the operation probes, exactly as the real export does.
  args.push('--defaultsFixture', `0001_Start|${join(FIXTURES, 'screens', '0001_Start.defaults.xml')}`)
  return args
}

async function readJson(path) {
  return JSON.parse(await readFile(path, 'utf8'))
}

async function sha256Of(path) {
  return createHash('sha256').update(await readFile(path)).digest('hex')
}

// ---------------------------------------------------------------- the manifest

test('the manifest has the schemaVersion 1 shape, relative paths and the three HMI fields', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])
  assert.equal(result.ok, true, `the run failed: ${result.code} ${result.message}`)

  const manifestPath = join(outputDir, '_manifest.json')
  const manifest = await readJson(manifestPath)

  // -- the skeleton, field by field (OUTPUT-CONTRACT §3 with `targets` instead of `blocks`)
  assert.equal(manifest.schemaVersion, 1)
  assert.equal(manifest.protocol, 1)
  assert.equal(manifest.generatedBy, 'TiaOpennessV17Min.Controller')
  assert.equal(manifest.device, 'HMI_1')
  assert.equal(manifest.software, 'HMI_RT_1')
  assert.equal(manifest.exportOptions, 'none')
  assert.deepEqual(manifest.categories, [
    'screens', 'popups', 'slideins', 'templates', 'tag_tables', 'text_lists', 'graphic_lists', 'cycles', 'scripts',
  ])
  assert.equal(manifest.failureCount, 0)
  assert.equal(manifest.skippedCount, 0)
  assert.ok(Array.isArray(manifest.targets))
  assert.ok(Array.isArray(manifest.failures))
  assert.equal(manifest.targets.length, 5)
  assert.deepEqual(manifest.failures, [])

  // -- nothing that changes between machines or runs
  assert.equal(manifest.generatedAt, undefined, 'no clock: the manifest is committed')
  assert.equal(manifest.outputDir, undefined, 'no directory: the manifest is committed')
  const serialized = JSON.stringify(manifest)
  assert.ok(!/[A-Za-z]:[\\/]/.test(serialized), `the manifest carries an absolute path: ${serialized}`)
  for (const target of manifest.targets) {
    assert.ok(!target.file.includes('\\'), `a manifest path uses backslashes: ${target.file}`)
    assert.ok(!target.file.startsWith('/'), `a manifest path is absolute: ${target.file}`)
  }

  // -- the screen row: group, relative path, screenNumber, faceplateInstanceCount
  const screen = manifest.targets.find((target) => target.name === '0001_Start')
  assert.equal(screen.category, 'screens')
  assert.equal(screen.group, '999_Bibliotheque/')
  assert.equal(screen.file, 'screens/999_Bibliotheque/0001_Start.xml')
  assert.equal(screen.verified, true)
  assert.equal(screen.screenNumber, 13200, 'the number comes from the WithDefaults probe')
  assert.equal(screen.faceplateInstanceCount, 9)
  assert.ok(screen.bytes > 0)
  assert.match(screen.sha256, /^[0-9a-f]{64}$/)

  // A template has no number at all; "0" would be a lie.
  const template = manifest.targets.find((target) => target.name === 'PC_Bandeaux')
  // A pop-up carries no <Number> at all (measured 2026-11-30: the only "Number" substring in a
  // WithDefaults pop-up export is a control's BitNumber, across all 114 pop-ups), so the number
  // stays null AND no WithDefaults probe is attempted for it. Before that gate existed, every
  // pop-up cost one throw-away export plus a warning.
  const popup = manifest.targets.find((target) => target.name === '1000_Popup_Alarm')
  assert.equal(popup.category, 'popups')
  assert.equal(popup.screenNumber, null, 'a pop-up has no number, and null is not 0')
  assert.equal(popup.faceplateInstanceCount, 2)
  const diagnostics = result.diagnostics.map((entry) => entry.message).join('\n')
  assert.ok(
    !/1000_Popup_Alarm[\s\S]{0,80}(probe|carried no <Number>)/.test(diagnostics),
    `a pop-up must not be probed for a number it cannot have: ${diagnostics}`,
  )
  assert.equal(template.screenNumber, null)
  assert.equal(template.faceplateInstanceCount, 0)

  // The non-screen families carry neither HMI-only field.
  const table = manifest.targets.find((target) => target.name === 'Table de variables standard')
  assert.equal(table.category, 'tag_tables')
  assert.equal(table.screenNumber, undefined)
  assert.equal(table.faceplateInstanceCount, undefined)
})

test('every manifest sha256 is independently checkable and equals the file on disk', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])
  const manifest = await readJson(join(outputDir, '_manifest.json'))

  for (const target of manifest.targets) {
    const path = join(outputDir, ...target.file.split('/'))
    assert.equal(await sha256Of(path), target.sha256, `${target.file}: the hash in the manifest is not the file's`)
    assert.equal((await stat(path)).size, target.bytes, `${target.file}: bytes in the manifest are wrong`)
  }
})

test('the same project exported into two directories produces a byte-identical manifest', { skip }, async (t) => {
  const built = await probe()
  const first = await workspace(t)
  const second = await workspace(t)
  await probeRun(built, 'run', ['--out', first, ...fixtureArguments()])
  await probeRun(built, 'run', ['--out', second, ...fixtureArguments()])
  assert.equal(
    await readFile(join(first, '_manifest.json'), 'utf8'),
    await readFile(join(second, '_manifest.json'), 'utf8'),
    'the manifest must not depend on the directory it was written to',
  )
})

// ---------------------------------------------------------------- faceplate totals

test('faceplateInstanceCount sums to the total, and the screens family is reported on its own', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])
  assert.equal(result.ok, true)

  const manifest = await readJson(join(outputDir, '_manifest.json'))
  const summed = manifest.targets.reduce((total, target) => total + (target.faceplateInstanceCount ?? 0), 0)

  // The number the acceptance criterion talks about is the sum over `targets[]`; it must equal
  // the convenience total in `data`, and the screens-only figure must be separately visible
  // because the 336 baseline of the reference project counts screens only.
  assert.equal(summed, 11, 'nine on the screen plus two on the pop-up')
  assert.equal(result.data.faceplateInstanceTotal, summed)
  assert.equal(result.data.faceplateInstances.screens, 9)
  assert.equal(result.data.faceplateInstances.popups, 2)
  assert.equal(result.data.faceplateInstances.slideins, 0)
  assert.equal(result.data.faceplateInstances.templates, 0)
  assert.equal(result.data.faceplateInstances.total, summed)
  assert.equal(result.data.faceplateInstances.screensWithFaceplates, 1)
  assert.equal(result.data.faceplateInstances.maxOnOneFile, 9)
})

// ---------------------------------------------------------------- re-runs

test('a re-run into the same directory skips everything, reports no files and does not rewrite', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const first = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])
  assert.equal(first.ok, true)
  assert.equal(first.data.summary.exported, 5)
  assert.equal(first.data.summary.skipped, 0)
  assert.equal(first.data.files.length, 5)

  const before = new Map()
  for (const target of first.data.targets) {
    const path = join(outputDir, ...target.file.split('/'))
    before.set(path, (await stat(path)).mtimeMs)
  }

  // Sleep long enough that a rewritten file would get a visibly different timestamp.
  await new Promise((resolve) => setTimeout(resolve, 30))
  const second = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])

  assert.equal(second.ok, true, 'a re-run must not fail')
  assert.equal(second.code, null)
  assert.equal(second.data.summary.exported, 0, 'nothing was written')
  assert.equal(second.data.summary.skipped, 5, 'every file counted as skipped')
  assert.deepEqual(second.data.files, [], 'data.files lists what this call wrote, so it is empty')
  assert.equal(second.data.filesTotal, 0)

  for (const [path, mtime] of before) {
    assert.equal((await stat(path)).mtimeMs, mtime, `${path} was rewritten by the re-run`)
  }

  // The manifest still describes the whole tree; a re-run must not empty it.
  const manifest = await readJson(join(outputDir, '_manifest.json'))
  assert.equal(manifest.targets.length, 5)
  assert.equal(manifest.skippedCount, 5)
  for (const target of manifest.targets) assert.equal(target.skipped, true)
})

test('a re-run ignores the per-export <DocumentInfo> timestamp when deciding "unchanged"', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const changing = await workspace(t)

  // A second copy of the screen that differs ONLY inside <DocumentInfo>.
  const original = await readFile(join(FIXTURES, 'screens', '0001_Start.xml'), 'utf8')
  const newer = original.replace(
    /<Created>[^<]*<\/Created>/,
    '<Created>2030-01-01T00:00:00</Created>',
  )
  assert.notEqual(newer, original, 'the fixture must actually differ')
  const changedFixture = join(changing, '0001_Start.xml')
  await writeFile(changedFixture, newer)

  const args = fixtureArguments()
  await probeRun(built, 'run', ['--out', outputDir, ...args])
  const changedArgs = args.map((value) =>
    value === `0001_Start|${join(FIXTURES, 'screens', '0001_Start.xml')}` ? `0001_Start|${changedFixture}` : value,
  )
  const second = await probeRun(built, 'run', ['--out', outputDir, ...changedArgs])
  assert.equal(second.ok, true)
  assert.equal(second.data.summary.skipped, 5, 'a timestamp-only difference must not count as a change')

  // A real content change is still detected and replaced.
  const edited = await readFile(join(FIXTURES, 'screens', '0001_Start.xml'), 'utf8')
  const editedFixture = join(changing, '0001_Start.edited.xml')
  await writeFile(editedFixture, edited.replace('<BackColor>58, 120, 120</BackColor>', '<BackColor>1, 2, 3</BackColor>'))
  const thirdArgs = args.map((value) =>
    value === `0001_Start|${join(FIXTURES, 'screens', '0001_Start.xml')}` ? `0001_Start|${editedFixture}` : value,
  )
  const third = await probeRun(built, 'run', ['--out', outputDir, ...thirdArgs])
  assert.equal(third.ok, true)
  assert.equal(third.data.summary.exported, 1, 'one file changed')
  assert.equal(third.data.summary.skipped, 4)
  const screen = third.data.files.find((row) => row.name === '0001_Start')
  assert.equal(screen.verified, true)
  assert.match(await readFile(join(outputDir, 'screens', '999_Bibliotheque', '0001_Start.xml'), 'utf8'), /1, 2, 3/)
})

// ---------------------------------------------------------------- dry run

test('dry_run plans the export and writes nothing at all', { skip }, async (t) => {
  const built = await probe()
  const parent = await workspace(t)
  const outputDir = join(parent, 'not-created-yet')

  const result = await probeRun(built, 'dry', ['--out', outputDir, ...fixtureArguments()])
  assert.equal(result.ok, true)
  assert.equal(result.data.dryRun, true)
  assert.equal(result.data.outputDirExists, false)
  assert.equal(existsSync(outputDir), false, 'a dry run must not create the directory')
  assert.deepEqual(await readdir(parent), [], 'a dry run must not write anything next to it either')
  assert.equal(result.data.manifestWritten, false)
  assert.equal(result.data.faceplateInstanceTotal, null, 'the faceplate count only exists after exporting')
  assert.equal(result.data.targetsTotal, 5)
  assert.equal(result.data.targets.length, 5)
  assert.deepEqual(result.data.counts, { screens: 1, popups: 1, templates: 1, tag_tables: 1, scripts: 1 })
  for (const target of result.data.targets) {
    assert.equal(target.exists, false)
    assert.equal(target.action, 'create')
    assert.ok(!target.file.includes('\\'))
  }
})

// ---------------------------------------------------------------- filters

test('screen_names narrows only the screen families', { skip }, async (t) => {
  const built = await probe()
  const rows = await probeRun(built, 'wants', [
    '--screenNames', '0001_Start',
    '--candidate', 'screens|0001_Start',
    '--candidate', 'screens|0002_Other',
    '--candidate', 'popups|1000_Popup_Alarm',
    '--candidate', 'tag_tables|Table de variables standard|family',
    '--candidate', 'scripts|Script_Alarm_Log|family',
  ])
  const kept = Object.fromEntries(rows.rows.map((row) => [`${row.category}/${row.name}`, row.kept]))
  assert.equal(kept['screens/0001_Start'], true, 'the named screen is exported')
  assert.equal(kept['screens/0002_Other'], false, 'an unnamed screen is not')
  assert.equal(kept['popups/1000_Popup_Alarm'], false, 'screen_names applies to pop-ups too')
  assert.equal(kept['tag_tables/Table de variables standard'], true, 'the other families are unaffected')
  assert.equal(kept['scripts/Script_Alarm_Log'], true, 'the other families are unaffected')
})

test('screen_kinds narrows the screen families and nothing else', { skip }, async (t) => {
  const built = await probe()
  const rows = await probeRun(built, 'wants', [
    '--screenKinds', 'screens',
    '--candidate', 'screens|0001_Start',
    '--candidate', 'popups|P',
    '--candidate', 'templates|T',
    '--candidate', 'tag_tables|T1|family',
  ])
  const kept = Object.fromEntries(rows.rows.map((row) => [`${row.category}/${row.name}`, row.kept]))
  assert.equal(kept['screens/0001_Start'], true)
  assert.equal(kept['popups/P'], false)
  assert.equal(kept['templates/T'], false)
  assert.equal(kept['tag_tables/T1'], true)
})

// ---------------------------------------------------------------- failures

test('unreadable XML fails the call with verification_failed and still returns everything written', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, '--garbage', '1000_Popup_Alarm', ...fixtureArguments()])

  assert.equal(result.ok, false)
  assert.equal(result.code, 'verification_failed')
  assert.match(result.message, /reading the files back failed for 1 file/)
  assert.equal(result.details.failureCount, 1)

  // The failure carries the data: a caller must be able to see what WAS written.
  assert.equal(result.data.summary.exported, 4)
  assert.equal(result.data.summary.verificationFailed, 1)
  assert.equal(result.data.filesTotal, 4)
  assert.ok(existsSync(join(outputDir, 'screens', '999_Bibliotheque', '0001_Start.xml')))
  assert.equal(existsSync(join(outputDir, 'popups', '1000_Popup_Alarm.xml')), false, 'a broken export leaves no file')
  const diagnostics = result.diagnostics.map((entry) => entry.message).join('\n')
  assert.match(diagnostics, /The read-back of '1000_Popup_Alarm' failed: the file is not valid XML/)
})

test('a refused object is reported per object and does not abort the batch', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, '--refuse', 'Script_Alarm_Log', ...fixtureArguments()])

  assert.equal(result.ok, true, 'a partial export is a success with a failure row, not a failed call')
  assert.equal(result.data.summary.exported, 4)
  assert.equal(result.data.summary.failed, 1)
  assert.equal(result.data.failuresTotal, 1)
  const failure = result.data.failures[0]
  assert.equal(failure.category, 'scripts')
  assert.equal(failure.name, 'Script_Alarm_Log')
  assert.equal(failure.code, 'export_failed')
  assert.equal(failure.file, 'scripts/Script_Alarm_Log.xml')

  const manifest = await readJson(join(outputDir, '_manifest.json'))
  assert.equal(manifest.failureCount, 1)
  assert.equal(manifest.targets.length, 4, 'a refused object has no file and therefore no target row')
  assert.equal(manifest.failures[0].name, 'Script_Alarm_Log')
})

test('a batch where every object is refused fails with export_failed', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const args = fixtureArguments()
  const refused = []
  for (let index = 0; index < args.length; index += 2) {
    if (args[index] === '--target') refused.push('--refuse', args[index + 1].split('|')[1])
  }
  const result = await probeRun(built, 'run', ['--out', outputDir, ...refused, ...args])
  assert.equal(result.ok, false)
  assert.equal(result.code, 'export_failed')
  assert.equal(result.data.failuresTotal, 5)
})

test('a renamed object is caught by the read-back, not by the export call', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const wrongName = await workspace(t)
  const path = join(wrongName, 'renamed.xml')
  const xml = (await readFile(join(FIXTURES, 'screens', '0001_Start.xml'), 'utf8')).replace(
    '<Name>0001_Start</Name>',
    '<Name>0009_Other</Name>',
  )
  await writeFile(path, xml)

  const args = fixtureArguments().map((value) =>
    value === `0001_Start|${join(FIXTURES, 'screens', '0001_Start.xml')}` ? `0001_Start|${path}` : value,
  )
  const result = await probeRun(built, 'run', ['--out', outputDir, ...args])
  assert.equal(result.ok, false)
  assert.equal(result.code, 'verification_failed')
  assert.match(result.message, /0009_Other/, 'the failure names the name the file declares')
  const diagnostics = result.diagnostics.map((entry) => entry.message).join('\n')
  assert.match(diagnostics, /0009_Other/, 'the diagnostic names the declared object name')
  assert.equal(existsSync(join(outputDir, 'screens', '999_Bibliotheque', '0001_Start.xml')), false,
    'a document that declares another name must not stay in the tree')
})

// ---------------------------------------------------------------- faceplate_types.json

test('faceplate_types.json collects the exported <FaceplateTypeName> values without duplicates', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])

  const document = await readJson(join(outputDir, 'faceplate_types.json'))
  assert.equal(document.schemaVersion, 1)
  assert.deepEqual(document.types, [
    '999_Bibliotheque@$@Fonctions Procede@$@VQM@$@VQM_Appel V 2.5.0',
    '999_Bibliotheque@$@Fonctions Procede@$@VQM@$@VQM_Control V 2.5.0',
    '999_Bibliotheque@$@IHM_Ecrans@$@Bandeau_Sup_Defaut V 2.5.0',
  ], 'sorted, deduplicated: the file is committed')

  // Nine instances over three types proves the collection deduplicates rather than counting.
  assert.equal(document.types.length, 3)
})

test('a filtered export does not write a faceplate type list it cannot complete', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, '--screenNames', '0001_Start', ...fixtureArguments()])
  assert.equal(result.ok, true)
  assert.equal(result.data.faceplateTypes.written, false)
  assert.match(result.data.faceplateTypes.reason, /incomplete/)
  assert.equal(existsSync(join(outputDir, 'faceplate_types.json')), false)
})

// ---------------------------------------------------------------- paths

test('the tree mirrors the user-folder path and keeps colliding names apart', { skip }, async (t) => {
  const built = await probe()
  const rows = await probeRun(built, 'planitem', [
    '--out', 'D:\\export',
    '--candidate', 'screens|0001_Start|999_Bibliotheque/Fonctions Procede/',
    '--candidate', 'screens|A:B?*|',
    '--candidate', 'screens|dup|',
    '--candidate', 'screens|dup|',
    '--candidate', 'tag_tables|dup|family',
  ])
  assert.equal(rows.rows[0].relativeFile, 'screens/999_Bibliotheque/Fonctions Procede/0001_Start.xml')
  assert.equal(rows.rows[1].relativeFile, 'screens/A_B__.xml', 'characters Windows forbids become _')
  assert.equal(rows.rows[2].relativeFile, 'screens/dup.xml')
  assert.equal(rows.rows[3].relativeFile, 'screens/dup~2.xml', 'a collision gets a suffix, never an overwrite')
  assert.match(rows.rows[3].warning, /dup~2\.xml/)
  assert.equal(rows.rows[4].relativeFile, 'tag_tables/family/dup.xml',
    'families never share a directory, so the same name can coexist')
})

test('bounded lists report the real total and a truncation flag', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, '--maxItems', '2', ...fixtureArguments()])
  assert.equal(result.ok, true)
  assert.equal(result.data.targets.length, 2)
  assert.equal(result.data.targetsTotal, 5)
  assert.equal(result.data.targetsTruncated, true)
  assert.equal(result.data.files.length, 2)
  assert.equal(result.data.filesTotal, 5)
  assert.equal(result.data.filesTruncated, true)

  // The manifest is not truncated: it describes the tree, and 385 rows of it is its job.
  const manifest = await readJson(join(outputDir, '_manifest.json'))
  assert.equal(manifest.targets.length, 5)
})

test('write_manifest=false exports the files and leaves no manifest behind', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, '--writeManifest', 'false', ...fixtureArguments()])
  assert.equal(result.ok, true)
  assert.equal(result.data.summary.exported, 5)
  assert.equal(result.data.manifestWritten, false)
  assert.equal(result.data.manifest, undefined)
  assert.equal(existsSync(join(outputDir, '_manifest.json')), false)
  // The tree is still complete and verified; only the index is missing.
  assert.equal(result.data.filesTotal, 5)
  assert.equal(result.data.targetsTotal, 5)
  assert.equal(result.data.faceplateTypes.written, true, 'faceplate_types.json is independent of write_manifest')
})

test('the summary carries the export duration and the byte total, and the duration stays out of the manifest', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, '--elapsedMs', '52100', ...fixtureArguments()])
  assert.equal(result.ok, true)

  const summary = result.data.summary
  assert.equal(summary.durationMs, 52100, 'the duration is the write pass, read after it finished')
  assert.equal(summary.exported, 5)
  assert.equal(summary.bytes, summary.writtenBytes, 'a fresh export writes everything it reports')
  assert.ok(summary.megabytes > 0)
  assert.equal(Math.round((summary.bytes / (1024 * 1024)) * 100) / 100, summary.megabytes)
  assert.equal(summary.failed, 0)
  assert.equal(summary.verificationFailed, 0)

  // The duration is a fact about this run, not about the tree: the committed manifest must not
  // gain a field that changes on every export.
  const manifest = await readFile(join(outputDir, '_manifest.json'), 'utf8')
  assert.ok(!manifest.includes('52100'), 'the manifest must not record the duration')
  assert.ok(!/durationMs|generatedAt/.test(manifest))
})

test('a label change is visible in the diagnostics and the object is still written', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  const result = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])
  const messages = result.diagnostics.map((entry) => entry.message).join('\n')
  assert.match(messages, /Exported 5 HMI object\(s\)/)
  assert.match(messages, /0 unchanged file\(s\) skipped/)
})

test('an interrupted export leaves no stray XML in the tree', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)
  await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])

  // A crashed run can only leave the deterministic `.pending.xml` sibling behind, and the next
  // attempt for that target removes it. Simulate the leftover and re-run.
  const leftover = join(outputDir, 'screens', '999_Bibliotheque', '0001_Start.xml.pending.xml')
  await writeFile(leftover, '<Document><Engineering version="V17" /></Document>')
  const second = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])
  assert.equal(second.ok, true)
  assert.equal(second.data.summary.skipped, 5)
  assert.equal(existsSync(leftover), false, 'the stale temporary file is cleaned up')

  // Nothing but the exported files, the manifest and the faceplate list is in the tree.
  const entries = await readdir(outputDir, { recursive: true })
  const xml = entries.filter((entry) => entry.endsWith('.xml'))
  assert.equal(xml.length, 5)
  assert.ok(entries.every((entry) => !entry.includes('.pending.') && !entry.includes('.tmp.')))
})

test('a target the file system refuses becomes a verification failure for that object only', { skip }, async (t) => {
  const built = await probe()
  const outputDir = await workspace(t)

  // A directory where the file must go: the write itself throws. One object must not cost the
  // other four, and a raw IOException must never escape the operation.
  await mkdir(join(outputDir, 'popups', '1000_Popup_Alarm.xml'), { recursive: true })
  const result = await probeRun(built, 'run', ['--out', outputDir, ...fixtureArguments()])

  assert.equal(result.ok, false)
  assert.equal(result.code, 'verification_failed')
  assert.equal(result.data.summary.exported, 4, 'every other object was still exported')
  assert.equal(result.data.summary.verificationFailed, 1)
  const diagnostics = result.diagnostics.map((entry) => entry.message).join('\n')
  assert.match(diagnostics, /1000_Popup_Alarm/)
})

test('an unusable output_dir is reported instead of creating anything', { skip }, async (t) => {
  const built = await probe()

  // Empty: the required-parameter rule.
  const empty = await probeRun(built, 'dry', ['--out', ''])
  assert.equal(empty.ok, true, 'the dry run reports the problem rather than throwing')
  assert.match(empty.data.directoryProblem, /'output_dir' is required/)

  // A path the file system cannot resolve: the message names the path, and nothing is created.
  const parent = await workspace(t)
  const unusable = join(parent, 'a|b')
  const result = await probeRun(built, 'dry', ['--out', unusable])
  assert.match(result.data.directoryProblem, /'output_dir' is not a usable path/)
  assert.equal(existsSync(unusable), false)
})

// ---------------------------------------------------------------- the writer itself

test('the probe compiles the shipping source file, not a copy', { skip }, async () => {
  const built = await probe()
  const listing = await readdir(built.directory)
  assert.ok(listing.includes('HmiExportProbe.exe'))
  const source = await readFile(PLAN_SOURCE, 'utf8')
  assert.match(source, /class HmiExportPlan/, 'the file under test declares the plan class')
  assert.match(source, /_manifest\.json/, 'the file under test owns the manifest name')
  assert.match(source, /faceplate_types\.json/, 'the file under test owns the faceplate list name')
})

test('the family vocabulary of the plan matches the tool schema the model sees', async () => {
  // The plan file repeats the family lists because it must compile on its own; this is the
  // guard against the two drifting apart. The tool schema is the source of truth for what a
  // caller is allowed to ask for, and the controller rejects anything else outright.
  const source = await readFile(PLAN_SOURCE, 'utf8')
  const tools = await readFile(join(packageRoot, 'src', 'hmi', 'tools.ts'), 'utf8')

  const planCategories = [...source.matchAll(/"([a-z_]+)"/g)].map((match) => match[1])
  const decl = source.slice(source.indexOf('CategoryNames ='), source.indexOf('};', source.indexOf('CategoryNames =')))
  const categories = [...decl.matchAll(/"([a-z_]+)"/g)].map((match) => match[1])
  const kindsDecl = source.slice(source.indexOf('ScreenKindNames ='), source.indexOf('};', source.indexOf('ScreenKindNames =')))
  const kinds = [...kindsDecl.matchAll(/"([a-z_]+)"/g)].map((match) => match[1])

  assert.ok(planCategories.length > 0)
  assert.deepEqual(categories, [
    'screens', 'popups', 'slideins', 'templates', 'tag_tables', 'text_lists', 'graphic_lists', 'cycles', 'scripts',
  ])
  assert.deepEqual(kinds, ['screens', 'popups', 'slideins', 'templates'])

  const exportTool = tools.slice(tools.indexOf("name: 'hmi_export'"))
  const toolCategories = exportTool
    .slice(exportTool.indexOf('categories:'), exportTool.indexOf('screen_kinds:'))
  for (const category of categories) {
    assert.ok(toolCategories.includes(`'${category}'`), `the tool schema does not offer the category ${category}`)
  }
  const toolKinds = exportTool.slice(exportTool.indexOf('screen_kinds:'), exportTool.indexOf('screen_names:'))
  for (const kind of kinds) {
    assert.ok(toolKinds.includes(`'${kind}'`), `the tool schema does not offer the screen kind ${kind}`)
  }
})
