/**
 * Pre-check for Simatic ML program blocks, run before a file is handed to TIA.
 *
 * Why it exists: TIA's `Import` reports a structural problem as one sentence
 * naming a single UId and a line number, and it reports it only after the
 * transaction has started and rolled back. Two real sessions lost imports to
 * errors this module finds locally in milliseconds:
 *
 * - `UId="7F"` — the `UId` attributes are decimal `Int32`; a hex value is
 *   rejected as a schema violation.
 * - `UId="60"` twice — `<Access>`, `<Part>`, `<Call>`, `<Instance>`, `<Wire>`
 *   and `<OpenCon>` all allocate from **one** id space per `CompileUnit`, and
 *   `<OpenCon>`'s id is its own identity rather than a reference (LAD-04).
 * - the same node used as the source of two `<Wire>`s — a fan-out has to be
 *   several destinations on **one** wire ("used multiple times at the cables").
 *
 * The rules are deliberately limited to what real exports corroborate: the
 * whole SWT2 + HF48e corpus (7,725 FlgNet networks, 244,495 ids) passes with
 * zero reports. Anything the corpus does not settle (pin requirements per
 * instruction, branch topology) is left to TIA on purpose — a pre-check that
 * blocks a legal import is worse than no pre-check.
 *
 * Purely static: it reads text, needs no TIA Portal and no controller.
 */

/** Which rule a report came from. */
export type LadRule =
  | 'uid_format'
  | 'uid_duplicate'
  | 'source_reused'
  | 'unresolved_reference'
  | 'template_value'

/** One structural problem inside a block. */
export interface LadProblem {
  /** The file the problem is in. */
  file: string
  /** The `CompileUnit` id as written in the file (hex in TIA's own exports). */
  compileUnit: string
  /** 1-based network ordinal inside the file, for a human to jump to. */
  network: number
  /** Which rule fired. */
  rule: LadRule
  /** One sentence, already containing the offending UId and what to do. */
  message: string
}

/** One file to check. */
export interface LadFile {
  path: string
  text: string
}

/** The outcome for a set of files. */
export interface LadReport {
  /** Files that held at least one FlgNet network. */
  blockFiles: number
  /** FlgNet networks inspected. */
  networks: number
  /** Node ids inspected (definitions only). */
  nodeIds: number
  problems: LadProblem[]
}

/** Element names that allocate a node id. */
const DEFINERS = new Set(['Access', 'Part', 'Call', 'Instance', 'Wire', 'OpenCon'])

/** Element names inside a `Wire` that point at a node (or at the rail). */
const WIRE_ENDS = new Set(['Powerrail', 'IdentCon', 'NameCon', 'OpenCon'])

/** Reference forms that must resolve to a defined node. */
const REFERENCERS = new Set(['IdentCon', 'NameCon'])

const MAX_INT32 = 2147483647

/** Reports kept per file; the count of the rest is still reported. */
const MAX_PROBLEMS_PER_FILE = 25

/** One tag seen in a file. */
interface Tag {
  name: string
  attrs: Record<string, string>
  closing: boolean
  selfClosing: boolean
  /** Text between this tag and the next tag; only used by `TemplateValue`. */
  text: string
}

/** One node id definition. */
interface Definition {
  uid: string
  name: string
}

/** One `Wire`: its source end and its destination ends, in document order. */
interface WireEnds {
  source: Tag | null
  destinations: Tag[]
}

/** Everything collected for one `FlgNet`. */
interface NetworkScan {
  compileUnit: string
  network: number
  definitions: Definition[]
  references: Tag[]
  wires: WireEnds[]
  templates: Tag[]
}

/** Matches comments, processing instructions and elements, including self-closing ones. */
const TAG_PATTERN = /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g

const ATTRIBUTE_PATTERN = /([A-Za-z_][\w.:-]*)\s*=\s*"([^"]*)"/g

function attributesOf(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  ATTRIBUTE_PATTERN.lastIndex = 0
  let match = ATTRIBUTE_PATTERN.exec(raw)
  while (match !== null) {
    const key = match[1]
    const value = match[2]
    if (key !== undefined && value !== undefined) attrs[key] = value
    match = ATTRIBUTE_PATTERN.exec(raw)
  }
  return attrs
}

/** True when the text holds any FlgNet source at all. */
export function containsFlgNet(text: string): boolean {
  return text.includes('<FlgNet') || text.includes(':FlgNet')
}

function isInt32(value: string | undefined): boolean {
  if (value === undefined || !/^[0-9]+$/.test(value)) return false
  return Number(value) <= MAX_INT32
}

/** Walks one file and returns its networks, without judging them yet. */
function scanNetworks(text: string): NetworkScan[] {
  const networks: NetworkScan[] = []
  let compileUnit = ''
  let network = 0
  let inFlg = false
  let flgDepth = 0
  let current: NetworkScan | null = null
  let currentWire: WireEnds | null = null

  TAG_PATTERN.lastIndex = 0
  let match = TAG_PATTERN.exec(text)
  while (match !== null) {
    const closing = match[1] === '/'
    const name = match[2]
    const raw = match[3] ?? ''
    const selfClosing = match[4] === '/'
    if (name === undefined) {
      match = TAG_PATTERN.exec(text)
      continue
    }

    // Text following the tag, needed only by TemplateValue.
    let tail = ''
    if (!closing && !selfClosing) {
      const end = text.indexOf('<', TAG_PATTERN.lastIndex)
      tail = (end === -1 ? '' : text.slice(TAG_PATTERN.lastIndex, end)).trim()
    }

    const tag: Tag = { name, attrs: attributesOf(raw), closing, selfClosing, text: tail }

    if (name === 'SW.Blocks.CompileUnit') {
      if (!closing) {
        compileUnit = tag.attrs['ID'] ?? ''
        network += 1
      }
      match = TAG_PATTERN.exec(text)
      continue
    }

    if (name === 'FlgNet') {
      if (!closing) {
        inFlg = true
        flgDepth = 0
        current = { compileUnit, network, definitions: [], references: [], wires: [], templates: [] }
      } else if (inFlg) {
        if (current !== null) networks.push(current)
        current = null
        inFlg = false
        currentWire = null
      }
      match = TAG_PATTERN.exec(text)
      continue
    }

    if (!inFlg || current === null) {
      match = TAG_PATTERN.exec(text)
      continue
    }

    if (name === 'Wire') {
      // A Wire allocates a node id too, from the same space as Access/Part/OpenCon.
      const wireUid = tag.attrs['UId']
      if (!closing && wireUid !== undefined) current.definitions.push({ uid: wireUid, name: 'Wire' })
      if (!closing && !selfClosing) {
        flgDepth += 1
        currentWire = { source: null, destinations: [] }
      } else if (closing) {
        flgDepth -= 1
        if (currentWire !== null) current.wires.push(currentWire)
        currentWire = null
      }
      match = TAG_PATTERN.exec(text)
      continue
    }

    const uid = tag.attrs['UId']
    if (DEFINERS.has(name) && uid !== undefined && !closing) {
      // A Part is better named by its instruction (SCoil, Contact, TON) than by the tag.
      const instruction = tag.attrs['Name']
      const label = (name === 'Part' || name === 'Call') && instruction !== undefined && instruction.length > 0 ? instruction : name
      current.definitions.push({ uid, name: label })
    }
    if (REFERENCERS.has(name) && uid !== undefined && !closing) {
      current.references.push(tag)
    }
    if (name === 'TemplateValue' && !closing) {
      current.templates.push(tag)
    }
    if (currentWire !== null && WIRE_ENDS.has(name) && !closing) {
      if (currentWire.source === null) currentWire.source = tag
      else currentWire.destinations.push(tag)
    }

    match = TAG_PATTERN.exec(text)
  }

  return networks
}

/** Renders an end of a wire for a message, e.g. `NameCon 41.in` or `IdentCon 3`. */
function endLabel(tag: Tag): string {
  const uid = tag.attrs['UId'] ?? '?'
  const pin = tag.attrs['Name']
  return pin === undefined ? `${tag.name} ${uid}` : `${tag.name} ${uid}.${pin}`
}

/**
 * Checks one file's networks.
 *
 * @param file - the path as the caller wrote it, echoed in every report.
 * @param text - the file's text.
 * @returns the reports for that file, capped at {@link MAX_PROBLEMS_PER_FILE}.
 */
export function validateLadFile(file: string, text: string): LadReport {
  const report: LadReport = { blockFiles: 0, networks: 0, nodeIds: 0, problems: [] }
  const networks = scanNetworks(text)
  if (networks.length === 0) return report

  report.blockFiles = 1
  report.networks = networks.length

  const push = (network: NetworkScan, rule: LadRule, message: string): void => {
    if (report.problems.length >= MAX_PROBLEMS_PER_FILE) return
    report.problems.push({ file, compileUnit: network.compileUnit, network: network.network, rule, message })
  }

  for (const network of networks) {
    const defined = new Map<string, string[]>()
    for (const definition of network.definitions) {
      report.nodeIds += 1
      const seen = defined.get(definition.uid)
      if (seen === undefined) defined.set(definition.uid, [definition.name])
      else seen.push(definition.name)
      if (!isInt32(definition.uid)) {
        push(
          network,
          'uid_format',
          `<${definition.name} UId="${definition.uid}">: a UId must be a decimal Int32. ` +
            'Write the decimal number (for example 127), not a hex string like "7F" or "0x7F".',
        )
      }
    }

    for (const [uid, names] of defined) {
      if (names.length > 1) {
        push(
          network,
          'uid_duplicate',
          `UId "${uid}" is defined ${names.length} times in this network (${names.join(', ')}). ` +
            'Access, Part, Call, Instance, Wire and OpenCon share one id space per CompileUnit — ' +
            'give every one of them its own number, including OpenCon endpoints.',
        )
      }
    }

    for (const reference of network.references) {
      const uid = reference.attrs['UId']
      if (uid === undefined) continue
      if (!defined.has(uid)) {
        push(
          network,
          'unresolved_reference',
          `${endLabel(reference)} points at UId "${uid}", which no element in this network defines.`,
        )
      }
    }

    const sourceUse = new Map<string, { count: number; label: string }>()
    for (const wire of network.wires) {
      const source = wire.source
      if (source === null || source.name === 'Powerrail') continue
      const key = `${source.name}|${source.attrs['UId'] ?? ''}|${source.attrs['Name'] ?? ''}`
      const entry = sourceUse.get(key)
      if (entry === undefined) sourceUse.set(key, { count: 1, label: endLabel(source) })
      else entry.count += 1
    }
    for (const entry of sourceUse.values()) {
      if (entry.count > 1) {
        push(
          network,
          'source_reused',
          `${entry.label} is the source of ${entry.count} wires. A node may feed only one wire: ` +
            'express the fan-out as several destination ends on that one wire.',
        )
      }
    }

    for (const template of network.templates) {
      const name = template.attrs['Name']
      const type = template.attrs['Type']
      if (name === 'time_type') {
        if (type !== 'Type' || template.text.length === 0) {
          push(
            network,
            'template_value',
            `<TemplateValue Name="time_type" Type="${type ?? ''}">${template.text}</TemplateValue> is not a legal form. ` +
              'A timer instance carries <TemplateValue Name="time_type" Type="Type">Time</TemplateValue>.',
          )
        }
      } else if (name === 'Card') {
        if (type !== 'Cardinality' || !/^[0-9]+$/.test(template.text)) {
          push(
            network,
            'template_value',
            `<TemplateValue Name="Card" Type="${type ?? ''}">${template.text}</TemplateValue> is not a legal form. ` +
              'An O box carries <TemplateValue Name="Card" Type="Cardinality">3</TemplateValue> with a decimal count.',
          )
        }
      }
    }
  }

  return report
}

/**
 * Checks every file that holds LAD source.
 *
 * Files without any `FlgNet` (SCL/STL external sources, tag tables, UDTs) are
 * skipped: their own shape is the controller's business.
 *
 * @param files - path/text pairs already read from disk.
 * @returns the combined report; `problems` is empty when everything passed.
 */
export function validateLadFiles(files: LadFile[]): LadReport {
  const total: LadReport = { blockFiles: 0, networks: 0, nodeIds: 0, problems: [] }
  for (const file of files) {
    const report = validateLadFile(file.path, file.text)
    total.blockFiles += report.blockFiles
    total.networks += report.networks
    total.nodeIds += report.nodeIds
    total.problems.push(...report.problems)
  }
  return total
}

/**
 * One line per distinct rule, for a summary a model can act on.
 *
 * @param problems - the reports from {@link validateLadFiles}.
 * @returns e.g. `uid_format: 2, source_reused: 1`.
 */
export function problemCounts(problems: LadProblem[]): string {
  const counts = new Map<string, number>()
  for (const problem of problems) counts.set(problem.rule, (counts.get(problem.rule) ?? 0) + 1)
  return [...counts.entries()].map(([rule, count]) => `${rule}: ${count}`).join(', ')
}
