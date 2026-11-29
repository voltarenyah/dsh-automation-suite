/**
 * Reading, scoring and writing the knowledge base.
 *
 * The Markdown files are the source of truth. `kb/INDEX.md` and
 * `.dsh/kb/index.json` are derived and must always be rebuildable; `freshness`
 * is computed on every read rather than stored, so a file can never claim to be
 * fresher than the ledger it points at.
 *
 * @module dsh-engineering-knowledge/kb
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

import type { ToolRunContext } from '@deepseek-ai/dsh-tools'

import type { PluginConfig } from './config.js'
import { KbError } from './errors.js'
import {
  asList,
  collectSections,
  findBlockObject,
  isTombstoned,
  parseAnchor,
  parseFrontMatter,
  parseVocab,
  validateEntry,
  type Evidence,
  type EvidenceObject,
  type FieldValue,
  type Issue,
  type ParsedAnchor,
  type ValidateEnv,
  type Vocab,
} from './frontmatter.js'

/** One validated-or-not entry, as the tools see it. */
export interface KbEntry {
  slug: string
  file: string
  inArchive: boolean
  data: Record<string, FieldValue>
  body: string
  anchors: string[]
  blockAnchors: ParsedAnchor[]
  fingerprints: Map<string, string>
  freshness: Freshness
  sections: string[]
}

export interface FreshnessDetail {
  anchor: string
  state: 'fresh' | 'anchor-changed' | 'anchor-missing' | 'unknown'
  recorded?: string
  current?: string
}

export interface Freshness {
  state: 'fresh' | 'anchor-changed' | 'anchor-missing' | 'unknown'
  details: FreshnessDetail[]
}

export interface KbRepo {
  workspace: string
  kbDir: string
  sourceDir: string
  stateDir: string
  entries: KbEntry[]
  errors: Issue[]
  warnings: Issue[]
  vocab: Vocab | null
  sourceExists: boolean
}

const RESERVED_FILES = new Set(['README.md', 'INDEX.md', '_vocab.yml', '_vocab.yaml'])

/** Default vocabulary written by the skeleton; the user edits it afterwards. */
export const DEFAULT_VOCAB = `# 知识库受控词表：每个可用标签一行；\`前缀:*\` 表示该前缀取值自由。
# 新增标签先加到这里，否则 kb_propose 会拒绝。

dev:*
role:*
topic:*
fault:*
net:*
hw:*
fw:*
tia:*
safety:F
safety:std
`

/** The README written by the skeleton. */
export const SKELETON_README = `# 工程知识库（kb/）

- 每条知识一个 \`kb/<slug>.md\`；\`INDEX.md\` 与 \`.dsh/kb/index.json\` 都是派生物，可随时重建。
- 校验与重建索引：调用 \`kb_reindex\`（或发行版仓库的 \`scripts/kb.mjs check|index\`）。
- 写什么：代码里读不出来、以后还会用、有依据、能挂到设备或块上的结论。
- 写入流程：\`kb_propose\` 写 \`draft\`，用户确认后 \`kb_set_status(active)\`。
- 标签必须出现在 \`_vocab.yml\`；锚点 v1 只支持 \`dev:\` 与 \`block:\`。
- 完整规则见发行版仓库 \`docs/knowledgebase-plan.md\`。
`

/** The template written by the skeleton. */
export const SKELETON_TEMPLATE = `---
title: <一句话标题，必须与正文 H1 完全一致>
summary: <≤80 字，一句话结论>
kind: program-note
status: draft
confidence: hypothesis
created: 2026-01-01
updated: 2026-01-01
device: <设备名>
tags: [dev:<设备名>, role:plc]
anchors: [dev:<设备名>, block:<设备名>/FB/<块名>]
fingerprints: []
evidence: []
related: []
---

# <一句话标题，必须与正文 H1 完全一致>

## 结论

## 依据

## 处置与验证
`

/** Resolve the workspace root from the session's working directory. */
export function workspaceRoot(exec: ToolRunContext): string {
  const cwd = exec.agent?.session.header.cwd
  if (typeof cwd !== 'string' || cwd.trim() === '') {
    throw new KbError('workspace_unavailable', 'This tool needs a session working directory, but the call carried none.')
  }
  return resolve(cwd)
}

function isInside(root: string, target: string): boolean {
  const rel = relative(root, target)
  return rel === '' || (!rel.startsWith('..') && !rel.includes(`..${sep}`))
}

/** Refuse a path outside the workspace; the test harness may disable it. */
export function assertInside(config: PluginConfig, root: string, target: string, what: string): void {
  if (!config.requireWorkspace) return
  if (isInside(root, target)) return
  throw new KbError('path_outside_workspace', `${what} must stay inside the workspace root ${root}, but it resolves to ${target}.`)
}

/** Read one device ledger. */
export function readEvidence(sourceDir: string, device: string): Evidence {
  const file = join(sourceDir, device, '_evidence.json')
  if (!existsSync(file)) return { status: 'missing', objects: [], tombstones: [] }
  let root: unknown
  try {
    root = JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return { status: 'invalid', objects: [], tombstones: [] }
  }
  if (root === null || typeof root !== 'object' || Array.isArray(root)) return { status: 'invalid', objects: [], tombstones: [] }
  const record = root as Record<string, unknown>
  const objects: EvidenceObject[] = []
  const dictionary = record['objects']
  if (dictionary !== null && typeof dictionary === 'object' && !Array.isArray(dictionary)) {
    for (const value of Object.values(dictionary as Record<string, unknown>)) {
      if (value !== null && typeof value === 'object') objects.push(value as EvidenceObject)
    }
  }
  if (Array.isArray(record['unexportable'])) {
    for (const value of record['unexportable']) if (value !== null && typeof value === 'object') objects.push(value as EvidenceObject)
  }
  const tombstones = Array.isArray(record['tombstones'])
    ? (record['tombstones'] as unknown[]).filter((item): item is EvidenceObject => item !== null && typeof item === 'object')
    : []
  return { status: 'ok', objects, tombstones }
}

/** Deterministic digest of one ledger fingerprint (sha256 of sorted `id=value` lines). */
export function digestOf(object: EvidenceObject): string | null {
  const fingerprint = object.fingerprint
  if (fingerprint !== null && typeof fingerprint === 'object' && !Array.isArray(fingerprint)) {
    const ids = Object.keys(fingerprint as Record<string, unknown>).sort()
    if (ids.length > 0) {
      const text = `${ids.map((id) => `${id}=${String((fingerprint as Record<string, unknown>)[id] ?? '')}`).join('\n')}\n`
      return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, 8)
    }
  }
  if (typeof object.contentHash === 'string' && object.contentHash.length >= 8) return object.contentHash.slice(0, 8)
  return null
}

function computeFreshness(
  blockAnchors: ParsedAnchor[],
  fingerprints: Map<string, string>,
  sourceExists: boolean,
  evidence: (device: string) => Evidence,
): Freshness {
  if (!sourceExists) return { state: 'unknown', details: [] }
  if (blockAnchors.length === 0) return { state: 'fresh', details: [] }
  const rank = { fresh: 0, unknown: 1, 'anchor-changed': 2, 'anchor-missing': 3 } as const
  let state: Freshness['state'] = 'fresh'
  const details: FreshnessDetail[] = []
  const degrade = (next: Freshness['state']): void => {
    if (rank[next] > rank[state]) state = next
  }
  for (const anchor of blockAnchors) {
    const ledger = evidence(anchor.device)
    if (ledger.status !== 'ok') {
      details.push({ anchor: `block:${anchor.key ?? anchor.raw}`, state: 'unknown' })
      degrade('unknown')
      continue
    }
    const object = findBlockObject(ledger.objects, anchor)
    if (object === null) {
      details.push({ anchor: `block:${anchor.key ?? anchor.raw}`, state: 'anchor-missing' })
      degrade('anchor-missing')
      continue
    }
    const recorded = anchor.key === null ? undefined : fingerprints.get(anchor.key)
    const current = digestOf(object)
    if (recorded === undefined || current === null) {
      details.push({ anchor: `block:${anchor.key ?? anchor.raw}`, state: 'unknown' })
      degrade('unknown')
      continue
    }
    if (recorded !== current) {
      details.push({ anchor: `block:${anchor.key ?? anchor.raw}`, state: 'anchor-changed', recorded, current })
      degrade('anchor-changed')
      continue
    }
    details.push({ anchor: `block:${anchor.key ?? anchor.raw}`, state: 'fresh', recorded, current })
  }
  return { state, details }
}

function entryFromFile(input: {
  slug: string
  file: string
  inArchive: boolean
  text: string
  sourceExists: boolean
  evidence: (device: string) => Evidence
}): { entry: KbEntry | null; errors: Issue[] } {
  const parsed = parseFrontMatter(input.text)
  if (parsed.data === null) {
    return { entry: null, errors: parsed.errors.map((error) => ({ ...error, message: `${input.file}: ${error.message}` })) }
  }
  const data = parsed.data
  const anchors = asList(data.anchors)
  const blockAnchors = anchors.map(parseAnchor).filter((anchor) => anchor.kind === 'block' && anchor.key !== null)
  const fingerprints = new Map<string, string>()
  for (const raw of asList(data.fingerprints)) {
    const at = raw.lastIndexOf('@')
    if (at <= 0) continue
    fingerprints.set(raw.slice(0, at), raw.slice(at + 1))
  }
  const { sections } = collectSections(parsed.body)
  return {
    entry: {
      slug: input.slug,
      file: input.file,
      inArchive: input.inArchive,
      data,
      body: parsed.body,
      anchors,
      blockAnchors,
      fingerprints,
      freshness: computeFreshness(blockAnchors, fingerprints, input.sourceExists, input.evidence),
      sections: [...sections.keys()],
    },
    errors: parsed.errors.map((error) => ({ ...error, message: `${input.file}: ${error.message}` })),
  }
}

/** Load the whole knowledge base. Never throws for a missing `kb/`; returns it in `errors`. */
export function loadKb(workspace: string, config: PluginConfig): KbRepo {
  const kbDir = join(workspace, config.kbDirName)
  const sourceDir = join(workspace, config.sourceDirName)
  const stateDir = join(workspace, config.stateDirName)
  const errors: Issue[] = []
  const warnings: Issue[] = []
  const sourceExists = existsSync(sourceDir)
  if (!sourceExists) warnings.push({ code: 'W_SOURCE_MISSING', message: 'source/ is absent; anchor and freshness checks are skipped' })

  if (!existsSync(kbDir)) {
    return { workspace, kbDir, sourceDir, stateDir, entries: [], errors: [{ code: 'E_KB_MISSING', message: `kb/ does not exist at ${kbDir}` }], warnings, vocab: null, sourceExists }
  }

  const vocabFile = ['_vocab.yml', '_vocab.yaml'].map((name) => join(kbDir, name)).find((file) => existsSync(file))
  const vocabText = vocabFile === undefined ? null : readFileSync(vocabFile, 'utf8')
  const vocabParsed = parseVocab(vocabText)
  if (vocabParsed.error !== null) errors.push({ code: 'E_VOCAB_INVALID', message: `_vocab.yml: ${vocabParsed.error}` })
  if (vocabText === null) warnings.push({ code: 'W_VOCAB_MISSING', message: 'no _vocab.yml; tag values are not checked' })

  const cache = new Map<string, Evidence>()
  const evidence = (device: string): Evidence => {
    if (!cache.has(device)) cache.set(device, readEvidence(sourceDir, device))
    return cache.get(device) ?? { status: 'missing', objects: [], tombstones: [] }
  }

  const files: { name: string; inArchive: boolean }[] = []
  for (const dirent of readdirSync(kbDir, { withFileTypes: true })) {
    if (dirent.isFile() && dirent.name.endsWith('.md') && !RESERVED_FILES.has(dirent.name)) files.push({ name: dirent.name, inArchive: false })
  }
  const archiveDir = join(kbDir, '_archive')
  if (existsSync(archiveDir)) {
    for (const dirent of readdirSync(archiveDir, { withFileTypes: true })) {
      if (dirent.isFile() && dirent.name.endsWith('.md') && !RESERVED_FILES.has(dirent.name)) files.push({ name: dirent.name, inArchive: true })
    }
  }

  const entries: KbEntry[] = []
  for (const file of files) {
    const slug = file.name.slice(0, -'.md'.length)
    const relativeFile = file.inArchive ? `${config.kbDirName}/_archive/${file.name}` : `${config.kbDirName}/${file.name}`
    const text = readFileSync(join(kbDir, file.inArchive ? '_archive' : '', file.name), 'utf8')
    const inspected = entryFromFile({ slug, file: relativeFile, inArchive: file.inArchive, text, sourceExists, evidence })
    errors.push(...inspected.errors)
    if (inspected.entry !== null) entries.push(inspected.entry)
  }

  const devices = new Set(entries.flatMap((entry) => entry.blockAnchors.map((anchor) => anchor.device)))
  for (const device of devices) {
    const ledger = evidence(device)
    if (ledger.status === 'missing') warnings.push({ code: 'W_EVIDENCE_MISSING', message: `no ledger for ${device}; freshness is unknown` })
    if (ledger.status === 'invalid') errors.push({ code: 'E_EVIDENCE_INVALID', message: `${config.sourceDirName}/${device}/_evidence.json is not valid JSON` })
  }

  return { workspace, kbDir, sourceDir, stateDir, entries, errors, warnings, vocab: vocabParsed.vocab, sourceExists }
}

/** The environment `validateEntry` needs, bound to one loaded repo. */
export function validateEnvFor(repo: KbRepo): ValidateEnv {
  const cache = new Map<string, Evidence>()
  return {
    sourceDir: repo.sourceDir,
    sourceExists: repo.sourceExists,
    vocab: repo.vocab,
    evidence: (device) => {
      if (!cache.has(device)) cache.set(device, readEvidence(repo.sourceDir, device))
      return cache.get(device) ?? { status: 'missing', objects: [], tombstones: [] }
    },
  }
}

function deviceOf(entry: KbEntry): string {
  const device = entry.data['device']
  if (typeof device === 'string' && device.trim() !== '') return device.trim()
  const dev = entry.anchors.find((anchor) => anchor.startsWith('dev:'))
  return dev === undefined ? '(未标注设备)' : dev.slice(4)
}

function escapeCell(text: string): string {
  return text.replace(/\|/gu, '\\|').replace(/\r?\n/gu, ' ')
}

const STATUS_ORDER: Record<string, number> = { active: 0, draft: 1, archived: 2 }

/** Render `kb/INDEX.md`; deterministic so staleness can be detected by bytes. */
export function buildIndexText(entries: KbEntry[]): string {
  const groups = new Map<string, KbEntry[]>()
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
    const list = (groups.get(device) ?? []).sort((left, right) => {
      const status = (STATUS_ORDER[String(left.data['status'])] ?? 9) - (STATUS_ORDER[String(right.data['status'])] ?? 9)
      if (status !== 0) return status
      const leftUpdated = String(left.data['updated'] ?? '')
      const rightUpdated = String(right.data['updated'] ?? '')
      if (leftUpdated !== rightUpdated) return leftUpdated < rightUpdated ? 1 : -1
      return left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0
    })
    lines.push(`## ${device}`, '', '| 标题 | kind | status | confidence | updated | freshness | anchors | summary |', '|---|---|---|---|---|---|---|---|')
    for (const entry of list) {
      const file = entry.inArchive ? `_archive/${entry.slug}.md` : `${entry.slug}.md`
      const anchors = entry.anchors.map((anchor) => `\`${anchor}\``).join('<br>')
      lines.push(
        `| [${escapeCell(String(entry.data['title'] ?? ''))}](${file}) | ${String(entry.data['kind'] ?? '')} | ${String(entry.data['status'] ?? '')} | ${String(entry.data['confidence'] ?? '')} | ${String(entry.data['updated'] ?? '')} | ${entry.freshness.state} | ${escapeCell(anchors)} | ${escapeCell(String(entry.data['summary'] ?? ''))} |`,
      )
    }
    lines.push('')
  }
  return `${lines.join('\n').trimEnd()}\n`
}

/** The machine index written to `.dsh/kb/index.json`. */
export function buildIndexJson(entries: KbEntry[]): unknown {
  return {
    schemaVersion: 1,
    generatedBy: 'scripts/kb.mjs',
    kbDir: 'kb',
    devices: [...new Set(entries.map((entry) => deviceOf(entry)))].sort(),
    entries: [...entries]
      .sort((left, right) => (left.slug < right.slug ? -1 : left.slug > right.slug ? 1 : 0))
      .map((entry) => ({
        slug: entry.slug,
        file: entry.file,
        title: entry.data['title'],
        summary: entry.data['summary'],
        kind: entry.data['kind'],
        status: entry.data['status'],
        confidence: entry.data['confidence'],
        created: entry.data['created'],
        updated: entry.data['updated'],
        device: deviceOf(entry),
        tags: asList(entry.data['tags']),
        anchors: entry.anchors,
        fingerprints: Object.fromEntries([...entry.fingerprints.entries()].sort()),
        freshness: entry.freshness,
        sections: entry.sections,
      })),
  }
}

/** Write both derived artefacts; returns their workspace-relative paths. */
export function writeIndexArtifacts(workspace: string, config: PluginConfig, entries: KbEntry[]): { index: string; json: string } {
  const kbDir = join(workspace, config.kbDirName)
  const dotDir = join(workspace, config.stateDirName, 'kb')
  writeFileSync(join(kbDir, 'INDEX.md'), buildIndexText(entries), 'utf8')
  mkdirSync(dotDir, { recursive: true })
  writeFileSync(join(dotDir, 'index.json'), `${JSON.stringify(buildIndexJson(entries), null, 2)}\n`, 'utf8')
  return { index: `${config.kbDirName}/INDEX.md`, json: `${config.stateDirName}/kb/index.json` }
}

/** Create the `kb/` skeleton (README, vocabulary, template). Never overwrites. */
export function ensureSkeleton(workspace: string, config: PluginConfig): string[] {
  const kbDir = join(workspace, config.kbDirName)
  mkdirSync(join(kbDir, '_templates'), { recursive: true })
  const created: string[] = []
  const files: [string, string][] = [
    ['README.md', SKELETON_README],
    ['_vocab.yml', DEFAULT_VOCAB],
    ['_templates/entry.md', SKELETON_TEMPLATE],
  ]
  for (const [name, content] of files) {
    const file = join(kbDir, name)
    if (existsSync(file)) continue
    writeFileSync(file, content, 'utf8')
    created.push(`${config.kbDirName}/${name}`)
  }
  return created
}

/** Re-parse `_vocab.yml` after the skeleton may have created it. */
export function reloadVocab(repo: KbRepo): Vocab | null {
  const file = join(repo.kbDir, '_vocab.yml')
  if (!existsSync(file)) return repo.vocab
  return parseVocab(readFileSync(file, 'utf8')).vocab
}

export interface RecallInput {
  query?: string
  anchors?: string[]
  tags?: string[]
  limit?: number
  includeArchived?: boolean
}

export interface RecallHit {
  entry: KbEntry
  score: number
  why: string[]
}

function normalizedAnchors(raw: string[]): ParsedAnchor[] {
  const result: ParsedAnchor[] = []
  for (const item of raw) {
    const text = item.trim()
    if (text === '') continue
    if (text.includes(':')) {
      const parsed = parseAnchor(text)
      if (parsed.error === undefined) result.push(parsed)
      continue
    }
    if (text.includes('/')) {
      const parsed = parseAnchor(`block:${text}`)
      if (parsed.error === undefined) result.push(parsed)
      continue
    }
    result.push({ kind: 'name', raw: text, device: '', type: null, name: text, key: null })
  }
  return result
}

function keywordsOf(query: string | undefined): string[] {
  if (query === undefined) return []
  return query
    .toLowerCase()
    .split(/[\s,，。;；:：/\\()（）"'`+\-]+/u)
    .map((word) => word.trim())
    .filter((word) => word.length >= 2 || /[\u3400-\u9fff]/u.test(word))
}

/** Score one entry against the request. Zero means "no signal". */
export function scoreEntry(entry: KbEntry, input: RecallInput): RecallHit | null {
  const reasons: string[] = []
  let score = 0
  const wantedAnchors = normalizedAnchors(input.anchors ?? [])
  for (const wanted of wantedAnchors) {
    for (const [index, raw] of entry.anchors.entries()) {
      const own = parseAnchor(raw)
      if (own.error !== undefined) continue
      if (wanted.kind === 'block' && own.kind === 'block') {
        if (wanted.key !== null && own.key === wanted.key) {
          score += 50
          reasons.push(`anchor ${own.raw}`)
          break
        }
        if (wanted.name !== null && own.name === wanted.name) {
          score += 30
          reasons.push(`anchor name ${own.name}`)
          break
        }
      }
      if (wanted.kind === 'dev' && own.kind === 'dev' && own.device === wanted.device) {
        score += 20
        reasons.push(`device ${own.device}`)
        break
      }
      if (wanted.kind === 'name' && own.name === wanted.name) {
        score += 30
        reasons.push(`anchor name ${own.name}`)
        break
      }
      if (index > 20) break
    }
  }

  const entryTags = asList(entry.data['tags'])
  for (const tag of input.tags ?? []) {
    if (!entryTags.includes(tag)) continue
    const prefix = tag.split(':')[0] ?? ''
    score += prefix === 'dev' || prefix === 'fault' || prefix === 'topic' ? 6 : 3
    reasons.push(`tag ${tag}`)
  }

  const words = keywordsOf(input.query)
  if (words.length > 0) {
    const title = String(entry.data['title'] ?? '').toLowerCase()
    const summary = String(entry.data['summary'] ?? '').toLowerCase()
    const body = entry.body.toLowerCase()
    let bodyHits = 0
    for (const word of words) {
      if (title.includes(word)) {
        score += 5
        reasons.push(`title "${word}"`)
      }
      if (summary.includes(word)) {
        score += 4
        reasons.push(`summary "${word}"`)
      }
      if (body.includes(word) && bodyHits < 5) {
        score += 1
        bodyHits += 1
      }
    }
  }

  if (score === 0) return null
  if (entry.data['status'] === 'draft') score *= 0.6
  const confidence = entry.data['confidence']
  score *= confidence === 'verified' ? 1 : confidence === 'observed' ? 0.9 : 0.7
  score *= entry.freshness.state === 'fresh' ? 1 : entry.freshness.state === 'anchor-changed' ? 0.6 : entry.freshness.state === 'anchor-missing' ? 0.3 : 0.8
  return { entry, score: Math.round(score * 10) / 10, why: reasons.slice(0, 6) }
}

/** Rank candidates; archived entries only when asked for. */
export function recall(repo: KbRepo, input: RecallInput): RecallHit[] {
  const hits: RecallHit[] = []
  for (const entry of repo.entries) {
    if (!input.includeArchived && entry.data['status'] === 'archived') continue
    const hit = scoreEntry(entry, input)
    if (hit !== null) hits.push(hit)
  }
  hits.sort((left, right) => {
    if (right.score !== left.score) return right.score - left.score
    const leftUpdated = String(left.entry.data['updated'] ?? '')
    const rightUpdated = String(right.entry.data['updated'] ?? '')
    return leftUpdated < rightUpdated ? 1 : leftUpdated > rightUpdated ? -1 : 0
  })
  const limit = Math.max(1, Math.min(10, input.limit ?? 5))
  return hits.slice(0, limit)
}

/** Portable spelling of a path inside the workspace. */
export function portable(workspace: string, absolute: string): string {
  return relative(workspace, absolute).split(sep).join('/')
}

/** True when the file name is a legal knowledge-base slug. */
export function isSlug(text: string): boolean {
  return /^[a-z0-9]+(?:-[a-z0-9]+)*$/u.test(text) && text.length <= 60
}

/** Resolve an existing entry file, refusing path escapes. */
export function entryPathFor(repo: KbRepo, slug: string): { file: string; inArchive: boolean } {
  if (!isSlug(slug)) throw new KbError('kb_slug_invalid', `"${slug}" is not a legal slug (lowercase ASCII words joined by hyphens).`)
  const live = join(repo.kbDir, `${slug}.md`)
  if (existsSync(live)) return { file: live, inArchive: false }
  const archived = join(repo.kbDir, '_archive', `${slug}.md`)
  if (existsSync(archived)) return { file: archived, inArchive: true }
  throw new KbError('kb_not_found', `No entry kb/${slug}.md (or kb/_archive/${slug}.md).`)
}

/** Build a body from the tool's section inputs. */
export function buildBody(input: {
  title: string
  conclusion: string
  phenomena?: string
  justification?: string
  handling?: string
  related?: string
}): string {
  const sections: string[] = [`# ${input.title}`, '', '## 结论', input.conclusion.trim(), '']
  if (input.phenomena !== undefined && input.phenomena.trim() !== '') sections.push('## 现象与条件', input.phenomena.trim(), '')
  if (input.justification !== undefined && input.justification.trim() !== '') sections.push('## 依据', input.justification.trim(), '')
  if (input.handling !== undefined && input.handling.trim() !== '') sections.push('## 处置与验证', input.handling.trim(), '')
  if (input.related !== undefined && input.related.trim() !== '') sections.push('## 相关', input.related.trim(), '')
  return `${sections.join('\n').trimEnd()}\n`
}
