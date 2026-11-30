/**
 * The workspace artifacts that are versioned beside `source/` but are **not**
 * part of the version history.
 *
 * Two directories live in a workspace that this plugin now commits on request:
 *
 *   <workspace>/hmi/        the classic-HMI export tree (`@automation-suite/tia-openness-v17`
 *                           `hmi_export`, one subdirectory per family)
 *   <workspace>/hardware/   the hardware configuration export (AML) and the notes
 *                           written about it by people
 *
 * They are text artifacts worth a history, so they are committed — but they carry
 * no `_evidence.json`, so a commit of one of them must **not** be mistaken for a
 * `source/` version. That distinction is the whole point of this module:
 *
 * - no `Tia-Op` / `Tia-Checksum` / `Tia-State` trailers: those describe a PLC
 *   ledger state, and an artifact commit has none. Writing them would make
 *   `project_version_reindex` (which replays `source/<device>/_evidence.json` per
 *   commit) record an empty pseudo-version for every artifact commit.
 * - no version-store record: the store indexes changed objects, and an artifact
 *   commit changes no object.
 *
 * The directory names are the same constants the interface plugin uses
 * (`packages/dsh-tia-openness-v17-min/src/tools.ts` `HARDWARE_DIR_NAME` and the
 * `hmi_export` default), so they are spelled once here and never configured: a
 * configurable name would let the two plugins disagree about where the tree is.
 *
 * @module dsh-engineering-version-control/artifacts
 */

import { stat } from 'node:fs/promises'
import { join } from 'node:path'

import { EngineeringContextError } from './errors.js'
import { commitPaths, ensureRepository, gitPath, porcelainPaths, statusPaths, type GitCommit } from './git.js'
import { withLock } from './lock.js'
import type { ResolvedScope } from './scope.js'
import { normalizeCommitMessage } from './commit.js'

/** The classic-HMI export tree, relative to the workspace root. */
export const HMI_DIR_NAME = 'hmi'

/** The hardware configuration export, relative to the workspace root. */
export const HARDWARE_DIR_NAME = 'hardware'

/** A directory this tool can commit independently of the PLC source tree. */
export type ArtifactScope = typeof HMI_DIR_NAME | typeof HARDWARE_DIR_NAME

/** The `scope` values `project_commit` accepts. */
export const COMMIT_SCOPES = ['source', HMI_DIR_NAME, HARDWARE_DIR_NAME] as const

/** One accepted `scope` value. */
export type CommitScope = (typeof COMMIT_SCOPES)[number]

/**
 * Narrow a raw `scope` argument.
 *
 * @param value - the raw tool argument.
 * @returns the scope; `source` when nothing usable was supplied.
 * @throws {EngineeringContextError} `invalid_argument` for an unknown value.
 */
export function normalizeCommitScope(value: unknown): CommitScope {
  if (value === undefined || value === null) return 'source'
  if (typeof value !== 'string') {
    throw new EngineeringContextError('invalid_argument', '`scope` must be a string.', { parameter: 'scope' })
  }
  const trimmed = value.trim().toLowerCase()
  if (trimmed.length === 0) return 'source'
  if ((COMMIT_SCOPES as readonly string[]).includes(trimmed)) return trimmed as CommitScope
  throw new EngineeringContextError(
    'invalid_argument',
    `\`scope\` must be one of ${COMMIT_SCOPES.join(', ')}; received ${JSON.stringify(value)}.`,
    { parameter: 'scope', value, accepted: [...COMMIT_SCOPES] },
  )
}

/** What one artifact commit would record. */
export interface ArtifactPlan {
  /** `hmi` or `hardware`. */
  scope: ArtifactScope
  /** The directory relative to the workspace root, as git spells it. */
  relative: string
  /** Workspace-relative paths that are dirty inside it. */
  paths: string[]
  /**
   * The message that would be recorded: the caller's, byte for byte.
   *
   * Deliberately without a trailer block — see the module comment.
   */
  message: string
}

/** What a completed artifact commit did. */
export interface ArtifactCommitResult extends ArtifactPlan {
  commit: GitCommit
}

/**
 * Whether a directory exists.
 *
 * @param path - the absolute path to test.
 */
async function directoryExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

/**
 * Read what a commit of one artifact directory would record.
 *
 * @param scope - the resolved workspace.
 * @param artifact - which directory to commit.
 * @param message - the caller's message; normalised here so a bad message fails before any write.
 * @returns the plan; `paths` empty means there is nothing to commit.
 * @throws {EngineeringContextError} when the directory is absent, the message is invalid, or the
 *   workspace is not a git repository.
 */
export async function planArtifactCommit(
  scope: ResolvedScope,
  artifact: ArtifactScope,
  message: string,
): Promise<ArtifactPlan> {
  const root = scope.workspace.path
  const normalized = normalizeCommitMessage(message)
  const directory = join(root, artifact)
  if (!(await directoryExists(directory))) {
    throw new EngineeringContextError(
      'artifact_not_found',
      `There is no ${artifact}/ directory in this workspace, so there is nothing to commit. ` +
        (artifact === HMI_DIR_NAME
          ? 'Run hmi_export with dry_run=false first: it writes the tree this commits.'
          : 'Run hardware_inventory with dry_run=false first: it writes the AML this commits.'),
      { scope: artifact, directory },
    )
  }

  // `ensureRepository` refuses rather than creating one, so a workspace without
  // history is an error with a next action, not an empty plan.
  await ensureRepository(root)
  const relative = gitPath(root, directory)
  // `untrackedAll` on purpose: a first export is entirely untracked, and git would
  // otherwise report the whole tree as one `hmi/` line — a plan the user cannot read.
  const paths = porcelainPaths(await statusPaths(root, [relative], { untrackedAll: true }))
  return { scope: artifact, relative, paths, message: normalized }
}

/**
 * Commit exactly one artifact directory.
 *
 * @param scope - the resolved workspace.
 * @param artifact - which directory to commit.
 * @param message - the caller's message, recorded without trailers.
 * @param signal - the per-call cancellation signal.
 * @returns the plan plus what the commit did; `commit.committed` is false when nothing was dirty.
 */
export async function runArtifactCommit(
  scope: ResolvedScope,
  artifact: ArtifactScope,
  message: string,
  signal: AbortSignal,
): Promise<ArtifactCommitResult> {
  return await withLock(
    scope.workspace.path,
    'commit',
    async () => {
      const plan = await planArtifactCommit(scope, artifact, message)
      if (signal.aborted) {
        throw new EngineeringContextError('invalid_argument', 'The commit was cancelled before it ran.', {
          reason: 'cancelled',
        })
      }
      if (plan.paths.length === 0) {
        return { ...plan, commit: { committed: false, hash: null } }
      }
      const commit = await commitPaths(scope.workspace.path, [plan.relative], plan.message)
      return { ...plan, commit }
    },
    scope.config.stateDirName,
  )
}
