/**
 * Instruction knowledge: search the shipped V17 instruction index, and open one
 * topic's parameter table plus our own XML notes.
 *
 * Why this exists (decisions D35/D36): an agent that has never used a Siemens
 * instruction can only imitate XML it already saw. The human path is "find the
 * instruction by name in the pane, press F1, read the description / parameters /
 * example, then use it". This module is that path without TIA Portal installed:
 * `index.json` is the pane, a page file is the F1 window, and `enhance/<name>.md`
 * is our own addition — the part the manual never says, namely how the
 * instruction is spelled in SIMATIC ML.
 *
 * Two facts drive the design, both measured rather than assumed:
 *
 * 1. **The help title is not the XML element name.** The index says `CMP ==`,
 *    `MOVE`, `S_MOVE`, `NORM_X`; the exported XML says `Eq`, `Move`, `S_Move`,
 *    `Normalize`. A model that wants equality writes `Eq`, so searching only the
 *    help titles would return nothing for the most common instruction in a
 *    program. `instructions/aliases.json` carries the bridge.
 *
 * 2. **Some near-miss names are different instructions, not spellings.** `Move`
 *    moves a value and `S_Move` moves a string; `Contact` is a normally open
 *    contact (a normally closed one is `Contact` + `<Negated>`) while `NContact`
 *    is a negative *edge* contact; `Runtime` measures program runtime and `RTM` is
 *    the runtime meter. So case is folded **only inside a declared alias group**,
 *    never globally — a global fold would resolve `s_move` to `Move`, which is
 *    precisely the mistake this data exists to prevent.
 *
 * Nothing here talks to TIA Portal or to the controller: it reads JSON and
 * Markdown shipped in the package.
 *
 * @module @automation-suite/tia-openness-v17/instruction-tools
 */

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/** `instructions/` beside the built `lib/`, the same anchor `skills.ts` uses. */
export const INSTRUCTIONS_DIR = join(fileURLToPath(new URL('..', import.meta.url)), 'instructions')

/** Committed index, one row per help topic. */
export const INDEX_PATH = join(INSTRUCTIONS_DIR, 'index.json')

/** Per-topic page files, `<id>.json`. */
export const PAGES_DIR = join(INSTRUCTIONS_DIR, 'pages')

/** XML-element ↔ help-title bridge. Hand-curated; see the file's own `$comment`. */
export const ALIASES_PATH = join(INSTRUCTIONS_DIR, 'aliases.json')

/** Our XML notes per instruction, written by the lab issues. May be absent. */
export const ENHANCE_DIR = join(INSTRUCTIONS_DIR, 'enhance')

/** Default and hard cap for `instruction_doc`'s rendered body. */
export const DEFAULT_MAX_CHARS = 8000
export const HARD_MAX_CHARS = 12000

/** Default and hard cap for `instruction_search`'s result list. */
export const DEFAULT_LIMIT = 20
export const HARD_LIMIT = 50

/** One row of `index.json`. */
export interface InstructionEntry {
  /** Slug, also the page file name. */
  id: string
  /** Help topic title, e.g. `CMP ==` or `TON`. */
  name: string
  /** One-line purpose, straight from the table of contents. */
  summary: string
  /** `instruction` or `group` (a table-of-contents heading rather than an instruction). */
  kind: string
  /** Editors that offer it (`LAD`, `FBD`, …). */
  languages: string[]
  /** CPUs the help scope names, e.g. `S7-1500`. */
  cpus: string[]
  /** Help package it came from. */
  zip: string
  /**
   * Table-of-contents breadcrumbs. Optional because an older index may predate
   * the field; the legacy check simply reports nothing then.
   */
  tocPath?: string[]
  /** Parameter rows parsed out of the page, as a count only. */
  parameterCount: number
  /** Always `V17`; the index is built from that help set only. */
  tiaVersion: string
}

/** One parameter-table row as the page file holds it. */
export interface InstructionParameter {
  name: string
  declaration?: string
  description?: string
  /** `dataType` / `memoryArea` as printed for the row (the common case). */
  dataType?: string
  memoryArea?: string
  /** Per-CPU variants when the manual prints a `S7-1200` / `S7-1500` split. */
  byCpu?: Record<string, { dataType?: string; memoryArea?: string }>
}

/**
 * True for a parameter row that is really a footnote the extractor could not tell
 * from a table row.
 *
 * The V17 help prints notes *under* the parameter table ("1) The DSTBLK parameter
 * is declared as Output …", "As detailed above, the data types ARRAY …"). The
 * builder keeps them because they sit in the same table, and 36 of 1235 pages
 * carry one. Showing them as if they were pins would have the model wire up a pin
 * called "1) The DSTBLK…", so they are dropped here rather than in the shipped
 * index — the index stays a faithful copy of the page, and the tool decides what a
 * *parameter* is.
 *
 * Only prose is dropped. `<Operand>`, `<Operand1>`, `IN1` are genuine operand
 * rows and stay.
 */
export function isFootnoteRow(parameter: InstructionParameter): boolean {
  const name = String(parameter.name ?? '').trim()
  if (name.length === 0) return true
  if (/^[<>]/.test(name)) return false
  if (/^\d\)/.test(name)) return true
  // A pin name is short and has no sentence punctuation; a footnote is a sentence.
  return name.length > 60 || /\.\s|,\s*(the|and)\s/i.test(name)
}

/** The parameter rows that are actually pins. */
export function pinRows(page: InstructionPage | null): InstructionParameter[] {
  return (page?.parameters ?? []).filter((parameter) => !isFootnoteRow(parameter))
}

/** A page file. Deliberately carries no prose: see D40. */
export interface InstructionPage {
  id: string
  name: string
  summary: string
  languages: string[]
  cpus: string[]
  parameters: InstructionParameter[]
  /** True when the help page had an Example section (its text is not shipped). */
  hasExample?: boolean
  source?: { zip?: string; topicPath?: string; tocPath?: string[] }
  tiaVersion: string
}

/** One alias row. */
export interface AliasGroup {
  /** The `<Part Name>` as exported. */
  xml: string
  /** The help topic title to open, or `null` when no single page is right. */
  topic: string | null
  /** Extra spellings, matched case-insensitively inside this group only. */
  also?: string[]
  summary?: string
  evidence?: string
  /** True when the element name was not observed in the corpus and is inferred. */
  unconfirmed?: boolean
  /** Row present only to record an exclusion. */
  excluded?: boolean
}

/** The parse of `aliases.json`. */
export interface AliasTable {
  groups: AliasGroup[]
  tiaVersion?: string
}

/** A search hit, already carrying what the model needs to choose without the page. */
export interface SearchHit {
  id: string
  name: string
  summary: string
  languages: string[]
  cpus: string[]
  parameterCount: number
  /** How the query matched, so the model can weigh an exact name over a summary. */
  matched: 'name' | 'alias' | 'summary'
  /** The XML element name(s) that reach this topic, when the alias table knows any. */
  xmlNames: string[]
  /**
   * True when the help files this instruction under a retired-technology section
   * (`Legacy`, `SIMATIC Timers`). Those pages describe instructions that a new
   * program should not use, so they rank behind the live ones and say so.
   */
  legacy: boolean
}

/** Everything the two tools need, loaded once per call from disk. */
export interface InstructionCorpus {
  index: InstructionEntry[]
  aliases: AliasTable
  /** The directory the data came from, so nested reads need no second argument. */
  directory: string
}

/** Raised when the shipped data is missing; the tool turns it into a local failure. */
export class InstructionDataError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'InstructionDataError'
  }
}

/**
 * Loads the index and the alias table.
 *
 * @returns the corpus.
 * @throws {InstructionDataError} when the committed index is absent or unparseable,
 *   with the command that regenerates it. A missing alias table is **not** an
 *   error: the tools still work on help titles alone, which is the pre-#21 state.
 */
export function loadCorpus(directory: string = INSTRUCTIONS_DIR): InstructionCorpus {
  const indexPath = join(directory, 'index.json')
  if (!existsSync(indexPath)) {
    throw new InstructionDataError(
      `The instruction index is missing (${indexPath}). It ships with the package; rebuild it with ` +
        '`npm run instructions:build` in packages/dsh-tia-openness-v17-min.',
    )
  }
  let index: InstructionEntry[]
  try {
    const parsed: unknown = JSON.parse(readFileSync(indexPath, 'utf8'))
    if (!Array.isArray(parsed)) throw new Error('index.json is not an array')
    index = parsed as InstructionEntry[]
  } catch (error) {
    throw new InstructionDataError(
      `The instruction index at ${indexPath} could not be read: ${(error as Error).message}. ` +
        'Rebuild it with `npm run instructions:build`.',
    )
  }

  let aliases: AliasTable = { groups: [] }
  const aliasPath = join(directory, 'aliases.json')
  if (existsSync(aliasPath)) {
    try {
      const parsed: unknown = JSON.parse(readFileSync(aliasPath, 'utf8'))
      const groups = (parsed as AliasTable | null)?.groups
      if (Array.isArray(groups)) aliases = { groups, tiaVersion: (parsed as AliasTable).tiaVersion }
    } catch {
      // A corrupt alias table degrades search to help titles; it must not make the
      // index unusable, because the index is what the tools exist for.
    }
  }
  return { index, aliases, directory }
}

/** Folds one name for comparison: trimmed, collapsed whitespace, upper case. */
function fold(value: string): string {
  return value.trim().replace(/\s+/g, ' ').toUpperCase()
}

/**
 * Maps a folded name to the alias groups that claim it.
 *
 * Keyed by the folded `xml` name and every folded `also` entry. Two groups may not
 * claim the same folded name; the alias file is validated against that rule, so a
 * collision here means hand-edited data and the first group wins.
 */
export function aliasLookup(aliases: AliasTable): Map<string, AliasGroup[]> {
  const map = new Map<string, AliasGroup[]>()
  for (const group of aliases.groups) {
    if (group.excluded === true) continue
    for (const name of [group.xml, ...(group.also ?? [])]) {
      if (typeof name !== 'string' || name.trim().length === 0) continue
      const key = fold(name)
      const bucket = map.get(key)
      if (bucket === undefined) map.set(key, [group])
      else if (!bucket.includes(group)) bucket.push(group)
    }
  }
  return map
}

/** The XML element names that reach one topic, for display next to a hit. */
function xmlNamesFor(topic: string, aliases: AliasTable): string[] {
  const folded = fold(topic)
  const names: string[] = []
  for (const group of aliases.groups) {
    if (group.excluded === true || group.topic === null) continue
    if (fold(group.topic) !== folded) continue
    for (const name of [group.xml, ...(group.also ?? [])]) {
      if (typeof name === 'string' && name.trim().length > 0 && !names.includes(name)) names.push(name)
    }
  }
  return names
}

/** CPU filter: `S7-1500` matches the entry's `S7-1500` without spelling out every variant. */
function matchesCpu(entry: InstructionEntry, wanted: string): boolean {
  const needle = fold(wanted)
  return entry.cpus.some((cpu) => fold(cpu) === needle || fold(cpu).includes(needle))
}

/** Language filter, case-insensitive. */
function matchesLanguage(entry: InstructionEntry, wanted: string): boolean {
  const needle = fold(wanted)
  return entry.languages.some((language) => fold(language) === needle)
}

/** What one search request asks for. */
export interface SearchRequest {
  query: string
  language?: string
  cpu?: string
  limit?: number
  /** Include table-of-contents headings (`kind: group`) as well as instructions. */
  includeGroups?: boolean
}

/**
 * Ranks the index for one query.
 *
 * Order is name-exact, then alias-exact, then name-prefix, then name-substring,
 * then summary-substring; ties break alphabetically by name so two identical
 * queries never reorder between calls.
 */
export function searchInstructions(corpus: InstructionCorpus, request: SearchRequest): SearchHit[] {
  const query = request.query.trim()
  if (query.length === 0) return []
  const needle = fold(query)
  const limit = Math.min(Math.max(request.limit ?? DEFAULT_LIMIT, 1), HARD_LIMIT)
  const lookup = aliasLookup(corpus.aliases)

  /** Pages already read, so a wide query does not re-read one page per candidate. */
  const pinCounts = new Map<string, number>()
  const pinCount = (id: string): number => {
    const cached = pinCounts.get(id)
    if (cached !== undefined) return cached
    const count = pinRows(readPage(id, corpus.directory)).length
    pinCounts.set(id, count)
    return count
  }

  /** Topics an alias row resolves to, so `Eq` reaches `CMP ==`. */
  const aliasTopics = new Set<string>()
  for (const group of lookup.get(needle) ?? []) {
    if (group.topic !== null) aliasTopics.add(fold(group.topic))
  }

  const ranked: Array<{ rank: number; hit: SearchHit }> = []
  for (const entry of corpus.index) {
    if (entry.kind !== 'instruction' && request.includeGroups !== true) continue
    if (request.language !== undefined && !matchesLanguage(entry, request.language)) continue
    if (request.cpu !== undefined && !matchesCpu(entry, request.cpu)) continue

    const name = fold(entry.name)
    let rank: number
    let matched: SearchHit['matched']
    if (name === needle) {
      rank = 0
      matched = 'name'
    } else if (aliasTopics.has(fold(entry.name))) {
      rank = 1
      matched = 'alias'
    } else if (name.startsWith(needle)) {
      rank = 2
      matched = 'name'
    } else if (name.includes(needle)) {
      rank = 3
      matched = 'name'
    } else if (fold(entry.summary).includes(needle)) {
      rank = 4
      matched = 'summary'
    } else if (needle.includes(' ') && mentionsEveryWord(entry, needle)) {
      // A multi-word query describes a need ("compare equal", "on-delay timer")
      // rather than naming an instruction. Rank by how much of the query the
      // short summary accounts for: `CMP ==` summarises as "Equal", covering
      // half of "compare equal", while `CMP <=` ("Less or equal") covers the same
      // number of tokens but adds one the query never asked for — so a summary
      // whose excess is smallest wins, and alphabetical order stops deciding it.
      const summaryWords = fold(entry.summary).split(/[^A-Z0-9]+/).filter((word) => word.length > 0)
      const asked = needle.split(/\s+/).filter((term) => term.length > 0)
      const hits = asked.filter((term) =>
        summaryWords.some((word) => word === term || word.startsWith(term.slice(0, Math.max(3, Math.ceil(term.length * 0.6))))),
      ).length
      const excess = Math.max(summaryWords.length - hits, 0)
      rank = 5 + excess
      matched = 'summary'
    } else {
      continue
    }

    ranked.push({
      rank,
      hit: {
        id: entry.id,
        name: entry.name,
        summary: entry.summary,
        languages: entry.languages,
        cpus: entry.cpus,
        parameterCount: pinCount(entry.id),
        matched,
        xmlNames: xmlNamesFor(entry.name, corpus.aliases),
        legacy: isLegacy(entry),
      },
    })
  }

  // A retired instruction can out-rank a live one only on its own merits: the
  // `Legacy` sort key sits after `rank`, so an exact name match still wins, but
  // among summary matches the live instruction comes first. Searching
  // "on-delay timer" used to answer with `---( SD )---` (legacy) and never reach
  // `TON`.
  ranked.sort(
    (left, right) =>
      left.rank - right.rank ||
      Number(left.hit.legacy) - Number(right.hit.legacy) ||
      left.hit.name.localeCompare(right.hit.name),
  )
  return ranked.slice(0, limit).map((entry) => entry.hit)
}

/**
 * Whether the help places this topic under a retired-technology section.
 *
 * The TOC path is the only signal available: the page title for `---( SD )---`
 * is just "Start on-delay timer", identical in shape to `TON`'s, so the section
 * it lives in is what tells them apart.
 */
/**
 * Whether every word of a folded query appears somewhere in the entry.
 *
 * Two departures from a plain substring test, both needed for real queries:
 *
 * - words are compared on a shared stem, because `compare` is not a substring of
 *   `comparator` even though the help calls that section "Comparator operations";
 * - a word may hit any part of the entry, because `on-delay` lives in the summary
 *   and `timer` in the breadcrumbs.
 */
function mentionsEveryWord(entry: InstructionEntry, needle: string): boolean {
  // `fold` upper-cases, so every token comparison below is case-insensitive by
  // working on the upper-case form rather than assuming lower case.
  const haystack = fold([entry.name, entry.summary, ...(entry.tocPath ?? [])].join(' '))
  const words = haystack.split(/[^A-Z0-9]+/).filter((word) => word.length > 0)
  return needle
    .split(/\s+/)
    .every((term) => {
      if (term.length === 0) return true
      if (haystack.includes(term)) return true
      const stem = term.slice(0, Math.max(3, Math.ceil(term.length * 0.6)))
      return words.some((word) => word.startsWith(stem))
    })
}

function isLegacy(entry: InstructionEntry): boolean {
  const crumbs = entry.tocPath ?? []
  return crumbs.some((crumb) => /^(Legacy|SIMATIC Timers)\b/i.test(crumb.trim()))
}

/**
 * Resolves the `name` argument of `instruction_doc` to one index entry.
 *
 * Accepts a help title (`CMP ==`), an XML element name (`Eq`), or a slug id
 * (`cmp--kop`). When several pages share a title — the LAD and FBD builds of one
 * instruction, or the S7-300/400 variant — the caller's `language` picks one and
 * the remainder is reported so the model knows it had a choice.
 */
export function resolveTopic(
  corpus: InstructionCorpus,
  name: string,
  language?: string,
): { entry: InstructionEntry; others: InstructionEntry[] } | null {
  const needle = fold(name)
  if (needle.length === 0) return null

  const candidates: InstructionEntry[] = []
  const push = (entry: InstructionEntry | undefined): void => {
    if (entry !== undefined && !candidates.includes(entry)) candidates.push(entry)
  }

  for (const entry of corpus.index) {
    if (fold(entry.id) === needle) push(entry)
  }
  for (const entry of corpus.index) {
    if (fold(entry.name) === needle) push(entry)
  }
  if (candidates.length === 0) {
    const lookup = aliasLookup(corpus.aliases)
    for (const group of lookup.get(needle) ?? []) {
      if (group.topic === null) continue
      for (const entry of corpus.index) {
        if (fold(entry.name) === fold(group.topic)) push(entry)
      }
    }
  }
  if (candidates.length === 0) return null

  const instructions = candidates.filter((entry) => entry.kind === 'instruction')
  const pool = instructions.length > 0 ? instructions : candidates
  const preferred =
    language === undefined
      ? undefined
      : pool.find((entry) => matchesLanguage(entry, language)) ??
        // A conversion instruction is usable from either editor; prefer the LAD
        // build when the caller named an editor this page does not list.
        pool.find((entry) => entry.languages.some((value) => fold(value) === 'LAD'))
  const chosen = preferred ?? pool[0]
  if (chosen === undefined) return null
  return { entry: chosen, others: pool.filter((entry) => entry !== chosen) }
}

/** Reads one page file. */
export function readPage(id: string, directory: string = INSTRUCTIONS_DIR): InstructionPage | null {
  const path = join(directory, 'pages', `${id}.json`)
  if (!existsSync(path)) return null
  try {
    return JSON.parse(readFileSync(path, 'utf8')) as InstructionPage
  } catch {
    return null
  }
}

/** One enhancement document found on disk. */
export interface Enhancement {
  /** The file it came from. */
  file: string
  /** Parsed frontmatter values, all strings. */
  fields: Record<string, string>
  /** The body without its frontmatter. */
  body: string
}

/**
 * Reads `enhance/<slug>.md`, matching the file name case-insensitively against
 * the XML name, the help title and the id.
 *
 * @returns the document, or `null` when none is shipped for this instruction.
 */
export function readEnhancement(
  entry: InstructionEntry,
  directory: string = INSTRUCTIONS_DIR,
): Enhancement | null {
  const enhanceDir = join(directory, 'enhance')
  if (!existsSync(enhanceDir)) return null
  let names: string[]
  try {
    names = readdirSync(enhanceDir).filter((name) => name.toLowerCase().endsWith('.md'))
  } catch {
    return null
  }

  const wanted = new Set<string>([
    fold(entry.name),
    fold(entry.id),
    ...xmlNamesFor(entry.name, loadCorpus(directory).aliases).map(fold),
  ])
  const match = names.find((name) => wanted.has(fold(name.slice(0, -'.md'.length))))
  if (match === undefined) return null

  try {
    const raw = readFileSync(join(enhanceDir, match), 'utf8')
    return { file: join(enhanceDir, match), ...splitFrontmatter(raw) }
  } catch {
    return null
  }
}

/**
 * Splits YAML frontmatter from a Markdown body.
 *
 * Only the flat `key: value` subset is parsed, the same deliberate restriction
 * `skills.ts` makes: this package ships no YAML parser and the contract in D36
 * only needs scalars.
 */
export function splitFrontmatter(raw: string): { fields: Record<string, string>; body: string } {
  const lines = raw.split(/\r?\n/)
  const first = lines[0]
  if (first === undefined || first.trim() !== '---') return { fields: {}, body: raw.trim() }
  let end = -1
  for (let index = 1; index < lines.length; index += 1) {
    if ((lines[index] ?? '').trim() === '---') {
      end = index
      break
    }
  }
  if (end < 0) return { fields: {}, body: raw.trim() }

  const fields: Record<string, string> = {}
  for (const line of lines.slice(1, end)) {
    const match = /^([A-Za-z0-9_-]+)\s*:\s*(.*)$/.exec(line)
    if (match === null) continue
    const key = match[1]
    const value = match[2]
    if (key === undefined || value === undefined) continue
    fields[key] = value.trim().replace(/^["']|["']$/g, '')
  }
  return { fields, body: lines.slice(end + 1).join('\n').trim() }
}

/** What `instruction_doc` should include. */
export type DocSection = 'parameters' | 'example' | 'enhance'

/** Renders one parameter row as a line, honouring the per-CPU split when present. */
export function formatParameter(parameter: InstructionParameter): string {
  const head = [parameter.declaration, parameter.name].filter((value) => value !== undefined).join(' ')
  const parts: string[] = [`  ${head}`]
  if (parameter.dataType !== undefined && parameter.dataType.length > 0) parts.push(parameter.dataType)
  if (parameter.memoryArea !== undefined && parameter.memoryArea.length > 0) parts.push(parameter.memoryArea)
  const line = parts.join(' · ')

  const byCpu = parameter.byCpu
  if (byCpu === undefined || Object.keys(byCpu).length === 0) {
    return parameter.description === undefined || parameter.description.length === 0
      ? line
      : `${line}\n    ${parameter.description}`
  }
  const variants = Object.entries(byCpu)
    .map(([cpu, value]) => `${cpu}: ${[value.dataType, value.memoryArea].filter((v) => v !== undefined && v.length > 0).join(' · ')}`)
    .join('; ')
  const withDesc =
    parameter.description === undefined || parameter.description.length === 0
      ? line
      : `${line}\n    ${parameter.description}`
  return `${withDesc}\n    per CPU — ${variants}`
}

/** One rendered document plus the facts the caller needs to trust it. */
export interface RenderedDoc {
  /** The text handed to the model. */
  text: string
  /** True when the body was cut at `maxChars`. */
  truncated: boolean
  /** True when an enhancement document was found and included. */
  hasEnhancement: boolean
  /** The `verified` value from the enhancement frontmatter, when present. */
  verified?: string
}

/**
 * Renders one instruction: summary, parameter table, the example's presence, then
 * our enhancement document.
 *
 * The example's **text** is not shipped (D40: Siemens prose stays off the
 * distribution), so this says the page has one and that reading it needs a TIA
 * installation — it never pretends the body arrived.
 */
export function renderDoc(
  corpus: InstructionCorpus,
  entry: InstructionEntry,
  page: InstructionPage | null,
  options: { include?: DocSection[]; maxChars?: number; directory?: string } = {},
): RenderedDoc {
  const include = new Set<DocSection>(options.include ?? ['parameters', 'example', 'enhance'])
  const maxChars = Math.min(Math.max(options.maxChars ?? DEFAULT_MAX_CHARS, 500), HARD_MAX_CHARS)
  const lines: string[] = []

  lines.push(`${entry.name} — ${entry.summary}`)
  const scope = [entry.languages.join('/'), entry.cpus.join(', ')].filter((value) => value.length > 0).join(' · ')
  if (scope.length > 0) lines.push(`Scope: ${scope}${entry.tiaVersion.length > 0 ? ` · TIA ${entry.tiaVersion}` : ''}`)
  const xmlNames = xmlNamesFor(entry.name, corpus.aliases)
  if (xmlNames.length > 0) {
    lines.push(`XML element name${xmlNames.length > 1 ? 's' : ''}: ${xmlNames.map((name) => `<Part Name="${name}">`).join(' / ')}`)
  } else {
    lines.push(
      'XML element name: not mapped yet. This page is the manual entry; the <Part Name> it becomes in ' +
        'exported XML is recorded per instruction in instructions/aliases.json, and this one is not there.',
    )
  }
  lines.push('')

  if (include.has('parameters')) {
    // Footnotes sit inside the printed table; they are dropped here so a model can
    // never mistake one for a pin (see isFootnoteRow).
    const parameters = pinRows(page)
    if (parameters.length === 0) {
      lines.push('Parameters: the help page for this topic has no parameter table (it may be a section heading).')
    } else {
      lines.push(`Parameters (${parameters.length}):`)
      for (const parameter of parameters) lines.push(formatParameter(parameter))
    }
    lines.push('')
  }

  if (include.has('example')) {
    if (page?.hasExample === true) {
      lines.push(
        'Example: this help page has one, but its text is Siemens manual prose and is not shipped with the package ' +
          '(decisions D40). Read it in TIA Portal (F1 on the instruction), or rely on the XML section below.',
      )
    } else {
      lines.push('Example: this help page has none.')
    }
    lines.push('')
  }

  let hasEnhancement = false
  let verified: string | undefined
  if (include.has('enhance')) {
    const enhancement = readEnhancement(entry, options.directory ?? INSTRUCTIONS_DIR)
    if (enhancement === null) {
      lines.push(
        'XML usage: none recorded yet. Do NOT invent the element name, its Version or its pin names — this ' +
          'instruction has no lab-verified XML note, so copy the shape from a block that already uses it ' +
          '(knowledge_search / export_blocks) before writing it.',
      )
    } else {
      hasEnhancement = true
      verified = enhancement.fields.verified
      const version = enhancement.fields.partVersion
      const state =
        verified === 'compiled'
          ? 'compiled in the instruction lab — safe to copy'
          : verified === 'unverified'
            ? 'NOT OBSERVED IN ANY EXPORT — no sample exists, every detail below is extrapolated; do not write XML from this'
            : verified === 'export-only'
            ? 'ANALYSED FROM AN EXPORT ONLY — never imported back into TIA, so a mistake here is unverified'
            : 'no verified marker in its frontmatter'
      lines.push(`XML usage (${enhancement.fields.instruction ?? entry.name}${version === undefined ? '' : `, Part Version ${version}`}): ${state}`)
      if (enhancement.fields.source !== undefined) lines.push(`Source: ${enhancement.fields.source}`)
      lines.push('')
      lines.push(enhancement.body)
    }
    lines.push('')
  }

  const text = lines.join('\n').trimEnd()
  if (text.length <= maxChars) return { text, truncated: false, hasEnhancement, ...(verified === undefined ? {} : { verified }) }

  const cut = text.slice(0, maxChars)
  return {
    text:
      `${cut}\n\n[truncated at ${maxChars} characters of ${text.length}. Re-run with a larger max_chars ` +
      `(hard cap ${HARD_MAX_CHARS}) or narrow the request with include: ['parameters'] / ['enhance'].]`,
    truncated: true,
    hasEnhancement,
    ...(verified === undefined ? {} : { verified }),
  }
}
