/**
 * Errors that survive the tool boundary as data, not as exceptions.
 *
 * A thrown exception reaches the model as a generic tool failure, which hides
 * the one thing it needs: the code and the remediation. Tool bodies catch these
 * and turn them into `ok: false` outcomes with `{ code, message, details }`.
 *
 * @module dsh-engineering-knowledge/errors
 */

/** A failure with a stable code and optional machine-readable details. */
export class KbError extends Error {
  readonly code: string
  readonly details: unknown

  constructor(code: string, message: string, details?: unknown) {
    super(message)
    this.name = 'KbError'
    this.code = code
    this.details = details
  }
}

/** Reduce anything thrown to `{ code, message, details }`. */
export function describeError(error: unknown): { code: string; message: string; details?: unknown } {
  if (error instanceof KbError) return { code: error.code, message: error.message, details: error.details }
  if (error instanceof Error) {
    const raw = (error as unknown as { code?: unknown }).code
    const code = typeof raw === 'string' ? raw : 'kb_failed'
    return { code, message: error.message }
  }
  return { code: 'kb_failed', message: String(error) }
}
