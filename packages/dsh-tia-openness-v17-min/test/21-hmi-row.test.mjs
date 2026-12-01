/**
 * The `./hmi` row against the real cordis service graph.
 *
 * `09-two-rows.test.mjs` proved that a sibling Loader row can read the host row's
 * `tiaOpennessRuntime` service. This file proves the same for the third row, and pins the
 * two facts that make HMI a *per-preset* capability:
 *
 *   1. the row registers exactly the HMI tools — never a PLC tool, and never into the host
 *      (global) plane;
 *   2. the row's `inject` is satisfied by the host row and the seam disappears with it, so
 *      an agent preset that does not declare this row sees no HMI tool at all.
 *
 * The bare context has no `skills` service, which the host row treats as optional; that also
 * keeps this file independent of `07-skills-registry`.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { Context } from '@deepseek-ai/cordis'

import { loadPlugin, loadRuntimeModule } from './helpers/harness.mjs'

/** A path that cannot exist, so the host row never spawns a controller. */
const MISSING_CONTROLLER = 'C:\\does\\not\\exist\\controller.exe'

/** The HMI tools this slice ships, in registration order. */
const HMI_TOOLS = [
  'hmi_inventory',
  'hmi_screen_detail',
  'hmi_export',
  'hmi_compile',
  'hmi_validate',
  'hmi_cross_check',
  'hmi_import',
  'hmi_edit_property',
]

const HMI_ENTRY = '../lib/hmi-entry.js'

async function loadHmiEntry() {
  // A cache-busting query keeps repeated loads independent inside one test file.
  return await import(`${HMI_ENTRY}?t=${Date.now()}${Math.random()}`)
}

/** A bare context plus a tool registry that records the names it receives. */
function recordingContext() {
  const ctx = new Context()
  /** @type {string[]} */
  const names = []
  ctx.provide('tools', {
    register(definition) {
      names.push(definition.name)
      return () => {}
    },
  })
  return { ctx, names }
}

test('the /hmi row reads the host row’s runtime seam and registers only HMI tools', async (t) => {
  const host = await loadPlugin()
  const entry = await loadHmiEntry()
  const { TIA_RUNTIME_SERVICE } = await loadRuntimeModule()
  const { ctx, names } = recordingContext()

  const hostFiber = ctx.plugin({
    name: 'tia-openness-v17',
    inject: [],
    apply: (scoped) => host.apply(scoped, { controllerPath: MISSING_CONTROLLER }),
  })
  await hostFiber
  t.after(async () => {
    await hostFiber.dispose()
  })

  assert.notEqual(ctx.get(TIA_RUNTIME_SERVICE), undefined, 'the sibling context sees the service the host row provided')

  const hmiFiber = ctx.plugin({
    name: 'tia-openness-v17-hmi',
    inject: ['tools', TIA_RUNTIME_SERVICE],
    apply: (scoped) => entry.apply(scoped, {}),
  })
  await hmiFiber
  t.after(async () => {
    await hmiFiber.dispose()
  })

  assert.deepEqual(names, HMI_TOOLS, 'the HMI row registers exactly the HMI tools, in registration order')
  assert.equal(entry.name, 'tia-openness-v17-hmi', 'the Loader id is distinct from the host and /tools rows')
  assert.deepEqual(entry.inject, ['tools', TIA_RUNTIME_SERVICE], 'the row waits for the tool registry and the seam')
})

test('the host row alone registers no HMI tool, and unloading removes the seam', async () => {
  const host = await loadPlugin()
  const { TIA_RUNTIME_SERVICE } = await loadRuntimeModule()
  const { ctx, names } = recordingContext()

  const hostFiber = ctx.plugin({
    name: 'tia-openness-v17',
    inject: [],
    apply: (scoped) => host.apply(scoped, { controllerPath: MISSING_CONTROLLER }),
  })
  await hostFiber

  assert.deepEqual(names, [], 'the host row must not put an HMI tool in the host (global) plane')
  assert.notEqual(ctx.get(TIA_RUNTIME_SERVICE), undefined)

  await hostFiber.dispose()
  assert.equal(ctx.get(TIA_RUNTIME_SERVICE), undefined, 'the seam belongs to the host row’s fiber')
})

test('the HMI row fails loudly when it is composed without the host row', async () => {
  const entry = await loadHmiEntry()
  const { ctx } = recordingContext()
  const { TIA_RUNTIME_SERVICE } = await loadRuntimeModule()

  assert.throws(
    () => entry.apply(ctx, {}),
    new RegExp(TIA_RUNTIME_SERVICE),
    'applying the row by hand without the host row names the missing service',
  )
})


