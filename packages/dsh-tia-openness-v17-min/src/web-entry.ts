/**
 * The `/web` row: AWP user-page generation and checking as a Loader entry of their own.
 *
 * The row is the third of the package's tool rows (`/tools` for PLC, `/hmi` for classic HMI,
 * `/web` for S7-1500 user pages) and the first that needs **nothing** from the host row. Its
 * three tools decide questions that are answerable from text alone:
 *
 * - would the CPU's compiler accept this page (a rule set that reports nothing when violated);
 * - can a web page read these tags, given the exported block flags;
 * - generate a page, and prove it passes both of the above.
 *
 * That is why this row declares no `inject` for the controller seam: a session can generate and
 * check pages on a machine where TIA Portal is not installed and no project is open. The seam
 * becomes necessary only for the half that does not exist yet — turning pages into Web DBs via
 * `WebserverUserDefinedPages.GenerateBlocks` — and that belongs to a later slice, after a real
 * web-server download can be tested.
 *
 * Keeping the row separate from `/tools` is still the point of the `/tools` split: a preset that
 * declares this row hands out page generation without handing out PLC writes.
 *
 * @module @automation-suite/tia-openness-v17/web-entry
 */

import type { Context } from '@deepseek-ai/cordis'

import { registerWebTools } from './web/tools.js'

/**
 * Loader entry id of the web row.
 *
 * Distinct from the host row's `tia-openness-v17`, the PLC row's `tia-openness-v17-tools` and the
 * HMI row's `tia-openness-v17-hmi`, so a profile can declare, disable or move all four rows
 * independently.
 */
export const name = 'tia-openness-v17-web'

/**
 * Only the tool registry, on purpose.
 *
 * The HMI row waits for `tiaOpennessRuntime` because it drives the controller; this row drives
 * nothing, so requiring the seam would make page generation impossible in exactly the session
 * that needs it most: one without TIA Portal, or one whose controller failed to start.
 */
export const inject = ['tools']

/**
 * Registers the AWP tools.
 *
 * @param ctx - the web row's context; `ctx.tools` receives the definitions.
 * @param _config - accepted for the loader's calling convention and ignored: this row has no
 *   settings of its own.
 */
export function apply(ctx: Context, _config?: unknown): void {
  const log = ctx.logger(name)

  const registered = registerWebTools(ctx, { verbose: false, log })

  log.info(
    `Registered ${registered.length} AWP web-page tools (${registered.join(', ')}); ` +
      'they are purely local — no controller, no TIA Portal, no PLC.',
  )
}
