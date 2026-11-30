/**
 * Plugin configuration.
 *
 * Three directory names decide **where this plugin writes inside the user's
 * workspace** (docs/PATH-RULES.md §2):
 *
 *   <workspace>/<tia dir>/       the project TIA saved into the workspace
 *   <workspace>/<source dir>/    the rebuilt source tree of that project
 *   <workspace>/<state dir>/local/   the lock and STAGE (never committed)
 *
 * Neither carries a project name: one workspace manages one project
 * (docs/decisions.md D23).
 *
 * Because they decide every write, `resolveConfig` validates them instead of
 * trusting them: a value containing a separator or `..` would move every write.
 * Every field has a default, so a profile may insert this bundle without any
 * `config` block at all, and `resolveConfig` re-applies the same defaults and the
 * same checks the schema does, so the plugin behaves identically when a test
 * harness constructs it.
 *
 * @module dsh-engineering-context/config
 */

import { join } from 'node:path'

import Schema from '@deepseek-ai/schemastery'

/** The plugin configuration, as the profile sees it. */
export interface PluginConfig {
  /** Directory holding the TIA projects saved into this workspace, relative to its root. */
  tiaDirName: string
  /** Directory holding the source trees rebuilt from those projects, relative to the workspace root. */
  sourceDirName: string
  /**
   * Local state directory (lock, STAGE). It is never committed: a sync's evidence
   * and manifest are committed with the XML, but the temporary stage is not.
   */
  stateDirName: string
  /** Directory holding handoff packages (archives and their records), relative to the workspace root. */
  handoffDirName: string
  /**
   * When true (the default) any path outside the workspace root is refused.
   * Only a test harness has a reason to set it to false.
   */
  requireWorkspace: boolean
}

/** Default values, applied both by the schema and by {@link resolveConfig}. */
export const configDefaults: PluginConfig = {
  tiaDirName: 'tia',
  sourceDirName: 'source',
  stateDirName: '.dsh',
  handoffDirName: 'handoff',
  requireWorkspace: true,
}

/** Schemastery configuration schema for the plugin consumer. */
export const Config = Schema.object({
  tiaDirName: Schema.string().default(configDefaults.tiaDirName),
  sourceDirName: Schema.string().default(configDefaults.sourceDirName),
  stateDirName: Schema.string().default(configDefaults.stateDirName),
  handoffDirName: Schema.string().default(configDefaults.handoffDirName),
  requireWorkspace: Schema.boolean().default(configDefaults.requireWorkspace),
})

/**
 * Device names Windows reserves in every directory, with or without an
 * extension: `nul\.gitignore` is not a file one can create.
 */
const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/iu

/**
 * A directory name must be exactly one path segment.
 *
 * Anything else (a separator, a drive letter, `..`, a Windows-reserved
 * character or device name, an empty string) falls back to the default:
 * silently reinterpreting it would put this plugin's writes somewhere the user
 * did not choose, and rejecting the whole config would make the plugin
 * unloadable over a typo.
 *
 * @param value - whatever the caller supplied.
 * @param fallback - the default to use when the value is unusable.
 * @returns a single safe path segment.
 */
function segment(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (trimmed.length === 0) return fallback
  if (trimmed === '.' || trimmed === '..') return fallback
  if (/[\\/]/u.test(trimmed)) return fallback
  if (/[:*?"<>|]/u.test(trimmed)) return fallback
  // Windows silently strips a trailing dot or space, which would make the
  // configured name and the directory on disk disagree.
  if (trimmed.endsWith('.')) return fallback
  const base = trimmed.split('.')[0] ?? trimmed
  if (WINDOWS_RESERVED.test(base)) return fallback
  return trimmed
}

/**
 * Normalizes whatever the loader (or a test) handed to `apply` into a complete,
 * range-checked configuration.
 *
 * @param config - the raw config, or undefined when the profile inserts the
 *   bundle without a config block.
 * @returns a complete configuration.
 */
export function resolveConfig(config?: Partial<PluginConfig>): PluginConfig {
  const source = config ?? {}
  return {
    tiaDirName: segment(source.tiaDirName, configDefaults.tiaDirName),
    sourceDirName: segment(source.sourceDirName, configDefaults.sourceDirName),
    stateDirName: segment(source.stateDirName, configDefaults.stateDirName),
    handoffDirName: segment(source.handoffDirName, configDefaults.handoffDirName),
    requireWorkspace:
      typeof source.requireWorkspace === 'boolean' ? source.requireWorkspace : configDefaults.requireWorkspace,
  }
}

/**
 * Absolute directory the project of this workspace belongs in.
 *
 * It carries the **workspace's** name, not the engineering project's: TIA names a
 * project after the directory it is saved into (measured on a live project), so a
 * deterministic directory name is what keeps the saved project's name stable and
 * known before the project is ever opened — and it is why the name can be recorded
 * before TIA reports anything.
 *
 * @param config - the resolved configuration.
 * @param workspaceRoot - the canonical workspace root.
 * @param workspaceName - the workspace's display name (its title, or its folder name).
 */
export function projectDirectoryPath(config: PluginConfig, workspaceRoot: string, workspaceName: string): string {
  return join(workspaceRoot, config.tiaDirName, workspaceName)
}

/**
 * Absolute directory the rebuilt source tree of the project belongs in.
 * @param config - the resolved configuration.
 * @param workspaceRoot - the canonical workspace root.
 */
export function sourceDirectoryPath(config: PluginConfig, workspaceRoot: string): string {
  return join(workspaceRoot, config.sourceDirName)
}

/**
 * The tool's own index of the source tree: which project it belongs to, and what
 * the last export produced.
 *
 * It is what makes "one workspace, one project" checkable instead of aspirational:
 * the tool reads it before writing and refuses when it names another project.
 *
 * @param config - the resolved configuration.
 * @param workspaceRoot - the canonical workspace root.
 */
export function sourceIndexPath(config: PluginConfig, workspaceRoot: string): string {
  return join(workspaceRoot, config.sourceDirName, SOURCE_INDEX_FILE)
}

/** File name of the tool's own index, inside the source directory. */
export const SOURCE_INDEX_FILE = '_dsh-engineering-context.json'

/**
 * The `.gitignore` line that keeps the source index out of version control.
 *
 * The index is a **local hint**, not project identity: it records absolute
 * machine paths (`savedAs`, the retrieved archive under the DSH home, each
 * device directory) and is rewritten by `handoff_import`, so committing it would
 * put this machine's paths in the history and leave every import as an
 * uncommitted change. Readers already treat it as a hint and fall back to
 * `source/<device>/_evidence.json`, so a fresh clone can rebuild it with
 * `create_engineering_project`.
 *
 * @param config - the resolved configuration.
 */
export function sourceIndexIgnoreRule(config: PluginConfig): string {
  return `${config.sourceDirName}/${SOURCE_INDEX_FILE}`
}

/** Name of the per-device evidence ledger and inventory, relative to the device directory. */
export const EVIDENCE_FILE = '_evidence.json'
export const MANIFEST_FILE = '_manifest.json'

/**
 * The local state root (lock, STAGE) of this workspace.
 *
 * It is deliberately outside `source/`: the stage is a temporary artefact and
 * must never be committed, while the source tree is exactly what is committed.
 */
export function localStateDirectoryPath(config: PluginConfig, workspaceRoot: string): string {
  return join(workspaceRoot, config.stateDirName, 'local')
}

/** The root below which one directory per sync operation is created. */
export function stageRootPath(config: PluginConfig, workspaceRoot: string): string {
  return join(localStateDirectoryPath(config, workspaceRoot), 'stage')
}

/** The evidence ledger of one device directory. */
export function evidencePathForDevice(deviceDir: string): string {
  return join(deviceDir, EVIDENCE_FILE)
}

/** The manifest of one device directory. */
export function manifestPathForDevice(deviceDir: string): string {
  return join(deviceDir, MANIFEST_FILE)
}

/**
 * The `.gitignore` line that keeps the saved projects out of version control.
 *
 * A TIA project is binary, so versioning it would only ever report "changed"
 * (`docs/PATH-RULES.md` §6.1); the rebuilt source tree under
 * `<source dir>/` is the text artifact that belongs in git.
 *
 * @param config - the resolved configuration.
 */
export function tiaIgnoreRule(config: PluginConfig): string {
  return `${config.tiaDirName}/`
}

/**
 * The `.gitignore` line that keeps the temporary sync state out of version control.
 *
 * The lock and the STAGE directory (docs/PATH-RULES.md §2) are local runtime
 * artifacts: the scan writes them, the sync deletes them, and a crash may leave
 * one behind — none of that belongs in a commit.
 *
 * @param config - the resolved configuration.
 */
export function stateIgnoreRule(config: PluginConfig): string {
  return `${config.stateDirName}/local/`
}

/**
 * The `.gitignore` line that keeps the plugin's local state out of version
 * control.
 *
 * `.dsh/` holds everything this plugin derives per machine: the lock and STAGE,
 * the version store, temporary exports and the document index. None of it is a
 * source artifact — the store is rebuilt from git history
 * (`project_version_reindex`), and design documents belong in the workspace's own
 * `docs/` directory (index them with `project_doc_index(dir: "docs")`).
 */
export function versionIgnoreRule(config: PluginConfig): string {
  return `${config.stateDirName}/`
}

/**
 * The directory the engineering-graph plugin writes one database per device into,
 * beside the source tree (`<project root>/knowledge/<device>/<device>_knowledge.db`,
 * distribution D20, `docs/decisions.md`).
 *
 * It is **not** configurable here: the layout belongs to the plugin that writes
 * it (and the `knowledgeGraph` service derives it from the device directory this
 * plugin passes). This plugin only needs the name to keep the databases out of
 * version control.
 */
export const KNOWLEDGE_DIR_NAME = 'knowledge'

/**
 * The `.gitignore` line that keeps generated knowledge databases out of git.
 *
 * The trailing `*` is deliberate: it covers SQLite's own side files
 * (`<db>-wal`, `<db>-shm`, `<db>-journal`), which a killed or timed-out ingest
 * can leave behind next to the database. Only database files are ignored, not
 * `knowledge/` itself: the directory is where the graph plugin puts everything it
 * generates per device, and a future text artifact there has as much right to be
 * versioned as the source tree beside it.
 */
export function knowledgeIgnoreRule(): string {
  return `${KNOWLEDGE_DIR_NAME}/**/*.db*`
}


/**
 * Absolute directory holding the handoff packages of this workspace.
 *
 * It is a **visible** top-level directory (default `handoff/`), not the hidden
 * `.dsh/local/` state: the archive is a deliverable the user has to find and
 * send, while the local state is runtime scratch. One subdirectory per handoff
 * keeps the package, its record and the human instructions together.
 *
 * @param config - the resolved configuration.
 * @param workspaceRoot - the canonical workspace root.
 */
export function handoffDirectoryPath(config: PluginConfig, workspaceRoot: string): string {
  return join(workspaceRoot, config.handoffDirName)
}

/**
 * The `.gitignore` line that keeps handoff packages out of version control.
 *
 * The `.zap17` archive is a delivered binary, and `handoff.json` carries machine
 * paths that are only meaningful on this machine. The durable provenance is the
 * marker inside the archive plus the git commit, not this directory.
 *
 * @param config - the resolved configuration.
 */
export function handoffIgnoreRule(config: PluginConfig): string {
  return `${config.handoffDirName}/`
}

/**
 * Directory holding the hardware configuration export, relative to the workspace.
 *
 * Not configurable, and deliberately so: `@automation-suite/tia-openness-v17`
 * resolves `export_hardware_config`'s default here (`HARDWARE_DIR_NAME` in its
 * `src/tools.ts`). A configurable spelling would let the two plugins disagree
 * about where the AML is, and the readers would silently see nothing.
 */
export const HARDWARE_DIR_NAME = 'hardware'

/**
 * The `.gitignore` line that keeps the hardware export **log** out of git.
 *
 * The AML itself is versioned: it is the only textual snapshot of the hardware
 * configuration, so a change to a module or an address is worth a diff. The log
 * beside it is TIA's own console output — it changes on every export, says
 * nothing about the configuration, and would turn each export into noise.
 */
export function hardwareLogIgnoreRule(): string {
  return `${HARDWARE_DIR_NAME}/*.log`
}
