/**
 * Call sites: who calls this block, and what it calls — with a 0-row answer that explains itself.
 *
 * The session that added VOC logic to `171_PLS_Transfer` spent ~15 minutes issuing eight queries
 * that returned 0 rows (and briefly suspected the graph was wrong) before it could say "the VOC
 * door manager has no call site". The data was right; the answer was unreadable. This pins the
 * tool that answers it, on the real engine and the committed fixtures:
 *
 * - a call site is reported with its network (block → network → instruction → callee)
 * - "no callers" says so in words, with the evidence and the instance DBs
 * - an OB is called by the runtime, so its empty caller list is expected rather than suspicious
 *
 * @module dsh-engineering-graph/test/call-sites
 */

import assert from 'node:assert/strict'
import { copyFileSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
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

const FIXTURES = new URL('../engine/fixtures/', import.meta.url)

test('call sites are reported with the network, and a 0-row answer explains itself', async (t) => {
  if (!engineAvailable) {
    t.skip(engineSkipReason)
    return
  }

  const dir = mkdtempSync(join(tmpdir(), 'dsh-engineering-graph-calls-'))
  for (const entry of readdirSync(FIXTURES)) {
    if (entry.toLowerCase().endsWith('.xml')) copyFileSync(new URL(entry, FIXTURES), join(dir, entry))
  }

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

  const callSites = async (block, direction) => {
    const reply = await executeTool(
      byName['knowledge_call_sites'],
      direction === undefined ? { block, db_path: dbPath } : { block, direction, db_path: dbPath },
      exec,
    )
    assert.equal(reply.ok, true, `${block}: ${JSON.stringify(reply.error)}`)
    return reply.details.join('\n')
  }

  // A call site carries its network: the OB calls the FC from network 1.
  const fcSites = await callSites('FC_LAD_SimulateCylinder_Call', 'callers')
  assert.match(fcSites, /Callers \(1\)/)
  assert.match(fcSites, /Main \(OB\) — network 1/)

  // The other direction, from the caller's side.
  const mainSites = await callSites('Main', 'callees')
  assert.match(mainSites, /Callees \(1\)/)
  assert.match(mainSites, /FC_LAD_SimulateCylinder_Call \(FC\)/)

  // An FB with an instance DB and no call site: exactly the 202_VocDoorGeneral shape.
  const motorSites = await callSites('MotorFb')
  assert.match(motorSites, /Callers: none — nothing in this database calls MotorFb, so as written it never runs\./)
  assert.match(motorSites, /instance DB records that an instantiation was configured; it does not execute anything/)
  assert.match(motorSites, /MotorFbInstance/)

  // An OB's empty caller list is expected, and the answer says why instead of looking like a gap.
  const obSites = await callSites('Main', 'callers')
  assert.match(obSites, /the runtime calls it \(cycle\/interrupt\)/)

  // A block that exists but calls nothing says so.
  assert.match(fcSites.length > 0 ? await callSites('FC_LAD_SimulateCylinder_Call', 'callees') : '', /calls no other block/)

  // An unknown name is a refusal, not an empty list.
  const missing = await executeTool(byName['knowledge_call_sites'], { block: 'NoSuchBlock', db_path: dbPath }, exec)
  assert.equal(missing.ok, false)
  assert.equal(missing.error.code, 'BLOCK_NOT_FOUND')
})
