/**
 * A network made only of a block call or an instruction box must be readable.
 *
 * The rung view used to render such a network as `-- (no coil) <- [G7_Management]`: it said that
 * something runs, not what, on which instance, or with which operands. A session that had to add
 * VOC logic to `171_PLS_Transfer` could not read its `G7_Management` network and fell back to the
 * raw XML, so this walks the real path (real engine → stored property → real tool) with a real
 * export from the engine's fixtures and pins the new box section.
 *
 * @module dsh-engineering-graph/test/ladder-boxes
 */

import assert from 'node:assert/strict'
import { copyFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import {
  createTestContext,
  engineAvailable,
  engineClient,
  engineSkipReason,
  executeTool,
  loadToolsModule,
} from './helpers/harness.mjs'

/** A committed real export whose networks 3 and 4 contain a TON box and a set/reset box. */
const FIXTURE = new URL('../engine/fixtures/FC_LAD_SimulateCylinder_Call [FC1].xml', import.meta.url)

test('a box network renders its boxes with pins instead of only "(no coil)"', async (t) => {
  if (!engineAvailable) {
    t.skip(engineSkipReason)
    return
  }

  const dir = mkdtempSync(join(tmpdir(), 'dsh-engineering-graph-boxes-'))
  const blocks = join(dir, 'blocks')
  mkdirSync(blocks)
  copyFileSync(FIXTURE, join(blocks, 'SimulateCylinderCall.xml'))

  const dbPath = join(dir, 'plc-knowledge.db')
  const client = await engineClient()
  t.after(async () => {
    try {
      await client.stop()
    } finally {
      rmSync(dir, { recursive: true, force: true })
    }
  })

  await client.start()
  const ingest = await client.request('Ingest', { deviceDir: dir, dbPath })
  assert.equal(ingest.ok, true, JSON.stringify(ingest.error))

  const tools = await loadToolsModule()
  const context = createTestContext()
  tools.registerTools(
    context.ctx,
    {
      request: (operation, params) => client.request(operation, params),
      log: { debug() {}, info() {}, warn() {}, error() {} },
    },
    { includeIngest: false, includeDrilldown: 'all' },
  )
  const byName = Object.fromEntries(context.definitions.map((definition) => [definition.name, definition]))
  const exec = { signal: new AbortController().signal, agent: { session: { header: { cwd: dir } } } }

  // The block name comes from the database: the ingest device is the directory name, not the block.
  const blockRows = await client.request('Query', { dbPath, sql: "SELECT name FROM graph_nodes WHERE kind = 'FC' ORDER BY name" })
  assert.equal(blockRows.ok, true, JSON.stringify(blockRows.error))
  assert.equal(blockRows.data.rows.length, 1, JSON.stringify(blockRows.data.rows))
  const block = blockRows.data.rows[0][0]

  const reply = await executeTool(
    byName['knowledge_network'],
    { block, index: 3, view: 'ladder', db_path: dbPath },
    exec,
  )
  assert.equal(reply.ok, true, JSON.stringify(reply.error))
  const text = reply.details.join('\n')

  // The box section exists and names the instruction, its instance and the operand on its pin.
  assert.match(text, /Boxes \(instruction or call/)
  assert.match(text, /TON IEC_CylForwardMovement CylinderMovementSimulate/)
  assert.match(text, /Sr io_Cylinder@ForwardPos/)

  // The enable condition of a box is printed instead of being left implicit.
  assert.match(text, /<- {2}CylinderGoForwardPos/)

  // A path that ends at a box no longer produces a second, less informative line.
  assert.ok(
    !/\(no coil\).*\[TON/.test(text),
    `a box terminal must not also be listed as a "(no coil)" line: ${JSON.stringify(text)}`,
  )

  // A rung view is stored at ingest time, so a database built before the box section keeps
  // serving text without it. The reader must be told the notation is stale instead of concluding
  // "this network has no boxes" — the real-machine run drew exactly that wrong conclusion.
  // The engine's Query is read-only on purpose, so the marker is removed out of band.
  const { DatabaseSync } = await import('node:sqlite')
  const raw = new DatabaseSync(dbPath)
  raw.exec("DELETE FROM graph_node_properties WHERE name = 'ladderViewVersion'")
  raw.close()
  const stale = await executeTool(
    byName['knowledge_network'],
    { block, index: 3, view: 'ladder', db_path: dbPath },
    exec,
  )
  assert.equal(stale.ok, true, JSON.stringify(stale.error))
  assert.match(stale.details.join('\n'), /Rung notation: STALE/)
  assert.match(stale.details.join('\n'), /Re-run knowledge_ingest/)
})
