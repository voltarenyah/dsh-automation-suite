/**
 * Static HMI ↔ PLC cross-check (`hmi_cross_check`, issue #31, decision D44).
 *
 * The issue's acceptance list is what this file pins, one test per line:
 *
 *   * both directions match — HMI tag → PLC tag, and screen control → HMI tag;
 *   * `DB名.变量名` in `<ControllerTag><Name>` splits at the **first** dot;
 *   * the integrated connection (`HMI_Liaison_1`) is aggregated from the tag XML while
 *     `enumerable: false` stays a fact;
 *   * `max_items` truncates the listed items while `total` stays the real count;
 *   * with no `source/` tree the call fails `plc_tags_unavailable` **and** hands back an
 *     executable next step instead of an empty result;
 *   * a fixture proves both "bound to a PLC tag that does not exist" and "screen references
 *     an HMI tag that does not exist" are reported — the real project may contain neither.
 *
 * The fixtures under `test/fixtures/hmi/cross-check/` are shaped like real TIA Portal V17
 * exports (measured 2026-11-30, `docs/research/openness-hmi-v17.md` §3.2): HMI tag tables
 * `Hmi.Tag.TagTable`/`Hmi.Tag.Tag` with `<Connection>` and `<ControllerTag>` inside the tag's
 * own `<LinkList>`, screens rooted at `Hmi.Screen.Screen` / `ScreenPopup` with
 * `<Tag TargetID="@OpenLink"><Name>…</Name></Tag>` control links, and PLC tables rooted at
 * `SW.Tags.PlcTagTable` with `SW.Tags.PlcTag` entries.
 *
 * Nothing here needs TIA Portal, a controller, or a project: the module reads files.
 */

import assert from 'node:assert/strict'
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { createTestContext, findTool } from './helpers/harness.mjs'

// The built module under test: exactly what the tool body imports.
const crossCheckModule = await import('../lib/hmi/cross-check.js')
const { crossCheck, parseHmiTagTable, parsePlcTagTable, parseScreen, runHmiCrossCheck, splitPlcPath } =
  crossCheckModule

const FIXTURE_ROOT = new URL('./fixtures/hmi/cross-check/', import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')
const HMI_EXPORT = join(FIXTURE_ROOT, 'hmi-export')
const FIXTURE_SOURCE = join(FIXTURE_ROOT, 'source')

/** The workspace the fixtures model: it holds both `hmi-export/` and `source/`. */
const FIXTURE_WORKSPACE = FIXTURE_ROOT

// ------------------------------------------------------------------ the XML readers

test('the HMI tag table reader takes names, ControllerTag, Connection and DataType from the right parents', async () => {
  const file = join(HMI_EXPORT, 'tag_tables', 'Table de variables standard.xml')
  const table = parseHmiTagTable(await readFile(file, 'utf8'), file)

  assert.equal(table.name, 'Table de variables standard', 'the table name comes from Hmi.Tag.TagTable/AttributeList/Name')
  assert.equal(table.tags.length, 8, 'every Hmi.Tag.Tag with a name is one tag')

  const byName = new Map(table.tags.map((tag) => [tag.name, tag]))
  assert.equal(byName.get('Fully_Bound')?.plcPath, 'DB1.HMI_Status', 'ControllerTag/Name is read verbatim')
  assert.equal(byName.get('Fully_Bound')?.connection, 'HMI_Liaison_1', 'Connection/Name is read from the same LinkList')
  assert.equal(byName.get('Fully_Bound')?.dataType, 'DInt', 'DataType/Name is the HMI-side type')
  assert.equal(byName.get('Fully_Bound')?.table, 'Table de variables standard', 'a tag knows its table')

  assert.equal(byName.get('Unbound')?.plcPath, undefined, 'a tag without ControllerTag stays unbound')
  assert.equal(byName.get('Unbound')?.connection, undefined, 'and has no Connection either')
  assert.equal(byName.get('Empty_Binding')?.plcPath, '', 'an empty <Name/> is an empty binding, not a missing element')

  assert.equal(
    byName.get('Quoted_Db')?.plcPath,
    '"201_System_recipe".Version',
    'XML entities in a binding (&quot;) are decoded',
  )
})

test('the PLC tag table reader takes SW.Tags.PlcTag names, types and addresses', async () => {
  const file = join(FIXTURE_SOURCE, 'PLC_1', 'tag_tables', 'DB1.xml')
  const parsed = parsePlcTagTable(await readFile(file, 'utf8'), file)

  assert.equal(parsed.name, 'DB1', 'the table name is read from SW.Tags.PlcTagTable/AttributeList/Name')
  assert.deepEqual(
    parsed.tags.map((tag) => tag.name),
    ['HMI_Status'],
    'only SW.Tags.PlcTag children of that table are tags',
  )
  assert.equal(parsed.tags[0]?.dataType, 'DInt', 'DataTypeName is the PLC-side type')
  assert.equal(parsed.tags[0]?.table, 'DB1', 'a tag knows its table')
})

test('a screen reader attributes the family from its root object and finds every control tag', async () => {
  const screenFile = join(HMI_EXPORT, 'screens', '0001_Start.xml')
  const screen = parseScreen(await readFile(screenFile, 'utf8'), screenFile)
  assert.equal(screen.screen, '0001_Start', 'the screen name is the one in its own AttributeList')
  assert.equal(screen.kind, 'screens')
  assert.equal(screen.references.length, 6, 'six <Tag TargetID="@OpenLink"> links in the fixture')

  const popupFile = join(HMI_EXPORT, 'popups', 'Cav_A_Bandeaux.xml')
  const popup = parseScreen(await readFile(popupFile, 'utf8'), popupFile)
  assert.equal(popup.screen, 'Cav_A_Bandeaux')
  assert.equal(popup.kind, 'popups', 'the ScreenPopup root is what makes this a pop-up')
  assert.equal(popup.references.length, 2)
})

test('an animation tag belongs to the nearest ancestor control that has an ObjectName', async () => {
  const file = join(HMI_EXPORT, 'screens', '0001_Start.xml')
  const screen = parseScreen(await readFile(file, 'utf8'), file)
  const bound = screen.references.filter((reference) => reference.hmiTag === 'Fully_Bound')
  assert.equal(bound.length, 1)
  assert.equal(
    bound[0]?.objectName,
    'Bouton_1',
    'the tag sits inside Hmi.Dynamic.TagElementTrigger, but the button is the control',
  )
})

// ------------------------------------------------------------------ the split rule

test('DB名.变量名 splits at the first dot, because the field path itself contains dots', () => {
  assert.deepEqual(splitPlcPath('Com_Server_PLC_DB_SAUFI.HMI.Com_Status'), {
    table: 'Com_Server_PLC_DB_SAUFI',
    field: 'HMI.Com_Status',
  })
  assert.deepEqual(splitPlcPath('DB1.HMI_Status'), { table: 'DB1', field: 'HMI_Status' })
  assert.deepEqual(splitPlcPath('"201_System_recipe".Work.Version'), {
    table: '201_System_recipe',
    field: 'Work.Version',
  })
  assert.equal(splitPlcPath('Motor_Run'), null, 'a bare global tag has no dot to split')
  assert.equal(splitPlcPath('.Leading'), null, 'a leading dot names no database')
  assert.equal(splitPlcPath('Trailing.'), null, 'a trailing dot names no field')
})

// ------------------------------------------------------------------ both directions

test('both directions match, and each miss carries its own reason', async () => {
  const report = await crossCheck({ hmiSourceDir: HMI_EXPORT, plcSourceRoot: FIXTURE_SOURCE, maxItems: 200 })

  // HMI tag → PLC tag.
  assert.equal(
    report.hmi.tags,
    report.hmi.boundTags + report.hmi.unboundTags + report.hmi.unbindableTags,
    'the three counts partition the tag list: bound + bound-and-broken + never-bound',
  )
  assert.equal(report.hmi.unbindableTags, 1, 'only `Unbound` carries no <ControllerTag> at all')
  assert.equal(report.hmi.tagTables, 1)
  assert.equal(report.hmi.tags, 8)
  assert.equal(report.tagBinding?.bound, 4, 'Fully_Bound, Global_Bound, Quoted_Db and Referenced_By_Screens resolve')
  assert.equal(
    report.tagBinding?.unmatchedTotal,
    3,
    'Nested_Field (DB exists, field does not), Bound_Missing_Db (no such table) and Empty_Binding (names nothing)',
  )

  const unmatched = new Map((report.tagBinding?.unmatched ?? []).map((entry) => [entry.hmiTag, entry]))
  assert.equal(unmatched.get('Nested_Field')?.reason, 'plc_tag_not_found', 'the DB exists, the field does not')
  assert.equal(unmatched.get('Nested_Field')?.table, 'DB1', 'and the reported table is the first segment, not `DB1.HMI`')
  assert.equal(unmatched.get('Nested_Field')?.field, 'HMI.Not_There')
  assert.equal(unmatched.get('Bound_Missing_Db')?.reason, 'plc_table_not_found', 'no tag table defines that database')
  assert.equal(unmatched.get('Empty_Binding')?.reason, 'empty_path', 'an empty ControllerTag is reported, not guessed')
  assert.equal(
    unmatched.has('Unbound'),
    false,
    'a tag with no ControllerTag at all is not an unmatched binding — it simply is not bound',
  )
  assert.equal(
    unmatched.has('Quoted_Db'),
    false,
    'a quoted table name is de-quoted before matching, so `"201_System_recipe".Version` is bound',
  )

  assert.deepEqual(
    report.tagBinding?.matchedBy,
    { db_tag: 3, global_tag: 1 },
    'the match kind is recorded per binding: two DB tags plus the quoted one, and one global tag',
  )

  // Screen control → HMI tag.
  assert.equal(report.screenReferences?.screens, 2, 'one screen and one pop-up')
  assert.equal(report.screenReferences?.occurrences, 8, 'all raw <Tag> links, animation internals included')
  assert.equal(
    report.screenReferences?.referenced,
    5,
    'distinct across the whole export, not a per-screen sum: Fully_Bound, Referenced_By_Screens, Global_Bound ' +
      'and the two missing names',
  )

  const byScreen = new Map((report.screenReferences?.byScreen ?? []).map((row) => [row.screen, row]))
  assert.equal(byScreen.get('0001_Start')?.occurrences, 6)
  assert.equal(byScreen.get('0001_Start')?.distinctTags, 3, 'Referenced_By_Screens appears 3× but is one tag')
  assert.equal(byScreen.get('Cav_A_Bandeaux')?.distinctTags, 2)

  const missing = new Map((report.screenReferences?.unmatched ?? []).map((row) => [`${row.screen}|${row.hmiTag}`, row]))
  assert.equal(missing.get('0001_Start|Screen_Missing_Tag')?.reason, 'hmi_tag_not_found')
  assert.equal(missing.get('0001_Start|Screen_Missing_Tag')?.occurrences, 2, 'de-duplicated per screen with a count')
  assert.equal(missing.get('0001_Start|Screen_Missing_Tag')?.objectName, 'Label_1', 'the control name is carried along')
  assert.equal(missing.has('0001_Start|Referenced_By_Screens'), false, 'an existing tag is never reported')
  assert.equal(
    missing.get('Cav_A_Bandeaux|Tag_Of_Unexported_Table')?.reason,
    'hmi_tag_not_found',
    'a reference into an unexported table is reported, which is what the notes explain',
  )
  assert.equal(report.screenReferences?.unmatchedTotal, 2)

  // Orphans: the PLC side has 5 tags, 3 resolve (DB1.HMI_Status, IO_PC.Motor_Run, 201_System_recipe.Version).
  assert.equal(report.orphanPlcTags?.plcTags, 5)
  assert.equal(report.orphanPlcTags?.unreferencedTotal, 2)
  assert.deepEqual(
    (report.orphanPlcTags?.unreferenced ?? []).map((entry) => entry.plcPath),
    ['IO_PC.IO_Unused', 'IO_PC.IO_Unused_Too'],
  )
  assert.equal(
    report.orphanPlcTags?.referencedByHmi,
    3,
    'DB1.HMI_Status, IO_PC.Motor_Run and 201_System_recipe.Version are all referenced',
  )
})

test('the integrated connection is aggregated from the tag XML and says it is not enumerable', async () => {
  const report = await crossCheck({ hmiSourceDir: HMI_EXPORT, plcSourceRoot: FIXTURE_SOURCE })
  assert.equal(report.connections.enumerable, false, '`enumerable: false` is a fact, not a failure')
  assert.match(report.connections.note, /HmiTarget\.Connections/)
  assert.deepEqual(report.connections.derived, [{ name: 'HMI_Liaison_1', tagCount: 7 }])
  assert.equal(
    report.connections.tagsWithConnection,
    (report.tagBinding?.bound ?? 0) + (report.tagBinding?.unmatchedTotal ?? 0),
    'bound + unmatched must equal the <Connection> count: only the one tag with no ControllerTag lacks a Connection',
  )
  assert.equal(report.connections.reportedByResearch, 1891, 'the research number is carried for a side-by-side read')
  assert.ok(
    report.notes.some((note) => note.includes('1891') && note.includes('7')),
    'the delta against the research report is stated, never silently reconciled',
  )
})

test('a tag XML whose ControllerTag and Connection counts disagree fails instead of reporting both', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'hmi-cross-inconsistent-'))
  try {
    await cp(HMI_EXPORT, join(workspace, 'hmi-export'), { recursive: true })
    await cp(FIXTURE_SOURCE, join(workspace, 'source'), { recursive: true })
    const file = join(workspace, 'hmi-export', 'tag_tables', 'Table de variables standard.xml')
    const text = await readFile(file, 'utf8')
    // Drop exactly one <Connection>, leaving its ControllerTag in place.
    const broken = text.replace(/<Connection TargetID="@OpenLink"><Name>HMI_Liaison_1<\/Name><\/Connection>/, '')
    await writeFile(file, broken, 'utf8')

    await assert.rejects(
      () => crossCheck({ hmiSourceDir: join(workspace, 'hmi-export'), plcSourceRoot: join(workspace, 'source') }),
      (error) => {
        assert.equal(error.name, 'CrossCheckFailure')
        assert.equal(error.code, 'internal_inconsistency')
        assert.equal(error.details.controllerTagCount, 7)
        assert.equal(error.details.connectionCount, 6)
        return true
      },
    )
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

// ------------------------------------------------------------------ bounds

test('max_items truncates the listed items while every total stays real', async () => {
  const report = await crossCheck({ hmiSourceDir: HMI_EXPORT, plcSourceRoot: FIXTURE_SOURCE, maxItems: 1 })

  assert.equal(report.tagBinding?.unmatched.length, 1, 'one item listed')
  assert.equal(report.tagBinding?.unmatchedTotal, 3, 'three real problems')
  assert.equal(report.tagBinding?.truncated, true)
  assert.equal(report.tagBinding?.bound, 4, 'a count is never truncated')

  assert.equal(report.screenReferences?.unmatched.length, 1)
  assert.equal(report.screenReferences?.unmatchedTotal, 2)
  assert.equal(report.screenReferences?.truncated, true)
  assert.equal(report.screenReferences?.occurrences, 8, 'occurrence counts stay complete')
  assert.equal(report.screenReferences?.byScreen.length, 1)
  assert.equal(report.screenReferences?.byScreenTotal, 2, 'the per-screen aggregate keeps its own total')

  assert.equal(report.orphanPlcTags?.unreferenced.length, 1)
  assert.equal(report.orphanPlcTags?.unreferencedTotal, 2)
  assert.equal(report.orphanPlcTags?.truncated, true)
  assert.equal(report.orphanPlcTags?.plcTags, 5)
})

test('a binding into a database is reported unmatched, and the note says whether that database is an exported block', async () => {
  const report = await crossCheck({ hmiSourceDir: HMI_EXPORT, plcSourceRoot: FIXTURE_SOURCE })

  // Only `Bound_Missing_Db` names a database that is *not* an exported tag table, so only it is
  // counted here; `Nested_Field` names DB1, which does exist as a table and therefore fails as
  // `plc_tag_not_found` instead.
  assert.equal(report.plc.dbNamesAskedFor, 1, 'only DB_Missing has no tag table at all')
  assert.equal(
    report.plc.dbNamesWithBlock,
    1,
    'DB_Missing is an exported block (source/PLC_1/blocks/30_Exch/DB_Missing.xml), which is the ' +
      'actionable next step the note names',
  )
  const note = report.notes.find((entry) => entry.includes('no PLC tag table defines'))
  assert.ok(note !== undefined, 'the DB limitation is explained, not left implicit')
  assert.match(note, /1 of the 1 distinct databases/)
  assert.match(note, /not dropped/, 'the note says the bindings are reported, not ignored')
})

test('one check can be run alone, and an unknown check is refused', async () => {
  const only = await crossCheck({
    hmiSourceDir: HMI_EXPORT,
    plcSourceRoot: FIXTURE_SOURCE,
    checks: ['orphan_plc_tags'],
  })
  assert.deepEqual(only.checks, ['orphan_plc_tags'])
  assert.equal(only.tagBinding, undefined, 'a check that was not asked for is absent, not empty')
  assert.equal(only.screenReferences, undefined)
  assert.equal(only.orphanPlcTags?.unreferencedTotal, 2)

  await assert.rejects(
    () => crossCheck({ hmiSourceDir: HMI_EXPORT, plcSourceRoot: FIXTURE_SOURCE, checks: ['nope'] }),
    (error) => error.code === 'invalid_params',
  )
})

// ------------------------------------------------------------------ the failure the issue demands

test('with no source/ the call fails plc_tags_unavailable and names an executable next step', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'hmi-cross-nosource-'))
  try {
    // An HMI export and a workspace that exists but holds no `source/` tree at all: the
    // fallback walk (up from the export root looking for `source/`) must fail too, so the
    // tool has nowhere to read the PLC side from.
    await cp(HMI_EXPORT, join(workspace, 'hmi-export'), { recursive: true })
    const outcome = await runHmiCrossCheck({
      hmiSourceDir: join(workspace, 'hmi-export'),
      workspace,
    })

    assert.equal(outcome.ok, false, 'an absent PLC side is a failure, never an empty result')
    assert.equal(outcome.error?.code, 'plc_tags_unavailable')
    assert.equal(outcome.data, null, 'no empty report is handed back')
    const details = outcome.error?.details ?? {}
    assert.match(String(details['hint']), /export_blocks/)
    assert.match(String(details['hint']), /tag_tables/)
    assert.match(outcome.error?.message ?? '', /never|has to come from/i, 'the message says the tree has to exist')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('a relative hmi_source_dir resolves against the workspace and finds the tree next to source/', async () => {
  const outcome = await runHmiCrossCheck({ hmiSourceDir: 'hmi-export', workspace: FIXTURE_WORKSPACE })
  assert.equal(outcome.ok, true, outcome.error?.message ?? '')
  assert.equal(outcome.data?.plc?.device, 'PLC_1')
})

test('a requested PLC device that has no tag table export is reported by name', async () => {
  const outcome = await runHmiCrossCheck({
    hmiSourceDir: HMI_EXPORT,
    workspace: FIXTURE_ROOT,
    plcDeviceName: 'No_Such_PLC',
  })
  assert.equal(outcome.ok, false)
  assert.equal(outcome.error?.code, 'plc_tags_unavailable')
  assert.match(outcome.error?.message ?? '', /No_Such_PLC/)
  assert.match(String(outcome.error?.details?.['hint']), /No_Such_PLC/)
})

test('an HMI export root without tag tables is refused, not silently empty', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'hmi-cross-notags-'))
  try {
    await cp(join(HMI_EXPORT, 'screens'), join(workspace, 'hmi-export', 'screens'), { recursive: true })
    await cp(FIXTURE_SOURCE, join(workspace, 'source'), { recursive: true })
    await assert.rejects(
      () => crossCheck({ hmiSourceDir: join(workspace, 'hmi-export'), plcSourceRoot: join(workspace, 'source') }),
      (error) => {
        assert.equal(error.code, 'hmi_tags_unavailable')
        assert.match(String(error.details['hint']), /hmi_export/)
        return true
      },
    )
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

test('two PLC devices with tag tables are ambiguous until plc_device_name picks one', async () => {
  const workspace = await mkdtemp(join(tmpdir(), 'hmi-cross-ambiguous-'))
  try {
    await cp(HMI_EXPORT, join(workspace, 'hmi-export'), { recursive: true })
    await cp(join(FIXTURE_SOURCE, 'PLC_1'), join(workspace, 'source', 'PLC_1'), { recursive: true })
    await cp(join(FIXTURE_SOURCE, 'PLC_1'), join(workspace, 'source', 'PLC_2'), { recursive: true })

    await assert.rejects(
      () => crossCheck({ hmiSourceDir: join(workspace, 'hmi-export'), plcSourceRoot: join(workspace, 'source') }),
      (error) => {
        assert.equal(error.code, 'plc_tags_unavailable', 'several devices is a question for the caller, not a guess')
        assert.deepEqual(error.details.candidates, ['PLC_1', 'PLC_2'])
        assert.match(String(error.details.hint), /plc_device_name/)
        return true
      },
    )

    const report = await crossCheck({
      hmiSourceDir: join(workspace, 'hmi-export'),
      plcSourceRoot: join(workspace, 'source'),
      plcDeviceName: 'PLC_2',
    })
    assert.equal(report.plc.device, 'PLC_2')
  } finally {
    await rm(workspace, { recursive: true, force: true })
  }
})

// ------------------------------------------------------------------ the tool surface

/** Loads the `hmi_cross_check` definition out of the real `/hmi` row. */
async function crossCheckTool() {
  const entry = await import(`../lib/hmi-entry.js?t=${Date.now()}${Math.random()}`)
  const { TIA_RUNTIME_SERVICE } = await import('../lib/runtime-service.js')
  const { ctx, definitions } = createTestContext()
  // The row injects `tiaOpennessRuntime`; the cross-check never uses it, so a refusing stub is
  // enough — and it proves the point: the tool body must not reach the controller at all.
  ctx.reflect.provide(TIA_RUNTIME_SERVICE, {
    request: refuse,
    status: () => ({}),
    verbose: false,
  })
  entry.apply(ctx, {})
  return findTool(definitions, 'hmi_cross_check')
}

function refuse() {
  throw new Error('hmi_cross_check must not call the controller: the whole check is static')
}

test('the registered hmi_cross_check runs locally, without touching the controller seam', async () => {
  const tool = await crossCheckTool()
  const args = { hmi_source_dir: 'hmi-export', device_name: 'HMI_1', max_items: 3 }
  const value = await tool.execute(args, { agent: { session: { header: { cwd: FIXTURE_WORKSPACE } } } })

  assert.equal(value.ok, true)
  assert.equal(value.operation, 'HmiCrossCheck')
  assert.equal(value.dryRun, true, 'a cross-check writes nothing')
  assert.deepEqual(value.changes, [])
  assert.match(value.summary, /Compared 8 HMI tag\(s\)/)
  assert.match(value.summary, /HMI_Liaison_1 \(7\)/)
  assert.match(value.summary, /not enumerable, which is a fact/, 'the connection caveat reaches the model verbatim')

  const data = value.data
  assert.equal(data.hmi.device, 'HMI_1', 'the manifest device is reported')
  assert.equal(data.plc.device, 'PLC_1')
  assert.equal(data.checks.length, 3, 'all three checks run by default')
  assert.equal(data.tagBinding.unmatched.length, 3, 'max_items was honoured')
  assert.equal(data.tagBinding.unmatchedTotal, 3, 'and the total is still the real count')
})

test('the registered tool resolves a relative hmi_source_dir against the session workspace', async () => {
  const tool = await crossCheckTool()
  // No workspace at all: a relative path has to resolve against the process cwd, and the tool
  // must still answer with a structured failure rather than throwing.
  const value = await tool.execute(
    { hmi_source_dir: 'does-not-exist' },
    { agent: { session: { header: { cwd: FIXTURE_WORKSPACE } } } },
  )
  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'hmi_source_unavailable')
  assert.match(value.error.message, /does-not-exist/)
})

test('the tool surface has no parameter the description does not explain', async () => {
  const tool = await crossCheckTool()
  assert.deepEqual(Object.keys(tool.parameters.properties).sort(), [
    'checks',
    'device_name',
    'hmi_source_dir',
    'max_items',
    'plc_device_name',
  ])
  assert.match(tool.description, /plc_tags_unavailable/, 'the failure code is promised in the description')
  assert.match(tool.description, /enumerable: false/, 'so is the connection caveat')
})
