/**
 * Compile results must reach the model.
 *
 * A real project compiles into hundreds of Success entries around one Warning, and
 * two sessions could not read that warning: the controller cut the tree at
 * `max_messages` in source order and the renderer printed the first 20 entries, so
 * the one line that mattered was behind 200 successes. Both layers now order the
 * diagnostics first; this pins the renderer half.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { createTestContext, loadToolsModule, renderedText } from './helpers/harness.mjs'

const tools = await loadToolsModule()
const context = createTestContext()
tools.registerTools(context.ctx, {
  request: async () => {
    throw new Error('the renderer must not call the controller')
  },
  status: () => ({ state: 'stopped' }),
  verbose: false,
  log: { debug() {}, info() {}, warn() {}, error() {} },
})
const compile = Object.fromEntries(context.definitions.map((definition) => [definition.name, definition]))['compile_plc']
await context.unload()

/** One compile outcome with `successes` Success entries, then the problems. */
function outcomeOf({ successes = 200, warnings = ['The block has an unreachable network.'], errors = [] } = {}) {
  const messages = []
  for (let index = 0; index < successes; index += 1) {
    messages.push({ level: 'Success', description: `Block was successfully compiled. Block ${index}`, path: `Block_${index}` })
  }
  for (const warning of warnings) messages.push({ level: 'Warning', description: warning, path: '171_PLS_Transfer' })
  for (const error of errors) messages.push({ level: 'Error', description: error, path: '171_PLS_Transfer' })
  return {
    ok: true,
    operation: 'CompilePlc',
    dryRun: false,
    summary: 'Compiled PEI_1.',
    data: {
      state: 'Warning',
      errorCount: errors.length,
      warningCount: warnings.length,
      messageCount: messages.length,
      messagesTruncated: false,
      messages,
    },
    changes: [],
    diagnostics: [],
    error: null,
    durationMs: 1,
  }
}

test('a warning is rendered even when hundreds of successes precede it', () => {
  const text = renderedText(compile, {}, outcomeOf())
  assert.match(text, /\[Warning\] The block has an unreachable network\./)
})

test('the rendered frame stays bounded with a huge message list', () => {
  const text = renderedText(compile, {}, outcomeOf({ successes: 900 }))
  const listed = text.split('\n').filter((line) => line.startsWith('  [Success]'))
  assert.ok(listed.length <= 20, `listed ${listed.length} success lines`)
  assert.match(text, /success\/information message\(s\) not listed/)
})

test('errors lead the list', () => {
  const text = renderedText(compile, {}, outcomeOf({ successes: 3, warnings: ['a warning'], errors: ['a real error'] }))
  const errorAt = text.indexOf('[Error] a real error')
  const warningAt = text.indexOf('[Warning] a warning')
  const firstSuccessAt = text.indexOf('[Success]')
  assert.ok(errorAt !== -1 && warningAt !== -1)
  assert.ok(errorAt < warningAt, 'errors are listed before warnings')
  assert.ok(warningAt < firstSuccessAt, 'problems are listed before successes')
})

test('a compile that reports problems but carries no message text says so', () => {
  const value = outcomeOf({ successes: 2, warnings: [] })
  value.data.warningCount = 1
  const text = renderedText(compile, {}, value)
  assert.match(text, /reported problems but no message text arrived/)
})
