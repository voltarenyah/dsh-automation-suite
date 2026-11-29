/**
 * The knowledge-base file format: flat front matter, anchors, tags, sections.
 *
 * The format is deliberately boring so it stays readable in a diff and needs no
 * YAML dependency: `key: value` and inline lists `[a, b]`, no nesting, no
 * multi-line blocks. `scripts/kb.mjs` implements the same rules for the
 * pre-plugin workflow; keep the two in step (docs/knowledgebase-plan.md §3).
 *
 * @module dsh-engineering-knowledge/frontmatter
 */

import { existsSync } from 'node:fs'
import { join } from 'node:path'

/** One validation or warning line. */
export interface Issue {
  code: string
  message: string
}

/** A parsed front matter value: a scalar or an inline list. */
export type FieldValue = string | string[]

/** Parsed front matter plus the body. */
export interface ParsedFile {
  data: Record<string, FieldValue> | null
  body: string
  errors: Issue[]
}

export const KINDS = ['program-note', 'fault-case', 'device-note', 'tia-note'] as const
export const STATUSES = ['draft', 'active', 'archived'] as const
export const CONFIDENCES = ['verified', 'observed', 'hypothesis'] as const
export const BLOCK_TYPES = ['OB', 'FB', 'FC', 'DB', 'UDT'] as const

export const REQUIRED_FIELDS = [
  'title',
  'summary',
  'kind',
  'status',
  'confidence',
  'created',
  'updated',
  'tags',
  'anchors',
] as const

const RESERVED_V1_ANCHORS = new Set(['dev', 'block'])
const RESERVED_LATER_ANCHORS = new Set(['net', 'sym', 'hw'])
const TAG_RE = /^([a-z][a-z0-9-]*):([A-Za-z0-9_.-]+)$/u
const ANCHOR_RE = /^([a-z]+):(.+)$/u
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u

/** One device ledger row, reduced to what anchors need. */
export interface EvidenceObject {
  readonly category?: unknown
  readonly name?: unknown
  readonly fingerprint?: unknown
  readonly contentHash?: unknown
}

/** What a ledger lookup can say. */
export interface Evidence {
  status: 'ok' | 'missing' | 'invalid'
  objects: EvidenceObject[]
  tombstones: EvidenceObject[]
}

/** Parsed `_vocab.yml`. */
export interface Vocab {
  prefixes: Map<string, { free: boolean; values: Set<string> }>
}

/** Everything validation needs to look outside the file. */
export interface ValidateEnv {
  sourceDir: string
  sourceExists: boolean
  vocab: Vocab | null
  evidence: (device: string) => Evidence
}

function unquote(text: string): string {
  if (text.length >= 2) {
    const first = text[0]
    const last = text[text.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return text.slice(1, -1).replace(/\\(["'])/gu, '$1')
    }
  }
  return text
}

function splitList(text: string): string[] {
  const items: string[] = []
  let current = ''
  let quote: string | null = null
  for (const char of text) {
    if (quote !== null) {
      current += char
      if (char === quote) quote = null
      continue
    }
    if (char === '"' || char === "'") {
      quote = char
      current += char
      continue
    }
    if (char === ',') {
      items.push(current)
      current = ''
      continue
    }
    current += char
  }
  items.push(current)
  return items.map((item) => item.trim()).filter((item) => item.length > 0).map(unquote)
}

function parseScalar(text: string): FieldValue {
  if (text === '') return ''
  if (text.startsWith('[') && text.endsWith(']')) return splitList(text.slice(1, -1))
  return unquote(text)
}

/**
 * Parse the constrained front matter.
 *
 * @param text - the whole file.
 * @returns the parsed data, the body, and any syntax errors.
 */
export function parseFrontMatter(text: string): ParsedFile {
  const errors: Issue[] = []
  const lines = text.split(/\r?\n/u)
  if ((lines[0] ?? '').trim() !== '---') {
    return { data: null, body: text, errors: [{ code: 'E_FRONT_MATTER_MISSING', message: 'file must start with ---' }] }
  }
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) {
    return { data: null, body: text, errors: [{ code: 'E_FRONT_MATTER_UNCLOSED', message: 'front matter has no closing ---' }] }
  }
  const data: Record<string, FieldValue> = {}
  for (let index = 1; index < end; index += 1) {
    const line = lines[index] ?? ''
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    if (/^\s/u.test(line)) {
      errors.push({ code: 'E_FRONT_MATTER_NESTED', message: `line ${index + 1}: indented/nested YAML is not supported` })
      continue
    }
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/u.exec(line)
    if (match === null) {
      errors.push({ code: 'E_FRONT_MATTER_SYNTAX', message: `line ${index + 1}: not a "key: value" line` })
      continue
    }
    const key = match[1] ?? ''
    if (Object.hasOwn(data, key)) {
      errors.push({ code: 'E_FRONT_MATTER_DUPLICATE', message: `line ${index + 1}: duplicate field "${key}"` })
      continue
    }
    data[key] = parseScalar((match[2] ?? '').trim())
  }
  return { data, body: lines.slice(end + 1).join('\n'), errors }
}

/** Normalize a field into a list (a single value becomes one item). */
export function asList(value: FieldValue | undefined): string[] {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.length > 0) return [value]
  return []
}

function quoteScalar(text: string): string {
  if (/^[[\]"'#]/u.test(text) || /[\r\n]/u.test(text) || text.includes(': ')) {
    return `"${text.replace(/\\/gu, '\\\\').replace(/"/gu, '\\"')}"`
  }
  return text
}

function quoteItem(text: string): string {
  return /[",\r\n]/u.test(text) || /^[[\]"'#]/u.test(text) ? `"${text.replace(/"/gu, '\\"')}"` : text
}

/** The canonical field order written by `kb_propose`. */
const FIELD_ORDER = [
  'title',
  'summary',
  'kind',
  'status',
  'confidence',
  'created',
  'updated',
  'device',
  'tags',
  'anchors',
  'fingerprints',
  'evidence',
  'related',
  'supersedes',
  'superseded_by',
  'session',
] as const

/**
 * Serialize an entry back to Markdown.
 *
 * @param data - the front matter.
 * @param body - the Markdown body (already trimmed).
 * @returns the whole file.
 */
export function serializeEntry(data: Record<string, FieldValue>, body: string): string {
  const lines = ['---']
  for (const key of FIELD_ORDER) {
    const value = data[key]
    if (value === undefined) continue
    if (Array.isArray(value)) {
      if (value.length === 0) continue
      lines.push(`${key}: [${value.map(quoteItem).join(', ')}]`)
      continue
    }
    if (value === '') continue
    lines.push(`${key}: ${quoteScalar(value)}`)
  }
  for (const [key, value] of Object.entries(data)) {
    if ((FIELD_ORDER as readonly string[]).includes(key) || value === undefined) continue
    lines.push(`${key}: ${Array.isArray(value) ? `[${value.map(quoteItem).join(', ')}]` : quoteScalar(value)}`)
  }
  lines.push('---', '')
  return `${lines.join('\n')}${body.trimEnd()}\n`
}

/** True when `text` is a real `YYYY-MM-DD` date. */
export function isIsoDate(text: string): boolean {
  if (!DATE_RE.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
}

/** Today's date in the machine's local timezone, as `YYYY-MM-DD`. */
export function todayIso(): string {
  const now = new Date()
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60_000)
  return local.toISOString().slice(0, 10)
}

/** Split the body into `## heading` -> text; duplicates are reported. */
export function collectSections(body: string): { sections: Map<string, string>; duplicates: string[] } {
  const sections = new Map<string, string>()
  const duplicates: string[] = []
  let current: string | null = null
  let buffer: string[] = []
  const flush = (): void => {
    if (current === null) return
    if (sections.has(current)) duplicates.push(current)
    else sections.set(current, buffer.join('\n'))
  }
  for (const line of body.split(/\r?\n/u)) {
    const match = /^##\s+(.+?)\s*$/u.exec(line)
    if (match !== null) {
      flush()
      current = match[1] ?? ''
      buffer = []
      continue
    }
    if (current !== null) buffer.push(line)
  }
  flush()
  return { sections, duplicates }
}

/** The first `# heading`, or null. */
export function firstHeading(body: string): string | null {
  for (const line of body.split(/\r?\n/u)) {
    if (line.trim() === '') continue
    const match = /^#\s+(.+?)\s*$/u.exec(line)
    return match === null ? null : match[1] ?? null
  }
  return null
}

/** One parsed anchor. */
export interface ParsedAnchor {
  kind: string
  raw: string
  device: string
  type: string | null
  name: string | null
  key: string | null
  error?: string
}

/** Parse `dev:` / `block:` (and keep the v2 prefixes as opaque). */
export function parseAnchor(raw: string): ParsedAnchor {
  const match = ANCHOR_RE.exec(raw)
  if (match === null) return { kind: 'unknown', raw, device: '', type: null, name: null, key: null, error: 'expected "<prefix>:<value>"' }
  const kind = match[1] ?? ''
  const value = match[2] ?? ''
  if (kind === 'dev') {
    if (value.includes('/')) return { kind, raw, device: value, type: null, name: null, key: null, error: 'device anchor must not contain "/"' }
    return { kind, raw, device: value, type: null, name: null, key: null }
  }
  if (kind === 'block') {
    const parts = value.split('/')
    if (parts.length < 3) return { kind, raw, device: '', type: null, name: null, key: null, error: 'expected "<device>/<OB|FB|FC|DB|UDT>/<name>"' }
    const device = parts[0] ?? ''
    const type = parts[1] ?? ''
    const name = parts.slice(2).join('/')
    if (device.length === 0 || name.length === 0) return { kind, raw, device, type, name, key: null, error: 'device and name must not be empty' }
    return { kind, raw, device, type, name, key: `${device}/${type}/${name}` }
  }
  return { kind, raw, device: '', type: null, name: null, key: null }
}

/** Whether a ledger object's category matches the anchor's block type. */
export function matchesBlockType(object: EvidenceObject, type: string): boolean {
  const category = String(object.category ?? '').toLowerCase()
  if (type === 'UDT') return category === 'types' || category === 'udt'
  return category === 'blocks' || category === type.toLowerCase()
}

/** Find the ledger object an anchor names (name + category; group is ignored). */
export function findBlockObject(objects: EvidenceObject[], anchor: ParsedAnchor): EvidenceObject | null {
  if (anchor.name === null || anchor.type === null) return null
  return objects.find((object) => object.name === anchor.name && matchesBlockType(object, anchor.type ?? '')) ?? null
}

/** Whether a ledger tombstone names the anchor's block. */
export function isTombstoned(tombstones: EvidenceObject[], anchor: ParsedAnchor): boolean {
  if (anchor.name === null || anchor.type === null) return false
  return tombstones.some((object) => object.name === anchor.name && matchesBlockType(object, anchor.type ?? ''))
}

/**
 * Validate one entry against the plan.
 *
 * @param input - slug, parsed data, body and the outside world.
 * @returns errors (write is refused) and warnings (write is allowed).
 */
export function validateEntry(input: {
  slug: string
  data: Record<string, FieldValue>
  body: string
  inArchive: boolean
  env: ValidateEnv
}): { errors: Issue[]; warnings: Issue[] } {
  const { slug, data, body, inArchive, env } = input
  const errors: Issue[] = []
  const warnings: Issue[] = []

  for (const field of REQUIRED_FIELDS) {
    const value = data[field]
    const missing = value === undefined || (Array.isArray(value) && value.length === 0) || (typeof value === 'string' && value.trim() === '')
    if (missing) errors.push({ code: 'E_FIELD_MISSING', message: `required field "${field}" is missing or empty` })
  }

  const kind = typeof data.kind === 'string' ? data.kind : ''
  const status = typeof data.status === 'string' ? data.status : ''
  const confidence = typeof data.confidence === 'string' ? data.confidence : ''

  if (kind !== '' && !(KINDS as readonly string[]).includes(kind)) errors.push({ code: 'E_FIELD_ENUM', message: `kind must be one of ${KINDS.join(', ')}` })
  if (status !== '' && !(STATUSES as readonly string[]).includes(status)) errors.push({ code: 'E_FIELD_ENUM', message: `status must be one of ${STATUSES.join(', ')}` })
  if (confidence !== '' && !(CONFIDENCES as readonly string[]).includes(confidence)) errors.push({ code: 'E_FIELD_ENUM', message: `confidence must be one of ${CONFIDENCES.join(', ')}` })

  const created = typeof data.created === 'string' ? data.created : ''
  const updated = typeof data.updated === 'string' ? data.updated : ''
  if (created !== '' && !isIsoDate(created)) errors.push({ code: 'E_DATE_INVALID', message: 'created must be YYYY-MM-DD' })
  if (updated !== '' && !isIsoDate(updated)) errors.push({ code: 'E_DATE_INVALID', message: 'updated must be YYYY-MM-DD' })
  if (isIsoDate(created) && isIsoDate(updated) && updated < created) errors.push({ code: 'E_DATE_ORDER', message: 'updated must not be earlier than created' })

  const title = typeof data.title === 'string' ? data.title : ''
  const summary = typeof data.summary === 'string' ? data.summary : ''
  if (title.trim() === '') errors.push({ code: 'E_FIELD_MISSING', message: 'title must not be empty' })
  if ([...summary].length > 80) errors.push({ code: 'E_SUMMARY_LONG', message: 'summary must be at most 80 characters' })
  if (confidence === 'hypothesis' && status !== 'draft') errors.push({ code: 'E_CONFIDENCE_DRAFT', message: 'confidence: hypothesis requires status: draft' })

  const words = slug.split('-')
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) errors.push({ code: 'E_FILENAME', message: 'file name must be lowercase ASCII words joined by hyphens' })
  else if (words.length < 2 || words.length > 6) errors.push({ code: 'E_FILENAME', message: 'file name must have 2-6 words' })
  if (slug.length > 60) errors.push({ code: 'E_FILENAME', message: 'file name must be at most 60 characters' })
  if (inArchive && status !== 'archived') errors.push({ code: 'E_ARCHIVE_PLACEMENT', message: 'files under _archive/ must have status: archived' })
  if (!inArchive && status === 'archived') errors.push({ code: 'E_ARCHIVE_PLACEMENT', message: 'status: archived files must live under _archive/' })

  const heading = firstHeading(body)
  if (heading === null) errors.push({ code: 'E_H1_MISSING', message: 'body must start with "# <title>"' })
  else if (title !== '' && heading !== title) errors.push({ code: 'E_H1_MISMATCH', message: `H1 "${heading}" must equal title "${title}"` })

  const { sections, duplicates } = collectSections(body)
  for (const duplicate of duplicates) errors.push({ code: 'E_SECTION_DUPLICATE', message: `section "## ${duplicate}" appears more than once` })
  if (body.trim() === '') errors.push({ code: 'E_BODY_EMPTY', message: 'body must not be empty' })
  if ((sections.get('结论') ?? '').trim() === '') errors.push({ code: 'E_SECTION_MISSING', message: 'section "## 结论" is missing or empty' })
  if (confidence === 'verified' && (sections.get('依据') ?? '').trim() === '') {
    errors.push({ code: 'E_SECTION_MISSING', message: 'section "## 依据" is required when confidence is verified' })
  }

  const tags = asList(data.tags)
  if (tags.length > 8) errors.push({ code: 'E_TAG_COUNT', message: 'at most 8 tags are allowed' })
  for (const tag of tags) {
    const match = TAG_RE.exec(tag)
    if (match === null) {
      errors.push({ code: 'E_TAG_FORMAT', message: `tag "${tag}" must look like "prefix:value"` })
      continue
    }
    if (env.vocab !== null) {
      const prefix = match[1] ?? ''
      const value = match[2] ?? ''
      const known = env.vocab.prefixes.get(prefix)
      if (known === undefined) errors.push({ code: 'E_TAG_UNKNOWN', message: `tag prefix "${prefix}:" is not in _vocab.yml` })
      else if (!known.free && !known.values.has(value)) errors.push({ code: 'E_TAG_UNKNOWN', message: `tag "${tag}" is not listed in _vocab.yml` })
    }
  }
  if (kind === 'fault-case' && !tags.some((tag) => tag.startsWith('fault:'))) {
    errors.push({ code: 'E_TAG_REQUIRED', message: 'kind: fault-case needs at least one fault: tag' })
  }

  const anchors = asList(data.anchors)
  const blockAnchors: ParsedAnchor[] = []
  let structural = 0
  for (const raw of anchors) {
    const anchor = parseAnchor(raw)
    if (anchor.error !== undefined) {
      errors.push({ code: 'E_ANCHOR_FORMAT', message: `anchor "${raw}": ${anchor.error}` })
      continue
    }
    if (RESERVED_LATER_ANCHORS.has(anchor.kind)) {
      warnings.push({ code: 'W_ANCHOR_RESERVED', message: `anchor "${raw}" uses a v2 prefix; kept as-is and not validated` })
      continue
    }
    if (!RESERVED_V1_ANCHORS.has(anchor.kind)) {
      errors.push({ code: 'E_ANCHOR_UNKNOWN_PREFIX', message: `anchor "${raw}" has an unknown prefix` })
      continue
    }
    structural += 1
    if (anchor.kind === 'dev') {
      if (env.sourceExists && !existsSync(join(env.sourceDir, anchor.device))) {
        errors.push({ code: 'E_ANCHOR_DEVICE_MISSING', message: `device "${anchor.device}" has no source directory` })
      }
      continue
    }
    if (!(BLOCK_TYPES as readonly string[]).includes(anchor.type ?? '')) {
      errors.push({ code: 'E_ANCHOR_TYPE', message: `anchor "${raw}": type must be one of ${BLOCK_TYPES.join(', ')}` })
      continue
    }
    blockAnchors.push(anchor)
    if (env.sourceExists && !existsSync(join(env.sourceDir, anchor.device))) {
      errors.push({ code: 'E_ANCHOR_DEVICE_MISSING', message: `anchor "${raw}": device "${anchor.device}" has no source directory` })
      continue
    }
    const evidence = env.evidence(anchor.device)
    if (evidence.status !== 'ok') continue
    if (findBlockObject(evidence.objects, anchor) === null) {
      const reason = isTombstoned(evidence.tombstones, anchor) ? 'it is tombstoned in the ledger' : 'it is not in _evidence.json'
      errors.push({ code: 'E_ANCHOR_BLOCK_MISSING', message: `anchor "${raw}": ${reason}` })
    }
  }
  if (structural === 0) errors.push({ code: 'E_ANCHOR_EMPTY', message: 'at least one dev: or block: anchor is required' })

  return { errors, warnings }
}

/**
 * Parse `_vocab.yml`: one tag per line, `prefix:*` means any value.
 *
 * @param text - the file content, or null when absent.
 * @returns the parsed prefixes, or an error message.
 */
export function parseVocab(text: string | null): { vocab: Vocab | null; error: string | null } {
  if (text === null) return { vocab: null, error: null }
  const prefixes = new Map<string, { free: boolean; values: Set<string> }>()
  const linePattern = /^([a-z][a-z0-9-]*):(\*|[A-Za-z0-9_.-]+)$/u
  for (const [index, raw] of text.split(/\r?\n/u).entries()) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = linePattern.exec(line)
    if (match === null) return { vocab: null, error: `line ${index + 1}: expected "<prefix>:<value>" or "<prefix>:*", got "${line}"` }
    const prefix = match[1] ?? ''
    const value = match[2] ?? ''
    const entry = prefixes.get(prefix) ?? { free: false, values: new Set<string>() }
    if (value === '*') entry.free = true
    else entry.values.add(value)
    prefixes.set(prefix, entry)
  }
  return { vocab: { prefixes }, error: null }
}
