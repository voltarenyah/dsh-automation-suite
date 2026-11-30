/**
 * L0: `hmi_inventory` + `hmi_screen_detail` (issue #28).
 *
 * Three things are pinned here, in the order the acceptance asks for them:
 *
 *   1. the **rendered text** — a model reads that, not the payload, so the faceplate note,
 *      the `connections` explanation and every family's `truncated` flag have to survive
 *      rendering (`renderHmiInventory` is the tool's own render function);
 *   2. the **truncation contract** — `max_items` cuts `items` only, `total` stays real, and
 *      the boolean is always present (this is what a generic renderer would have swallowed);
 *   3. **the no-HMI path** — a PLC-only project answers `devices: []` plus an explanation
 *      instead of failing, because a read-only inventory must accept such a project.
 *
 * `hmi_screen_detail` is covered from both ends: the controller frame's `missing` list and
 * `truncated` flag (driven through the tool body against a recording controller), and the
 * XML reader (`src/hmi/screen-detail.ts`) against fixture exports — no TIA Portal.
 */

import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'

import { createTestContext, renderedText } from './helpers/harness.mjs'

const packageRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const FIXTURES = join(packageRoot, 'test', 'fixtures', 'hmi', 'inventory')

// The built modules under test: the same ones the `/hmi` row registers.
const hmiTools = await import('../lib/hmi/tools.js')
const reader = await import('../lib/hmi/screen-detail.js')
const renderer = await import('../lib/hmi/inventory-render.js')

// ------------------------------------------------------------------ stubs

/**
 * A controller stand-in that answers `HmiInventory` with a realistic payload.
 *
 * The numbers are the reference project's measured figures (147/114/4/3, 13 tables with
 * 1960 tags, 86/2/19/18, 336 over 142), so a rendering test fails if a count is dropped
 * somewhere between the controller and the text.
 */
function inventoryFrame(overrides = {}) {
  const family = (total, items = 0, truncated = false) => ({
    total,
    items: Array.from({ length: items }, (_, index) => ({ name: `item_${index + 1}` })),
    truncated,
  })
  const device = {
    device: 'HMI_1',
    software: 'HMI_RT_1',
    typeIdentifier: 'OrderNumber:6AV2124-0GC01-0AX0/16.0.0.0',
    screens: { ...family(147, 147), folders: 12 },
    popups: family(114, 114),
    slideins: family(4, 4),
    templates: family(3, 3),
    tagTables: { ...family(13, 13), tags: 1960, items: [{ name: 'Table_1', tagCount: 641 }] },
    textLists: family(86, 86),
    graphicLists: family(2, 2),
    cycles: family(19, 19),
    scripts: family(18, 18),
    faceplateScan: {
      scope: 'screens',
      scanned: 147,
      templates: 3,
      instances: 336,
      screensWithFaceplates: 142,
      durationMs: 21_500,
      temporaryFileRemoved: true,
      temporaryDirectoryRemoved: true,
      partial: false,
      failures: [],
    },
    connections: { total: 0, enumerable: false, note: 'Integrated connections are not enumerable through the Openness API.' },
    ...overrides,
  }
  return {
    ok: true,
    operation: 'HmiInventory',
    dryRun: false,
    summary: 'HmiInventory completed in 24000 ms.',
    data: {
      include: ['screens', 'popups', 'slideins', 'templates', 'tags', 'text_lists', 'graphics', 'cycles', 'scripts', 'faceplates'],
      recursive: true,
      maxItems: 1000,
      devices: [device],
      count: 1,
      totals: {
        devices: 1,
        screens: 147,
        popups: 114,
        slideins: 4,
        templates: 3,
        tagTables: 13,
        tags: 1960,
        textLists: 86,
        graphicLists: 2,
        cycles: 19,
        scripts: 18,
        faceplateInstances: 336,
        faceplateScreens: 142,
      },
    },
    changes: [],
    diagnostics: [],
    error: null,
    durationMs: 24_000,
  }
}

function recordingController(reply) {
  const calls = []
  const dependencies = {
    request: async (operation, params) => {
      calls.push({ operation, params })
      return reply(operation, params)
    },
    status: () => ({ state: 'stopped' }),
    verbose: false,
    log: { debug() {}, info() {}, warn() {}, error() {} },
  }
  return { calls, dependencies }
}

async function hmiHarness(t, reply) {
  const context = createTestContext()
  t.after(async () => {
    await context.unload()
  })
  const recording = recordingController(reply)
  hmiTools.registerHmiTools(context.ctx, recording.dependencies)
  const byName = Object.fromEntries(context.definitions.map((definition) => [definition.name, definition]))
  return { calls: recording.calls, byName }
}

// ------------------------------------------------------------------ hmi_inventory: rendering

test('the inventory text carries the faceplate total, the counts and the connections explanation', () => {
  const text = renderer.renderHmiInventory(inventoryFrame(), false)

  assert.match(text, /HmiInventory succeeded/)
  assert.match(text, /devices: 1/)
  assert.match(text, /HMI_1 \/ HMI_RT_1 \[OrderNumber:6AV2124-0GC01-0AX0\/16\.0\.0\.0\]/)
  assert.match(text, /screens: total 147, 12 folder\(s\), 147 listed, truncated: false/)
  assert.match(text, /popups: total 114/)
  assert.match(text, /tagTables: total 13, 1960 tag\(s\) in total/)
  // The two numbers the issue names as the hard faceplate metric.
  assert.match(text, /faceplates: 336 instance\(s\) over 142 of 147 screen\(s\)/)
  // `connections` is the field that must never read as a failure.
  assert.match(text, /connections: 0 — Integrated connections are not enumerable/)
  assert.match(text, /totals: .*faceplateInstances=336/)
})

test('truncation is visible in the text as a boolean and a real total', () => {
  const frame = inventoryFrame()
  const device = frame.data.devices[0]
  device.templates = { total: 3, items: [{ name: 'Template_1' }], truncated: true }
  device.textLists = { total: 86, items: [], truncated: true }

  const text = renderer.renderHmiInventory(frame, false)
  assert.match(text, /templates: total 3, 1 listed, truncated: true/)
  assert.match(text, /textLists: total 86, 0 listed, truncated: true/)
  // A family that was not cut still prints the flag, so "false" is assertable rather than implied.
  assert.match(text, /cycles: total 19, 19 listed, truncated: false/)
})

test('a skipped faceplate scan says so instead of printing a zero it does not know', () => {
  const frame = inventoryFrame()
  const device = frame.data.devices[0]
  device.faceplateScan = { skipped: true, reason: "'faceplates' is not in include" }
  frame.data.totals.faceplateInstances = null
  frame.data.totals.faceplateScreens = null

  const text = renderer.renderHmiInventory(frame, false)
  assert.match(text, /faceplates: skipped \(faceplates is not in include\)/)
  assert.match(text, /faceplateInstances=null \(not scanned\)/)
})

test('a partial faceplate scan is flagged in the text, not hidden behind the total', () => {
  const frame = inventoryFrame()
  frame.data.devices[0].faceplateScan = {
    ...frame.data.devices[0].faceplateScan,
    scanned: 147,
    screensWithFaceplates: 139,
    instances: 330,
    partial: true,
    failures: [{ screen: '0001_Start', problem: 'export_failed' }],
  }
  const text = renderer.renderHmiInventory(frame, false)
  assert.match(text, /330 instance\(s\) over 139 of 147 screen\(s\)/)
  assert.match(text, /PARTIAL/)
})

test('a project without HMI renders its explanation instead of an error', () => {
  const frame = {
    ...inventoryFrame(),
    summary: 'HmiInventory completed in 40 ms.',
    data: {
      include: ['screens'],
      recursive: true,
      maxItems: 1000,
      devices: [],
      count: 0,
      totals: { devices: 0, screens: 0, faceplateInstances: null, faceplateScreens: null },
      explanation: 'The open project contains no classic WinCC HMI software: no device exposes an HmiTarget.',
    },
  }
  const text = renderer.renderHmiInventory(frame, false)
  assert.match(text, /devices: none/)
  assert.match(text, /no classic WinCC HMI software/)
  assert.doesNotMatch(text, /FAILED/)
})

// ------------------------------------------------------------------ hmi_inventory: the tool body

test('hmi_inventory defaults to all ten include values and forwards only what it got', async (t) => {
  const { calls, byName } = await hmiHarness(t, () => inventoryFrame())

  await byName['hmi_inventory'].execute({}, {})
  assert.equal(calls[0].operation, 'HmiInventory')
  assert.deepEqual(calls[0].params.include, [
    'screens', 'popups', 'slideins', 'templates', 'tags', 'text_lists', 'graphics', 'cycles', 'scripts', 'faceplates',
  ])
  assert.equal(calls[0].params.recursive, true)
  assert.equal(calls[0].params.max_items, 1000)

  await byName['hmi_inventory'].execute({ device_name: 'HMI_1', include: ['screens'], recursive: false, max_items: 5 }, {})
  assert.deepEqual(calls[1].params, { device_name: 'HMI_1', include: ['screens'], recursive: false, max_items: 5 })
})

test('the registered hmi_inventory render is the inventory renderer, not the generic one', async (t) => {
  const { byName } = await hmiHarness(t, () => inventoryFrame())
  const definition = byName['hmi_inventory']
  const args = { include: ['screens'] }

  const outcome = await definition.execute({ include: ['screens'] }, {})
  const text = renderedText(definition, args, outcome)

  // The generic renderer JSON-stringifies a nested object to 300 characters, which loses
  // both of these; their presence proves the dedicated renderer is wired.
  assert.match(text, /connections: 0 — Integrated connections are not enumerable/)
  assert.match(text, /truncated: false/)
})

test('hmi_inventory answers a PLC-only project with devices: [] and an explanation', async (t) => {
  const empty = {
    ok: true,
    operation: 'HmiInventory',
    dryRun: false,
    summary: 'HmiInventory completed in 12 ms.',
    data: {
      include: ['screens'],
      recursive: true,
      maxItems: 1000,
      devices: [],
      count: 0,
      totals: { devices: 0, screens: 0, faceplateInstances: null, faceplateScreens: null },
      explanation: 'The open project contains no classic WinCC HMI software: no device exposes an HmiTarget.',
    },
    changes: [],
    diagnostics: [],
    error: null,
    durationMs: 12,
  }
  const { calls, byName } = await hmiHarness(t, () => empty)

  const value = await byName['hmi_inventory'].execute({}, {})

  assert.equal(calls.length, 1, 'the controller is still asked: "no HMI" is its answer, not a client-side guess')
  assert.equal(value.ok, true, 'a project without an HMI device is not a failure')
  assert.deepEqual(value.data.devices, [])
  assert.match(value.data.explanation, /no classic WinCC HMI software/)
  const text = renderedText(byName['hmi_inventory'], {}, value)
  assert.match(text, /devices: none/)
})

// ------------------------------------------------------------------ hmi_screen_detail: missing + cap

const SCREEN_FILE = join(FIXTURES, 'screen-0001_Start.xml')

/** The controller payload of a successful `HmiScreenDetail`, files included. */
function detailFrame(screens, extra = {}) {
  return {
    ok: true,
    operation: 'HmiScreenDetail',
    dryRun: false,
    summary: 'HmiScreenDetail completed in 900 ms.',
    data: {
      device: 'HMI_1',
      software: 'HMI_RT_1',
      outputDir: join(FIXTURES),
      includeFaceplateBindings: true,
      requested: screens.map((screen) => screen.name),
      requestedCount: screens.length,
      maxScreens: 20,
      truncated: false,
      exportedCount: screens.length,
      missingCount: 0,
      screens,
      missing: [],
      ...extra,
    },
    changes: [],
    diagnostics: [],
    error: null,
    durationMs: 900,
  }
}

test('a screen name that does not exist is listed in missing, never silently skipped', async (t) => {
  const frame = detailFrame(
    [{ name: '0001_Start', kind: 'screens', file: SCREEN_FILE, verified: true, documentRoot: 'Document', rootObject: 'Hmi.Screen.Screen', bytes: 4096 }],
    { requested: ['0001_Start', '0002_Does_Not_Exist'], requestedCount: 2, missing: ['0002_Does_Not_Exist'], missingCount: 1 },
  )
  frame.diagnostics = [
    { level: 'warning', message: "hmi_screen_detail could not find 1 screen(s): 0002_Does_Not_Exist. They were not exported and are listed in 'missing'." },
  ]
  const { byName } = await hmiHarness(t, () => frame)

  const value = await byName['hmi_screen_detail'].execute(
    { screen_names: ['0001_Start', '0002_Does_Not_Exist'], output_dir: FIXTURES },
    {},
  )

  assert.equal(value.ok, true)
  assert.deepEqual(value.data.missing, ['0002_Does_Not_Exist'])
  assert.equal(value.data.missingCount, 1)
  // The exported screen still carries its parsed detail.
  const screen = value.data.screens[0]
  assert.equal(screen.detail.name, '0001_Start')
  assert.equal(screen.detail.controlTotal, 5)
  assert.equal(screen.detail.faceplateCount, 1)
  assert.ok(value.diagnostics.some((entry) => /could not find 1 screen/.test(entry.message)))
})

test('more names than max_screens truncates and says how many were dropped', async (t) => {
  const frame = detailFrame(
    [
      { name: 'A', kind: 'screens', file: SCREEN_FILE, verified: true },
      { name: 'B', kind: 'screens', file: SCREEN_FILE, verified: true },
    ],
    { requested: ['A', 'B', 'C'], requestedCount: 3, maxScreens: 2, truncated: true },
  )
  frame.diagnostics = [{ level: 'warning', message: 'asked for 3 screen(s) but exports at most 2 per call; 1 name(s) were not exported.' }]
  const { byName } = await hmiHarness(t, () => frame)

  const args = { screen_names: ['A', 'B', 'C'], output_dir: FIXTURES, max_screens: 2 }
  const value = await byName['hmi_screen_detail'].execute(args, {})

  assert.equal(value.ok, true)
  assert.equal(value.data.truncated, true)
  assert.equal(value.data.requestedCount, 3)
  assert.equal(value.data.exportedCount, 2)
  const text = renderedText(byName['hmi_screen_detail'], args, value)
  assert.match(text, /truncated/)
})

test('a screen whose file cannot be read keeps its place and gets detailError', async (t) => {
  const frame = detailFrame([
    { name: '0001_Start', kind: 'screens', file: SCREEN_FILE, verified: true },
    { name: 'Gone', kind: 'screens', file: join(FIXTURES, 'does-not-exist.xml'), verified: true },
  ])
  const detail = { ...frame.data }
  const merge = reader.mergeScreenDetails(detail)

  assert.deepEqual(merge.unreadable, ['Gone'])
  assert.equal(merge.details.length, 1)
  assert.ok(detail.screens[1].detailError.length > 0)
  assert.equal(merge.controlTotal, 5)
  assert.equal(merge.faceplateTotal, 1)
})

// ------------------------------------------------------------------ the XML reader (fixtures)

test('the reader classifies controls, faceplates and their bindings from fixture XML', () => {
  const detail = reader.readScreenDetailFile(SCREEN_FILE)

  assert.equal(detail.rootObject, 'Hmi.Screen.Screen')
  assert.equal(detail.kind, 'screens')
  assert.equal(detail.name, '0001_Start')
  assert.equal(detail.screenNumber, 1, 'the screen number comes from the document, not the object model')
  assert.deepEqual(detail.controls, {
    'Hmi.Screen.Button': 2,
    'Hmi.Screen.FaceplateInstance': 1,
    'Hmi.Screen.Mystery': 1,
    'Hmi.Screen.TextField': 1,
  })
  assert.equal(detail.controlTotal, 5)
  assert.equal(detail.faceplateCount, 1)

  assert.equal(detail.faceplates.length, 1)
  assert.equal(detail.faceplates[0].objectName, 'VQM_Appel_1')
  assert.equal(detail.faceplates[0].typeName, '999_Bibliotheque@$@Fonctions Procede@$@VQM@$@VQM_Appel V 2.5.0')
  assert.deepEqual(detail.faceplates[0].bindings, [
    { property: 'Actuator_Definition', tag: 'BPI_Int_Left_VQM_DB_Cav_A_HMI' },
    { property: 'H_M_S', tag: 'HMI_Cav_A_DPO_hms' },
  ])

  // 5 open-link tags in the document, 4 distinct: duplicate references collapse.
  assert.deepEqual(detail.referencedTags, [
    'Cav_A.Name_DF',
    'Cav_A.Mode',
    'BPI_Int_Left_VQM_DB_Cav_A_HMI',
    'HMI_Cav_A_DPO_hms',
  ])
  assert.equal(detail.referencedTagTotal, 4)
  assert.equal(detail.referencedTagsTruncated, false)
})

test('an element the reader cannot classify becomes a warning, not silence', () => {
  const detail = reader.readScreenDetailFile(SCREEN_FILE)
  assert.equal(detail.warnings.length, 1)
  assert.match(detail.warnings[0], /Hmi\.Dynamic\.UnknownWidget/)
})

test('a control-free pop-up reports nothing invented', () => {
  const detail = reader.readScreenDetailFile(join(FIXTURES, 'screen-9000_Empty.xml'))
  assert.equal(detail.kind, 'popups')
  assert.equal(detail.name, '9000_Empty')
  assert.equal(detail.screenNumber, undefined, 'ExportOptions.None has no <Number>, so none may be reported')
  assert.deepEqual(detail.controls, {})
  assert.deepEqual(detail.faceplates, [])
  assert.deepEqual(detail.warnings, [])
})

test('the binding parser can be switched off without losing the instances', () => {
  const detail = reader.readScreenDetailFile(SCREEN_FILE, { includeFaceplateBindings: false })
  assert.equal(detail.faceplateCount, 1)
  assert.deepEqual(detail.faceplates[0].bindings, [])
  assert.equal(detail.faceplates[0].typeName.length > 0, true)
})

test('referenced tags are bounded by maxItems and the cut is reported', () => {
  const detail = reader.readScreenDetailFile(SCREEN_FILE, { maxItems: 2 })
  assert.equal(detail.referencedTags.length, 2)
  assert.equal(detail.referencedTagTotal, 4)
  assert.equal(detail.referencedTagsTruncated, true)
  assert.ok(detail.warnings.some((warning) => /cut at maxItems=2/.test(warning)))
})

test('a document without an exported object is reported, not crashed on', () => {
  const detail = reader.readScreenDetail('<Document><Engineering version="V17" /><DocumentInfo /></Document>')
  assert.equal(detail.rootObject, '')
  assert.equal(detail.kind, 'unknown')
  assert.ok(detail.warnings.some((warning) => /no exported object/.test(warning)))
})

test('entity references and CDATA in a caption do not break the parser', () => {
  const xml = readFileSync(SCREEN_FILE, 'utf8').replace(
    '<Name>Champ de texte_2</Name>',
    '<Name>Champ &amp; texte &lt;2&gt;</Name>',
  )
  const detail = reader.readScreenDetail(xml)
  assert.equal(detail.controlTotal, 5)
  assert.equal(detail.controls['Hmi.Screen.TextField'], 1)
})

