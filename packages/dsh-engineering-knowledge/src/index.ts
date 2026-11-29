/**
 * `@automation-suite/engineering-knowledge` — the engineering knowledge base.
 *
 * The package keeps reusable conclusions (device behaviour, block conventions,
 * fault cases, TIA/Openness pitfalls) as anchored, tagged Markdown under
 * `<workspace>/kb/`. The Markdown files are the source of truth;
 * `kb/INDEX.md` and `.dsh/kb/index.json` are derived.
 *
 * **The host row registers no model tools.** A tool registered here would be
 * inherited by every agent, including subagents. The read tools live on
 * `./read` (leader + expert) and the writing tools on `./write` (leader only):
 * the tool surface is the permission boundary (D23).
 *
 * @module dsh-engineering-knowledge
 */

import type { Context } from '@deepseek-ai/cordis'

import { Config, resolveConfig, type PluginConfig } from './config.js'

/** Plugin identity; the loader uses it as the entry id in the profile tree. */
export const name = 'engineering-knowledge'

export { Config }

/**
 * Host row: no resources, no services, no model tools.
 *
 * It exists so the bundle has an anchor row and so the profile tree shows the
 * plugin as loaded. All behaviour is on the `/read` and `/write` rows.
 *
 * @param ctx - the plugin context.
 * @param config - the validated profile config, or undefined.
 */
export function apply(ctx: Context, config?: Partial<PluginConfig>): void {
  const settings = resolveConfig(config)
  ctx.logger(name).info(
    `Knowledge base at <workspace>/${settings.kbDirName}/ (anchors against <workspace>/${settings.sourceDirName}/). ` +
      'No model tools are registered on this row: read tools are on /read, write tools on /write.',
  )
}

/** Exposed for the tests. */
export { resolveConfig }
export type { PluginConfig }
