/**
 * The L2-a acceptance: an attribute edit that survives a real export → edit → import → re-export.
 *
 * This is the test the whole L2-a slice exists for. The round trip proved `hmi_import` hands XML to
 * TIA without changing anything; this proves the **edit** is what changes, exactly what it claims,
 * and nothing else:
 *
 *   1. `hmi_export`                     one screen out of the open project
 *   2. `hmi_edit_property` (dry run)    decide the edits, refuse anything unprovable
 *   3. `hmi_edit_property` (write)      rewrite the copy
 *   4. `hmi_import`                     bring it back under a new name and number
 *   5. `hmi_export`                     take the imported screen out again
 *   6. `compareReadBack`                judge: the ONLY differences must be the edits requested
 *   7. `hmi_compile`                    TIA still accepts the screen
 *
 * Step 6 is stricter than the round trip's criterion on purpose. There the answer was "nothing may
 * differ"; here it is "these N properties may differ, and those are exactly the ones they asked
 * for". A derived property rewritten by the operator counts as expected, and is reported separately
 * so it cannot hide inside the allowance.
 *
 * The project must be a COPY: the import modifies it, and the run closes without saving.
 *
 *   node scripts/acceptance/l2a-e2e.mjs --project <copy.ap17> --workspace <dir> --screen 0001_Start \
 *     --edit "Hmi.Screen.Button#Bouton_1:Top=120" --edit "..." [--out <scratch>]
 *
 * Each `--edit` is `selector:property=value`. Exit code 0 only when every step succeeded and the
 * comparison found no unexpected difference.
 */

import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { fileURLToPath } from 'node:url'

import { Context } from '@deepseek-ai/cordis'

import { compareReadBack, readHmiShape } from '../../lib/hmi/read-back.js'
import { locateObjects } from '../../lib/hmi/edit.js'

const here = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(here, '..', '..')
const REPO = resolve(PKG, '..', '..')

function parseArgs(argv) {
  const args = { edits: [] }
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const next = argv[index + 1]
    const value = next === undefined || next.startsWith('--') ? true : next
    if (value !== true) index += 1
    if (token === '--edit') args.edits.push(value)
    else args[token.slice(2)] = value
  }
  return args
}

/** `selector:property=value` → an edit request. The value may contain `:`, `=`, anything. */
function parseEdit(spec) {
  const equals = spec.indexOf('=')
  const colon = spec.lastIndexOf(':', equals)
  if (equals === -1 || colon === -1) throw new Error(`--edit must be selector:property=value, got: ${spec}`)
  return { object: spec.slice(0, colon), property: spec.slice(colon + 1, equals), value: spec.slice(equals + 1) }
}

const args = parseArgs(process.argv.slice(2))
const projectPath = typeof args.project === 'string' ? args.project : undefined
const screenName = typeof args.screen === 'string' ? args.screen : '0001_Start'
if (projectPath === undefined) throw new Error('--project <copy.ap17> is required')
if (args.edits.length === 0) throw new Error('at least one --edit selector:property=value is required')
const edits = args.edits.map(parseEdit)

const outDir = typeof args.out === 'string' ? resolve(args.out) : join(REPO, 'temp', 'l2a-e2e')
const beforeDir = join(outDir, 'before')
const afterDir = join(outDir, 'after')
const stagedDir = join(outDir, 'staged')
for (const dir of [beforeDir, afterDir, stagedDir]) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}
const editedFile = join(outDir, `${screenName}.edited.xml`)

const fresh = (relative) => `${pathToFileURL(join(PKG, relative)).href}?v=${Date.now()}`

const host = await import(fresh('lib/index.js'))
const hmiEntry = await import(fresh('lib/hmi-entry.js'))
const { TIA_RUNTIME_SERVICE } = await import(fresh('lib/runtime-service.js'))

const ctx = new Context()
const definitions = new Map()
ctx.provide('tools', {
  register(definition) {
    definitions.set(definition.name, definition)
    return () => {}
  },
})
const hostFiber = ctx.plugin({ name: 'tia-openness-v17', inject: [], apply: (scoped) => host.apply(scoped, {}) })
await hostFiber
const hmiFiber = ctx.plugin({
  name: 'tia-openness-v17-hmi',
  inject: ['tools', TIA_RUNTIME_SERVICE],
  apply: (scoped) => hmiEntry.apply(scoped, {}),
})
await hmiFiber

const cwd = typeof args.workspace === 'string' ? resolve(args.workspace) : undefined
const exec = { signal: AbortSignal.timeout(2_400_000), agent: { session: { header: { cwd } } } }
const call = async (name, toolArgs) => {
  const definition = definitions.get(name)
  if (definition === undefined) throw new Error(`${name} is not registered`)
  const started = Date.now()
  return { value: await definition.execute(toolArgs, exec), elapsed: Date.now() - started }
}
const request = (operation, params) => ctx.get(TIA_RUNTIME_SERVICE).request(operation, params, {})

const steps = []
const record = (name, ok, detail) => {
  steps.push({ name, ok, detail })
  console.log(`${ok ? 'OK  ' : 'FAIL'}  ${name}: ${detail}`)
}

const open = await request('OpenProject', { project_path: projectPath, with_window: false, dry_run: false })
record('open_project', open.ok === true, open.ok === true ? projectPath : `${open.error?.code}: ${open.error?.message}`)

let accepted = false
try {
  if (open.ok !== true) throw new Error('the project could not be opened')

  // ---- 1. export ------------------------------------------------------------
  const exported = await call('hmi_export', {
    screen_names: [screenName],
    categories: ['screens'],
    output_dir: beforeDir,
    dry_run: false,
  })
  const beforeFile = join(beforeDir, 'screens', `${screenName}.xml`)
  const beforeSize = (() => {
    try {
      return readFileSync(beforeFile).length
    } catch {
      return 0
    }
  })()
  record('hmi_export (source)', exported.value.ok === true && beforeSize > 0, `${exported.elapsed} ms, ${beforeSize} B`)
  if (beforeSize === 0) throw new Error('nothing was exported')

  // The selectors are checked against the real screen before a single edit is attempted: a mistyped
  // name must fail here, not silently match nothing inside the operator.
  const known = new Set(locateObjects(readFileSync(beforeFile, 'utf8')).map((object) => object.key))
  for (const edit of edits) {
    const resolved =
      known.has(edit.object) ||
      [...known].some((key) => key.endsWith(`/${edit.object}`)) ||
      [...known].some((key) => {
        const last = key.slice(key.lastIndexOf('/') + 1)
        const hash = last.indexOf('#')
        return last === edit.object || (hash !== -1 && last.slice(hash + 1) === edit.object)
      })
    record(`selector ${edit.object}`, resolved, resolved ? 'resolves in the exported screen' : 'not found')
    if (!resolved) throw new Error(`selector does not resolve: ${edit.object}`)
  }

  // ---- 2. dry run -----------------------------------------------------------
  const planned = await call('hmi_edit_property', { file: beforeFile, edits, dry_run: true })
  record(
    'hmi_edit_property (dry run)',
    planned.value.ok === true && (planned.value.data?.appliedCount ?? 0) >= edits.length,
    planned.value.ok === true
      ? `${planned.value.data?.appliedCount} change(s): ${planned.value.summary}`
      : JSON.stringify(planned.value.error),
  )
  if (planned.value.ok !== true) throw new Error('the dry run refused an edit')

  // ---- 3. write -------------------------------------------------------------
  const wrote = await call('hmi_edit_property', {
    file: beforeFile,
    output_path: editedFile,
    edits,
    dry_run: false,
  })
  record(
    'hmi_edit_property (write)',
    wrote.value.ok === true && wrote.value.data?.outputPath === editedFile,
    wrote.value.ok === true ? `${editedFile}` : JSON.stringify(wrote.value.error),
  )
  if (wrote.value.ok !== true) throw new Error('the write failed')

  // ---- 4. import ------------------------------------------------------------
  const imported = await call('hmi_import', {
    import_paths: [editedFile],
    name_suffix: '_L2A',
    screen_number: 'next_free',
    staging_dir: stagedDir,
    dry_run: false,
  })
  const created = imported.value.data?.imported?.[0]?.created?.[0]
  const number = imported.value.data?.imported?.[0]?.screenNumber
  record(
    'hmi_import (edited copy)',
    imported.value.ok === true && created !== undefined,
    imported.value.ok === true ? `${imported.elapsed} ms, created '${created}' #${number}` : JSON.stringify(imported.value.error),
  )
  if (imported.value.ok !== true || created === undefined) throw new Error('the import failed')

  // ---- 5. re-export ---------------------------------------------------------
  const reexported = await call('hmi_export', {
    screen_names: [created],
    categories: ['screens'],
    output_dir: afterDir,
    dry_run: false,
  })
  const afterFile = join(afterDir, 'screens', `${created}.xml`)
  const afterSize = (() => {
    try {
      return readFileSync(afterFile).length
    } catch {
      return 0
    }
  })()
  record('hmi_export (copy)', reexported.value.ok === true && afterSize > 0, `${reexported.elapsed} ms, ${afterSize} B`)

  // ---- 6. judge -------------------------------------------------------------
  //
  // The comparison is *original export* vs *re-exported import*, NOT edited-file vs re-export.
  // Comparing the edited file would put the requested change on both sides, so a perfectly honoured
  // edit would read as "nothing changed" — which is exactly what the first run reported. Comparing
  // against the original makes every requested edit an expected difference, and anything else a
  // failure.
  if (afterSize > 0) {
    let afterXml = readFileSync(afterFile, 'utf8')
    const originalXml = readFileSync(beforeFile, 'utf8')
    // The two differences the test itself asks for: the declared name and the screen number.
    afterXml = afterXml.replace(`<Name>${created}</Name>`, `<Name>${screenName}</Name>`)
    const hadNumber = /<AttributeList>[\s\S]*?<Number>\d+<\/Number>/.test(
      originalXml.slice(originalXml.indexOf('<Hmi.Screen.Screen'), originalXml.indexOf('</AttributeList>') + 16),
    )
    if (!hadNumber) afterXml = afterXml.replace(/<Number>\d+<\/Number>\s*/, '')

    const report = compareReadBack(readHmiShape(beforeFile, originalXml), readHmiShape(afterFile, afterXml), {
      maxChanges: 200,
    })

    // What the caller asked for, normalised to `object.key + property`. A derived property the
    // operator rewrote on its own is expected too, and is marked separately so it cannot hide.
    const derived = new Set(
      (wrote.value.data?.applied ?? [])
        .filter((entry) => entry.derived === true)
        .map((entry) => `${entry.object}::${entry.property}`),
    )
    const expected = new Set(
      (wrote.value.data?.applied ?? []).map((entry) => `${entry.object}::${entry.property}`),
    )
    const unexpected = report.changes.filter(
      (change) => change.kind !== 'renumbered' && !expected.has(`${change.object}::${change.property}`),
    )
    const missing = [...expected].filter(
      (key) => !report.changes.some((change) => `${change.object}::${change.property}` === key),
    )

    accepted = unexpected.length === 0 && missing.length === 0
    record(
      'compareReadBack',
      accepted,
      `${report.verdict}; ${report.changes.length} difference(s), ${expected.size} expected ` +
        `(${derived.size} of them derived), ${unexpected.length} unexpected, ${missing.length} not applied, ` +
        `${report.renumbered} renumbered`,
    )
    for (const change of report.changes) {
      const key = `${change.object}::${change.property}`
      const mark = derived.has(key)
        ? 'expected/derived'
        : expected.has(key)
          ? 'expected'
          : change.kind === 'renumbered'
            ? 'renumbered'
            : 'UNEXPECTED'
      console.log(
        `        [${mark}] ${change.property}: ${JSON.stringify(change.expected)} -> ${JSON.stringify(change.actual)}`,
      )
    }
    for (const key of missing) console.log(`        [MISSING] ${key} did not change`)

    // The edits must be visible in the imported file *with the values asked for*, not merely
    // "changed": TIA could have normalised a value it disagrees with.
    for (const entry of wrote.value.data?.applied ?? []) {
      const actual = report.changes.find(
        (change) => change.object === entry.object && change.property === entry.property,
      )
      const landed = actual !== undefined && actual.actual === entry.value
      record(
        `landed ${entry.object.slice(entry.object.lastIndexOf('#') + 1)}.${entry.property}`,
        landed,
        `asked ${JSON.stringify(entry.value)}, read ${actual === undefined ? '(unchanged)' : JSON.stringify(actual.actual)}`,
      )
      if (!landed) accepted = false
    }

    // The copy must keep the nine faceplate instances the source screen has.
    const count = (xml) => (xml.match(/<Hmi\.Screen\.FaceplateInstance /g) ?? []).length
    const conserved = count(originalXml) === count(afterXml)
    record('faceplate instances conserved', conserved, `${count(originalXml)} before, ${count(afterXml)} after`)
    if (!conserved) accepted = false

    writeFileSync(join(outDir, 'report.json'), JSON.stringify({ edits, report, steps }, null, 2), 'utf8')
  }

  // ---- 7. compile -----------------------------------------------------------
  const compiled = await call('hmi_compile', {})
  const errors = compiled.value.data?.errorCount
  record(
    'hmi_compile',
    compiled.value.ok === true && errors === 0,
    compiled.value.ok === true ? `${errors} error(s), ${compiled.value.data?.warningCount} warning(s)` : JSON.stringify(compiled.value.error),
  )
  if (errors !== 0) accepted = false
} finally {
  const closed = await request('CloseProject', { save: false, close_portal: true, dry_run: false })
  record('close_project (no save)', closed.ok === true, closed.ok === true ? 'the copy is unchanged on disk' : JSON.stringify(closed.error))
  await hmiFiber.dispose()
  await hostFiber.dispose()
}

const failed = steps.filter((step) => step.ok !== true)
console.log(
  `\n${accepted && failed.length === 0 ? 'ACCEPTED' : 'REJECTED'}: ${steps.length - failed.length}/${steps.length} step(s) ok, ` +
    `the edit ${accepted ? 'survived the round trip exactly as requested' : 'did not match the request'}.`,
)
process.exit(accepted && failed.length === 0 ? 0 : 1)

