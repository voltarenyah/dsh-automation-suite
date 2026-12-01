/**
 * The `./web` row and its five AWP tools, driven through the real tool registry.
 *
 * Two facts are pinned here that the unit tests in `26`/`27` cannot state:
 *
 *   1. the row registers exactly five tools, into the declaration scope, and needs no
 *      controller — so page generation works in a session where TIA Portal is absent or the
 *      controller failed to start;
 *   2. `web_page_generate` refuses to emit a page whose tags the CPU would silently not
 *      resolve, which is the one failure mode that makes a finished-looking page useless.
 */

import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { Context } from '@deepseek-ai/cordis'

import { createTestContext, findTool, renderedText } from './helpers/harness.mjs'

const WEB_TOOLS = [
  'web_page_check',
  'web_tags_precheck',
  'web_page_generate',
  'web_server_config_check',
  'web_page_live_check',
]

async function loadWebEntry() {
  return await import(`../lib/web-entry.js?t=${Date.now()}${Math.random()}`)
}

/** A bare context plus a tool registry that records the definitions it receives. */
function recordingContext() {
  const ctx = new Context()
  /** @type {Map<string, unknown>} */
  const definitions = new Map()
  ctx.provide('tools', {
    register(definition) {
      definitions.set(definition.name, definition)
      return () => {}
    },
  })
  return { ctx, definitions }
}

/** One exported block, shaped the way TIA writes it, with the web flag set as asked. */
function blockExport({ name, accessible }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<Document>
  <Engineering version="V17" />
  <SW.Blocks.GlobalDB ID="0">
    <AttributeList>
      <AutoNumber>false</AutoNumber>
      <DBAccessibleFromWebserver>${accessible}</DBAccessibleFromWebserver>
      <MemoryLayout>Optimized</MemoryLayout>
      <Interface><Sections xmlns="http://www.siemens.com/automation/Openness/SW/Interface/v5">
  <Section Name="Static">
    <Member Name="Temperature" Datatype="Struct"><Member Name="BPI_Left" Datatype="Real" /></Member>
  </Section>
      </Interface>
      <Name>${name}</Name>
      <Number>900</Number>
    </AttributeList>
  </SW.Blocks.GlobalDB>
</Document>`
}

test('the /web row registers exactly five tools and needs no controller', async (t) => {
  const entry = await loadWebEntry()
  const { ctx, definitions } = recordingContext()

  const fiber = ctx.plugin({
    name: 'tia-openness-v17-web',
    inject: ['tools'],
    apply: (scoped) => entry.apply(scoped, {}),
  })
  await fiber
  t.after(async () => {
    await fiber.dispose()
  })

  assert.deepEqual([...definitions.keys()], WEB_TOOLS)
  assert.equal(entry.name, 'tia-openness-v17-web', 'the Loader id is distinct from the other three rows')
  assert.deepEqual(
    entry.inject,
    ['tools'],
    'the row must not require the controller seam: page generation has to work without TIA Portal',
  )
})

test('every web tool carries the boundary paragraph the model reads first', async () => {
  const entry = await loadWebEntry()
  const { ctx, definitions } = recordingContext()
  ctx.plugin({ name: 'tia-openness-v17-web', inject: ['tools'], apply: (scoped) => entry.apply(scoped, {}) })
  await new Promise((resolve) => setImmediate(resolve))

  for (const definition of definitions.values()) {
    const description = String(definition.description)
    assert.match(
      description,
      /do not create the Web DB/u,
      `${definition.name} must say it does not generate blocks`,
    )
    assert.match(
      description,
      /does NOT auto-refresh user pages/u,
      `${definition.name} must say pages do not self-refresh`,
    )
    assert.match(
      description,
      /open user-defined web pages/u,
      `${definition.name} must say the authorization step is the operator's`,
    )
  }
})

test('web_page_check finds the silently-fatal mistakes and names file, line and column', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-check-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  // Three separate violations: a missing charset, `:=` inside a script, and a mis-spaced command.
  // The script line is realistic: a ternary later on supplies the colon that closes what the CPU
  // would otherwise read as a tag name, which is exactly how this corrupts a page silently.
  const page = `<html><body>
<script>if (a := b) { c = d ? e : f }</script>
<!--AWP_In_Variable Name='"X"' -->
</body></html>
`
  await writeFile(join(directory, 'broken.html'), page, 'utf8')

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_page_check')
  const value = await definition.execute({ paths: [directory] }, { agent: { session: { header: { cwd: directory } } } })

  assert.equal(value.ok, false, 'problems make the outcome a failure by default')
  const rules = value.data.pages[0].problems.map((problem) => problem.rule)
  assert.equal(rules.includes('missing_charset'), true)
  assert.equal(rules.includes('stray_assign'), true, 'the JavaScript ":=" is the one that corrupts the page')
  assert.equal(rules.includes('comment_spacing'), true)
  const stray = value.data.pages[0].problems.find((problem) => problem.rule === 'stray_assign')
  assert.equal(stray.line, 2, 'the report points at the real line')
  const rendered = renderedText(definition, { paths: [directory] }, value)
  assert.match(rendered, /L2:\d+ \[stray_assign\]/u, 'the rendered report shows the line for a human')
})

test('web_tags_precheck turns the block flag into one message per checkbox', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-access-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(join(directory, 'closed.xml'), blockExport({ name: 'Closed_Block', accessible: 'false' }), 'utf8')
  await writeFile(join(directory, 'open.xml'), blockExport({ name: 'Open_Block', accessible: 'true' }), 'utf8')

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_tags_precheck')
  const value = await definition.execute(
    {
      blocks_dir: directory,
      requests: [
        { block: 'Closed_Block', path: 'Temperature.BPI_Left' },
        { block: 'Closed_Block', path: 'Temperature' },
        { block: 'Open_Block', path: 'Temperature.BPI_Left' },
      ],
    },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, false)
  assert.equal(value.data.blockers.length, 1, 'one denial for the block, not one per tag')
  assert.equal(value.data.blockers[0].reason, 'block_not_web_accessible')
  assert.match(value.data.blockers[0].message, /Data block accessible from web server/u)
  assert.equal(value.data.deniedCount, 1)
})

test('web_page_generate refuses a page whose tags the CPU would not resolve', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-generate-blocked-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(join(directory, 'closed.xml'), blockExport({ name: 'Closed_Block', accessible: 'false' }), 'utf8')

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_page_generate')
  const value = await definition.execute(
    {
      output_path: 'web/blocked.html',
      title: 'blocked',
      tags: [{ block: 'Closed_Block', path: 'Temperature.BPI_Left', label: 'X' }],
      blocks_dir: directory,
    },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'web_access_blocked')
  assert.equal(value.changes.length, 0, 'nothing is written when the precheck fails')

  // The refusal must not leave a half-written file behind.
  await assert.rejects(readFile(join(directory, 'web', 'blocked.html'), 'utf8'))
})

test('web_page_generate writes a page that passes its own validator, and reports the budget', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-generate-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(join(directory, 'open.xml'), blockExport({ name: 'Open_Block', accessible: 'true' }), 'utf8')

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_page_generate')
  const value = await definition.execute(
    {
      output_path: 'web/cavity.html',
      title: 'A 腔体温度',
      tags: [
        { block: 'Open_Block', path: 'Temperature.BPI_Left', label: '上模左', unit: '°C' },
        { path: 'SomeSharedTag', label: '共享变量' },
      ],
      blocks_dir: directory,
      refresh_seconds: 10,
    },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, true, value.summary)
  assert.equal(value.changes.length, 1)

  const written = await readFile(join(directory, 'web', 'cavity.html'), 'utf8')
  assert.match(written, /:="Open_Block"\.Temperature\.BPI_Left:/u, 'a block tag is addressed by name, not by number')
  assert.match(written, /:="SomeSharedTag":/u)
  assert.match(written, /<meta http-equiv="refresh" content="10">/u)
  assert.equal(/<script/iu.test(written), false, 'a generated dashboard carries no write path')
  assert.equal(value.data.fragmented, false, 'a small page is not fragmented')
  assert.equal(value.data.totalBytes < value.data.limitBytes, true)
  assert.match(value.data.nextStep, /operator/u, 'the result says the page is on disk only')
})

test('a page too large for one fragment is split and still passes the validator', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-generate-big-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(join(directory, 'open.xml'), blockExport({ name: 'Open_Block', accessible: 'true' }), 'utf8')

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})

  // 2000 labels of Chinese text: each is ~30 UTF-8 bytes, so the page is far over 64 KB.
  const tags = Array.from({ length: 2000 }, (_, index) => ({
    block: 'Open_Block',
    path: 'Temperature.BPI_Left',
    label: `第${index}号测点温度回路`,
  }))

  const definition = findTool(definitions, 'web_page_generate')
  const value = await definition.execute(
    { output_path: 'web/big.html', title: 'big', tags, blocks_dir: directory },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, true, value.summary)
  assert.equal(value.data.fragmented, true)
  assert.equal(value.data.fragments.length > 1, true)
  for (const fragment of value.data.fragments) {
    assert.equal(fragment.withinLimit, true, `fragment ${fragment.index} is ${fragment.bytes} bytes`)
  }

  const written = await readFile(join(directory, 'web', 'big.html'), 'utf8')
  assert.match(written, /<!-- AWP_Start_Fragment Name='part1' -->/u)
  assert.equal(
    (written.match(/AWP_Start_Fragment/gu) ?? []).length,
    value.data.fragments.length,
    'the file holds one marker per reported fragment',
  )
})

test('dry_run reports without writing, so a page can be reviewed first', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-generate-dry-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_page_generate')
  const value = await definition.execute(
    {
      output_path: 'web/dry.html',
      title: 'dry',
      tags: [{ path: 'Tag', label: 'L' }],
      dry_run: true,
    },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, true)
  assert.equal(value.dryRun, true)
  assert.equal(value.changes.length, 0)
  assert.match(value.summary, /^validated /u)
  await assert.rejects(readFile(join(directory, 'web', 'dry.html'), 'utf8'))
})

test('sections and a layout produce the sidebar page, and the precheck still runs', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-generate-site-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })
  await writeFile(join(directory, 'open.xml'), blockExport({ name: 'Open_Block', accessible: 'true' }), 'utf8')

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_page_generate')
  const value = await definition.execute(
    {
      output_path: 'web/alarm.html',
      title: 'Alarms',
      subtitle: 'Active diagnostics.',
      layout: {
        brand: 'PEI',
        active: 'alarm.html',
        groups: [
          {
            label: 'Overview',
            links: [
              { label: 'Status', href: 'index.html' },
              { label: 'Alarms', href: 'alarm.html' },
            ],
          },
        ],
      },
      sections: [
        {
          title: 'Messages',
          items: [{ block: 'Open_Block', path: 'Temperature.BPI_Left', label: 'Temp', kind: 'text' }],
        },
        { title: 'State', items: [{ path: 'SomeSharedTag', label: 'Shared', unit: '°C' }] },
      ],
      blocks_dir: directory,
    },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, true, value.summary)
  // Both shapes count toward the reported total, and the precheck sees the sectioned tags too.
  assert.equal(value.data.tags.length, 2)

  const written = await readFile(join(directory, 'web', 'alarm.html'), 'utf8')
  assert.match(written, /class="side"/u, 'the sidebar is rendered')
  assert.match(written, /class="itm on"[^>]*href="alarm\.html"/u, 'the current page is marked')
  assert.match(written, /:="Open_Block"\.Temperature\.BPI_Left:/u)
  assert.match(written, /:="SomeSharedTag":/u)
  assert.doesNotMatch(written, /<script/iu)
  assert.doesNotMatch(written, /<link\b/iu)
})

test('a page with neither tags nor sections is refused, not written empty', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'awp-generate-empty-'))
  t.after(async () => {
    await rm(directory, { recursive: true, force: true })
  })

  const { ctx, definitions } = createTestContext()
  const entry = await loadWebEntry()
  entry.apply(ctx, {})
  const definition = findTool(definitions, 'web_page_generate')
  const value = await definition.execute(
    { output_path: 'web/empty.html', title: 'nothing' },
    { agent: { session: { header: { cwd: directory } } } },
  )

  assert.equal(value.ok, false)
  assert.equal(value.error.code, 'empty_page')
  await assert.rejects(readFile(join(directory, 'web', 'empty.html'), 'utf8'))
})
