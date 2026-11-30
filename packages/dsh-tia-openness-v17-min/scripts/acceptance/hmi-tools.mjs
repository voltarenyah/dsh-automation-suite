/**
 * Drives the REAL HMI tool definitions against a REAL TIA Portal project.
 *
 * The controller-level driver (`--ops HmiInventory`) proves the C# half; this one mounts the
 * host row and the `/hmi` row exactly as the loader does and executes the tools the model
 * would call, so the evidence covers the layer that ships: tool argument parsing, the
 * `output_dir`/workspace resolution, `mergeScreenDetails` for `hmi_screen_detail`, the two
 * purely local tools, and every render callback.
 *
 * Needs a TIA Portal V17 installation with the Openness whitelist entry for the controller,
 * and a project nobody else has open (TIA is single-tenant). It closes the project without
 * saving, so the project file is not modified.
 *
 * Usage (from the package directory, so `@deepseek-ai/*` resolves from its node_modules):
 *
 *   node scripts/acceptance/hmi-tools.mjs \
 *     --project "<...>.ap17" --workspace "<workspace dir>" \
 *     --tool hmi_inventory
 *
 *   node scripts/acceptance/hmi-tools.mjs --project ... --tool hmi_screen_detail \
 *     --args '{"screen_names":["0001_Start","ZZ_No_Such_Screen"],"output_dir":"temp/_hmi_tmp"}'
 *
 * `--workspace` is what the tool sees as the session cwd, so relative `output_dir` values
 * resolve against it. Omitting it means "no session cwd", which the tools must also survive.
 */

import { dirname, isAbsolute, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

import { Context } from '@deepseek-ai/cordis'

const here = dirname(fileURLToPath(import.meta.url))
const PKG = resolve(here, '..', '..')
const REPO = resolve(PKG, '..', '..')

function parseArgs(argv) {
  const args = {}
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (!token.startsWith('--')) continue
    const key = token.slice(2)
    const next = argv[index + 1]
    if (next === undefined || next.startsWith('--')) {
      args[key] = true
      continue
    }
    args[key] = next
    index += 1
  }
  return args
}

const args = parseArgs(process.argv.slice(2))
if (typeof args.project !== 'string') {
  throw new Error('--project <path.ap17> is required')
}
const toolName = typeof args.tool === 'string' ? args.tool : 'hmi_inventory'
const toolArgs = typeof args.args === 'string' ? JSON.parse(args.args) : {}

/**
 * Records the definitions each row registers, and answers the small slice of the `tools`
 * service contract the rows actually use. Nothing else is stubbed: the runtime service, the
 * child process and the controller are the real ones.
 */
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

/** `?v=` defeats the module cache across runs in one process; harmless otherwise. */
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

console.log(`registered: ${[...definitions.keys()].join(', ')}`)

const cwd = typeof args.workspace !== 'string'
  ? undefined
  : isAbsolute(args.workspace) ? args.workspace : join(REPO, args.workspace)

/** The narrow ToolRunContext the tools read: the session cwd and an abort signal. */
const exec = {
  signal: AbortSignal.timeout(900_000),
  agent: { session: { header: { cwd } } },
}

const request = (operation, params, options = {}) => ctx.get(TIA_RUNTIME_SERVICE).request(operation, params, options)

const open = await request('OpenProject', { project_path: args.project, with_window: false, dry_run: false })
console.log(`OpenProject ok=${open.ok}${open.ok ? '' : ` ${open.error?.code}: ${open.error?.message}`}`)

try {
  const definition = definitions.get(toolName)
  if (definition === undefined) {
    throw new Error(`${toolName} is not registered; have ${[...definitions.keys()].join(', ')}`)
  }
  const started = Date.now()
  const value = await definition.execute(toolArgs, exec)
  const elapsed = Date.now() - started
  const text = definition.output.render(toolArgs, value).map((part) => part.text ?? '').join('\n')
  console.log(`\n=== ${toolName} (${elapsed} ms) ok=${String(value.ok)} ===`)
  console.log(text)
  console.log(`\n--- data keys: ${Object.keys(value.data ?? {}).join(', ')}`)
} finally {
  // Closing order matters: the project first, then the fibers (which own the child process).
  const closed = await request('CloseProject', { save: false, close_portal: true, dry_run: false }, {})
  console.log(`\nCloseProject ok=${closed.ok}`)
  await hmiFiber.dispose()
  await hostFiber.dispose()
}
