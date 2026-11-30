/**
 * `project_commit` — record a synced change set in git, with a message that says why.
 *
 * The second half of the two-step version workflow: `project_sync` writes the
 * source tree and leaves it dirty, `project_diff` says what changed, and this tool
 * commits exactly the device directory. Two things are deliberate:
 *
 * - **The message is the caller's.** The plugin cannot know why a block changed;
 *   it only knows the facts it appends as trailers (checksum, state id). An empty
 *   message is refused rather than replaced by a generated one, because a history
 *   of generated subjects is what this tool exists to end.
 * - **It plans by default.** `dry_run` shows the paths, the ledger it would
 *   reference and the exact message (trailers included) before anything is
 *   recorded, so the caller can put that in front of the user first.
 *
 * @module dsh-engineering-context/tools/commit
 */

import type { ToolDefinition, ToolRunContext } from '@deepseek-ai/dsh-tools'

import { engineeringAccess } from '../access.js'
import {
  normalizeCommitScope,
  planArtifactCommit,
  runArtifactCommit,
  type ArtifactCommitResult,
  type ArtifactPlan,
  type CommitScope,
} from '../artifacts.js'
import { normalizeCommitReference, planCommit, runCommit } from '../commit.js'
import { crossCheckDeviceWithTia, resolveDeviceFromDisk, type DeviceInfo } from '../device.js'
import { commitMeta } from '../git.js'
import { resolveScope, type ResolvedScope } from '../scope.js'
import { recordCommitAfterWrite } from '../version/write.js'
import type { ToolDependencies } from './deps.js'
import { defineOutcomeTool, failedOutcome, okOutcome, type EngineeringOutcome } from './outcome.js'

/** The tool name, used by the registrar and the tests. */
export const PROJECT_COMMIT_TOOL = 'project_commit'

const PARAMETERS = {
  message: {
    type: 'string',
    required: true,
    description:
      'The commit message: a subject line saying what changed and why, in the user\'s language, plus an optional body. Required — the ' +
      'tool refuses an empty message instead of inventing one. The plugin appends the `Tia-Op` / `Tia-Checksum` / `Tia-State` trailer ' +
      'block, so do not hand-write those lines; if you pass a message that already carries them (for example the one project_sync ' +
      'suggested) they are kept as they are.',
  },
  dry_run: {
    type: 'boolean',
    description:
      'Default true: report the paths that would be committed, the evidence ledger and the exact message, writing nothing. Pass false ' +
      'only after the user has seen that plan and agreed to it.',
  },
  device: {
    type: 'string',
    description:
      'Optional device name. Needed when source/ holds more than one device tree; the tool never guesses. Matches the TIA device name ' +
      'or the source folder name, case-insensitively.',
  },
  reference: {
    type: 'string',
    description:
      'Optional provenance label for the change, one line, for example "SWT2@4af0a95" when blocks were imported from another ' +
      "workspace. It is appended as a `Reference:` trailer. Use the same value that import_preflight/import_blocks echoed.",
  },
  scope: {
    type: 'string',
    enum: ['source', 'hmi', 'hardware'],
    description:
      "Which directory tree to commit. 'source' (the default) commits source/<device>/ as one version and appends the Tia-* " +
      "trailers. 'hmi' commits hmi/ and 'hardware' commits hardware/, as ordinary commits with no trailers and no version-store " +
      'entry: they carry no evidence ledger, so recording them as versions would insert empty rows into the history. Pass one ' +
      'scope per call — never mix them; the three trees are separate change sets with separate reasons.',
  },
} as const

/**
 * Commit one artifact directory (`hmi/` or `hardware/`).
 *
 * Kept apart from the source path on purpose: an artifact commit has **no**
 * ledger, so it appends no trailer block and records nothing in the version
 * store. Everything it shares with a source commit is the envelope and the
 * "plan first, then the user agrees" two-step.
 *
 * @param dependencies - the plugin dependencies.
 * @param scope - the resolved workspace.
 * @param artifact - which directory to commit.
 * @param message - the caller's message.
 * @param args - the raw tool arguments (only `dry_run` is read here).
 * @param exec - the per-call execution context.
 */
async function artifactCommit(
  dependencies: ToolDependencies,
  scope: ResolvedScope,
  artifact: CommitScope,
  message: string,
  args: { dry_run?: boolean },
  exec: ToolRunContext,
): Promise<EngineeringOutcome> {
  const listed = (paths: readonly string[]): string =>
    paths.length === 0 ? 'none' : `${paths.length} — ${paths.slice(0, 10).join(', ')}${paths.length > 10 ? ', …' : ''}`

  if (args.dry_run !== false) {
    const plan: ArtifactPlan = await planArtifactCommit(scope, artifact as ArtifactPlan['scope'], message)
    const nothing = plan.paths.length === 0
    return okOutcome(
      PROJECT_COMMIT_TOOL,
      scope.view,
      nothing
        ? `Dry run: nothing to commit — ${plan.relative}/ has no uncommitted change.`
        : `Dry run: would commit ${plan.paths.length} path(s) under ${plan.relative}/.`,
      {
        scope: plan.scope,
        paths: plan.paths,
        relative: plan.relative,
        message: plan.message,
        wouldCommit: !nothing,
        trailers: false,
        versionStore: null,
      },
      {
        dryRun: true,
        details: [
          `Scope: ${plan.scope} → ${plan.relative}/`,
          `Paths: ${nothing ? 'none (the directory matches HEAD).' : listed(plan.paths)}`,
          'Trailers: none — an artifact commit carries no Tia-* block and is not a version.',
          '',
          'Message that would be recorded:',
          ...plan.message.split(/\r?\n/u).map((line) => `  ${line}`),
        ],
        warnings: [
          'This commit is an ordinary one: it does not appear in project_history and moves no object in the version store. ' +
            'source/ is committed separately.',
        ],
      },
    )
  }

  const result: ArtifactCommitResult = await runArtifactCommit(
    scope,
    artifact as ArtifactPlan['scope'],
    message,
    exec.signal,
  )
  return okOutcome(
    PROJECT_COMMIT_TOOL,
    scope.view,
    result.commit.committed
      ? `Committed ${result.commit.hash ?? '(unknown)'}: ${result.paths.length} path(s) under ${result.relative}/.`
      : `Nothing to commit: ${result.relative}/ already matched HEAD.`,
    {
      scope: result.scope,
      paths: result.paths,
      relative: result.relative,
      message: result.message,
      committed: result.commit.committed,
      hash: result.commit.hash,
      trailers: false,
      versionStore: null,
    },
    {
      dryRun: false,
      details: [
        `Scope: ${result.scope} → ${result.relative}/`,
        result.commit.committed
          ? `Commit: ${result.commit.hash ?? 'unknown'} (${result.paths.length} path(s)).`
          : 'Commit: nothing to commit.',
        'Version store: not recorded — an artifact commit is not a version.',
      ],
      warnings: [
        'This commit is an ordinary one: it does not appear in project_history and moves no object in the version store. ' +
          'source/ is committed separately.',
      ],
    },
  )
}

/**
 * Build the `project_commit` tool.
 *
 * @param dependencies - the plugin dependencies.
 * @returns a registry-ready definition.
 */
export function commitTool(dependencies: ToolDependencies): ToolDefinition {
  return defineOutcomeTool({
    name: PROJECT_COMMIT_TOOL,
    description:
      'Commit the engineering source tree that project_sync just updated, with a message that says why the change exists. It commits ' +
      'exactly the device directory (never unrelated staged files), refuses an empty message, and refuses to run when there is no ' +
      'evidence ledger to describe (sync first). The device is read from the workspace (the source index, then source/<device>), so ' +
      'TIA does not have to be open; when the interface plugin is present, a different project being open is reported as a warning. ' +
      'Returns the paths, the ledger facts, the final message and the commit hash. Defaults to a plan: pass dry_run=false to create ' +
      'the commit — do that only after the user has seen the plan.',
    parameters: PARAMETERS,
    async execute(args, exec) {
      let scope: ResolvedScope | null = null
      let device: DeviceInfo | null = null
      try {
        scope = await resolveScope(dependencies.ctx, exec, dependencies.config)
        // The scope is read first: an artifact commit has no device, no ledger and
        // no TIA cross-check, so resolving them first would fail a call that is
        // perfectly valid.
        const commitScope: CommitScope = normalizeCommitScope(args.scope)
        const message = typeof args.message === 'string' ? args.message : ''
        if (commitScope !== 'source') return await artifactCommit(dependencies, scope, commitScope, message, args, exec)

        // R1: the device comes from the workspace, not from TIA. Recording history
        // must keep working with TIA closed — or with the interface plugin not
        // installed at all, which is how this workflow runs in CI.
        const requested = typeof args.device === 'string' ? args.device.trim() : ''
        const resolved = await resolveDeviceFromDisk(
          dependencies.config,
          scope.workspace.path,
          requested.length > 0 ? requested : undefined,
        )
        device = resolved.device
        const warnings: string[] = [...resolved.warnings]
        const service = engineeringAccess(dependencies.ctx)
        if (service !== undefined) {
          // Optional cross-check: TIA disagreeing is news, never a refusal.
          warnings.push(...(await crossCheckDeviceWithTia(service, resolved.device, exec.signal)))
        }
        const reference = normalizeCommitReference(args.reference)

        if (args.dry_run !== false) {
          const plan = await planCommit(scope, device, message, reference)
          const nothing = plan.paths.length === 0
          return okOutcome(
            PROJECT_COMMIT_TOOL,
            scope.view,
            nothing
              ? 'Dry run: nothing to commit — the device directory has no uncommitted change.'
              : `Dry run: would commit ${plan.paths.length} path(s) under ${plan.relative}.`,
            {
              device: plan.device,
              deviceOrigin: resolved.origin,
              paths: plan.paths,
              relative: plan.relative,
              evidence: plan.evidence,
              message: plan.message,
              wouldCommit: !nothing,
            },
            {
              dryRun: true,
              warnings,
              details: [
                `PLC: ${plan.device.device} / ${plan.device.software} → ${plan.device.directory}`,
                nothing
                  ? 'Paths: none (the device directory matches HEAD).'
                  : `Paths: ${plan.paths.length} — ${plan.paths.slice(0, 10).join(', ')}${plan.paths.length > 10 ? ', …' : ''}`,
                `Evidence: ${plan.evidence.objects} object(s), state ${plan.evidence.stateId ?? 'unknown'}, checksum ${plan.evidence.plcChecksum ?? 'unknown'}.`,
                '',
                'Message that would be recorded:',
                ...plan.message.split(/\r?\n/u).map((line) => `  ${line}`),
              ],
            },
          )
        }

        const result = await runCommit(scope, device, message, exec, reference)
        let versionNote: string | null = null
        const versionWarnings: string[] = []
        if (result.commit.committed && result.commit.hash !== null) {
          try {
            const meta = await commitMeta(scope.workspace.path, result.commit.hash)
            if (meta !== null) {
              const written = await recordCommitAfterWrite({
                root: scope.workspace.path,
                config: dependencies.config,
                device,
                commit: meta,
                sessionId: null,
                bundleDir: null,
                log: dependencies.log,
              })
              versionNote =
                written === null
                  ? 'already recorded'
                  : written.replayed === true
                    ? 'history replayed (first recording)'
                    : `${written.events} change event(s)`
            }
          } catch (error) {
            versionWarnings.push(
              `The version store was not updated (the commit itself succeeded): ${error instanceof Error ? error.message : String(error)}`,
            )
          }
        }
        return okOutcome(
          PROJECT_COMMIT_TOOL,
          scope.view,
          result.commit.committed
            ? `Committed ${result.commit.hash ?? '(unknown)'}: ${result.paths.length} path(s) under ${result.relative}.`
            : 'Nothing to commit: the device directory already matched HEAD.',
          {
            device: result.device,
            deviceOrigin: resolved.origin,
            paths: result.paths,
            relative: result.relative,
            evidence: result.evidence,
            message: result.message,
            committed: result.commit.committed,
            hash: result.commit.hash,
            versionStore: versionNote,
          },
          {
            dryRun: false,
            warnings: [...warnings, ...versionWarnings],
            details: [
              `PLC: ${result.device.device} / ${result.device.software} → ${result.device.directory}`,
              result.commit.committed
                ? `Commit: ${result.commit.hash ?? 'unknown'} (${result.paths.length} path(s)).`
                : 'Commit: nothing to commit.',
              `Evidence: ${result.evidence.objects} object(s), state ${result.evidence.stateId ?? 'unknown'}.`,
              ...(versionNote === null ? [] : [`Version store: ${versionNote}.`]),
            ],
          },
        )
      } catch (error) {
        return failedOutcome(PROJECT_COMMIT_TOOL, scope?.view ?? null, error, scope?.view.warnings ?? [])
      }
    },
  })
}
