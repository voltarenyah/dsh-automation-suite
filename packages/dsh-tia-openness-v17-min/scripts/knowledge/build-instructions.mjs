#!/usr/bin/env node
/**
 * Builds the offline TIA Portal V17 instruction index that ships inside this
 * package (`instructions/`), and verifies that the committed copy is still
 * consistent.
 *
 * Why a generated copy at all: the model needs to pick an instruction *before*
 * it writes XML, the way a human programmer searches the instruction list and
 * then presses F1. The F1 payload lives in the TIA installation
 * (`Portal V17/Help/en-US/*.zip`, one `.htm` topic per instruction), which a
 * plugin cannot rely on: the path moves between installations and a session on
 * a machine without TIA would see nothing. So the topics are normalised here,
 * once, and the result is committed.
 *
 * What ships and what does not (see `docs/decisions.md` D35 and D40):
 *   instructions/index.json        one row per help topic: name, one-line
 *                                  summary, CPU coverage, language, where it
 *                                  came from. Ships.
 *   instructions/pages/<id>.json   the parameter table, normalised into fields.
 *                                  Ships.
 *   instructions/.prose/<id>.json  the prose Description/Example sections.
 *                                  Does NOT ship: writing Siemens manual text
 *                                  into a distributable bundle is a licensing
 *                                  question this repository has not answered.
 *                                  Written only with `--with-prose`, and the
 *                                  directory is gitignored.
 *
 * Version policy: the index is built from V17 help only, because the plugin
 * targets V17 (`ProjectCompatibilityVersion 17.0.0.0`). The Chinese help
 * directory ships no instruction packages, so every page here is English —
 * stated in the README so nobody assumes otherwise.
 *
 * Usage:
 *   node scripts/knowledge/build-instructions.mjs               # rebuild the index
 *   node scripts/knowledge/build-instructions.mjs --with-prose  # also write .prose/
 *   node scripts/knowledge/build-instructions.mjs --check       # offline: fail when stale
 *
 * `--build` needs a local V17 installation and fails loudly when a declared
 * help package is missing; `--check` never touches the help directory and only
 * validates the committed artifacts.
 */

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { inflateRawSync } from 'node:zlib'

const PACKAGE = dirname(dirname(dirname(fileURLToPath(import.meta.url))))
const INSTRUCTIONS = join(PACKAGE, 'instructions')
const PAGES = join(INSTRUCTIONS, 'pages')
const PROSE = join(INSTRUCTIONS, '.prose')
const MANIFEST = join(INSTRUCTIONS, 'manifest.json')
const INDEX = join(INSTRUCTIONS, 'index.json')

/** Only ever V17: the index must match the TIA version this plugin supports. */
const TIA_VERSION = 'V17'
/** Where TIA Portal V17 keeps the English help topics. Overridable for odd installs. */
const HELP_ROOT = process.env.TIA_V17_HELP_DIR ?? 'C:\\Program Files\\Siemens\\Automation\\Portal V17\\Help\\en-US'

/**
 * The help packages that carry instruction reference topics.
 *
 * `languages` is the IEC language a topic is written for, taken from the
 * package name (KOP = Ladder, FUP = Function block diagram). Extended and
 * conversion instructions are usable from both editors, so they list both.
 *
 * Adding a package is a one-line change here: the builder walks whatever this
 * list declares, and `--check` re-derives the counts from the committed index.
 */
const PACKAGES = [
  { zip: 'ProgKOP2MenUS.zip', languages: ['LAD'] },
  { zip: 'ProgFUP2MenUS.zip', languages: ['FBD'] },
  { zip: 'ProgExtInstr2MenUS.zip', languages: ['LAD', 'FBD'] },
  { zip: 'ProgExtInstr34enUS.zip', languages: ['LAD', 'FBD'] },
  { zip: 'ProgKOP34enUS.zip', languages: ['LAD'] },
  { zip: 'ProgFUP34enUS.zip', languages: ['FBD'] },
  { zip: 'ProgConvert15enUS.zip', languages: ['LAD', 'FBD'] },
  { zip: 'ProgPLCCompareenUS.zip', languages: ['LAD', 'FBD'] },
  { zip: 'ProgRef2MenUS.zip', languages: ['LAD', 'FBD'] },
  { zip: 'ProgInstrCEMenUS.zip', languages: ['LAD', 'FBD'] },
  { zip: 'ProgBlockKOPenUS.zip', languages: ['LAD'] },
  { zip: 'ProgBlockFUPenUS.zip', languages: ['FBD'] },
]

// ---------------------------------------------------------------------------
// Minimal ZIP reader
// ---------------------------------------------------------------------------

/**
 * Reads every entry of a ZIP archive into memory.
 *
 * Node ships `inflateRaw` but no ZIP container parser, and this package has no
 * runtime dependencies, so the central directory is walked by hand. Stored (0)
 * and deflated (8) entries are supported, which is all Siemens' help archives
 * use; ZIP64 is rejected rather than silently mis-read (no archive here comes
 * close to 4 GB).
 *
 * @param {string} file - absolute path to the archive.
 * @returns {Map<string, Buffer>} entry name (backslashes normalised to `/`) → bytes.
 */
export function readZip(file) {
  const buffer = readFileSync(file)
  // End of central directory: scan back over the (possibly empty) archive comment.
  let eocd = -1
  const lowest = Math.max(0, buffer.length - 22 - 0xffff)
  for (let i = buffer.length - 22; i >= lowest; i -= 1) {
    if (buffer.readUInt32LE(i) === 0x06054b50) {
      eocd = i
      break
    }
  }
  if (eocd < 0) throw new Error(`${file}: not a ZIP archive (no end-of-central-directory record)`)

  const count = buffer.readUInt16LE(eocd + 10)
  let cursor = buffer.readUInt32LE(eocd + 16)
  const entries = new Map()

  for (let i = 0; i < count; i += 1) {
    if (buffer.readUInt32LE(cursor) !== 0x02014b50) {
      throw new Error(`${file}: corrupt central directory at entry ${i}`)
    }
    const method = buffer.readUInt16LE(cursor + 10)
    const compressed = buffer.readUInt32LE(cursor + 20)
    const nameLength = buffer.readUInt16LE(cursor + 28)
    const extraLength = buffer.readUInt16LE(cursor + 30)
    const commentLength = buffer.readUInt16LE(cursor + 32)
    const localOffset = buffer.readUInt32LE(cursor + 42)
    const name = buffer.toString('utf8', cursor + 46, cursor + 46 + nameLength).replace(/\\/g, '/')

    if ([compressed, localOffset].includes(0xffffffff)) {
      throw new Error(`${file}: ZIP64 entries are not supported (${name})`)
    }
    if (buffer.readUInt32LE(localOffset) !== 0x04034b50) {
      throw new Error(`${file}: corrupt local header for ${name}`)
    }
    const localNameLength = buffer.readUInt16LE(localOffset + 26)
    const localExtraLength = buffer.readUInt16LE(localOffset + 28)
    const dataStart = localOffset + 30 + localNameLength + localExtraLength
    const payload = buffer.subarray(dataStart, dataStart + compressed)

    if (method === 0) entries.set(name, Buffer.from(payload))
    else if (method === 8) entries.set(name, inflateRawSync(payload))
    else throw new Error(`${file}: unsupported compression method ${method} for ${name}`)

    cursor += 46 + nameLength + extraLength + commentLength
  }

  return entries
}

// ---------------------------------------------------------------------------
// HTML helpers
// ---------------------------------------------------------------------------

const ENTITIES = {
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  hellip: '…',
  plusmn: '±',
  times: '×',
  divide: '÷',
  micro: 'µ',
  deg: '°',
  le: '≤',
  ge: '≥',
  ne: '≠',
  sup2: '²',
  sup3: '³',
  shy: '',
}

/** Decodes the entities Siemens' help actually uses, plus numeric ones. */
export function decodeEntities(text) {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (whole, body) => {
    if (body[0] === '#') {
      const code = body[1] === 'x' || body[1] === 'X' ? Number.parseInt(body.slice(2), 16) : Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) ? String.fromCodePoint(code) : whole
    }
    const named = ENTITIES[body.toLowerCase()]
    return named === undefined ? whole : named
  })
}

/** Strips markup, decodes entities and collapses whitespace. */
export function plainText(html) {
  return decodeEntities(
    html
      .replace(/<script\b[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style\b[\s\S]*?<\/style>/gi, ' ')
      .replace(/<br\s*\/?>/gi, '\n')
      .replace(/<\/(p|div|tr|li|h[1-6])>/gi, '\n')
      .replace(/<[^>]+>/g, ' '),
  )
    .split('\n')
    .map((line) => line.replace(/[ \t\u00a0]+/g, ' ').trim())
    .filter((line) => line.length > 0)
    .join('\n')
}

/** Reads one attribute out of a raw start-tag attribute string. */
function attribute(attributes, name) {
  const match = new RegExp(`${name}\\s*=\\s*"([^"]*)"`, 'i').exec(attributes)
  return match === null ? undefined : decodeEntities(match[1])
}

/**
 * Splits a topic page into the titled blocks Siemens' help uses
 * (`<p class="BlocktitleFirst">Description</p>` and friends).
 *
 * @param {string} html - the whole page.
 * @returns {Array<{title: string, html: string}>} blocks in document order.
 */
export function pageSections(html) {
  const marker = /<p\s+class="Blocktitle[^"]*"[^>]*>([\s\S]*?)<\/p>/gi
  const blocks = []
  let previous = null
  let match
  while ((match = marker.exec(html)) !== null) {
    if (previous !== null) blocks.push({ title: previous.title, html: html.slice(previous.end, match.index) })
    previous = { title: plainText(match[1]), end: marker.lastIndex }
  }
  if (previous !== null) blocks.push({ title: previous.title, html: html.slice(previous.end) })
  return blocks.filter((block) => block.title.length > 0)
}

// ---------------------------------------------------------------------------
// Parameter tables
// ---------------------------------------------------------------------------

/**
 * Expands one `<table>` into a rectangle of cell texts.
 *
 * Siemens' parameter tables put a two-row header over a body; the CPU-specific
 * columns are declared with `colspan` in the first header row and named in the
 * second, while `rowspan=2` holds the single-value columns across both.
 *
 * A spanned cell's text is **copied into every column it covers** rather than
 * left blank in the trailing ones. That is what keeps `Data type` attached to
 * the S7-1500 column as well as the S7-1200 one: the header reads
 * `Data type` (colspan 2) over `S7-1200` | `S7-1500`, so the S7-1500 column has
 * an empty first-row cell and would otherwise lose its label.
 *
 * @param {string} tableHtml - the `<table ...>...</table>` markup.
 * @returns {{rows: string[][], headerRows: number}} cell texts (tags stripped)
 *   and how many leading rows are `<th>`-only.
 */
export function tableGrid(tableHtml) {
  const occupied = new Map()
  const headerFlags = []
  let rowIndex = -1
  const rowPattern = /<tr\b[^>]*>([\s\S]*?)<\/tr>/gi
  const cellPattern = /<(t[hd])\b([^>]*)>([\s\S]*?)<\/\1>/gi
  let match

  const take = (row, column) => occupied.get(`${row},${column}`)

  while ((match = rowPattern.exec(tableHtml)) !== null) {
    rowIndex += 1
    const rowHtml = match[1]
    let column = 0
    let dataCells = 0
    let cell
    cellPattern.lastIndex = 0
    while ((cell = cellPattern.exec(rowHtml)) !== null) {
      if (cell[1].toLowerCase() === 'td') dataCells += 1
      const attributes = cell[2]
      const colspan = Math.max(1, Number.parseInt(attribute(attributes, 'colspan') ?? '1', 10) || 1)
      const rowspan = Math.max(1, Number.parseInt(attribute(attributes, 'rowspan') ?? '1', 10) || 1)
      const text = plainText(cell[3]).replace(/\n+/g, ' ').trim()
      while (take(rowIndex, column) !== undefined) column += 1
      for (let dr = 0; dr < rowspan; dr += 1) {
        for (let dc = 0; dc < colspan; dc += 1) {
          occupied.set(`${rowIndex + dr},${column + dc}`, text)
        }
      }
      column += colspan
    }
    headerFlags.push(dataCells === 0)
  }

  if (rowIndex < 0) return { rows: [], headerRows: 0 }
  const width = Math.max(...[...occupied.keys()].map((key) => Number(key.split(',')[1]) + 1))
  const rows = []
  for (let row = 0; row <= rowIndex; row += 1) {
    const cells = []
    for (let column = 0; column < width; column += 1) cells.push(take(row, column) ?? '')
    rows.push(cells)
  }
  let headerRows = 0
  while (headerRows < headerFlags.length && headerFlags[headerRows]) headerRows += 1
  return { rows, headerRows: Math.max(1, headerRows) }
}

/** Column roles a normalised parameter table recognises. */
const ROLE_NAMES = { name: /^parameters?$/i, declaration: /^declaration$/i, description: /^description$/i, dataType: /^data\s*type/i, memoryArea: /^memory\s*area/i }

/**
 * Normalises a parameter table into one record per parameter.
 *
 * Returns `[]` whenever the shape is not a parameter table (no `Parameters`
 * column), rather than guessing: a wrong row is worse than a missing one, and
 * the caller records the count so the gap is visible.
 *
 * @param {string} tableHtml - the `<table ...>...</table>` markup.
 * @returns {Array<{name: string, declaration?: string, dataType?: string, memoryArea?: string, description?: string, byCpu?: Record<string, {dataType?: string, memoryArea?: string}>}>}
 */
export function parameterRows(tableHtml) {
  const { rows: grid, headerRows } = tableGrid(tableHtml)
  if (grid.length <= headerRows) return []

  // Each column's label is every distinct header value stacked above it, e.g.
  // `Data type · S7-1500` or `Parameters`.
  const labels = []
  for (let column = 0; column < grid[0].length; column += 1) {
    const parts = []
    for (let row = 0; row < headerRows && row < grid.length; row += 1) {
      const value = grid[row][column]
      if (value.length > 0 && !parts.includes(value)) parts.push(value)
    }
    labels.push(parts.join(' · '))
  }

  const columns = { name: -1, declaration: -1, description: -1, dataType: [], memoryArea: [] }
  labels.forEach((label, index) => {
    if (columns.name < 0 && ROLE_NAMES.name.test(label)) columns.name = index
    else if (columns.declaration < 0 && ROLE_NAMES.declaration.test(label)) columns.declaration = index
    else if (columns.description < 0 && ROLE_NAMES.description.test(label)) columns.description = index
    else if (ROLE_NAMES.dataType.test(label)) columns.dataType.push(index)
    else if (ROLE_NAMES.memoryArea.test(label)) columns.memoryArea.push(index)
  })
  if (columns.name < 0) return []

  /** The CPU a widened column belongs to, e.g. `Memory area · S7-1500`. */
  const cpuOf = (index) => {
    const marker = labels[index].indexOf(' · ')
    return marker < 0 ? null : labels[index].slice(marker + 3).trim()
  }

  const records = []
  for (const row of grid.slice(headerRows)) {
    const name = (row[columns.name] ?? '').trim()
    if (name.length === 0) continue
    const record = { name }
    if (columns.declaration >= 0 && row[columns.declaration]) record.declaration = row[columns.declaration].trim()
    if (columns.description >= 0 && row[columns.description]) record.description = row[columns.description].trim()

    const perCpu = {}
    const assign = (indices, field) => {
      const seen = new Set()
      for (const index of indices) {
        const value = (row[index] ?? '').trim()
        if (value.length === 0 || seen.has(value)) continue
        seen.add(value)
        const cpu = cpuOf(index)
        if (cpu === null) {
          if (record[field] === undefined) record[field] = value
        } else {
          perCpu[cpu] ??= {}
          perCpu[cpu][field] = value
        }
      }
    }
    assign(columns.dataType, 'dataType')
    assign(columns.memoryArea, 'memoryArea')

    if (Object.keys(perCpu).length > 0) {
      record.byCpu = perCpu
      record.dataType ??= Object.values(perCpu).map((entry) => entry.dataType).find((value) => value !== undefined)
      record.memoryArea ??= Object.values(perCpu).map((entry) => entry.memoryArea).find((value) => value !== undefined)
    }
    records.push(record)
  }
  return records
}

// ---------------------------------------------------------------------------
// Topic metadata
// ---------------------------------------------------------------------------

/** Splits `TON: Generate on-delay (S7-1200, S7-1500)` into its parts. */
export function parseTitle(title) {
  const trimmed = title.trim()
  let rest = trimmed
  let cpus = []
  const trailing = /\s*\(([^()]*)\)\s*$/.exec(trimmed)
  if (trailing !== null && /\bS7-\d/.test(trailing[1])) {
    cpus = trailing[1].split(',').map((cpu) => cpu.trim()).filter((cpu) => cpu.length > 0)
    rest = trimmed.slice(0, trailing.index).trim()
  }
  const colon = rest.indexOf(': ')
  const name = colon < 0 ? rest : rest.slice(0, colon).trim()
  const summary = colon < 0 ? '' : rest.slice(colon + 2).trim()
  return { name: name.length > 0 ? name : trimmed, summary, cpus }
}

/** CPUs from a TOC `scope` expression, e.g. `($DEVICE='S7-1200' or $DEVICE='S7-1500')`. */
export function scopeCpus(scope) {
  if (typeof scope !== 'string') return []
  const found = new Set()
  for (const match of scope.matchAll(/\$DEVICE\s*=\s*'([^']+)'/g)) found.add(match[1].trim())
  return [...found].sort()
}

/** `legacy` is the S7-300/400 line; everything else here is 1200/1500. */
function familyOf(cpus) {
  return cpus.some((cpu) => /^S7-(300|400)/.test(cpu)) ? 'legacy' : 's7-1200/1500'
}

/**
 * A stable, readable identifier derived from the instruction name.
 *
 * Symbol-named topics (`---| |---`, `>=1`, `/=`) have no letters to slug, so
 * they are spelled out first: a symbolic contact has to be findable by a human
 * reading the id, and `topic-380918b9` is not. Anything left over falls back to
 * a hash of the name so two different symbols never share an id.
 */
const SYMBOL_IDS = [
  [/^\s*---\|\s*\|---/, 'contact-no'],
  [/^\s*---\|\s*\/\s*\|---/, 'contact-nc'],
  [/^\s*--\|NOT\|--/, 'not-rlo'],
  [/^\s*---\(\s*\)---/, 'coil'],
  [/^\s*--\(\s*\/\s*\)--/, 'coil-negated'],
  [/^\s*---\(\s*R\s*\)---/, 'coil-reset'],
  [/^\s*---\(\s*S\s*\)---/, 'coil-set'],
  [/^\s*--\|P\|--/, 'edge-positive'],
  [/^\s*--\|N\|--/, 'edge-negative'],
  [/^\s*--\(P\)--/, 'coil-edge-positive'],
  [/^\s*--\(N\)--/, 'coil-edge-negative'],
  [/^\s*>=\s*1/, 'or'],
  [/^\s*&\s*$/, 'and'],
  [/^\s*(===|=)\s*$/, 'assign'],
  [/^\/=/, 'assign-negated'],
]

function slugOf(name) {
  const trimmed = name.trim()
  for (const [pattern, id] of SYMBOL_IDS) {
    if (pattern.test(trimmed)) return id
  }
  const slug = trimmed
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  return slug.length > 0 ? slug : `topic-${createHash('sha256').update(trimmed).digest('hex').slice(0, 8)}`
}

/** Short alias for a help package, used to disambiguate identical names. */
function packageAlias(zip) {
  return zip
    .replace(/^Prog/, '')
    .replace(/\.zip$/, '')
    .replace(/(enUS|zhCN|2MenUS)$/, '')
    .toLowerCase()
}

// ---------------------------------------------------------------------------
// Build
// ---------------------------------------------------------------------------

/** Collects and normalises every topic of one help package. */
function buildPackage(entry, helpRoot) {
  const file = join(helpRoot, entry.zip)
  if (!existsSync(file)) {
    throw new Error(`missing help package: ${file}\nThe index is built from a local TIA Portal V17 installation; nothing was written.`)
  }
  const zip = readZip(file)
  const tocEntry = [...zip.keys()].find((name) => /(^|\/)toc\/default\.xml$/i.test(name))
  if (tocEntry === undefined) throw new Error(`${entry.zip}: no Toc/Default.xml`)

  const toc = zip.get(tocEntry).toString('utf8')
  const topics = new Map()
  for (const [name, bytes] of zip) {
    if (/\.html?$/i.test(name)) topics.set(name, bytes.toString('utf8'))
  }

  const nodes = []
  for (const match of toc.matchAll(/<TocEntry\b([^>]*?)\/?>/g)) {
    const attributes = match[1]
    const itemid = attribute(attributes, 'itemid')
    if (itemid === undefined) continue
    nodes.push({
      itemid,
      title: attribute(attributes, 'title') ?? '',
      parentid: attribute(attributes, 'parentid'),
      scope: attribute(attributes, 'scope'),
      category: attribute(attributes, 'imagecategory') ?? '',
    })
  }
  const byId = new Map(nodes.map((node) => [node.itemid, node]))

  const crumbs = (node) => {
    const path = []
    let cursor = node.parentid
    const seen = new Set()
    while (cursor !== undefined && byId.has(cursor) && !seen.has(cursor)) {
      seen.add(cursor)
      const parent = byId.get(cursor)
      path.unshift(parent.title)
      cursor = parent.parentid
    }
    return path
  }

  return nodes
    .filter((node) => {
      const key = node.itemid.split('/').slice(1).join('/')
      return topics.has(key)
    })
    .map((node) => {
      const topicPath = node.itemid.split('/').slice(1).join('/')
      const html = topics.get(topicPath)
      const parsed = parseTitle(node.title)
      const cpus = parsed.cpus.length > 0 ? parsed.cpus : scopeCpus(node.scope)
      const sections = pageSections(html)
      const parameterSection = sections.find((section) => /^parameters?$/i.test(section.title))
      const table = parameterSection === undefined ? null : (/<table\b[\s\S]*?<\/table>/i.exec(parameterSection.html) ?? [null])[0]
      const parameters = table === null ? [] : parameterRows(table)
      const prose = {
        description: sections.find((section) => /^description$/i.test(section.title))?.html ?? '',
        example: sections.find((section) => /^example/i.test(section.title))?.html ?? '',
      }
      return {
        zip: entry.zip,
        languages: entry.languages,
        topicPath,
        tocPath: crumbs(node),
        category: node.category,
        name: parsed.name,
        summary: parsed.summary,
        cpus,
        scope: node.scope ?? '',
        parameters,
        hasParameters: table !== null,
        prose,
      }
    })
}

/** Assigns ids, disambiguating identical names by help package. */
function assignIds(topics) {
  const bySlug = new Map()
  for (const topic of topics) {
    const slug = slugOf(topic.name)
    bySlug.set(slug, [...(bySlug.get(slug) ?? []), topic])
  }
  for (const [slug, group] of bySlug) {
    // Deterministic: package declaration order, then topic path.
    const ordered = [...group].sort((left, right) => {
      const leftOrder = PACKAGES.findIndex((entry) => entry.zip === left.zip)
      const rightOrder = PACKAGES.findIndex((entry) => entry.zip === right.zip)
      return leftOrder - rightOrder || left.topicPath.localeCompare(right.topicPath)
    })
    ordered.forEach((topic, index) => {
      topic.id = ordered.length === 1 ? slug : `${slug}--${packageAlias(topic.zip)}${index === 0 ? '' : `-${index + 1}`}`
    })
  }
}

const writeJson = (file, value) => writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`, 'utf8')

async function build({ withProse }) {
  if (!existsSync(HELP_ROOT)) {
    throw new Error(`help directory not found: ${HELP_ROOT}\nSet TIA_V17_HELP_DIR to the folder that holds the V17 *.zip help packages.`)
  }

  const topics = []
  const packages = []
  for (const entry of PACKAGES) {
    const built = buildPackage(entry, HELP_ROOT)
    topics.push(...built)
    packages.push({
      zip: entry.zip,
      languages: entry.languages,
      topics: built.length,
      instructions: built.filter((topic) => topic.category !== 'Overview').length,
    })
  }

  assignIds(topics)
  topics.sort((left, right) => left.id.localeCompare(right.id))

  rmSync(PAGES, { recursive: true, force: true })
  rmSync(PROSE, { recursive: true, force: true })
  mkdirSync(PAGES, { recursive: true })

  const index = []
  for (const topic of topics) {
    const kind = topic.category === 'Overview' ? 'group' : 'instruction'
    index.push({
      id: topic.id,
      name: topic.name,
      summary: topic.summary,
      kind,
      languages: topic.languages,
      cpus: topic.cpus,
      family: familyOf(topic.cpus),
      zip: topic.zip,
      topicPath: topic.topicPath,
      tocPath: topic.tocPath,
      parameterCount: topic.parameters.length,
      tiaVersion: TIA_VERSION,
    })
    writeJson(join(PAGES, `${topic.id}.json`), {
      id: topic.id,
      name: topic.name,
      summary: topic.summary,
      kind,
      languages: topic.languages,
      cpus: topic.cpus,
      parameters: topic.parameters,
      hasExample: topic.prose.example.length > 0,
      source: { zip: topic.zip, topicPath: topic.topicPath, tocPath: topic.tocPath },
      tiaVersion: TIA_VERSION,
    })
    if (withProse) {
      mkdirSync(PROSE, { recursive: true })
      writeJson(join(PROSE, `${topic.id}.json`), {
        id: topic.id,
        description: plainText(topic.prose.description),
        example: plainText(topic.prose.example),
      })
    }
  }

  writeJson(MANIFEST, {
    tiaVersion: TIA_VERSION,
    helpRoot: HELP_ROOT,
    prose: withProse ? 'written to .prose/ (not shipped)' : 'omitted',
    packages,
    totals: {
      packages: packages.length,
      topics: index.length,
      instructions: index.filter((entry) => entry.kind === 'instruction').length,
      withParameters: index.filter((entry) => entry.parameterCount > 0).length,
    },
  })
  writeJson(INDEX, index)

  process.stdout.write(
    `✓ instructions/: ${index.length} topics from ${packages.length} V17 help packages ` +
      `(${index.filter((entry) => entry.kind === 'instruction').length} instructions, ` +
      `${index.filter((entry) => entry.parameterCount > 0).length} with a parameter table)\n` +
      `  prose: ${withProse ? 'written to instructions/.prose/ (gitignored, not shipped)' : 'omitted — pass --with-prose to write it'}\n`,
  )
}

// ---------------------------------------------------------------------------
// Check (offline)
// ---------------------------------------------------------------------------

/**
 * Validates the committed artifacts without touching the TIA installation.
 *
 * @returns {string[]} problems; empty when the index is current.
 */
export function verify() {
  const problems = []
  if (!existsSync(INDEX)) return ['instructions/index.json is missing — run: npm run instructions:build']
  if (!existsSync(MANIFEST)) return ['instructions/manifest.json is missing — run: npm run instructions:build']

  const index = JSON.parse(readFileSync(INDEX, 'utf8'))
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'))
  if (!Array.isArray(index)) return ['instructions/index.json is not an array']
  if (index.length === 0) problems.push('instructions/index.json is empty')
  if (manifest.tiaVersion !== TIA_VERSION) problems.push(`manifest.tiaVersion is ${manifest.tiaVersion}, expected ${TIA_VERSION}`)
  if (!Array.isArray(manifest.packages) || manifest.packages.length !== PACKAGES.length) {
    problems.push(`manifest declares ${manifest.packages?.length ?? 0} packages, expected ${PACKAGES.length}`)
  }

  const required = ['id', 'name', 'summary', 'kind', 'languages', 'cpus', 'zip', 'topicPath', 'tocPath', 'parameterCount', 'tiaVersion']
  const seen = new Set()
  for (const entry of index) {
    const where = entry?.id ?? '(entry without id)'
    for (const field of required) {
      if (entry?.[field] === undefined) problems.push(`${where}: missing field ${field}`)
    }
    if (entry.id !== undefined) {
      if (seen.has(entry.id)) problems.push(`${where}: duplicate id`)
      seen.add(entry.id)
      if (!/^[a-z0-9][a-z0-9-]*(--[a-z0-9-]+)?$/.test(entry.id)) problems.push(`${where}: id is not a slug`)
    }
    if (entry.tiaVersion !== TIA_VERSION) problems.push(`${where}: tiaVersion is ${entry.tiaVersion}, expected ${TIA_VERSION}`)
    if (!['group', 'instruction'].includes(entry.kind)) problems.push(`${where}: unknown kind ${entry.kind}`)
    if (!Array.isArray(entry.tocPath)) problems.push(`${where}: tocPath is not an array`)
    // Root topics (the `LAD (…)` / `FBD (…)` landing pages) legitimately have no
    // breadcrumb: their parent lives in a different help package. Anything deeper
    // that lost its path means the TOC parent chain broke.
    if (Array.isArray(entry.tocPath) && entry.tocPath.length === 0 && entry.kind === 'instruction') {
      problems.push(`${where}: an instruction topic has an empty tocPath`)
    }
  }

  const pages = existsSync(PAGES) ? readdirSync(PAGES).filter((name) => name.endsWith('.json')) : []
  const pageIds = new Set(pages.map((name) => name.slice(0, -'.json'.length)))
  for (const id of seen) if (!pageIds.has(id)) problems.push(`${id}: instructions/pages/${id}.json is missing`)
  for (const id of pageIds) if (!seen.has(id)) problems.push(`instructions/pages/${id}.json has no index entry`)

  // The licensing boundary from D40: prose must never reach a page file.
  for (const id of pageIds) {
    const page = JSON.parse(readFileSync(join(PAGES, `${id}.json`), 'utf8'))
    if (page.tiaVersion !== TIA_VERSION) problems.push(`${id}: page tiaVersion is ${page.tiaVersion}`)
    if (page.id !== id) problems.push(`${id}: page id is ${page.id}`)
    for (const field of ['description', 'example', 'prose']) {
      if (page[field] !== undefined) problems.push(`${id}: page carries \`${field}\` prose — it must stay out of the shipped copy (D40)`)
    }
    if (!Array.isArray(page.parameters)) problems.push(`${id}: page parameters is not an array`)
  }

  // Counts must agree with the manifest, which is what `--build` recorded.
  for (const declared of manifest.packages ?? []) {
    const actual = index.filter((entry) => entry.zip === declared.zip).length
    if (actual !== declared.topics) problems.push(`${declared.zip}: index has ${actual} topics, manifest recorded ${declared.topics}`)
  }

  if (!readFileSync(join(PACKAGE, '.gitignore'), 'utf8').includes('instructions/.prose')) {
    problems.push('.gitignore no longer ignores instructions/.prose — the prose copy would be committed')
  }

  problems.push(...verifyAliases(index, seen))

  return problems
}

/**
 * Validates the hand-curated `instructions/aliases.json`.
 *
 * `aliases.json` is NOT a build artifact — `--build` never writes it and this
 * check must survive its absence, so a package without one still passes. What is
 * checked is the part where a hand edit can quietly go wrong:
 *
 * 1. every `topic` names a topic that exists (a typo would make a hit unreachable);
 * 2. no two groups claim the same name, because lookup is case-insensitive inside
 *    a group and a collision would make `S_Move` resolve to `Move` — the exact
 *    mistake the file documents;
 * 3. no `xml` name is blank.
 *
 * @param {object[]} index - the committed index.
 * @param {Set<string>} pageIds - ids of the committed pages.
 * @returns {string[]} problems; empty when the file is consistent.
 */
function verifyAliases(index, pageIds) {
  const problems = []
  const file = join(INSTRUCTIONS, 'aliases.json')
  if (!existsSync(file)) return problems

  let parsed
  try {
    parsed = JSON.parse(readFileSync(file, 'utf8'))
  } catch (error) {
    return [`instructions/aliases.json is not valid JSON: ${error.message}`]
  }
  const groups = parsed?.groups
  if (!Array.isArray(groups)) return ['instructions/aliases.json has no `groups` array']
  if (groups.length === 0) return ['instructions/aliases.json has an empty `groups` array']

  const byName = new Map(index.map((entry) => [entry.name.toUpperCase(), entry]))
  const claimed = new Map()
  for (const group of groups) {
    const where = `aliases.json group "${group?.xml ?? '(no xml)'}"`
    if (typeof group?.xml !== 'string' || group.xml.trim().length === 0) {
      problems.push(`${where}: missing or blank xml name`)
      continue
    }
    if (group.excluded === true) continue
    if (typeof group.topic !== 'string' || group.topic.trim().length === 0) {
      problems.push(`${where}: non-excluded group must name a topic`)
      continue
    }
    const entry = byName.get(group.topic.toUpperCase())
    if (entry === undefined) {
      problems.push(`${where}: topic "${group.topic}" is not in the index`)
    } else if (!pageIds.has(entry.id)) {
      problems.push(`${where}: topic "${group.topic}" resolves to ${entry.id}, whose page file is missing`)
    }

    for (const name of [group.xml, ...(group.also ?? [])]) {
      if (typeof name !== 'string' || name.trim().length === 0) continue
      const key = name.trim().replace(/\s+/g, ' ').toUpperCase()
      const previous = claimed.get(key)
      if (previous !== undefined && previous !== group.xml) {
        problems.push(
          `${where}: the name "${name}" is already claimed by group "${previous}" — lookup folds case inside a ` +
            'group, so a shared name would resolve to the wrong instruction',
        )
      } else {
        claimed.set(key, group.xml)
      }
    }
  }

  return problems
}

function check() {
  const problems = verify()
  if (problems.length > 0) {
    for (const problem of problems) process.stderr.write(`  ✗ ${problem}\n`)
    process.stderr.write(`✗ instructions/ is stale or inconsistent (${problems.length} problem(s)). Run: npm run instructions:build\n`)
    process.exitCode = 1
    return
  }
  const index = JSON.parse(readFileSync(INDEX, 'utf8'))
  process.stdout.write(
    `✓ instructions/ is current: ${index.length} topics, ` +
      `${index.filter((entry) => entry.kind === 'instruction').length} instructions, ${TIA_VERSION}\n`,
  )
}

async function main() {
  if (process.argv.includes('--check')) check()
  else await build({ withProse: process.argv.includes('--with-prose') }).catch((error) => {
    process.stderr.write(`✗ ${error.message}\n`)
    process.exitCode = 1
  })
}

if (process.argv[1] !== undefined && fileURLToPath(import.meta.url) === process.argv[1]) await main()
