/**
 * kb.mjs — validate and index an engineering knowledge base (`kb/`).
 *
 * Runs INSIDE an engineering workspace (the tree that holds `source/` and
 * `.dsh/`), not in this monorepo. This is P2 of docs/knowledgebase-plan.md:
 * it proves the file format works before the P3 plugin packages the same rules
 * as model-facing tools. The file is the source of truth; `INDEX.md` and
 * `.dsh/kb/index.json` are derived and must always be rebuildable.
 *
 *   node scripts/kb.mjs check [--workspace <dir>] [--json]
 *   node scripts/kb.mjs index [--workspace <dir>] [--check] [--json]
 *
 * Exit codes: 0 = pass / written, 1 = validation failed or index stale,
 * 2 = usage or workspace error.
 *
 * Front matter is deliberately flat — `key: value` and inline lists
 * `[a, b]`, no nesting and no multi-line blocks — so this file needs no YAML
 * dependency. See docs/knowledgebase-plan.md §3.3 for the format and §3.4 for
 * the anchor grammar.
 */

import { createHash } from 'node:crypto'
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'
import { pathToFileURL } from 'node:url'

/** The four kinds the plan defines. */
export const KINDS = new Set(['program-note', 'fault-case', 'device-note', 'tia-note'])
export const STATUSES = new Set(['draft', 'active', 'archived'])
export const CONFIDENCES = new Set(['verified', 'observed', 'hypothesis'])
export const BLOCK_TYPES = new Set(['OB', 'FB', 'FC', 'DB', 'UDT'])

/** Anchors v1 validates; the rest are reserved for v2 (Q3). */
const V1_ANCHOR_PREFIXES = new Set(['dev', 'block'])
const RESERVED_ANCHOR_PREFIXES = new Set(['net', 'sym', 'hw'])

const RESERVED_FILES = new Set(['README.md', 'INDEX.md', '_vocab.yml', '_vocab.yaml'])
const SECTION_CONCLUSION = '结论'
const SECTION_EVIDENCE = '依据'

const TAG_RE = /^([a-z][a-z0-9-]*):([A-Za-z0-9_.-]+)$/u
const ANCHOR_RE = /^([a-z]+):(.+)$/u
const FINGERPRINT_RE = /^(.+)@([0-9a-f]{6,16})$/u
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/u
const STATUS_ORDER = { active: 0, draft: 1, archived: 2 }

/** Human-facing usage text. */
export const USAGE = `usage:
  node scripts/kb.mjs check [--workspace <dir>] [--json]
  node scripts/kb.mjs index [--workspace <dir>] [--check] [--json]

check   validate kb/*.md against docs/knowledgebase-plan.md (never writes)
index   write kb/INDEX.md and .dsh/kb/index.json (refuses when check fails)
        with --check: verify the two artefacts are current instead of writing

options:
  --workspace <dir>  engineering workspace (default: current directory)
  --json             print the machine-readable report
  -h, --help         show this message`

/** Split `[a, "b, c"]` without needing YAML. */
function splitList(text) {
  const items = []
  let current = ''
  let quote = null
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

function unquote(text) {
  if (text.length >= 2) {
    const first = text[0]
    const last = text[text.length - 1]
    if ((first === '"' && last === '"') || (first === "'" && last === "'")) {
      return text.slice(1, -1).replace(/\\(["'])/gu, '$1')
    }
  }
  return text
}

/**
 * Parse the flat front matter.
 *
 * @param {string} text whole file
 * @returns {{data: Record<string, string | string[]> | null, body: string, errors: {line: number, code: string, message: string}[]}}
 */
export function parseFrontMatter(text) {
  const errors = []
  const lines = text.split(/\r?\n/u)
  if ((lines[0] ?? '').trim() !== '---') {
    return { data: null, body: text, errors: [{ line: 1, code: 'E_FRONT_MATTER_MISSING', message: 'file must start with ---' }] }
  }
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if (lines[index].trim() === '---') {
      end = index
      break
    }
  }
  if (end === -1) {
    return { data: null, body: text, errors: [{ line: 1, code: 'E_FRONT_MATTER_UNCLOSED', message: 'front matter has no closing ---' }] }
  }
  const data = {}
  for (let index = 1; index < end; index += 1) {
    const line = lines[index]
    if (line.trim() === '' || line.trim().startsWith('#')) continue
    if (/^\s/u.test(line)) {
      errors.push({ line: index + 1, code: 'E_FRONT_MATTER_NESTED', message: 'indented/nested YAML is not supported' })
      continue
    }
    const match = /^([A-Za-z_][A-Za-z0-9_-]*):(.*)$/u.exec(line)
    if (match === null) {
      errors.push({ line: index + 1, code: 'E_FRONT_MATTER_SYNTAX', message: `not a "key: value" line: ${line.trim()}` })
      continue
    }
    const key = match[1]
    if (Object.hasOwn(data, key)) {
      errors.push({ line: index + 1, code: 'E_FRONT_MATTER_DUPLICATE', message: `duplicate field "${key}"` })
      continue
    }
    data[key] = parseScalar(match[2].trim())
  }
  return { data, body: lines.slice(end + 1).join('\n'), errors }
}

function parseScalar(text) {
  if (text === '') return ''
  if (text.startsWith('[') && text.endsWith(']')) return splitList(text.slice(1, -1))
  return unquote(text)
}

/** `[...]` of a possibly-single string; never throws. */
function asList(value) {
  if (Array.isArray(value)) return value
  if (typeof value === 'string' && value.length > 0) return [value]
  return []
}

function isIsoDate(text) {
  if (!DATE_RE.test(text)) return false
  const date = new Date(`${text}T00:00:00Z`)
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === text
}

/** Split body into `## heading` -> text. Duplicates are reported separately. */
function collectSections(body) {
  const sections = new Map()
  const duplicates = []
  let current = null
  let buffer = []
  const flush = () => {
    if (current === null) return
    if (sections.has(current)) duplicates.push(current)
    else sections.set(current, buffer.join('\n'))
  }
  for (const line of body.split(/\r?\n/u)) {
    const match = /^##\s+(.+?)\s*$/u.exec(line)
    if (match !== null) {
      flush()
      current = match[1]
      buffer = []
      continue
    }
    if (current !== null) buffer.push(line)
  }
  flush()
  return { sections, duplicates }
}

/** First `# heading`, or null. */
function firstHeading(body) {
  for (const line of body.split(/\r?\n/u)) {
    if (line.trim() === '') continue
    const match = /^#\s+(.+?)\s*$/u.exec(line)
    return match === null ? null : match[1]
  }
  return null
}

/**
 * Parse one anchor.
 *
 * @returns {{kind: string, raw: string, device: string, type: string | null, name: string | null, key: string | null} | {kind: string, raw: string, error: string}}
 */
export function parseAnchor(raw) {
  const match = ANCHOR_RE.exec(raw)
  if (match === null) return { kind: 'unknown', raw, error: 'expected "<prefix>:<value>"' }
  const [, kind, value] = match
  if (kind === 'dev') {
    if (value.includes('/')) return { kind, raw, error: 'device anchor must not contain "/"' }
    return { kind, raw, device: value, type: null, name: null, key: null }
  }
  if (kind === 'block') {
    const parts = value.split('/')
    if (parts.length < 3) return { kind, raw, error: 'expected "<device>/<OB|FB|FC|DB|UDT>/<name>"' }
    const [device, type, ...rest] = parts
    const name = rest.join('/')
    if (device.length === 0 || name.length === 0) return { kind, raw, error: 'device and name must not be empty' }
    return { kind, raw, device, type, name, key: `${device}/${type}/${name}` }
  }
  return { kind, raw, device: '', type: null, name: null, key: null }
}

/**
 * Read one device ledger.
 *
 * @returns {{status: 'ok' | 'missing' | 'invalid', objects: object[], tombstones: object[], message?: string}}
 */
function readEvidence(workspace, device) {
  const file = join(workspace, 'source', device, '_evidence.json')
  if (!existsSync(file)) return { status: 'missing', objects: [], tombstones: [] }
  let root
  try {
    root = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return { status: 'invalid', objects: [], tombstones: [], message: `${device}: ${error.message}` }
  }
  if (root === null || typeof root !== 'object' || Array.isArray(root)) {
    return { status: 'invalid', objects: [], tombstones: [], message: `${device}: not a JSON object` }
  }
  const objects = []
  const dictionary = root.objects
  if (dictionary !== null && typeof dictionary === 'object' && !Array.isArray(dictionary)) {
    for (const [key, value] of Object.entries(dictionary)) {
      if (value === null || typeof value !== 'object') continue
      objects.push({ key, category: value.category, name: value.name, fingerprint: value.fingerprint, contentHash: value.contentHash })
    }
  }
  if (Array.isArray(root.unexportable)) {
    for (const value of root.unexportable) {
      if (value === null || typeof value !== 'object') continue
      const key = typeof value.key === 'string' ? value.key : `${value.category}|${value.group ?? ''}|${value.name}`
      objects.push({ key, category: value.category, name: value.name, fingerprint: value.fingerprint, contentHash: value.contentHash })
    }
  }
  const tombstones = Array.isArray(root.tombstones) ? root.tombstones.filter((item) => item !== null && typeof item === 'object') : []
  return { status: 'ok', objects, tombstones }
}

function matchesType(object, type) {
  const category = String(object.category ?? '').toLowerCase()
  if (type === 'UDT') return category === 'types' || category === 'udt'
  return category === 'blocks' || category === type.toLowerCase()
}

function findObject(objects, parsed) {
  return objects.find((object) => object.name === parsed.name && matchesType(object, parsed.type)) ?? null
}

function isTombstoned(tombstones, parsed) {
  return tombstones.some((item) => item.name === parsed.name && matchesType(item, parsed.type))
}

/**
 * Deterministic digest of the ledger fingerprint, matching the C#
 * `FingerprintSignature` input (sorted `id=value` lines, sha256, first 8 hex).
 */
export function digestOf(object) {
  const fingerprint = object.fingerprint
  if (fingerprint !== null && typeof fingerprint === 'object' && !Array.isArray(fingerprint)) {
    const ids = Object.keys(fingerprint).sort()
    if (ids.length > 0) {
      const text = `${ids.map((id) => `${id}=${String(fingerprint[id] ?? '')}`).join('\n')}\n`
      return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8)
    }
  }
  if (typeof object.contentHash === 'string' && object.contentHash.length >= 8) return object.contentHash.slice(0, 8)
  return null
}

/**
 * Parse `kb/_vocab.yml`: one tag per line, `prefix:*` means any value.
 *
 * @returns {{status: 'ok' | 'missing' | 'invalid', prefixes: Map<string, {free: boolean, values: Set<string>}>, message?: string}}
 */
export function readVocab(file) {
  if (!existsSync(file)) return { status: 'missing', prefixes: new Map() }
  const prefixes = new Map()
  const linePattern = /^([a-z][a-z0-9-]*):(\*|[A-Za-z0-9_.-]+)$/u
  for (const [index, raw] of readFileSync(file, 'utf8').split(/\r?\n/u).entries()) {
    const line = raw.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = linePattern.exec(line)
    if (match === null) {
      return { status: 'invalid', prefixes, message: `line ${index + 1}: expected "<prefix>:<value>" or "<prefix>:*", got "${line}"` }
    }
    const [, prefix, value] = match
    const entry = prefixes.get(prefix) ?? { free: false, values: new Set() }
    if (value === '*') entry.free = true
    else entry.values.add(value)
    prefixes.set(prefix, entry)
  }
  return { status: 'ok', prefixes }
}

function push(list, file, code, message) {
  list.push({ file, code, message })
}

/**
 * Validate one entry.
 *
 * @param {{slug: string, file: string, text: string, inArchive: boolean, env: {workspace: string, sourceExists: boolean, vocab: object}}} input
 */
export function inspectEntry({ slug, file, text, inArchive, env }) {
  const errors = []
  const warnings = []
  const parsed = parseFrontMatter(text)
  for (const error of parsed.errors) push(errors, file, error.code, `line ${error.line}: ${error.message}`)
  if (parsed.data === null) {
    return { entry: { slug, file, inArchive, data: null, anchors: [], blockAnchors: [], fingerprints: new Map(), freshness: { state: 'unknown', details: [] }, sections: [] }, errors, warnings }
  }
  const data = parsed.data
  const body = parsed.body

  const required = ['title', 'summary', 'kind', 'status', 'confidence', 'created', 'updated', 'tags', 'anchors']
  for (const field of required) {
    const value = data[field]
    const missing = value === undefined || (Array.isArray(value) && value.length === 0) || (typeof value === 'string' && value.trim() === '')
    if (missing) push(errors, file, 'E_FIELD_MISSING', `required field "${field}" is missing or empty`)
  }

  if (typeof data.kind === 'string' && !KINDS.has(data.kind)) push(errors, file, 'E_FIELD_ENUM', `kind must be one of ${[...KINDS].join(', ')}`)
  if (typeof data.status === 'string' && !STATUSES.has(data.status)) push(errors, file, 'E_FIELD_ENUM', `status must be one of ${[...STATUSES].join(', ')}`)
  if (typeof data.confidence === 'string' && !CONFIDENCES.has(data.confidence)) push(errors, file, 'E_FIELD_ENUM', `confidence must be one of ${[...CONFIDENCES].join(', ')}`)

  if (typeof data.created === 'string' && data.created !== '' && !isIsoDate(data.created)) push(errors, file, 'E_DATE_INVALID', 'created must be YYYY-MM-DD')
  if (typeof data.updated === 'string' && data.updated !== '' && !isIsoDate(data.updated)) push(errors, file, 'E_DATE_INVALID', 'updated must be YYYY-MM-DD')
  if (isIsoDate(data.created ?? '') && isIsoDate(data.updated ?? '') && data.updated < data.created) push(errors, file, 'E_DATE_ORDER', 'updated must not be earlier than created')

  if (typeof data.title === 'string' && data.title.trim() === '') push(errors, file, 'E_FIELD_MISSING', 'title must not be empty')
  if (typeof data.summary === 'string' && [...data.summary].length > 80) push(errors, file, 'E_SUMMARY_LONG', 'summary must be at most 80 characters')

  if (data.confidence === 'hypothesis' && data.status !== 'draft') push(errors, file, 'E_CONFIDENCE_DRAFT', 'confidence: hypothesis requires status: draft')

  const words = slug.split('-')
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(slug)) push(errors, file, 'E_FILENAME', 'file name must be lowercase ASCII words joined by hyphens')
  else if (words.length < 2 || words.length > 6) push(errors, file, 'E_FILENAME', 'file name must have 2-6 words')
  if (slug.length > 60) push(errors, file, 'E_FILENAME', 'file name must be at most 60 characters')
  if (inArchive && data.status !== 'archived') push(errors, file, 'E_ARCHIVE_PLACEMENT', 'files under _archive/ must have status: archived')
  if (!inArchive && data.status === 'archived') push(errors, file, 'E_ARCHIVE_PLACEMENT', 'status: archived files must live under _archive/')

  const heading = firstHeading(body)
  if (heading === null) push(errors, file, 'E_H1_MISSING', 'body must start with "# <title>"')
  else if (typeof data.title === 'string' && heading !== data.title) push(errors, file, 'E_H1_MISMATCH', `H1 "${heading}" must equal title "${data.title}"`)

  const { sections, duplicates } = collectSections(body)
  for (const duplicate of duplicates) push(errors, file, 'E_SECTION_DUPLICATE', `section "## ${duplicate}" appears more than once`)
  if (body.trim() === '') push(errors, file, 'E_BODY_EMPTY', 'body must not be empty')
  if ((sections.get(SECTION_CONCLUSION) ?? '').trim() === '') push(errors, file, 'E_SECTION_MISSING', `section "## ${SECTION_CONCLUSION}" is missing or empty`)
  if (data.confidence === 'verified' && (sections.get(SECTION_EVIDENCE) ?? '').trim() === '') push(errors, file, 'E_SECTION_MISSING', `section "## ${SECTION_EVIDENCE}" is required when confidence is verified`)

  const tags = asList(data.tags)
  if (tags.length > 8) push(errors, file, 'E_TAG_COUNT', 'at most 8 tags are allowed')
  for (const tag of tags) {
    const match = TAG_RE.exec(tag)
    if (match === null) {
      push(errors, file, 'E_TAG_FORMAT', `tag "${tag}" must look like "prefix:value"`)
      continue
    }
    if (env.vocab.status === 'ok') {
      const [, prefix, value] = match
      const known = env.vocab.prefixes.get(prefix)
      if (known === undefined) push(errors, file, 'E_TAG_UNKNOWN', `tag prefix "${prefix}:" is not in kb/_vocab.yml`)
      else if (!known.free && !known.values.has(value)) push(errors, file, 'E_TAG_UNKNOWN', `tag "${tag}" is not listed in kb/_vocab.yml`)
    }
  }
  if (data.kind === 'fault-case' && !tags.some((tag) => tag.startsWith('fault:'))) push(errors, file, 'E_TAG_REQUIRED', 'kind: fault-case needs at least one fault: tag')

  const anchors = asList(data.anchors)
  const blockAnchors = []
  let structuralAnchors = 0
  for (const raw of anchors) {
    const parsedAnchor = parseAnchor(raw)
    if ('error' in parsedAnchor) {
      push(errors, file, 'E_ANCHOR_FORMAT', `anchor "${raw}": ${parsedAnchor.error}`)
      continue
    }
    if (RESERVED_ANCHOR_PREFIXES.has(parsedAnchor.kind)) {
      warnings.push({ file, code: 'W_ANCHOR_RESERVED', message: `anchor "${raw}" uses a v2 prefix; kept as-is and not validated` })
      continue
    }
    if (!V1_ANCHOR_PREFIXES.has(parsedAnchor.kind)) {
      push(errors, file, 'E_ANCHOR_UNKNOWN_PREFIX', `anchor "${raw}" has an unknown prefix`)
      continue
    }
    structuralAnchors += 1
    if (parsedAnchor.kind === 'dev') {
      if (env.sourceExists && !existsSync(join(env.workspace, 'source', parsedAnchor.device))) push(errors, file, 'E_ANCHOR_DEVICE_MISSING', `device "${parsedAnchor.device}" has no source directory`)
      continue
    }
    if (!BLOCK_TYPES.has(parsedAnchor.type)) {
      push(errors, file, 'E_ANCHOR_TYPE', `anchor "${raw}": type must be one of ${[...BLOCK_TYPES].join(', ')}`)
      continue
    }
    blockAnchors.push(parsedAnchor)
    if (env.sourceExists && !existsSync(join(env.workspace, 'source', parsedAnchor.device))) {
      push(errors, file, 'E_ANCHOR_DEVICE_MISSING', `anchor "${raw}": device "${parsedAnchor.device}" has no source directory`)
      continue
    }
    const evidence = env.evidence(parsedAnchor.device)
    if (evidence.status !== 'ok') continue
    if (findObject(evidence.objects, parsedAnchor) === null) {
      const reason = isTombstoned(evidence.tombstones, parsedAnchor) ? 'it is tombstoned in the ledger' : 'it is not in _evidence.json'
      push(errors, file, 'E_ANCHOR_BLOCK_MISSING', `anchor "${raw}": ${reason}`)
    }
  }
  if (structuralAnchors === 0) push(errors, file, 'E_ANCHOR_EMPTY', 'at least one dev: or block: anchor is required')

  const fingerprints = new Map()
  const blockKeys = new Set(blockAnchors.map((anchor) => anchor.key))
  for (const raw of asList(data.fingerprints)) {
    const match = FINGERPRINT_RE.exec(raw)
    if (match === null) {
      warnings.push({ file, code: 'W_FINGERPRINT_MALFORMED', message: `fingerprint "${raw}" must look like "<device>/<TYPE>/<name>@<hex>"` })
      continue
    }
    const key = match[1]
    if (!blockKeys.has(key)) {
      warnings.push({ file, code: 'W_FINGERPRINT_ORPHAN', message: `fingerprint "${raw}" has no matching block: anchor` })
      continue
    }
    fingerprints.set(key, match[2])
  }
  for (const key of blockKeys) {
    if (!fingerprints.has(key)) warnings.push({ file, code: 'W_FINGERPRINT_MISSING', message: `block anchor "block:${key}" has no fingerprint; staleness cannot be detected` })
  }

  const freshness = computeFreshness({ blockAnchors, fingerprints, env })

  return {
    entry: {
      slug,
      file,
      inArchive,
      data,
      anchors,
      blockAnchors,
      fingerprints,
      freshness,
      sections: [...sections.keys()],
    },
    errors,
    warnings,
  }
}

function computeFreshness({ blockAnchors, fingerprints, env }) {
  if (!env.sourceExists) return { state: 'unknown', details: [] }
  if (blockAnchors.length === 0) return { state: 'fresh', details: [] }
  const details = []
  let state = 'fresh'
  const degrade = (next) => {
    const rank = { fresh: 0, unknown: 1, 'anchor-changed': 2, 'anchor-missing': 3 }
    if (rank[next] > rank[state]) state = next
  }
  for (const anchor of blockAnchors) {
    const evidence = env.evidence(anchor.device)
    if (evidence.status !== 'ok') {
      details.push({ anchor: `block:${anchor.key}`, state: 'unknown' })
      degrade('unknown')
      continue
    }
    const object = findObject(evidence.objects, anchor)
    if (object === null) {
      details.push({ anchor: `block:${anchor.key}`, state: 'anchor-missing' })
      degrade('anchor-missing')
      continue
    }
    const recorded = fingerprints.get(anchor.key)
    const current = digestOf(object)
    if (recorded === undefined || current === null) {
      details.push({ anchor: `block:${anchor.key}`, state: 'unknown' })
      degrade('unknown')
      continue
    }
    if (recorded !== current) {
      details.push({ anchor: `block:${anchor.key}`, state: 'anchor-changed', recorded, current })
      degrade('anchor-changed')
      continue
    }
    details.push({ anchor: `block:${anchor.key}`, state: 'fresh', recorded, current })
  }
  return { state, details }
}

function deviceOf(entry) {
  const data = entry.data ?? {}
  if (typeof data.device === 'string' && data.device.trim() !== '') return data.device.trim()
  const dev = entry.anchors.find((anchor) => anchor.startsWith('dev:'))
  if (dev !== undefined) return dev.slice(4)
  return '(未标注设备)'
}

function escapeCell(text) {
  return String(text).replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ')
}

/**
 * Render `kb/INDEX.md` from validated entries. Deterministic: same entries in,
 * same bytes out — `index --check` relies on it.
 */
export function buildIndexText(entries) {
  const groups = new Map()
  for (const entry of entries) {
    const device = deviceOf(entry)
    const list = groups.get(device) ?? []
    list.push(entry)
    groups.set(device, list)
  }
  const devices = [...groups.keys()].sort((left, right) => {
    if (left === '(未标注设备)') return 1
    if (right === '(未标注设备)') return -1
    return left < right ? -1 : left > right ? 1 : 0
  })
  const lines = [
    '<!-- GENERATED by scripts/kb.mjs; do not edit -->',
    '# 知识库索引',
    '',
    '> 由 `node scripts/kb.mjs index` 生成；真相源是 `kb/*.md`，本文件可随时重建。',
    '',
  ]
  for (const device of devices) {
    const list = groups.get(device).sort((left, right) => {
      const status = (STATUS_ORDER[left.data.status] ?? 9) - (STATUS_ORDER[right.data.status] ?? 9)
      if (status !== 0) return status
      if (left.data.updated !== right.data.updated) return left.data.updated < right.data.updated ? 1 : -1
      return left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0
    })
    lines.push(`## ${device}`, '', '| 标题 | kind | status | confidence | updated | freshness | anchors | summary |', '|---|---|---|---|---|---|---|---|')
    for (const entry of list) {
      const data = entry.data
      const file = entry.inArchive ? `_archive/${entry.slug}.md` : `${entry.slug}.md`
      const anchorText = entry.anchors.map((anchor) => `\`${anchor}\``).join('<br>')
      lines.push(
        `| [${escapeCell(data.title)}](${file}) | ${data.kind} | ${data.status} | ${data.confidence} | ${data.updated} | ${entry.freshness.state} | ${escapeCell(anchorText)} | ${escapeCell(data.summary)} |`,
      )
    }
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

/** Machine index written to `.dsh/kb/index.json`. */
export function buildIndexJson(entries) {
  const devices = entries.map(deviceOf)
  return {
    schemaVersion: 1,
    generatedBy: 'scripts/kb.mjs',
    kbDir: 'kb',
    devices: [...new Set(devices)].sort(),
    entries: [...entries]
      .sort((left, right) => (left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0))
      .map((entry) => ({
        slug: entry.slug,
        file: entry.file,
        title: entry.data.title,
        summary: entry.data.summary,
        kind: entry.data.kind,
        status: entry.data.status,
        confidence: entry.data.confidence,
        created: entry.data.created,
        updated: entry.data.updated,
        device: deviceOf(entry),
        tags: asList(entry.data.tags),
        anchors: entry.anchors,
        fingerprints: Object.fromEntries([...entry.fingerprints.entries()].sort()),
        freshness: entry.freshness,
        sections: entry.sections,
      })),
  }
}

/**
 * Validate the whole `kb/`.
 *
 * @param {string} workspaceDir
 * @returns {{ok: boolean, workspace: string, kb: string, entries: object[], errors: object[], warnings: object[], index: {state: string, path: string}, summary: object}}
 */
export function buildReport(workspaceDir) {
  const workspace = resolve(workspaceDir)
  const kbDir = join(workspace, 'kb')
  const errors = []
  const warnings = []
  if (!existsSync(kbDir)) {
    push(errors, 'kb/', 'E_KB_MISSING', 'kb/ does not exist (run P1 bootstrap first, see docs/knowledgebase-plan.md §10)')
    return {
      ok: false,
      workspace,
      kb: relative(workspace, kbDir).split(sep).join('/'),
      entries: [],
      errors,
      warnings,
      index: { state: 'missing', path: 'kb/INDEX.md', jsonState: 'missing', jsonPath: '.dsh/kb/index.json' },
      summary: { entries: 0, active: 0, draft: 0, archived: 0, errors: errors.length, warnings: 0 },
    }
  }
  const vocabPath = ['_vocab.yml', '_vocab.yaml'].map((name) => join(kbDir, name)).find((file) => existsSync(file))
  const vocab = vocabPath === undefined ? { status: 'missing', prefixes: new Map() } : readVocab(vocabPath)
  if (vocab.status === 'invalid') push(errors, 'kb/_vocab.yml', 'E_VOCAB_INVALID', vocab.message)
  if (vocab.status === 'missing') warnings.push({ file: 'kb/_vocab.yml', code: 'W_VOCAB_MISSING', message: 'no vocabulary file; tag values are not checked' })

  const sourceExists = existsSync(join(workspace, 'source'))
  if (!sourceExists) warnings.push({ file: 'source/', code: 'W_SOURCE_MISSING', message: 'source/ is absent; anchor and freshness checks are skipped' })

  const cache = new Map()
  const env = {
    workspace,
    sourceExists,
    vocab,
    evidence(device) {
      if (!cache.has(device)) cache.set(device, readEvidence(workspace, device))
      return cache.get(device)
    },
  }

  const files = []
  for (const dirent of readdirSync(kbDir, { withFileTypes: true })) {
    if (dirent.isFile() && dirent.name.endsWith('.md') && !RESERVED_FILES.has(dirent.name)) files.push({ name: dirent.name, inArchive: false })
  }
  const archiveDir = join(kbDir, '_archive')
  if (existsSync(archiveDir)) {
    for (const dirent of readdirSync(archiveDir, { withFileTypes: true })) {
      if (dirent.isFile() && dirent.name.endsWith('.md') && !RESERVED_FILES.has(dirent.name)) files.push({ name: dirent.name, inArchive: true })
    }
  }

  const entries = []
  for (const file of files) {
    const slug = file.name.slice(0, -'.md'.length)
    const relativeFile = file.inArchive ? `kb/_archive/${file.name}` : `kb/${file.name}`
    const text = readFileSync(join(kbDir, file.inArchive ? '_archive' : '', file.name), 'utf8')
    const inspected = inspectEntry({ slug, file: relativeFile, text, inArchive: file.inArchive, env })
    errors.push(...inspected.errors)
    warnings.push(...inspected.warnings)
    entries.push(inspected.entry)
  }

  const devices = new Set(entries.flatMap((entry) => entry.blockAnchors.map((anchor) => anchor.device)))
  for (const device of devices) {
    const evidence = env.evidence(device)
    if (evidence.status === 'missing') warnings.push({ file: `source/${device}/_evidence.json`, code: 'W_EVIDENCE_MISSING', message: `no ledger for device "${device}"; freshness is unknown` })
    if (evidence.status === 'invalid') push(errors, `source/${device}/_evidence.json`, 'E_EVIDENCE_INVALID', evidence.message)
  }

  checkSupersedes(entries, errors)

  const expected = buildIndexText(entries)
  const indexPath = join(kbDir, 'INDEX.md')
  let indexState = 'missing'
  if (existsSync(indexPath)) indexState = normalize(readFileSync(indexPath, 'utf8')) === normalize(expected) ? 'current' : 'stale'
  if (indexState !== 'current') {
    warnings.push({ file: 'kb/INDEX.md', code: indexState === 'missing' ? 'W_INDEX_MISSING' : 'W_INDEX_STALE', message: indexState === 'missing' ? 'INDEX.md has not been generated; run "node scripts/kb.mjs index"' : 'INDEX.md is stale; run "node scripts/kb.mjs index"' })
  }
  const jsonPath = join(workspace, '.dsh', 'kb', 'index.json')
  const expectedJson = `${JSON.stringify(buildIndexJson(entries), null, 2)}\n`
  let jsonState = 'missing'
  if (existsSync(jsonPath)) jsonState = normalize(readFileSync(jsonPath, 'utf8')) === normalize(expectedJson) ? 'current' : 'stale'

  errors.sort(compareIssue)
  warnings.sort(compareIssue)
  const count = (status) => entries.filter((entry) => entry.data?.status === status).length
  return {
    ok: errors.length === 0,
    workspace,
    kb: 'kb',
    entries,
    errors,
    warnings,
    index: { state: indexState, path: 'kb/INDEX.md', jsonState, jsonPath: '.dsh/kb/index.json' },
    summary: { entries: entries.length, active: count('active'), draft: count('draft'), archived: count('archived'), errors: errors.length, warnings: warnings.length },
  }
}

function compareIssue(left, right) {
  const file = String(left.file ?? '').localeCompare(String(right.file ?? ''))
  if (file !== 0) return file
  return String(left.code).localeCompare(String(right.code))
}

function normalize(text) {
  return text.replace(/\r\n/gu, '\n').trimEnd()
}

function checkSupersedes(entries, errors) {
  const bySlug = new Map(entries.map((entry) => [entry.slug, entry]))
  for (const entry of entries) {
    const data = entry.data ?? {}
    for (const target of asList(data.supersedes)) {
      const other = bySlug.get(target)
      if (other === undefined) {
        push(errors, entry.file, 'E_SUPERSEDE_MISSING', `supersedes "${target}" does not exist`)
        continue
      }
      if (other.data?.status !== 'archived') push(errors, entry.file, 'E_SUPERSEDE_ARCHIVED', `supersedes "${target}" must be archived`)
      if (!asList(other.data?.superseded_by).includes(entry.slug)) push(errors, entry.file, 'E_SUPERSEDE_PAIR', `"${target}" must list superseded_by: [${entry.slug}]`)
    }
    for (const target of asList(data.superseded_by)) {
      const other = bySlug.get(target)
      if (other === undefined) {
        push(errors, entry.file, 'E_SUPERSEDE_MISSING', `superseded_by "${target}" does not exist`)
        continue
      }
      if (other.data?.status === 'archived') push(errors, entry.file, 'E_SUPERSEDE_ARCHIVED', `superseded_by "${target}" must be active or draft, not archived`)
      if (!asList(other.data?.supersedes).includes(entry.slug)) push(errors, entry.file, 'E_SUPERSEDE_PAIR', `"${target}" must list supersedes: [${entry.slug}]`)
    }
  }
}

/**
 * Write `kb/INDEX.md` and `.dsh/kb/index.json`.
 *
 * @param {{workspace: string, entries: object[]}} report
 * @returns {{index: string, json: string}}
 */
export function writeIndex(report) {
  const kbDir = join(report.workspace, 'kb')
  const dotDir = join(report.workspace, '.dsh', 'kb')
  writeFileSync(join(kbDir, 'INDEX.md'), buildIndexText(report.entries), 'utf8')
  mkdirSync(dotDir, { recursive: true })
  writeFileSync(join(dotDir, 'index.json'), `${JSON.stringify(buildIndexJson(report.entries), null, 2)}\n`, 'utf8')
  return { index: 'kb/INDEX.md', json: '.dsh/kb/index.json' }
}

function printReport(report) {
  const { summary } = report
  console.log(`kb: ${summary.entries} entries (${summary.active} active, ${summary.draft} draft, ${summary.archived} archived)`)
  for (const error of report.errors) console.log(`  error [${error.code}] ${error.file}: ${error.message}`)
  for (const warning of report.warnings) console.log(`  warn  [${warning.code}] ${warning.file}: ${warning.message}`)
  console.log(`kb: index ${report.index.state}`)
}

function parseCli(argv) {
  const args = [...argv]
  let command = null
  let workspace = process.cwd()
  let json = false
  let checkOnly = false
  while (args.length > 0) {
    const arg = args.shift()
    if (arg === '--help' || arg === '-h') return { command: 'help' }
    if (arg === '--json') {
      json = true
      continue
    }
    if (arg === '--check') {
      checkOnly = true
      continue
    }
    if (arg === '--workspace' || arg.startsWith('--workspace=')) {
      const value = arg.includes('=') ? arg.slice('--workspace='.length) : args.shift()
      if (value === undefined || value === '') return { error: '--workspace needs a directory' }
      workspace = resolve(value)
      continue
    }
    if (command === null && (arg === 'check' || arg === 'index')) {
      command = arg
      continue
    }
    return { error: `unexpected argument: ${arg}` }
  }
  if (command === null) return { error: 'missing command (check or index)' }
  return { command, workspace, json, checkOnly }
}

export function main(argv) {
  const parsed = parseCli(argv)
  if (parsed.error !== undefined) {
    console.error(`kb: ${parsed.error}`)
    console.error(USAGE)
    return 2
  }
  if (parsed.command === 'help') {
    console.log(USAGE)
    return 0
  }
  const report = buildReport(parsed.workspace)
  if (parsed.command === 'check') {
    if (parsed.json) console.log(JSON.stringify(report, null, 2))
    else printReport(report)
    if (!report.ok) {
      if (!parsed.json) console.error(`kb: check failed (${report.errors.length} error${report.errors.length === 1 ? '' : 's'})`)
      return 1
    }
    if (!parsed.json) console.log(`kb: check passed (${report.warnings.length} warning${report.warnings.length === 1 ? '' : 's'})`)
    return 0
  }
  if (!report.ok) {
    if (parsed.json) console.log(JSON.stringify(report, null, 2))
    else printReport(report)
    if (!parsed.json) console.error('kb: refusing to write an index while validation fails')
    return 1
  }
  if (parsed.checkOnly) {
    const state = report.index.state
    const jsonState = report.index.jsonState
    const current = state === 'current' && jsonState === 'current'
    if (parsed.json) console.log(JSON.stringify({ ok: current, index: report.index }, null, 2))
    else if (current) console.log('kb: INDEX.md and .dsh/kb/index.json are current')
    else console.log(`kb: index is ${state} (INDEX.md), ${jsonState} (.dsh/kb/index.json); run "node scripts/kb.mjs index"`)
    return current ? 0 : 1
  }
  const written = writeIndex(report)
  if (parsed.json) console.log(JSON.stringify({ ok: true, written, report }, null, 2))
  else {
    printReport(report)
    console.log(`kb: wrote ${written.index} and ${written.json}`)
  }
  return 0
}

const invokedDirectly = process.argv[1] !== undefined && pathToFileURL(resolve(process.argv[1])).href === import.meta.url
if (invokedDirectly) process.exitCode = main(process.argv.slice(2))
