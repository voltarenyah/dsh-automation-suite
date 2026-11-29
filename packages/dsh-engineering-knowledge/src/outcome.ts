/**
 * The shared tool envelope.
 *
 * Every tool answers with the same shape: a one-line summary, a bounded set of
 * detail lines, the structured payload, and any failure **as data** (`ok: false`
 * plus a coded error). The model only sees the rendered text, so the text is
 * deliberately bounded and the payload never leaks into it.
 *
 * @module dsh-engineering-knowledge/outcome
 */

import {
  defineTool,
  type InferArgs,
  type JsonValue,
  type ParameterSchemaSpec,
  type ToolDefinition,
  type ToolRunContext,
} from '@deepseek-ai/dsh-tools'

import { describeError } from './errors.js'

export const MAX_DETAIL_LINES = 40
export const MAX_LISTED = 20

export interface Outcome {
  ok: boolean
  tool: string
  dryRun: boolean
  summary: string
  details: string[]
  data: unknown
  warnings: string[]
  error: { code: string; message: string; details?: unknown } | null
}

export const OUTCOME_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  description: 'Outcome of one knowledge-base call: what it did, the bounded details, and any failure as data.',
  properties: {
    ok: { type: 'boolean', required: true },
    tool: { type: 'string', required: true },
    dryRun: { type: 'boolean', required: true },
    summary: { type: 'string', required: true },
    details: { type: 'array', required: true, items: { type: 'string' } },
    data: { type: 'json' },
    warnings: { type: 'array', required: true, items: { type: 'string' } },
    error: { type: 'json' },
  },
} as const

export function toJson(value: unknown): JsonValue {
  if (value === null || typeof value === 'string' || typeof value === 'boolean') return value
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (Array.isArray(value)) return value.map((entry) => toJson(entry))
  if (typeof value === 'object') {
    const result: { [key: string]: JsonValue } = {}
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      if (entry === undefined) continue
      result[key] = toJson(entry)
    }
    return result
  }
  return null
}

export function okOutcome(
  tool: string,
  summary: string,
  data: unknown,
  options: { details?: string[]; warnings?: string[]; dryRun?: boolean } = {},
): Outcome {
  return {
    ok: true,
    tool,
    dryRun: options.dryRun === true,
    summary,
    details: options.details ?? [],
    data,
    warnings: options.warnings ?? [],
    error: null,
  }
}

export function failedOutcome(tool: string, error: unknown, warnings: string[] = []): Outcome {
  const failure = describeError(error)
  return {
    ok: false,
    tool,
    dryRun: true,
    summary: `${failure.code}: ${failure.message}`,
    details: [],
    data: null,
    warnings,
    error: { code: failure.code, message: failure.message, details: toJson(failure.details) },
  }
}

function asJson(outcome: Outcome): {
  ok: boolean
  tool: string
  dryRun: boolean
  summary: string
  details: string[]
  data: JsonValue
  warnings: string[]
  error: JsonValue
} {
  return {
    ok: outcome.ok,
    tool: outcome.tool,
    dryRun: outcome.dryRun,
    summary: outcome.summary,
    details: [...outcome.details],
    data: toJson(outcome.data),
    warnings: [...outcome.warnings],
    error: toJson(outcome.error),
  }
}

/** Render the model-facing text: summary, bounded details, warnings, error. */
export function renderOutcome(outcome: Outcome): string {
  const lines: string[] = [`${outcome.tool}: ${outcome.summary}`]
  lines.push(...outcome.details.slice(0, MAX_DETAIL_LINES))
  if (outcome.details.length > MAX_DETAIL_LINES) lines.push(`… ${outcome.details.length - MAX_DETAIL_LINES} more detail line(s) omitted`)
  if (outcome.warnings.length > 0) {
    lines.push(`Warnings (${outcome.warnings.length}):`)
    for (const warning of outcome.warnings.slice(0, MAX_LISTED)) lines.push(`  - ${warning}`)
  }
  if (outcome.error !== null) {
    lines.push(`Error: ${outcome.error.code} — ${outcome.error.message}`)
    const details = outcome.error.details
    if (details !== null && details !== undefined && typeof details === 'object' && !Array.isArray(details)) {
      for (const [key, entry] of Object.entries(details as Record<string, unknown>)) {
        lines.push(`  ${key}: ${typeof entry === 'string' ? entry : JSON.stringify(entry)}`)
      }
    }
  }
  return lines.join('\n')
}

/** Build one tool over the shared envelope. */
export function defineKbTool<const S extends ParameterSchemaSpec>(options: {
  readonly name: string
  readonly description: string
  readonly parameters: S
  execute(args: InferArgs<S>, exec: ToolRunContext): Promise<Outcome>
}): ToolDefinition {
  return defineTool({
    name: options.name,
    description: options.description,
    parameters: options.parameters,
    output: {
      schema: OUTCOME_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: renderOutcome(value as unknown as Outcome) }],
    },
    execute: async (args, exec) => asJson(await options.execute(args, exec)),
  })
}
