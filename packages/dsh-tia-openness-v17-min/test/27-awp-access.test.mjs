/**
 * Reading web-server access out of Openness block exports.
 *
 * Why these tests exist. The CPU resolves a page's tag reference against the block's own
 * `DBAccessibleFromWebserver` flag and each member's `ExternalAccessible`; when either says no,
 * the page still compiles, still downloads, and simply shows nothing. The reference project
 * makes the question unavoidable: 5 of 1154 blocks refuse web access, and they are precisely the
 * cavity status/IO blocks a machine dashboard reaches for first. These tests pin the reading
 * rules against the export shapes that project actually has, and pin the "one message per
 * checkbox, not per tag" reporting that keeps a 200-tag page readable.
 *
 * Purely static: no TIA Portal and no controller. The real-export test skips when the reference
 * project is not on this machine, so the suite stays green on a bare checkout.
 */

import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

const access = await import('../lib/web/access-check.js')

/** A block export shaped the way TIA writes one: flags in the head, members nested after it. */
const DB_WITH_STRUCT = `<?xml version="1.0" encoding="utf-8"?>
<Document>
  <Engineering version="V17" />
  <SW.Blocks.GlobalDB ID="0">
    <AttributeList>
      <AutoNumber>false</AutoNumber>
      <DBAccessibleFromOPCUA>false</DBAccessibleFromOPCUA>
      <DBAccessibleFromWebserver>true</DBAccessibleFromWebserver>
      <MemoryLayout>Optimized</MemoryLayout>
      <Interface><Sections xmlns="http://www.siemens.com/automation/Openness/SW/Interface/v5">
  <Section Name="Static">
    <Member Name="Temperature" Datatype="Struct"><Member Name="BPI_Left" Datatype="Real" /><Member Name="MBI_Front" Datatype="Real" /></Member>
    <Member Name="Arr" Datatype="Array[0..3] of DInt" />
    <Member Name="Mode" Datatype="Int"><AttributeList><BooleanAttribute Name="ExternalAccessible" SystemDefined="true">true</BooleanAttribute><BooleanAttribute Name="ExternalVisible" SystemDefined="true">true</BooleanAttribute><BooleanAttribute Name="ExternalWritable" SystemDefined="true">false</BooleanAttribute></AttributeList></Member>
  </Section>
      </Interface>
      <Name>My_Block</Name>
      <Number>77</Number>
    </AttributeList>
  </SW.Blocks.GlobalDB>
</Document>`

/** The same block, with the block-level flag switched off. */
const DB_DENIED = DB_WITH_STRUCT.replace(
  '<DBAccessibleFromWebserver>true</DBAccessibleFromWebserver>',
  '<DBAccessibleFromWebserver>false</DBAccessibleFromWebserver>',
)

test('block-level flags are read from the head, before the nested interface', () => {
  const block = access.readBlockAccess(DB_WITH_STRUCT)
  assert.equal(block.name, 'My_Block')
  assert.equal(block.number, 77)
  assert.equal(block.webAccessible, true)
  assert.equal(block.opcUaAccessible, false, 'OPC UA is read separately; the two flags often differ')
  assert.equal(block.memoryLayout, 'Optimized')
})

test('members are flattened to dotted paths with their own flags', () => {
  const block = access.readBlockAccess(DB_WITH_STRUCT)
  assert.deepEqual(
    block.members.map((member) => member.path),
    ['Temperature', 'Temperature.BPI_Left', 'Temperature.MBI_Front', 'Arr', 'Mode'],
  )
  const mode = block.members.find((member) => member.path === 'Mode')
  assert.equal(mode.accessible, true)
  assert.equal(mode.writable, false, 'a member can be readable without being writable')

  // The nested struct has no attributes of its own, so it must not inherit the block flag.
  const temperature = block.members.find((member) => member.path === 'Temperature')
  assert.equal(temperature.accessible, undefined, 'an unstated flag stays unstated rather than defaulting')
})

test('an inaccessible block is reported once, not once per tag', () => {
  const block = access.readBlockAccess(DB_DENIED)
  const blockers = access.findBlockers([block], [
    { block: 'My_Block', path: 'Temperature.BPI_Left' },
    { block: 'My_Block', path: 'Temperature.MBI_Front' },
    { block: 'My_Block', path: 'Mode' },
  ])
  assert.equal(blockers.length, 1, 'three tags, one checkbox, one message')
  assert.equal(blockers[0].reason, 'block_not_web_accessible')
  assert.match(blockers[0].message, /Data block accessible from web server/u, 'the message names the exact checkbox')
  assert.match(blockers[0].message, /DB77/u, 'the message names the block number')
})

test('a misspelled member path is reported as such, not as an access problem', () => {
  const block = access.readBlockAccess(DB_WITH_STRUCT)
  const blockers = access.findBlockers([block], [{ block: 'My_Block', path: 'Temperature.BPI_Lft' }])
  assert.equal(blockers[0].reason, 'member_not_accessible')
  assert.match(blockers[0].message, /not declared/u)
})

test('an accessible but invisible member is flagged, because a monitoring page must not show it', () => {
  const hidden = DB_WITH_STRUCT.replace(
    '<BooleanAttribute Name="ExternalVisible" SystemDefined="true">true</BooleanAttribute>',
    '<BooleanAttribute Name="ExternalVisible" SystemDefined="true">false</BooleanAttribute>',
  )
  const blockers = access.findBlockers([access.readBlockAccess(hidden)], [{ block: 'My_Block', path: 'Mode' }])
  assert.equal(blockers[0].reason, 'member_not_visible')
})

test('a block missing from the exports is reported as unknown, never as allowed', () => {
  const blockers = access.findBlockers([], [{ block: 'Not_Exported', path: 'X' }])
  assert.equal(blockers.length, 1)
  assert.match(blockers[0].message, /unknown/u, 'silence would read as permission')
})

test('a readable tag produces no blocker at all', () => {
  const block = access.readBlockAccess(DB_WITH_STRUCT)
  const blockers = access.findBlockers([block], [
    { block: 'My_Block', path: 'Temperature.BPI_Left' },
    { block: 'My_Block', path: 'Mode' },
  ])
  assert.deepEqual(blockers, [])
})

test('summariseAccess reports denials and unknowns separately', () => {
  const clean = access.readBlockAccess(DB_WITH_STRUCT)
  const denied = access.readBlockAccess(DB_DENIED)
  assert.match(access.summariseAccess([clean]), /all web-accessible/u)
  assert.match(access.summariseAccess([clean, denied]), /1 not web-accessible/u)
  const noFlag = access.readBlockAccess(DB_WITH_STRUCT.replace(/<DBAccessibleFromWebserver>[^<]*<\/DBAccessibleFromWebserver>/u, ''))
  assert.match(access.summariseAccess([noFlag]), /1 without the flag/u)
})

test('XML entities in names and types are decoded', () => {
  assert.equal(access.decodeXmlText('&quot;UDT_X&quot;'), '"UDT_X"')
  const block = access.readBlockAccess(
    DB_WITH_STRUCT.replace('Datatype="Real" />', 'Datatype="&quot;UDT_T&quot;" />').replace('<Name>My_Block</Name>', '<Name>A&amp;B</Name>'),
  )
  assert.equal(block.name, 'A&B')
  assert.equal(block.members[1].datatype, '"UDT_T"')
})

// ---------------------------------------------------------------- the reference project

/** The cavity IO block that refuses web access: the one a dashboard wants first. */
const REFERENCE = join(
  homedir(),
  'Documents',
  'dsh-automation-suite',
  'SWT2_PEI_1026_Night',
  'source',
  'Sino_PEI',
  'blocks',
  '90_ProgramDiagnose',
  'Cavity',
  'DB_CavityIO_A.xml',
)

test(
  'the reference project’s cavity IO block reads as not web-accessible',
  { skip: existsSync(REFERENCE) ? false : 'the reference project is not on this machine' },
  async () => {
    const block = access.readBlockAccess(await readFile(REFERENCE, 'utf8'))
    assert.equal(block.name, 'DB_CavityIO_A')
    assert.equal(block.number, 996)
    assert.equal(block.webAccessible, false, 'this is the finding the whole module exists to surface')
    assert.equal(block.members.length > 100, true, 'a real block has a deep member tree')
    // The first member is a nested struct typedef that carries the flags for the whole subtree.
    assert.equal(block.members[0].path, 'IO')
    assert.equal(block.members[0].accessible, false)
    assert.equal(
      block.members.some((member) => member.path === 'IO.Temperature.BPI_Left'),
      true,
      'dotted paths reach inside nested structs',
    )
  },
)
