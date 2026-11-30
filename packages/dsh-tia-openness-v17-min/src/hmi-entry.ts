/**
 * The `/hmi` row: the classic-HMI tools as a Loader entry of their own (decision D44).
 *
 * HMI is the plugin's third capability group, and it follows the two-row pattern the
 * `/tools` row already established: the host row owns the controller subprocess, the
 * `engineeringAccess` service and the bundled skills, while this row only registers tool
 * bodies against the host row's internal `tiaOpennessRuntime` seam. That is what lets a
 * preset hand out HMI without handing out PLC write tools, and it is why this row owns no
 * process: a second `ControllerProcess` would be a second TIA Portal session, which
 * Openness does not allow.
 *
 * The tools themselves live in `src/hmi/tools.ts`, never in `src/tools.ts` — that file is
 * already 193 KB and D31 §4 names it as the reason new capabilities get their own module.
 *
 * `inject` holds the row until both the tool registry and the runtime seam exist, so a
 * composition may declare this row before the host row without racing it. A profile that
 * does not declare this row has no HMI tool at all, which is how a "PLC only" agent is
 * expressed.
 *
 * @module @automation-suite/tia-openness-v17/hmi-entry
 */

import type { Context } from '@deepseek-ai/cordis'

import { registerHmiTools } from './hmi/tools.js'
import { tiaOpennessRuntimeOf, TIA_RUNTIME_SERVICE } from './runtime-service.js'

/**
 * Loader entry id of the HMI row.
 *
 * Distinct from the host row's `tia-openness-v17` and the PLC tool row's
 * `tia-openness-v17-tools`, so a profile can declare, disable or move the three rows
 * independently.
 */
export const name = 'tia-openness-v17-hmi'

/**
 * The tool registry is where the tools are registered; `tiaOpennessRuntime` is the host
 * row's seam to the controller. Declaring both makes the loader wait for them instead of
 * failing, whatever the composition order.
 */
export const inject = ['tools', TIA_RUNTIME_SERVICE]

/**
 * Registers the classic-HMI tools against the host row's runtime seam.
 *
 * @param ctx - the HMI row's context; `ctx.tools` receives the definitions.
 * @param _config - accepted for the loader's calling convention and ignored: every
 *   setting belongs to the host row, which the profile configures once.
 */
export function apply(ctx: Context, _config?: unknown): void {
  const runtime = tiaOpennessRuntimeOf(ctx)
  const log = ctx.logger(name)

  const registered = registerHmiTools(ctx, {
    request: runtime.request,
    status: runtime.status,
    verbose: runtime.verbose,
    log,
  })

  log.info(
    `Registered ${registered.length} classic-HMI tools (${registered.join(', ')}); ` +
      `the controller subprocess and the engineeringAccess service are owned by the host row.`,
  )
}
