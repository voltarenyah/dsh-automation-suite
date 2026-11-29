/**
 * `engineering-knowledge/read`: retrieval only.
 *
 * Mounted for the Leader and the Expert. `kb_recall` returns summary cards and
 * `kb_read` returns one selected entry; neither writes anything. The Expert gets
 * this row and never `/write` — it can use knowledge, not record it.
 *
 * @module dsh-engineering-knowledge/read-entry
 */

import type { Context } from '@deepseek-ai/cordis'

import { Config, resolveConfig, type PluginConfig } from './config.js'
import { readTool, recallTool, type ToolDependencies } from './tools.js'

/** Plugin identity; a different entry id from the writing half. */
export const name = 'engineering-knowledge-read'

/** The tool registry must exist before `apply` runs. */
export const inject = ['tools']

export { Config }

/**
 * Register the retrieval tools.
 *
 * @param ctx - the plugin context.
 * @param config - the validated profile config, or undefined.
 */
export function apply(ctx: Context, config?: Partial<PluginConfig>): void {
  const settings = resolveConfig(config)
  const log = ctx.logger(name)
  const dependencies: ToolDependencies = { config: settings, log }
  const tools = [recallTool(dependencies), readTool(dependencies)]
  for (const tool of tools) ctx.tools.register(tool)
  log.info(`Registered ${tools.length} knowledge-base read tool(s): ${tools.map((tool) => tool.name).join(', ')}.`)
}

/** Exposed for the tests. */
export { resolveConfig }
export type { PluginConfig }
