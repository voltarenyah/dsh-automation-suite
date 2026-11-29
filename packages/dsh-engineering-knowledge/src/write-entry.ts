/**
 * `engineering-knowledge/write`: recording and lifecycle.
 *
 * Mounted for the Leader only. `kb_propose` writes a `draft`,
 * `kb_set_status` promotes (after user confirmation) or archives, and
 * `kb_reindex` rebuilds the derived index. Keeping these on their own row is
 * deliberate: handing out "read the knowledge" must not hand out "write the
 * knowledge" (D23).
 *
 * @module dsh-engineering-knowledge/write-entry
 */

import type { Context } from '@deepseek-ai/cordis'

import { Config, resolveConfig, type PluginConfig } from './config.js'
import { proposeTool, reindexTool, setStatusTool, type ToolDependencies } from './tools.js'

/** Plugin identity; this is a different entry id from the read half. */
export const name = 'engineering-knowledge-write'

/** The tool registry must exist before `apply` runs. */
export const inject = ['tools']

export { Config }

/**
 * Register the writing tools.
 *
 * @param ctx - the plugin context.
 * @param config - the validated profile config, or undefined.
 */
export function apply(ctx: Context, config?: Partial<PluginConfig>): void {
  const settings = resolveConfig(config)
  const log = ctx.logger(name)
  const dependencies: ToolDependencies = { config: settings, log }
  const tools = [proposeTool(dependencies), setStatusTool(dependencies), reindexTool(dependencies)]
  for (const tool of tools) ctx.tools.register(tool)
  log.info(
    `Registered ${tools.length} knowledge-base writing tool(s): ${tools.map((tool) => tool.name).join(', ')}. ` +
      `Entries are written to <workspace>/${settings.kbDirName}/; new entries are drafts until confirmed.`,
  )
}

/** Exposed for the tests. */
export { resolveConfig }
export type { PluginConfig }
