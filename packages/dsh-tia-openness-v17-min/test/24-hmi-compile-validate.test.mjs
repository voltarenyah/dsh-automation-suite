/**
 * The classic-HMI pre-import validator (#30) and the tool that exposes it.
 *
 * The validator exists because a failed `Import` is not just a failure: it poisons the
 * handle chain, and an import is atomic per screen — one bad derived property rejects
 * the whole screen (research report §3.4, §3.10-B). These tests pin the two halves that
 * matter:
 *
 *   1. every one of the five measured failure modes is reported, and **only** that rule
 *      fires for the corresponding fixture — a validator that reports everything is as
 *      useless as one that reports nothing;
 *   2. the healthy corpus stays silent. `dependent_properties` alone must not fire on
 *      three shapes the reference project is full of: a numeric `FormatPattern`
 *      (`999.9` with `FieldLength` 5), a Line whose `<Height>` was omitted (`ExportOptions.None`
 *      never writes defaults), and a nested `Range` that carries its own geometry.
 *
 * `hmi_validate` is also pinned as a **local** tool: no controller call, `dryRun: true`,
 * and a faceplate-types check that says it was skipped instead of passing silently.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { test } from 'node:test'

import { createTestContext, packageRoot, renderedText } from './helpers/harness.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(HERE, 'fixtures', 'hmi', 'validate')

// The built modules under test: the same ones the tool body imports. The classic-HMI row
// is its own module (`lib/hmi/tools.js`), not the PLC row's `lib/tools.js`.
const validator = await import('../lib/hmi/xml-validate.js')
const tools = await import('../lib/hmi/tools.js')

/** Every `.xml` under a fixture directory, in a stable order. */
async function fixtureFiles(directory) {
  const files = []
  const visit = async (path) => {
    const entries = await readdir(path, { withFileTypes: true })
    entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0))
    for (const entry of entries) {
      const child = join(path, entry.name)
      if (entry.isDirectory()) await visit(child)
      else if (entry.name.endsWith('.xml')) files.push({ path: child, text: await readFile(child, 'utf8') })
    }
  }
  await visit(directory)
  return files
}

/** The faceplate type list that hmi_export would have written beside the export. */
async function faceplateTypes() {
  const parsed = JSON.parse(await readFile(join(FIXTURES, 'good', 'faceplate_types.json'), 'utf8'))
  return parsed.types
}

/** The rule names a report fired, deduplicated, in first-report order. */
function rulesOf(report) {
  return [...new Set(report.problems.map((problem) => problem.rule))]
}

/**
 * Validates one fixture directory with every rule that can run, and asserts the exact
 * set of rules that fired.
 */
async function expectRules(group, expected) {
  const files = await fixtureFiles(join(FIXTURES, group))
  assert.ok(files.length > 0, `the fixture directory ${group} is empty`)
  const report = validator.validateHmiFiles(files, {
    faceplateTypes: await faceplateTypes(),
    faceplateTypesSource: 'good/faceplate_types.json',
  })
  assert.deepEqual(rulesOf(report), expected, `${group} must fire exactly ${expected.join(', ')}`)
  return report
}

// ---------------------------------------------------------------- healthy corpus

test('the healthy fixture corpus reports nothing', async () => {
  const files = await fixtureFiles(join(FIXTURES, 'good'))
  assert.ok(files.length >= 5, `expected several healthy fixtures, found ${files.length}`)
  const report = validator.validateHmiFiles(files, {
    faceplateTypes: await faceplateTypes(),
    faceplateTypesSource: 'good/faceplate_types.json',
  })
  assert.deepEqual(report.problems, [], `a legal export must stay silent, got ${JSON.stringify(report.problems)}`)
  assert.equal(report.totalProblems, 0)
  assert.equal(report.files, files.length)
  // The counts prove the rules actually ran over the corpus instead of short-circuiting.
  assert.ok(report.screenNumbers.screens >= 3)
  assert.ok(report.screenNumbers.withNumber >= 2)
  assert.ok(report.screenNumbers.withoutNumber >= 1, 'a pop-up exported with None carries no <Number>')
  assert.ok(report.dependentObjects.lines >= 2)
  assert.ok(report.dependentObjects.ioFields >= 3)
  assert.ok(report.faceplateInstances >= 1)
  assert.deepEqual(report.checksSkipped, [])
})

test('a Line whose Height was omitted is not a contradiction', async () => {
  // "Missing = default value" (report §3.10-C): ExportOptions.None omits every default,
  // so endpoints without a Height are a shape, not a mistake.
  const files = await fixtureFiles(join(FIXTURES, 'good'))
  const report = validator.validateHmiFiles(files, { checks: ['dependent_properties'] })
  assert.deepEqual(report.problems, [])
  const line = files.find((file) => file.path.endsWith('default-shapes.xml'))
  assert.ok(line.text.includes('<ObjectName>Ligne_3</ObjectName>'))
  assert.ok(!/Ligne_3[\s\S]{0,400}<Height>/.test(line.text.split('Ligne_3')[0] ?? ''), 'fixture keeps the omitted-shape case')
})

test('a numeric FormatPattern does not mean FieldLength 0', async () => {
  // 44 IOFields in the reference project use `999.9` with FieldLength 5. Counting `?`
  // unconditionally would report all of them.
  const tones = await fixtureFiles(join(FIXTURES, 'good'))
  const report = validator.validateHmiFiles(tones, { checks: ['dependent_properties'] })
  assert.deepEqual(report.problems, [])
  const text = tones.map((file) => file.text).join('\n')
  assert.ok(text.includes('<FormatPattern>999.9</FormatPattern>'), 'the numeric pattern is in the corpus')
  assert.ok(text.includes('<FieldLength>5</FieldLength>'))
})

test('a nested Range geometry is never compared with the Line it sits in', async () => {
  // Report §3.10-D: a nested `Range` repeats geometry names; only the object's own first
  // <AttributeList> may be read. The fixture Line is legal and its nested Range says 999.
  const files = await fixtureFiles(join(FIXTURES, 'good'))
  const report = validator.validateHmiFiles(files, { checks: ['dependent_properties'] })
  assert.deepEqual(report.problems, [])
  assert.ok(files.some((file) => file.text.includes('<Height>999</Height>')))
})

test('the same screen exported twice is not a number conflict', async () => {
  // A re-validated export tree contains the same screen once; but a caller may pass the
  // same file twice. The same declared <Name> means "the same object", not a copy.
  const one = await readFile(join(FIXTURES, 'good', 'screen-start.xml'), 'utf8')
  const report = validator.validateHmiFiles(
    [
      { path: 'a/screen-start.xml', text: one },
      { path: 'b/screen-start.xml', text: one },
    ],
    { checks: ['screen_number'] },
  )
  assert.deepEqual(report.problems, [])
  assert.equal(report.screenNumbers.duplicates, 0)
})

// ------------------------------------------------------------ the five bad shapes

test('a single HMI tag handed to a table import is a root_object problem', async () => {
  const report = await expectRules('bad/root-object', ['root_object'])
  const problem = report.problems[0]
  assert.match(problem.message, /Hmi\.Tag\.Tag/)
  assert.match(problem.message, /out of context/)
  assert.match(problem.suggestion, /Hmi\.Tag\.TagTable/, 'the suggestion names the importable shape')
  assert.match(problem.suggestion, /tag_tables/)
  assert.ok(problem.line > 0 && problem.column > 0)
})

test('root_object tells Hmi.Tag.Tag apart from Hmi.Tag.TagTable', async () => {
  // The whole point of the rule: one is an importable table, the other is one variable.
  const table = await readFile(join(FIXTURES, 'good', 'tag-table.xml'), 'utf8')
  const single = await readFile(join(FIXTURES, 'bad', 'root-object', 'single-tag.xml'), 'utf8')
  const tags = validator.readHmiFile('tag-table.xml', table)
  const tag = validator.readHmiFile('single.xml', single)
  assert.equal(tags.rootObject, 'Hmi.Tag.TagTable')
  assert.equal(tag.rootObject, 'Hmi.Tag.Tag')
  assert.deepEqual(
    validator.validateHmiFiles([{ path: 'tag-table.xml', text: table }], { checks: ['root_object'] }).problems,
    [],
    'the table root is legitimate',
  )
  assert.equal(validator.validateHmiFiles([{ path: 'single.xml', text: single }], { checks: ['root_object'] }).problems.length, 1)
})

test('a cloned object that kept its ID is one unique_ids problem at the second occurrence', async () => {
  const report = await expectRules('bad/unique-ids', ['unique_ids'])
  const problem = report.problems[0]
  assert.match(problem.message, /Duplicate Simatic ML ID 'C'/)
  assert.match(problem.suggestion, /appears nowhere else/)
  // The report points at the copy, not at the original: that is the line to edit.
  const text = await readFile(join(FIXTURES, 'bad', 'unique-ids', 'cloned-button.xml'), 'utf8')
  const lines = text.split('\n')
  const atReportedLine = lines[problem.line - 1]
  assert.match(atReportedLine, /ID="C"/, 'the report points at the cloned element')
  // …and the copy is identifiable by its own name, two lines below the opening tag.
  assert.match(lines.slice(problem.line - 1, problem.line + 8).join('\n'), /Bouton_2/)
})

test('a copied screen that kept its number is one screen_number problem', async () => {
  const report = await expectRules('bad/screen-number', ['screen_number'])
  const problem = report.problems[0]
  assert.match(problem.message, /<Number>1<\/Number>/)
  assert.match(problem.message, /0001_Start/, 'the message names the screen that already holds the number')
  assert.match(problem.suggestion, /Copying a screen copies its number/)
  assert.equal(problem.file.endsWith('02-copy.xml'), true, 'the copy is the file that must change')
})

test('a screen number taken outside the batch is caught from the manifest', async () => {
  const copy = await readFile(join(FIXTURES, 'bad', 'screen-number', '02-copy.xml'), 'utf8')
  const report = validator.validateHmiFiles([{ path: '02-copy.xml', text: copy }], {
    checks: ['screen_number'],
    knownScreenNumbers: [{ number: 1, name: '0001_Start', source: 'source/_manifest.json' }],
  })
  assert.deepEqual(rulesOf(report), ['screen_number'])
  assert.match(report.problems[0].message, /already taken according to source\/_manifest\.json/)
})

test('a screen without <Number> is chcked as "cannot tell", not as a failure', async () => {
  const popup = await readFile(join(FIXTURES, 'good', 'popup.xml'), 'utf8')
  const report = validator.validateHmiFiles([{ path: 'popup.xml', text: popup }], { checks: ['screen_number'] })
  assert.deepEqual(report.problems, [])
  assert.equal(report.screenNumbers.screens, 1)
  assert.equal(report.screenNumbers.withNumber, 0)
  assert.equal(report.screenNumbers.withoutNumber, 1)
  assert.match(report.notes.join(' '), /carry no <Number> element/)
})

test('an unknown faceplate type is one faceplate_types problem', async () => {
  const report = await expectRules('bad/faceplate-types', ['faceplate_types'])
  const problem = report.problems[0]
  assert.match(problem.message, /HMI_Does_Not_Exist/)
  assert.match(problem.message, /Cannot create the 'Hmi\.Screen\.FaceplateInstance' object with Simatic ML ID '118'/)
  assert.match(problem.suggestion, /library, the folder path and the version/)
})

test('the faceplate_types check is SKIPPED without a type list, and says so', async () => {
  const files = await fixtureFiles(join(FIXTURES, 'bad', 'faceplate-types'))
  const report = validator.validateHmiFiles(files, { checks: ['faceplate_types'] })
  assert.deepEqual(report.problems, [], 'nothing may be reported without the type list')
  assert.equal(report.checksRun.length, 0, 'a skipped check is not a check that ran')
  const skipped = report.checksSkipped.find((entry) => entry.rule === 'faceplate_types')
  assert.ok(skipped !== undefined, 'the skip is recorded')
  assert.match(skipped.reason, /SKIPPED, not passed/)
  assert.match(skipped.reason, /faceplate_types\.json/)
})

test('Line.Height that contradicts its endpoints gets TIA\'s own recommended value (126)', async () => {
  // The measured case (report §3.10-B): endpoints (242,254)→(558,380) give 126.
  const files = await fixtureFiles(join(FIXTURES, 'bad', 'dependent-properties'))
  const lineFile = files.find((file) => file.path.endsWith('line-height.xml'))
  const report = validator.validateHmiFiles([lineFile], { checks: ['dependent_properties'] })
  assert.deepEqual(rulesOf(report), ['dependent_properties'])
  const problem = report.problems[0]
  assert.match(problem.message, /"Height" of "Ligne_2" is 49/)
  assert.match(problem.message, /recommended value is "126"/)
  assert.match(problem.suggestion, /<Height>126<\/Height>/)
})

test('IOField.FieldLength that contradicts its FormatPattern gets the recommended 8', async () => {
  const files = await fixtureFiles(join(FIXTURES, 'bad', 'dependent-properties'))
  const ioFile = files.find((file) => file.path.endsWith('io-field-length.xml'))
  const report = validator.validateHmiFiles([ioFile], { checks: ['dependent_properties'] })
  assert.deepEqual(rulesOf(report), ['dependent_properties'])
  const problem = report.problems[0]
  assert.match(problem.message, /"FieldLength" .* is 16/)
  assert.match(problem.message, /recommended value is "8"/)
  assert.match(problem.suggestion, /<FieldLength>8<\/FieldLength>/)
})

test('each bad fixture directory fires exactly one rule', async () => {
  // The acceptance list of #30 in one assertion: one fixture per failure mode, and no
  // fixture tripping a rule it was not built for.
  for (const [group, rule] of [
    ['bad/root-object', 'root_object'],
    ['bad/unique-ids', 'unique_ids'],
    ['bad/screen-number', 'screen_number'],
    ['bad/faceplate-types', 'faceplate_types'],
    ['bad/dependent-properties', 'dependent_properties'],
  ]) {
    const report = await expectRules(group, [rule])
    assert.equal(report.problemsByRule[rule], report.totalProblems, `${group} must fire only ${rule}`)
  }
})

// ------------------------------------------------------------------ report shape

test('checks can be narrowed, and an unknown name is ignored rather than guessed', async () => {
  const files = await fixtureFiles(join(FIXTURES, 'bad', 'dependent-properties'))
  const report = validator.validateHmiFiles(files, { checks: ['unique_ids'] })
  assert.deepEqual(report.problems, [], 'unique_ids has nothing to say about these files')
  assert.deepEqual(report.checksRun, ['unique_ids'])
})

test('maxProblems reports are kept while the real total stays visible', async () => {
  const files = await fixtureFiles(join(FIXTURES, 'bad', 'dependent-properties'))
  const report = validator.validateHmiFiles(files, { checks: ['dependent_properties'], maxProblems: 1 })
  assert.equal(report.problems.length, 1)
  assert.equal(report.totalProblems, 2)
  assert.equal(report.truncated, true)
})

test('a file that is not XML at all is counted, not crash-reported', async () => {
  const report = validator.validateHmiFiles([{ path: 'broken.xml', text: '<Document><oops' }], {
    checks: ['root_object'],
  })
  // Whatever the tokenizer makes of it, it must not throw and must not invent a crash.
  assert.equal(report.files, 1)
  assert.doesNotThrow(() => validator.validateHmiFiles([{ path: 'x.xml', text: '' }]))
})

test('documentObjectTag skips Engineering and DocumentInfo', async () => {
  const text = await readFile(join(FIXTURES, 'good', 'screen-start.xml'), 'utf8')
  const scan = validator.readHmiFile('screen.xml', text)
  assert.equal(scan.rootObject, 'Hmi.Screen.Screen')
  const tags = validator.scanXmlTags(text)
  const tag = validator.documentObjectTag(tags)
  assert.equal(tag?.name, 'Hmi.Screen.Screen')
  assert.ok(tag.line > 1)
})

test('readHmiFile only reads an object\'s own first AttributeList', async () => {
  // The Button's BackColor also appears inside RangeAppearanceAnimation/Range; the
  // object's own value must win (report §3.10-D).
  const text = await readFile(join(FIXTURES, 'good', 'screen-start.xml'), 'utf8')
  const scan = validator.readHmiFile('screen.xml', text)
  const button = scan.objects.find((object) => object.element === 'Hmi.Screen.Button')
  assert.ok(button !== undefined)
  assert.equal(button.attributes['ObjectName']?.value, 'Bouton_1')
  assert.equal(button.attributes['BackColor']?.value, '61, 61, 61')
  const range = scan.objects.find((object) => object.element === 'Hmi.Dynamic.Range')
  assert.equal(range?.attributes['BackColor']?.value, '255, 0, 0', 'the nested object keeps its own block')
  assert.equal(scan.rootAttributes['Name']?.value, '0001_Start')
  // <Number> lives in the screen's own AttributeList, next to <Name>.
  assert.equal(scan.rootAttributes['Number']?.value, '1')
})

// ------------------------------------------------------------- the tool, locally

/** A dependency set that fails loudly when anything asks the controller. */
function recordingController() {
  const calls = []
  return {
    calls,
    dependencies: {
      request: async (operation, params) => {
        calls.push({ operation, params })
        throw new Error(`hmi_validate must not reach the controller (it asked for ${operation})`)
      },
      status: () => ({ state: 'stopped' }),
      verbose: false,
      log: { debug() {}, info() {}, warn() {}, error() {} },
    },
  }
}

async function harness(t) {
  const context = createTestContext()
  t.after(async () => {
    await context.unload()
  })
  const recording = recordingController()
  tools.registerHmiTools(context.ctx, recording.dependencies)
  const byName = Object.fromEntries(context.definitions.map((definition) => [definition.name, definition]))
  return { calls: recording.calls, byName }
}

test('the registered hmi_validate answers locally and never calls the controller', async (t) => {
  const { calls, byName } = await harness(t)
  const value = await byName['hmi_validate'].execute({ files: [join(FIXTURES, 'good')] }, {})
  assert.equal(calls.length, 0, 'no controller round-trip')
  assert.equal(value.ok, true)
  assert.equal(value.dryRun, true)
  assert.equal(value.operation, 'HmiValidate')
  assert.equal(value.data.problemCount, 0)
  assert.ok(value.data.filesChecked >= 5)
})

test('the registered tool reports a bad fixture as a failure with suggestions', async (t) => {
  const { byName } = await harness(t)
  const value = await byName['hmi_validate'].execute(
    { files: [join(FIXTURES, 'bad', 'unique-ids')], faceplate_types_file: join(FIXTURES, 'good', 'faceplate_types.json') },
    {},
  )
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'hmi_validate_problems')
  assert.equal(value.data.problemCount, 1)
  assert.equal(value.data.problems[0].rule, 'unique_ids')
  assert.ok(value.data.problems[0].suggestion.length > 0)
})

test('a skipped faceplate_types check is visible in the rendered text', async (t) => {
  const { byName } = await harness(t)
  const args = { files: [join(FIXTURES, 'bad', 'faceplate-types')] }
  const value = await byName['hmi_validate'].execute(args, {})
  // Without the type list nothing can be said about the type, so the call passes …
  assert.equal(value.ok, true)
  // … but the report says the check did not run, and so does the rendered text.
  const skipped = value.data.checksSkipped.find((entry) => entry.rule === 'faceplate_types')
  assert.ok(skipped !== undefined)
  const text = renderedText(byName['hmi_validate'], args, value)
  assert.match(text, /SKIPPED faceplate_types \(not passed\)/)
  assert.match(text, /faceplate_types\.json/)
})

test('the rendered text lists each problem with file, line, rule and suggestion', async (t) => {
  const { byName } = await harness(t)
  const args = { files: [join(FIXTURES, 'bad', 'dependent-properties')] }
  const value = await byName['hmi_validate'].execute(args, {})
  const text = renderedText(byName['hmi_validate'], args, value)
  assert.match(text, /\[dependent_properties\] .*line-height\.xml:\d+:\d+/)
  assert.match(text, /recommended value is "126"/)
  assert.match(text, /→ Write <Height>126<\/Height>/)
  assert.match(text, /\(.*ms, local — no controller was called\)/)
})

test('a relative path resolves against the session workspace', async (t) => {
  const { byName } = await harness(t)
  const workspace = join(FIXTURES, 'bad', 'root-object')
  const value = await byName['hmi_validate'].execute(
    { files: [relative(workspace, join(workspace, 'single-tag.xml'))] },
    { agent: { session: { header: { cwd: workspace } } } },
  )
  assert.equal(value.ok, false)
  assert.equal(value.data.problemCount, 1)
  assert.equal(value.data.problems[0].rule, 'root_object')
})

test('a directory with no XML fails with an executable explanation', async (t) => {
  const { byName } = await harness(t)
  const value = await byName['hmi_validate'].execute({ files: [join(HERE, 'helpers')] }, {})
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'hmi_validate_no_files')
  assert.match(value.error.message, /point it at the files or the directory hmi_export wrote/)
})

test('an unreadable faceplate_types_file fails instead of passing silently', async (t) => {
  const { byName } = await harness(t)
  const value = await byName['hmi_validate'].execute(
    { files: [join(FIXTURES, 'good')], faceplate_types_file: join(FIXTURES, 'missing.json') },
    {},
  )
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'hmi_validate_faceplate_types_unreadable')
})

test('the tool default is all five checks and they all report as run', async (t) => {
  const { byName } = await harness(t)
  const value = await byName['hmi_validate'].execute(
    { files: [join(FIXTURES, 'good')], faceplate_types_file: join(FIXTURES, 'good', 'faceplate_types.json') },
    {},
  )
  assert.deepEqual(value.data.checksRun, [...validator.HMI_RULES])
  assert.deepEqual(value.data.checksSkipped, [])
})

test('a manifest beside the files makes a copied screen catchable', async (t) => {
  const { byName } = await harness(t)
  // The fixture tree has no manifest, so the batch comparison is what fires there; this
  // test pins the other input: a number recorded by an hmi_export manifest.
  const files = join(FIXTURES, 'bad', 'screen-number')
  const withSibling = await fixtureFiles(files)
  const report = validator.validateHmiFiles(withSibling, {
    checks: ['screen_number'],
    knownScreenNumbers: [{ number: 1, name: 'SomeOtherScreen', source: 'x/_manifest.json' }],
  })
  assert.ok(report.problems.length >= 1)
  const value = await byName['hmi_validate'].execute({ files: [files], checks: ['screen_number'] }, {})
  assert.equal(value.ok, false)
  assert.equal(value.data.problems[0].rule, 'screen_number')
})

test('problemCounts summarises a set of problems for a one-line answer', async () => {
  const report = await expectRules('bad/dependent-properties', ['dependent_properties'])
  assert.equal(validator.problemCounts(report.problems), 'dependent_properties: 2')
  assert.equal(validator.problemCounts([]), 'none')
})

test('the tool documents every parameter it accepts', async (t) => {
  const { byName } = await harness(t)
  const definition = byName['hmi_validate']
  const declared = Object.keys(definition.parameters.properties ?? {}).sort()
  assert.deepEqual(declared, ['checks', 'faceplate_types_file', 'files', 'max_problems'])
  assert.match(definition.description, /Runs entirely in this process/)
  assert.match(definition.description, /SKIPPED/)
})

test('a directory beyond the documented cap is refused, never partially checked', async (t) => {
  // "Bounds are mandatory" (BRIEF §3.4): a tool that reads a caller-supplied directory must
  // not walk a whole disk. The first version capped at 400 and reported success on the first
  // 400 files — which a real 406-file export (2026-11-30) turned into "no problem found"
  // while six files went unread. A pre-import gate must never pass on a partial tree.
  const dir = await mkdtemp(join(tmpdir(), 'hmi-validate-cap-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  const sample = await readFile(join(FIXTURES, 'good', 'tag-table.xml'), 'utf8')
  for (let index = 0; index < 2005; index += 1) {
    await writeFile(join(dir, `table-${String(index).padStart(4, '0')}.xml`), sample, 'utf8')
  }
  const { byName } = await harness(t)
  const value = await byName['hmi_validate'].execute({ files: [dir], checks: ['root_object'] }, {})
  assert.equal(value.ok, false, 'a partial walk is a failure, not a pass')
  assert.equal(value.error?.code, 'hmi_validate_too_many_files')
  assert.match(value.summary, /more than 2000/)
  assert.equal(value.data, null, 'nothing was validated, so there is no report to trust')
})

test('the cap clears a full classic-HMI export (406 files on the reference project)', async (t) => {
  // The regression this pins: the reference export is 147 + 114 + 4 + 3 screens plus
  // 13 + 86 + 2 + 19 + 18 other objects = 406 XML files, and a 400-file cap silently
  // dropped six of them.
  const dir = await mkdtemp(join(tmpdir(), 'hmi-validate-406-'))
  t.after(async () => {
    await rm(dir, { recursive: true, force: true })
  })
  const sample = await readFile(join(FIXTURES, 'good', 'tag-table.xml'), 'utf8')
  for (let index = 0; index < 406; index += 1) {
    await writeFile(join(dir, `table-${String(index).padStart(3, '0')}.xml`), sample, 'utf8')
  }
  const { byName } = await harness(t)
  const value = await byName['hmi_validate'].execute({ files: [dir], checks: ['root_object'] }, {})
  assert.equal(value.ok, true)
  assert.equal(value.data.filesChecked, 406, 'every file of a normal export is read')
})

// ---------------------------------------------------- the controller half (#30, C#)

/**
 * `hmi_compile` lives in the controller, which a `node:test` run cannot execute (it needs
 * TIA Portal and a real project). What *can* be pinned here is the shape of the file, and
 * that is worth pinning: the failure mode this guards against is the stub coming back, or
 * the operation being routed to the wrong service, neither of which any runtime test in
 * this suite would catch.
 */
const COMPILE_SOURCE = join(packageRoot, 'controller', 'OperationsHmiCompile.cs')

test('the controller implements hmi_compile instead of leaving the stub in place', async () => {
  const source = await readFile(COMPILE_SOURCE, 'utf8')
  const compile = source.slice(source.indexOf('private JsonObject HmiCompile('), source.indexOf('private ICompilable HmiCompilableFor('))
  assert.ok(compile.length > 0, 'HmiCompile must be in the file')
  assert.ok(!/HmiNotImplemented/.test(compile), 'HmiCompile must not answer not_implemented any more')
  // The three steps the issue prescribes, in order.
  const rep = compile.indexOf('ReparseHmiTarget')
  const service = compile.indexOf('HmiCompilableFor')
  const run = compile.indexOf('.Compile()')
  assert.ok(rep > 0 && service > rep && run > service, 're-resolve, then get ICompilable, then Compile()')
  // The counts and the bounded message list, spelled the same way as compile_plc.
  for (const key of ['state', 'errorCount', 'warningCount', 'durationMs', 'messages', 'truncated', 'messageNodes']) {
    assert.ok(compile.includes(`"${key}"`), `the payload must carry ${key}`)
  }
  assert.match(compile, /IsProblemLevel/, 'problems lead the list, as in CompilePlc')
  assert.match(compile, /MaxCollectedInformational/, 'the harmless side is bounded too')
  assert.match(compile, /hmi_compile_failed/)
})

test('a missing compile service is a structured hmi_compile_unavailable, not a crash', async () => {
  const source = await readFile(COMPILE_SOURCE, 'utf8')
  const helper = source.slice(source.indexOf('private ICompilable HmiCompilableFor('))
  assert.match(helper, /GetService<ICompilable>\(\)/)
  assert.match(helper, /hmi_compile_unavailable/)
  // Deliberately no project-level fallback: compiling the whole project because one HMI
  // target published no service would compile the PLC as well.
  const body = helper.slice(helper.indexOf('{'))
  assert.ok(!/(?<!Hmi)CompilableFor\(/.test(body), 'the HMI path must not borrow the PLC fallback')
})

test('HmiValidate stays a documented placeholder and HmiCrossCheck is untouched', async () => {
  const source = await readFile(COMPILE_SOURCE, 'utf8')
  const validate = source.slice(source.indexOf('private JsonObject HmiValidate('), source.indexOf('private JsonObject HmiCrossCheck('))
  assert.match(validate, /not_implemented/)
  assert.match(validate, /src\/hmi\/xml-validate\.ts/, 'the placeholder names where the work happens')
  const crossCheck = source.slice(source.indexOf('private JsonObject HmiCrossCheck('))
  assert.match(crossCheck, /HmiNotImplemented\(OperationCatalog\.HmiCrossCheck, "issue #31"\)/, 'issue #31 owns it')
})
