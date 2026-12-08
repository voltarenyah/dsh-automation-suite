/**
 * `scripts/sync-profile-patch.mjs` — keeping a materialised profile in step.
 *
 * The invariant that matters: the app writes its own `- id:` rows into the live
 * file, and a sync must never lose them. The second: a policy edit in the
 * blueprint must reach the profile (the bug this exists to fix). The third: a
 * sync must not rewrite 1000+ lines just to change a line ending.
 */

import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'

import { contentHash, detectEol, needsSync, normalizeEol, syncPatch } from './sync-profile-patch.mjs'

const BLUEPRINT = `# policy layer
- id: system-prompt
  config:
    personaPrefix: base
- insert:
    - id: preset-leader
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: leader
- id: opencode-go
  name: dsh-opencode-go
  config:
    modelVisibility:
      glm-5.1: false
`

/** A materialised profile: the blueprint plus rows the app wrote into it. */
const LIVE = `# policy layer
- id: system-prompt
  config:
    personaPrefix: base
- insert:
    - id: preset-leader
      name: '@deepseek-ai/dsh-agent-preset'
      config:
        id: leader
- id: opencode-go
  name: dsh-opencode-go
  config:
    modelVisibility:
      glm-5.1: false
- id: agent-default-model
  config:
    provider: dsh-opencode-go
    reasoningEffort: high
- id: tia-openness-v17
  config:
    requestTimeoutMs: 600000
`

test('a row the blueprint gained is carried into the live file', () => {
  const blueprint = BLUEPRINT.replace(
    '- id: opencode-go',
    "- id: new-policy-row\n  name: '@scope/new'\n- id: opencode-go",
  )
  const result = syncPatch({ blueprint, target: LIVE })

  assert.equal(result.changed, true)
  assert.match(result.text, /^- id: new-policy-row$/mu)
  assert.deepEqual(result.report.fromBlueprint, ['new-policy-row'])
})

test('a row the app wrote into the live file survives the merge', () => {
  const result = syncPatch({ blueprint: BLUEPRINT, target: LIVE })

  assert.match(result.text, /^ {4}requestTimeoutMs: 600000$/mu, 'the app timeout is kept')
  assert.match(result.text, /^ {4}reasoningEffort: high$/mu, 'the app model setting is kept')
  assert.deepEqual(result.report.appRowsKept, ['agent-default-model', 'tia-openness-v17'])
})

test('a policy edit in the blueprint replaces the live copy', () => {
  const blueprint = BLUEPRINT.replace('personaPrefix: base', 'personaPrefix: edited')
  const result = syncPatch({ blueprint, target: LIVE })

  assert.equal(result.changed, true)
  assert.match(result.text, /personaPrefix: edited/u, 'the blueprint edit must win over the stale live copy')
  assert.doesNotMatch(result.text, /personaPrefix: base/u)
  assert.deepEqual(result.report.stalePolicyReplaced, ['system-prompt'])
})

test('an app setting layered on a policy row is kept, not overwritten', () => {
  // The app added a key to a row the blueprint also owns.
  const live = LIVE.replace(
    '    modelVisibility:\n      glm-5.1: false',
    '    modelVisibility:\n      glm-5.1: false\n    defaultModel: deepseek-v4.1-flash',
  )
  const result = syncPatch({ blueprint: BLUEPRINT, target: live })

  assert.match(result.text, /defaultModel: deepseek-v4\.1-flash/u, 'the app overlay survived')
  assert.match(result.text, /glm-5\.1: false/u, 'and so did the policy it was layered on')
  assert.ok(result.report.liveOverlayKept.includes('opencode-go'))
})

test('a policy edit inside an - insert: block reaches the live file', () => {
  // The real failure: the blueprint grew a row inside the preset insert block and
  // the live profile never saw it, because the insert blocks were not compared.
  const blueprint = BLUEPRINT.replace(
    '        id: leader',
    "        id: leader\n          plugins:\n            - id: leader-tia-web\n              name: '@automation-suite/tia-openness-v17/web'",
  )
  const result = syncPatch({ blueprint, target: LIVE })

  assert.equal(result.changed, true)
  assert.match(result.text, /leader-tia-web/u, 'the row added inside the insert block must land')
  assert.deepEqual(result.report.policyInsertUpdated, ['insert#1'])
})

test('the second - insert: block is compared on its own, not as "the" insert', () => {
  const withPicker = (text, pickerName = '@scope/picker') => text.replace(
    '- id: opencode-go',
    `- insert:\n    - id: picker\n      name: '${pickerName}'\n- id: opencode-go`,
  )
  const blueprint = withPicker(BLUEPRINT)
  const live = withPicker(LIVE)

  const inStep = syncPatch({ blueprint, target: live })
  assert.equal(inStep.changed, false, 'two identical insert pairs are in step')

  const drifted = syncPatch({ blueprint: withPicker(BLUEPRINT, '@scope/picker-v2'), target: live })
  assert.equal(drifted.changed, true)
  assert.deepEqual(drifted.report.policyInsertUpdated, ['insert#2'])
})

test('a live file already in step reports no change, so nothing is rewritten', () => {
  const first = syncPatch({ blueprint: BLUEPRINT, target: LIVE })
  const second = syncPatch({ blueprint: BLUEPRINT, target: first.text })

  assert.equal(second.changed, false)
  assert.equal(needsSync({ blueprint: BLUEPRINT, target: first.text }), false)
})

test('the line ending of the live file is preserved', () => {
  const crlfLive = normalizeEol(LIVE, '\r\n')
  const result = syncPatch({ blueprint: BLUEPRINT, target: crlfLive })

  assert.equal(detectEol(result.text), '\r\n', 'the app writes CRLF; a sync must not rewrite every line')
  const again = syncPatch({ blueprint: BLUEPRINT, target: result.text })
  assert.equal(again.changed, false, 'change detection ignores line endings')
})

test('a live file byte-identical to the blueprint needs no sync', () => {
  assert.equal(needsSync({ blueprint: BLUEPRINT, target: BLUEPRINT }), false)
})

test('detectEol and normalizeEol agree on the ordinary cases', () => {
  assert.equal(detectEol('a\nb\n'), '\n')
  assert.equal(detectEol('a\r\nb\r\n'), '\r\n')
  assert.equal(detectEol('no newline'), null)
  assert.equal(normalizeEol('a\r\nb\n', '\n'), 'a\nb\n')
  assert.equal(normalizeEol('a\nb\n', '\r\n'), 'a\r\nb\r\n')
})

test('contentHash ignores line endings but not content', () => {
  assert.equal(contentHash('a\nb\n'), contentHash('a\r\nb\r\n'))
  assert.notEqual(contentHash('a\nb\n'), contentHash('a\nc\n'))
})

test('the CLI writes the target and keeps the live line ending', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-sync-'))
  const blueprintFile = join(dir, 'blueprint.yml')
  const targetFile = join(dir, 'target.yml')
  // Drift: the blueprint gained a policy row the live file does not have.
  writeFileSync(blueprintFile, `${BLUEPRINT}- id: brand-new\n  config:\n    enabled: true\n`, 'utf8')
  writeFileSync(targetFile, normalizeEol(LIVE, '\r\n'), 'utf8')

  const { execFileSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const repo = fileURLToPath(new URL('..', import.meta.url))
  const out = execFileSync(
    process.execPath,
    [join(repo, 'scripts', 'sync-profile-patch.mjs'), '--blueprint', blueprintFile, '--target', targetFile],
    { encoding: 'utf8', cwd: repo },
  )

  assert.match(out, /^synced /u)
  const written = readFileSync(targetFile, 'utf8')
  assert.match(written, /^- id: brand-new$/mu, 'the new policy row landed')
  assert.match(written, /requestTimeoutMs: 600000/u, 'the app row survived the write')
  assert.equal(detectEol(written), '\r\n', 'the written file kept the live line ending')
})

test('--check exits 1 on drift and 0 when in step', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'profile-check-'))
  const blueprintFile = join(dir, 'blueprint.yml')
  const targetFile = join(dir, 'target.yml')
  writeFileSync(blueprintFile, BLUEPRINT, 'utf8')

  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const repo = fileURLToPath(new URL('..', import.meta.url))
  const script = join(repo, 'scripts', 'sync-profile-patch.mjs')
  const run = () =>
    spawnSync(process.execPath, [script, '--blueprint', blueprintFile, '--target', targetFile, '--check'], {
      encoding: 'utf8',
      cwd: repo,
    })

  // In step: the live file is what a sync would produce.
  writeFileSync(targetFile, syncPatch({ blueprint: BLUEPRINT, target: LIVE }).text, 'utf8')
  assert.equal(run().status, 0)

  // Drift: the blueprint gained a row the target does not have.
  writeFileSync(blueprintFile, `${BLUEPRINT}- id: brand-new\n  config: {}\n`, 'utf8')
  const drifted = run()
  assert.equal(drifted.status, 1)
  assert.match(drifted.stdout, /"fromBlueprint": \[\s*"brand-new"/u)
})
