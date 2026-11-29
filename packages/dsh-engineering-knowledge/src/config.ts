/**
 * Plugin configuration.
 *
 * Three names decide where this plugin reads and writes inside the user's
 * workspace:
 *
 *   <workspace>/<kb dir>/          the knowledge base (tracked by git)
 *   <workspace>/<source dir>/      the exported source tree (read-only; anchors)
 *   <workspace>/<state dir>/       the derived index (`.dsh/kb/index.json`)
 *
 * The layout belongs to `@automation-suite/engineering-context`; like the other
 * engineering plugins, this one only reads it and never invents a layout. The
 * names are configurable because a user may have moved them, but a value that is
 * not exactly one path segment falls back to the default rather than moving the
 * knowledge base outside the workspace.
 *
 * @module dsh-engineering-knowledge/config
 */

import Schema from '@deepseek-ai/schemastery'

/** The plugin configuration, as the profile sees it. */
export interface PluginConfig {
  /** Knowledge-base directory, relative to the workspace root. */
  kbDirName: string
  /** Exported-source directory, relative to the workspace root. */
  sourceDirName: string
  /** Local-state directory (derived index), relative to the workspace root. */
  stateDirName: string
  /** Refuse paths outside the workspace root. Test harnesses may disable it. */
  requireWorkspace: boolean
}

export const configDefaults: PluginConfig = {
  kbDirName: 'kb',
  sourceDirName: 'source',
  stateDirName: '.dsh',
  requireWorkspace: true,
}

/** Schemastery configuration schema for the plugin consumer. */
export const Config = Schema.object({
  kbDirName: Schema.string().default(configDefaults.kbDirName),
  sourceDirName: Schema.string().default(configDefaults.sourceDirName),
  stateDirName: Schema.string().default(configDefaults.stateDirName),
  requireWorkspace: Schema.boolean().default(configDefaults.requireWorkspace),
})

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])(\..*)?$/iu
const ILLEGAL_NAME = /[<>:"|?*\u0000-\u001f]/u

function directoryName(value: unknown, fallback: string): string {
  if (typeof value !== 'string') return fallback
  const trimmed = value.trim()
  if (trimmed.length === 0 || trimmed === '.' || trimmed === '..') return fallback
  if (/[\\/]/u.test(trimmed)) return fallback
  if (ILLEGAL_NAME.test(trimmed)) return fallback
  if (WINDOWS_RESERVED.test(trimmed)) return fallback
  return trimmed
}

/**
 * Apply defaults and validation to a profile config block.
 *
 * @param config - the validated profile config, or undefined.
 * @returns a complete configuration.
 */
export function resolveConfig(config?: Partial<PluginConfig>): PluginConfig {
  const raw: Partial<PluginConfig> = config ?? {}
  return {
    kbDirName: directoryName(raw.kbDirName, configDefaults.kbDirName),
    sourceDirName: directoryName(raw.sourceDirName, configDefaults.sourceDirName),
    stateDirName: directoryName(raw.stateDirName, configDefaults.stateDirName),
    requireWorkspace: typeof raw.requireWorkspace === 'boolean' ? raw.requireWorkspace : configDefaults.requireWorkspace,
  }
}
