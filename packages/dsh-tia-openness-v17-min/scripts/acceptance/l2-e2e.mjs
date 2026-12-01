/**
 * The L2 acceptance end to end, through the SHIPPING tool path.
 *
 * One TIA session, four steps, no hand-written XML:
 *
 *   1. `hmi_export`   — export one screen into a scratch tree (what an L2 edit starts from)
 *   2. `hmi_import`   — import that exact file back under a new name and a new screen number
 *   3. `hmi_export`   — export the imported screen into a second tree
 *   4. `compareReadBack` — judge the two exports with the shipping comparator
 *
 * Step 2 is the whole point: it proves `hmi_import` — not a probe, not a script — is what hands the
 * XML to TIA, and that the two identity changes it decides (declared name, screen number) are the
 * ones a copied screen needs.
 *
 * The project must be a COPY: the import modifies it, and the harness closes without saving, so the
 * copy is back to its original state after the run.
 *
 *   node scripts/acceptance/l2-e2e.mjs --project <copy.ap17> --workspace <dir> \
 *     --screen 0001_Start --out <scratch dir>
 *
 * Exit code 0 only when every step succeeded AND the comparator accepts (verdict identical or
 * semantically-identical, totalChanges 0).
 */

import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { dirname } from 'node:path'

import { Context } from '@deepseek-ai/cordis'

import { compareReadBack, readHmiShape } from '../../lib/hmi/read-back.js'

const here = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(here, '..', '..')
const REPO = resolve(PKG, '..', '..')

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) args[token.slice(2)] = true
    else {
      args[token.slice(2)] = next
      index += 1
    }
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
const projectPath = typeof args.project === 'string' ? args.project : undefined
const screenName = typeof args.screen === 'string' ? args.screen : '0001_Start'
const outDir = typeof args.out === 'string' ? resolve(args.out) : join(REPO, 'temp', 'l2-e2e')
if (projectPath === undefined) throw new Error('--project <copy.ap17> is required')

const beforeDir = join(outDir, 'before')
const afterDir = join(outDir, 'after')
const stagedDir = join(outDir, 'staged')
for (const dir of [beforeDir, afterDir, stagedDir]) {
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
}

function recordingContext() {
  const ctx = new Context()
  const definitions = new Map()
  ctx.provide('tools', {
    register(definition) {
      definitions.set(definition.name, definition)
      return () => {}
    },
  })
  return { ctx, definitions }
}

const fresh = (relative) => `${pathToFileURL(join(PKG, relative)).href}?v=${Date.now()}`

const host = await import(fresh('lib/index.js'))
const hmiEntry = await import(fresh('lib/hmi-entry.js'))
const { TIA_RUNTIME_SERVICE } = await import(fresh('lib/runtime-service.js'))

const { ctx, definitions } = recordingContext()
const hostFiber = ctx.plugin({ name: 'tia-openness-v17', inject: [], apply: (scoped) => host.apply(scoped, {}) })
await hostFiber
const hmiFiber = ctx.plugin({
  name: 'tia-openness-v17-hmi',
  inject: ['tools', TIA_RUNTIME_SERVICE],
  apply: (scoped) => hmiEntry.apply(scoped, {}),
})
await hmiFiber

const cwd = typeof args.workspace === 'string' ? resolve(args.workspace) : undefined
const exec = { signal: AbortSignal.timeout(1_800_000), agent: { session: { header: { cwd } } } }

const call = async (name, toolArgs) => {
  const definition = definitions.get(name)
  if (definition === undefined) throw new Error(`${name} is not registered`)
  const started = Date.now()
  const value = await definition.execute(toolArgs, exec)
  return { value, elapsed: Date.now() - started }
}

const request = (operation, params, options = {}) => ctx.get(TIA_RUNTIME_SERVICE).request(operation, params, options)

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

  // ---- 1. export the screen -------------------------------------------------
  const exported = await call('hmi_export', {
    screen_names: [screenName],
    categories: ['screens'],
    output_dir: beforeDir,
    dry_run: false,
  })
  const beforeFile = join(beforeDir, 'screens', `${screenName}.xml`)
  let beforeSize = 0
  try {
    beforeSize = readFileSync(beforeFile).length
  } catch {
    /* reported below */
  }
  record('hmi_export (source)', exported.value.ok === true && beforeSize > 0, `${exported.elapsed} ms, ${beforeSize} B`)

  // ---- 2. import it back as a copy ------------------------------------------
  const imported = await call('hmi_import', {
    import_paths: [beforeFile],
    name_suffix: '_L2E2E',
    screen_number: 'next_free',
    staging_dir: stagedDir,
    dry_run: false,
  })
  const created = imported.value.data?.imported?.[0]?.created?.[0]
  const number = imported.value.data?.imported?.[0]?.screenNumber
  record(
    'hmi_import (copy)',
    imported.value.ok === true && created !== undefined,
    imported.value.ok === true ? `${imported.elapsed} ms, created '${created}' #${number}` : JSON.stringify(imported.value.error),
  )

  // ---- 3. export the copy ---------------------------------------------------
  const reexported = await call('hmi_export', {
    screen_names: [created],
    categories: ['screens'],
    output_dir: afterDir,
    dry_run: false,
  })
  const afterFile = join(afterDir, 'screens', `${created}.xml`)
  let afterSize = 0
  try {
    afterSize = readFileSync(afterFile).length
  } catch {
    /* reported below */
  }
  record('hmi_export (copy)', reexported.value.ok === true && afterSize > 0, `${reexported.elapsed} ms, ${afterSize} B`)

  // ---- 4. judge -------------------------------------------------------------
  if (beforeSize > 0 && afterSize > 0) {
    const beforeXml = readFileSync(beforeFile, 'utf8')
    let afterXml = readFileSync(afterFile, 'utf8')
    // Two differences are the test's own doing, not the import's: the declared name it was asked
    // to change, and the screen number the `none` export never serialises. Neutralise exactly
    // those two and nothing else.
    afterXml = afterXml.replace(`<Name>${created}</Name>`, `<Name>${screenName}</Name>`)
    const hadNumber = /<AttributeList>[\s\S]*?<Number>\d+<\/Number>/.test(
      beforeXml.slice(beforeXml.indexOf('<Hmi.Screen.Screen'), beforeXml.indexOf('</AttributeList>') + 16),
    )
    if (!hadNumber) afterXml = afterXml.replace(/<Number>\d+<\/Number>\s*/, '')

    const report = compareReadBack(readHmiShape(beforeFile, beforeXml), readHmiShape(afterFile, afterXml), {
      maxChanges: 40,
    })
    accepted =
      (report.verdict === 'identical' || report.verdict === 'semantically-identical') && report.totalChanges === 0
    record(
      'compareReadBack',
      accepted,
      `${report.verdict}, ${report.totalChanges} change(s) over ${report.compared} compared, ` +
        `${report.renumbered} renumbered, ${report.explainedByDefault} explained by defaults`,
    )
    for (const change of report.changes.filter((entry) => entry.kind !== 'renumbered').slice(0, 10)) {
      console.log(`        ${change.kind} ${change.object}.${change.element}.${change.property}: ${JSON.stringify(change.expected)} -> ${JSON.stringify(change.actual)}`)
    }
  }
} finally {
  const closed = await request('CloseProject', { save: false, close_portal: true, dry_run: false }, {})
  record('close_project (no save)', closed.ok === true, closed.ok === true ? 'the copy is unchanged on disk' : JSON.stringify(closed.error))
  await hmiFiber.dispose()
  await hostFiber.dispose()
}

const failed = steps.filter((step) => step.ok !== true)
console.log(`\n${accepted && failed.length === 0 ? 'ACCEPTED' : 'REJECTED'}: ${steps.length - failed.length}/${steps.length} step(s) ok, comparator ${accepted ? 'accepted' : 'rejected'}.`)
process.exit(accepted && failed.length === 0 ? 0 : 1)

