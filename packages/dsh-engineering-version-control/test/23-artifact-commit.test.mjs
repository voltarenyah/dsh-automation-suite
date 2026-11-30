/**
 * `project_commit({scope})` — the artifact scopes (`hmi/`, `hardware/`).
 *
 * A workspace versions three trees: `source/<device>/` (the PLC program, one
 * version each), `hmi/` (the classic-HMI export) and `hardware/` (the AML export
 * and the notes about it). The last two are worth a history but are **not**
 * versions: they carry no evidence ledger, so a commit of one must not append a
 * `Tia-*` trailer block and must not record anything in the version store.
 *
 * What these tests hold down:
 *
 * - `scope` defaults to `source`, so every existing caller keeps working;
 * - `hmi` / `hardware` commit exactly that directory and nothing else;
 * - their message carries no trailer, and the version store gains no row;
 * - a missing directory is `artifact_not_found` with the command that writes it;
 * - an unknown scope is refused before anything is read or written.
 *
 * The workspace and git are real; only `engineeringAccess` is a fake.
 */

import assert from 'node:assert/strict'
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { test } from 'node:test'
import { promisify } from 'node:util'

import {
  assertEnvelope,
  createTestContext,
  executeTool,
  fakeExec,
  findTool,
  loadConfigModule,
  loadToolsModule,
  makeFile,
  tempWorkspace,
} from './helpers/harness.mjs'

const { toolDefinitions } = await loadToolsModule()
const { resolveConfig } = await loadConfigModule()
const execFileAsync = promisify(execFile)

const COMMIT = 'project_commit'
const DEVICE = 'PLC1'
const SOFTWARE = 'SW1'

async function git(root, args) {
  return await execFileAsync('git', ['-C', root, ...args], { encoding: 'utf8', windowsHide: true })
}

function service() {
  return {
    async readTiaSession() {
      return {
        running: false,
        projectOpen: false,
        projectName: null,
        projectPath: null,
        isModified: false,
        software: [],
        reason: 'no TIA in this test',
      }
    },
    async openProject() {
      throw new Error('project_commit must never open a project')
    },
    async saveProjectAs() {
      throw new Error('project_commit must never save a project')
    },
    async rebuildSource() {
      throw new Error('project_commit must never rebuild the source tree')
    },
  }
}

function commitTool() {
  const { ctx } = createTestContext({ services: { engineeringAccess: service() } })
  const definitions = toolDefinitions({ ctx, config: resolveConfig(), log: ctx.logger })
  return findTool(definitions, COMMIT)
}

/** A committed workspace with a `source/` baseline and one dirty artifact directory. */
async function workspaceWithArtifacts(t, { directory, files }) {
  const root = await tempWorkspace(t)
  await git(root, ['init', '-q'])
  await git(root, ['config', 'user.email', 'test@example.invalid'])
  await git(root, ['config', 'user.name', 'Version Control Test'])
  // A source tree exists and is committed, so the workspace looks like a real one.
  await makeFile(join(root, 'source', DEVICE, '_evidence.json'), '{"schemaVersion":1}\n')
  await git(root, ['add', '--', `source/${DEVICE}`])
  await git(root, ['commit', '-q', '-m', 'import'])
  for (const [name, content] of Object.entries(files)) {
    await makeFile(join(root, directory, ...name.split('/')), content)
  }
  return root
}

test('scope defaults to source, so the existing callers are unaffected', async (t) => {
  const root = await workspaceWithArtifacts(t, {
    directory: 'hmi',
    files: { 'screens/0001_Start.xml': '<xml/>' },
  })

  const outcome = assertEnvelope(
    await executeTool(commitTool(), { message: 'chore: anything' }, fakeExec(root)),
  )

  // A source plan carries the device and its ledger; an artifact plan carries neither.
  // That difference is what proves the default went down the source branch.
  assert.equal(outcome.ok, true)
  assert.equal(outcome.data.device.device, DEVICE)
  assert.ok(outcome.data.evidence !== undefined, 'a source plan describes the ledger')
  assert.equal(outcome.data.scope, undefined, 'a source plan has no artifact scope')
  assert.match(outcome.data.message, /^Tia-Op: sync$/mu, 'a source plan still carries the trailer block')
})

test('an unknown scope is refused by the schema before the body runs', async (t) => {
  const root = await workspaceWithArtifacts(t, { directory: 'hmi', files: { 'a.xml': '<xml/>' } })

  await assert.rejects(
    async () => await executeTool(commitTool(), { message: 'chore: x', scope: 'screens' }, fakeExec(root)),
    (error) => {
      assert.equal(error.code, 'INVALID_ARGS')
      assert.match(JSON.stringify(error.violations), /must be one of/u)
      return true
    },
  )
})

test('the hmi plan writes nothing, carries no trailer, and names the paths', async (t) => {
  const root = await workspaceWithArtifacts(t, {
    directory: 'hmi',
    files: { 'screens/0001_Start.xml': '<xml>new</xml>', '_manifest.json': '{}\n' },
  })
  const head = (await git(root, ['rev-parse', 'HEAD'])).stdout.trim()

  const outcome = assertEnvelope(
    await executeTool(commitTool(), { message: 'feat(hmi): export the start screen', scope: 'hmi' }, fakeExec(root)),
  )

  assert.equal(outcome.ok, true)
  assert.equal(outcome.dryRun, true)
  assert.equal(outcome.data.wouldCommit, true)
  assert.equal(outcome.data.scope, 'hmi')
  assert.equal(outcome.data.relative, 'hmi')
  assert.equal(outcome.data.trailers, false)
  assert.equal(outcome.data.versionStore, null)
  assert.deepEqual(outcome.data.paths, ['hmi/_manifest.json', 'hmi/screens/0001_Start.xml'])
  assert.match(outcome.data.message, /^feat\(hmi\): export the start screen$/mu)
  assert.doesNotMatch(outcome.data.message, /^Tia-/mu, 'an artifact commit must not carry a Tia-* trailer')
  assert.equal((await git(root, ['rev-parse', 'HEAD'])).stdout.trim(), head, 'a plan must not commit')
})

test('a real hmi commit records exactly hmi/ with the caller message and no trailer', async (t) => {
  const root = await workspaceWithArtifacts(t, {
    directory: 'hmi',
    files: { 'screens/0001_Start.xml': '<xml>new</xml>' },
  })
  // Dirty elsewhere: neither source/ nor another artifact directory may ride along.
  await makeFile(join(root, 'source', DEVICE, 'blocks', 'FB1.xml'), '<xml>plc</xml>')
  await makeFile(join(root, 'hardware', 'globalHardware.aml'), '<aml/>')

  const outcome = assertEnvelope(
    await executeTool(
      commitTool(),
      { dry_run: false, message: 'feat(hmi): export the start screen', scope: 'hmi' },
      fakeExec(root),
    ),
  )

  assert.equal(outcome.ok, true)
  assert.equal(outcome.data.committed, true)
  assert.match(outcome.data.hash, /^[0-9a-f]{40}$/u)

  const message = (await git(root, ['log', '-1', '--format=%B'])).stdout
  assert.match(message, /^feat\(hmi\): export the start screen$/mu)
  assert.doesNotMatch(message, /^Tia-/mu)

  const files = (await git(root, ['show', '--name-only', '--format=', 'HEAD'])).stdout.trim().split(/\r?\n/u).sort()
  assert.deepEqual(files, ['hmi/screens/0001_Start.xml'], 'only hmi/ is committed')

  const status = (await git(root, ['status', '--porcelain', '--untracked-files=all'])).stdout
  assert.match(status, /source\/PLC1\/blocks\/FB1\.xml/u, 'source/ stays uncommitted')
  assert.match(status, /hardware\/globalHardware\.aml/u, 'hardware/ stays uncommitted')
})

test('the hardware scope commits hardware/ and says the same thing about trailers', async (t) => {
  const root = await workspaceWithArtifacts(t, {
    directory: 'hardware',
    files: { 'globalHardware.aml': '<aml/>', 'HARDWARE-ANALYSIS.md': '# notes\n' },
  })

  const outcome = assertEnvelope(
    await executeTool(
      commitTool(),
      { dry_run: false, message: 'feat(hardware): re-export the AML after adding the ET200', scope: 'hardware' },
      fakeExec(root),
    ),
  )

  assert.equal(outcome.ok, true)
  assert.equal(outcome.data.scope, 'hardware')
  assert.equal(outcome.data.relative, 'hardware')
  assert.equal(outcome.data.committed, true)

  const files = (await git(root, ['show', '--name-only', '--format=', 'HEAD'])).stdout.trim().split(/\r?\n/u).sort()
  assert.deepEqual(files, ['hardware/HARDWARE-ANALYSIS.md', 'hardware/globalHardware.aml'])
  const message = (await git(root, ['log', '-1', '--format=%B'])).stdout
  assert.doesNotMatch(message, /^Tia-/mu)
})

test('a missing artifact directory is artifact_not_found with the command that writes it', async (t) => {
  const root = await workspaceWithArtifacts(t, { directory: 'hmi', files: { 'a.xml': '<xml/>' } })

  const missingHmi = assertEnvelope(
    await executeTool(commitTool(), { message: 'chore: x', scope: 'hmi' }, fakeExec(root)),
  )
  assert.equal(missingHmi.ok, true, 'the directory exists here, so this one plans')

  const missingHardware = assertEnvelope(
    await executeTool(commitTool(), { message: 'chore: x', scope: 'hardware' }, fakeExec(root)),
  )
  assert.equal(missingHardware.ok, false)
  assert.equal(missingHardware.error.code, 'artifact_not_found')
  assert.match(missingHardware.error.message, /hardware_inventory/u)
})

test('a clean artifact directory reports nothing to commit instead of failing', async (t) => {
  const root = await workspaceWithArtifacts(t, { directory: 'hmi', files: { 'a.xml': '<xml/>' } })
  await executeTool(commitTool(), { dry_run: false, message: 'feat(hmi): the export', scope: 'hmi' }, fakeExec(root))

  const plan = assertEnvelope(
    await executeTool(commitTool(), { message: 'feat(hmi): the export', scope: 'hmi' }, fakeExec(root)),
  )
  assert.equal(plan.ok, true)
  assert.equal(plan.data.wouldCommit, false)
  assert.deepEqual(plan.data.paths, [])

  const real = assertEnvelope(
    await executeTool(commitTool(), { dry_run: false, message: 'feat(hmi): the export', scope: 'hmi' }, fakeExec(root)),
  )
  assert.equal(real.ok, true)
  assert.equal(real.data.committed, false)
  assert.equal(real.data.hash, null)
})

test('the version store gains no row for an artifact commit', async (t) => {
  const root = await workspaceWithArtifacts(t, {
    directory: 'hmi',
    files: { 'screens/0001_Start.xml': '<xml>new</xml>' },
  })

  const outcome = assertEnvelope(
    await executeTool(commitTool(), { dry_run: false, message: 'feat(hmi): the export', scope: 'hmi' }, fakeExec(root)),
  )
  assert.equal(outcome.data.committed, true)

  // The store would live in `.dsh/versions.db`; it must not have been created at all,
  // because this path never opens it.
  const { stat } = await import('node:fs/promises')
  await assert.rejects(stat(join(root, '.dsh', 'versions.db')), 'an artifact commit must not open the version store')
})
