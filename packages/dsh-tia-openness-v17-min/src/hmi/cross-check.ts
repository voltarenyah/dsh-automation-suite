/**
 * Static HMI ↔ PLC variable cross-check (issue #31, decision D44).
 *
 * Two reference chains point in opposite directions and are never the same string:
 *
 * | Chain | XML | Meaning |
 * |---|---|---|
 * | HMI tag → PLC tag | `Hmi.Tag.Tag/LinkList/ControllerTag/Name` = `DB.Tag` | what this HMI tag is bound to |
 * | screen control → HMI tag | `Tag[@TargetID='@OpenLink']/Name` | what this control reads/writes |
 *
 * Both chains, plus the PLC tag tables, are plain XML already on disk, so this whole
 * capability is **static**: no TIA Portal, no controller subprocess, no project handle. That is
 * what lets the same check run on a committed `source/` tree during an offline review.
 *
 * <b>Measured shapes (reference project, 2026-11-30)</b> — read out of a real export before
 * being relied on here:
 *
 * ```xml
 * <Hmi.Tag.TagTable ID="0">
 *   <AttributeList><Name>Table de variables standard</Name></AttributeList>
 *   <ObjectList>
 *     <Hmi.Tag.Tag ID="370" CompositionName="Tags">
 *       <AttributeList><Length>4</Length><Name>Com_Server_PLC_DB_HMI_Com_Status</Name></AttributeList>
 *       <LinkList>
 *         <AcquisitionCycle TargetID="@OpenLink"><Name>1 s</Name></AcquisitionCycle>
 *         <Connection TargetID="@OpenLink"><Name>HMI_Liaison_1</Name></Connection>
 *         <ControllerTag TargetID="@OpenLink"><Name>Com_Server_PLC_DB_SAUFI.HMI.Com_Status</Name></ControllerTag>
 *         <DataType TargetID="@OpenLink"><Name>DInt</Name></DataType>
 *       </LinkList>
 * ```
 *
 * Four consequences the code depends on:
 *
 * 1. `<ControllerTag>` is a child of the tag's own `<LinkList>`, not a global marker. A tag
 *    that is not bound has neither `<Connection>` nor `<ControllerTag>`, so the two counts must
 *    agree; when they do not, {@link crossCheck} fails with `internal_inconsistency` instead of
 *    reporting two numbers that cannot both be true.
 * 2. `<Name>` is `DB名.字段路径`: the split is at the **first** dot, because the field path
 *    itself contains dots (`HMI.Com_Status`). A bare name (`IS_Fdk_Relay_P4`) is a global tag
 *    and is matched by tag name alone.
 * 3. `HmiTarget.Connections` is not enumerable (`hmi.Connections` returns 0 by fact), so the
 *    connection section is *derived* from `<Connection>` and says `enumerable: false`. That is
 *    a statement of fact, not an error.
 * 4. The PLC side is read from `<workspace>/source/<device>/tag_tables/*.xml` (root
 *    `SW.Tags.PlcTagTable`, tags `SW.Tags.PlcTag`, `<Name>` is a bare tag name). Those tables
 *    hold **global** tags only: a database's nested variables live in
 *    `source/<device>/blocks/<DB>.xml`, whose interface this module deliberately does not
 *    parse. A binding into such a database is therefore reported `plc_table_not_found` — with
 *    a note naming the limitation — and never silently dropped.
 *
 * @module @automation-suite/tia-openness-v17/hmi/cross-check
 */

import { readFile, readdir, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve } from 'node:path'

import { localFailure, type JsonRecord, type ToolOutcome } from '../protocol.js'

// ---------------------------------------------------------------- public shapes

/** The three checks the tool can run. */
export type CrossCheckName = 'tag_binding' | 'screen_references' | 'orphan_plc_tags'

/** Every check, in the order they are reported. */
export const CROSS_CHECKS: readonly CrossCheckName[] = ['tag_binding', 'screen_references', 'orphan_plc_tags']

/**
 * The connection-level tag count the research report claims for the reference project
 * (`docs/research/openness-hmi-v17.md` §3.2: "1891 个变量挂在 HMI_Liaison_1 上").
 *
 * Kept as a constant because the tool must be able to state the delta instead of quietly
 * adopting one of the two numbers: measuring this export gives 592 `<Connection>` elements, and
 * 1960 is the total tag count. The three numbers have three different definitions.
 */
export const RESEARCH_REPORTED_CONNECTION_TAGS = 1891

/** Screen families an export can hold, mapped to their component root object. */
const SCREEN_FAMILIES: Record<string, string> = {
  'Hmi.Screen.Screen': 'screens',
  'Hmi.Screen.ScreenPopup': 'popups',
  'Hmi.Screen.ScreenSlidein': 'slideins',
  'Hmi.Screen.ScreenTemplate': 'templates',
}

/** One HMI tag read out of a tag-table XML. */
export interface HmiTag {
  /** The HMI tag's own name (`Hmi.Tag.Tag/AttributeList/Name`). */
  name: string
  /** The name of the tag table it belongs to. */
  table: string
  /** True when the tag has a `<ControllerTag>` element at all, bound or not. */
  hasControllerTag: boolean
  /** True when the tag has a `<Connection>` element at all. */
  hasConnection: boolean
  /** `ControllerTag/Name` verbatim (`DB.Tag` or a bare global tag), when the tag has one. */
  plcPath?: string
  /** `Connection/Name` verbatim (`HMI_Liaison_1` on the reference project), when present. */
  connection?: string
  /** `DataType/Name` — the HMI-side data type, when present. */
  dataType?: string
  /** The file it was read from. */
  file: string
}

/** One exported HMI tag table. */
export interface HmiTagTable {
  name: string
  file: string
  tags: HmiTag[]
}

/** One control→HMI-tag reference inside a screen XML. */
export interface ScreenReference {
  /** The screen's own name (`AttributeList/Name` of the screen root). */
  screen: string
  /** Which family the file declares (`screens`, `popups`, `slideins`, `templates`). */
  kind: string
  /** The referenced HMI tag name. */
  hmiTag: string
  /** `ObjectName` of the nearest enclosing control, or `''`. */
  objectName: string
  file: string
}

/** One PLC tag read out of a tag-table XML. */
export interface PlcTag {
  table: string
  name: string
  dataType?: string
  logicalAddress?: string
  file: string
}

/** One exported PLC tag table. */
export interface PlcTagTable {
  name: string
  file: string
  tags: PlcTag[]
}

/** Why one binding or reference did not resolve. */
export type UnmatchedReason =
  | 'plc_table_not_found'
  | 'plc_tag_not_found'
  | 'not_a_db_path'
  | 'hmi_tag_not_found'
  | 'empty_path'

/** One unresolved HMI-tag → PLC-tag binding. */
export interface UnboundTag {
  hmiTag: string
  plcPath: string
  reason: UnmatchedReason
  /** The database / tag-table part of `plcPath`, when it had one. */
  table?: string
  /** The field path of `plcPath`, when it had one. */
  field?: string
}

/** One unresolved screen→HMI-tag reference, de-duplicated per screen. */
export interface UnmatchedReference {
  screen: string
  objectName: string
  hmiTag: string
  reason: UnmatchedReason
  /** How many times the same screen referenced the same missing tag. */
  occurrences: number
}

/** One PLC tag no HMI tag binds to. */
export interface OrphanPlcTag {
  plcPath: string
  table: string
  tag: string
  dataType?: string
  logicalAddress?: string
}

/** The `connections` section: `enumerable` is a fact, not an error. */
export interface DerivedConnections {
  enumerable: false
  note: string
  derived: Array<{ name: string; tagCount: number }>
  /** How many HMI tags carry a `<Connection>` element at all. */
  tagsWithConnection: number
  /** The count the research report claims for the reference project, for a side-by-side read. */
  reportedByResearch: number
}

/** One row of the per-screen aggregate. */
export interface ScreenSummary {
  screen: string
  distinctTags: number
  occurrences: number
  missingTags: number
}

/** Everything one run measured. */
export interface CrossCheckReport {
  hmi: {
    sourceDir: string
    device?: string
    software?: string
    tagTables: number
    tags: number
    boundTags: number
    unboundTags: number
    /** Tags with no `<ControllerTag>` at all: not bound by fact, so never reported as a problem. */
    unbindableTags: number
    screens: number
    manifestCategories?: string[]
  }
  plc: {
    tagTablesDir: string
    device: string
    tagTables: number
    tags: number
    /** True when the PLC side holds no database of its own — see the note about `blocks/`. */
    holdsGlobalTagsOnly: true
    /**
     * How many of the databases the bindings name also exist as an exported block
     * (`source/<device>/blocks/<folder>/<DB>.xml`), so the caller can see that a DB-interface
     * read would resolve them. Measured from file names only; no block XML is parsed.
     */
    dbNamesAskedFor?: number
    dbNamesWithBlock?: number
  }
  checks: CrossCheckName[]
  connections: DerivedConnections
  notes: string[]
  tagBinding?: {
    bound: number
    unmatchedTotal: number
    unmatched: UnboundTag[]
    truncated: boolean
    reasonCounts: Record<string, number>
    matchedBy: Record<string, number>
  }
  screenReferences?: {
    screens: number
    referenced: number
    occurrences: number
    byScreenTotal: number
    byScreen: ScreenSummary[]
    byScreenTruncated: boolean
    unmatchedTotal: number
    unmatched: UnmatchedReference[]
    truncated: boolean
  }
  orphanPlcTags?: {
    plcTags: number
    referencedByHmi: number
    unreferencedTotal: number
    unreferenced: OrphanPlcTag[]
    truncated: boolean
  }
}

/** A structured local failure this module reports instead of letting a raw error escape. */
export class CrossCheckFailure extends Error {
  readonly code: string
  readonly details: JsonRecord

  constructor(code: string, message: string, details: JsonRecord = {}) {
    super(message)
    this.name = 'CrossCheckFailure'
    this.code = code
    this.details = details
  }
}

// ---------------------------------------------------------------- the XML reader

/** One event of the streaming scan. */
type XmlEvent =
  | { type: 'open'; name: string; attrs: Record<string, string>; selfClosing: boolean }
  | { type: 'close'; name: string }
  | { type: 'text'; text: string }

/**
 * Matches comments, CDATA, processing instructions and elements.
 *
 * A hand-written tokenizer rather than a DOM: one tag-table export is 6 MB of mostly
 * `MultilingualText`, and a DOM of that costs far more than the single pass needed here. The
 * same shape as `src/lad-validate.ts`.
 */
const XML_TOKEN =
  /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g

/** Matches one attribute inside an already-isolated attribute list. */
const XML_ATTRIBUTE = /([A-Za-z_][\w.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)')/g

/** Decodes the five predefined entities and numeric character references. */
export function decodeXmlText(value: string): string {
  if (value.indexOf('&') === -1) return value
  return value.replace(/&(#x?[0-9A-Fa-f]+|[a-zA-Z]+);/g, (whole, body: string) => {
    if (body.charAt(0) === '#') {
      const hex = body.charAt(1) === 'x' || body.charAt(1) === 'X'
      const code = Number.parseInt(hex ? body.slice(2) : body.slice(1), hex ? 16 : 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    switch (body) {
      case 'amp':
        return '&'
      case 'lt':
        return '<'
      case 'gt':
        return '>'
      case 'quot':
        return '"'
      case 'apos':
        return "'"
      default:
        return whole
    }
  })
}

function attributesOf(raw: string): Record<string, string> {
  const attrs: Record<string, string> = {}
  XML_ATTRIBUTE.lastIndex = 0
  let match = XML_ATTRIBUTE.exec(raw)
  while (match !== null) {
    const key = match[1]
    const value = match[2] ?? match[3]
    if (key !== undefined && value !== undefined) attrs[key] = decodeXmlText(value)
    match = XML_ATTRIBUTE.exec(raw)
  }
  return attrs
}

/** Single pass over a document, emitting open/close/text events in document order. */
export function scanXml(text: string, visit: (event: XmlEvent) => void): void {
  XML_TOKEN.lastIndex = 0
  let consumed = 0
  let match = XML_TOKEN.exec(text)
  while (match !== null) {
    if (match.index > consumed) {
      const between = text.slice(consumed, match.index)
      if (between.trim().length > 0) visit({ type: 'text', text: decodeXmlText(between) })
    }
    consumed = XML_TOKEN.lastIndex

    const cdata = match[1]
    const closing = match[2] === '/'
    const name = match[3]
    if (cdata !== undefined) {
      visit({ type: 'text', text: decodeXmlText(cdata) })
      match = XML_TOKEN.exec(text)
      continue
    }
    if (name === undefined) {
      match = XML_TOKEN.exec(text)
      continue
    }

    if (closing) {
      visit({ type: 'close', name })
    } else {
      const selfClosing = match[5] === '/'
      visit({ type: 'open', name, attrs: attributesOf(match[4] ?? ''), selfClosing })
      if (selfClosing) visit({ type: 'close', name })
    }
    match = XML_TOKEN.exec(text)
  }
  if (consumed < text.length) {
    const tail = text.slice(consumed)
    if (tail.trim().length > 0) visit({ type: 'text', text: decodeXmlText(tail) })
  }
}

// ------------------------------------------------------------ per-family parsers

/** One element of the caller's stack, plus the facts a parser attaches to it. */
interface Frame {
  name: string
  /** A control's `ObjectName`, when this element declares one. */
  objectName?: string
  /** Set on the frame of an `Hmi.Tag.Tag` being read. */
  tag?: HmiTag
  /** Set on the frame of an `SW.Tags.PlcTag` being read. */
  plcTag?: PlcTag
}

/** The frame `depth` levels above the top, or undefined. */
function frameAt(stack: Frame[], depth: number): Frame | undefined {
  return depth >= 0 && depth < stack.length ? stack[depth] : undefined
}

function nameOf(frame: Frame | undefined): string {
  return frame === undefined ? '' : frame.name
}

/**
 * Reads one HMI tag-table XML (`Hmi.Tag.TagTable`).
 *
 * Only `AttributeList/Name` whose parent is the tag or the table is a name: `MultilingualText`
 * and the animation objects repeat `AttributeList/Name` throughout, and picking those up would
 * invent tags that do not exist. The `LinkList` entries differ — there `<Name>` is a direct
 * child of `ControllerTag` / `Connection` / `DataType`, with no `AttributeList` around it, which
 * is what the measured snippet at the top of this file shows.
 */
export function parseHmiTagTable(text: string, file: string): HmiTagTable {
  const table: HmiTagTable = { name: '', file, tags: [] }
  const stack: Frame[] = []
  let capture: 'tableName' | 'tagName' | 'plcPath' | 'connection' | 'dataType' | null = null
  let buffer = ''

  /** The innermost open `Hmi.Tag.Tag`, whose `<LinkList>` the current capture belongs to. */
  const openTag = (): HmiTag | undefined => {
    for (let index = stack.length - 1; index >= 0; index--) {
      const frame = frameAt(stack, index)
      if (frame?.tag !== undefined) return frame.tag
    }
    return undefined
  }

  const finish = (): void => {
    if (capture === null) return
    const value = buffer.trim()
    const target = capture
    capture = null
    buffer = ''
    if (target === 'tableName') {
      table.name = value
      return
    }
    const tag = openTag()
    if (tag === undefined) return
    if (target === 'tagName') tag.name = value
    else if (target === 'plcPath') tag.plcPath = value
    else if (target === 'connection') tag.connection = value
    else tag.dataType = value
  }

  scanXml(text, (event) => {
    if (event.type === 'text') {
      if (capture !== null) buffer += event.text
      return
    }
    if (event.type === 'open') {
      const parent = frameAt(stack, stack.length - 1)
      const grand = frameAt(stack, stack.length - 2)
      if (event.name === 'Name') {
        buffer = ''
        if (nameOf(parent) === 'AttributeList') {
          // The tag's and the table's own name: `AttributeList/Name`.
          if (nameOf(grand) === 'Hmi.Tag.Tag') capture = 'tagName'
          else if (nameOf(grand) === 'Hmi.Tag.TagTable') capture = 'tableName'
        } else if (nameOf(parent) === 'ControllerTag') {
          capture = 'plcPath'
        } else if (nameOf(parent) === 'Connection') {
          capture = 'connection'
        } else if (nameOf(parent) === 'DataType') {
          capture = 'dataType'
        }
      }
      const frame: Frame = { name: event.name }
      if (event.name === 'Hmi.Tag.Tag') frame.tag = { name: '', table: '', hasControllerTag: false, hasConnection: false, file }
      // The two presence flags are read from the elements themselves, not from a non-empty
      // <Name>: a `<ControllerTag><Name/></ControllerTag>` still is a binding that names nothing.
      if (event.name === 'ControllerTag' || event.name === 'Connection') {
        const tag = openTag()
        if (tag !== undefined) {
          if (event.name === 'ControllerTag') tag.hasControllerTag = true
          else tag.hasConnection = true
        }
      }
      stack.push(frame)
      return
    }

    if (event.name === 'Name') finish()
    const frame = stack.pop()
    if (frame?.tag === undefined) return
    frame.tag.table = table.name
    if (frame.tag.name.length > 0) table.tags.push(frame.tag)
    frame.tag = undefined
  })

  return table
}

/** One parsed screen document. */
export interface ParsedScreen {
  screen: string
  kind: string
  references: ScreenReference[]
}

/** True when `name` is one of the four screen-family root objects. */
function isScreenRoot(name: string): boolean {
  return Object.prototype.hasOwnProperty.call(SCREEN_FAMILIES, name)
}

/**
 * Reads one screen-family XML and returns its control→HMI-tag references.
 *
 * A single screen legitimately holds 209 `<Tag TargetID="@OpenLink">` elements on the
 * reference project (`0001_Start`) — many inside animation objects and faceplate internals — so
 * the raw list is returned and the caller de-duplicates. The control name is the nearest
 * ancestor declaring an `ObjectName`: an animation's tag belongs to the button it is attached
 * to, not to the animation element.
 */
export function parseScreen(text: string, file: string): ParsedScreen {
  let screen = ''
  let kind: string | null = null
  const references: ScreenReference[] = []
  const stack: Frame[] = []
  let capture: { target: 'screenName' | 'objectName' | 'tagName'; frame?: Frame } | null = null
  let buffer = ''
  let pending: { objectName: string; name: string } | null = null
  /** The element that owns the `<ObjectName>` currently being captured. */
  let objectNameOwner: Frame | null = null

  const enclosingObjectName = (): string => {
    for (let index = stack.length - 1; index >= 0; index--) {
      const frame = frameAt(stack, index)
      if (frame?.objectName !== undefined && frame.objectName.length > 0) return frame.objectName
    }
    return ''
  }

  const finish = (): void => {
    if (capture === null) return
    const value = buffer.trim()
    const target = capture.target
    capture = null
    buffer = ''
    if (target === 'screenName') {
      if (screen.length === 0) screen = value
    } else if (target === 'objectName') {
      // The owner is captured by reference when the element opens, so the name lands on the
      // control even though the element is still on the stack at this point.
      if (objectNameOwner !== null) objectNameOwner.objectName = value
      objectNameOwner = null
    } else if (pending !== null) {
      pending.name = value
    }
  }

  scanXml(text, (event) => {
    if (event.type === 'text') {
      if (capture !== null) buffer += event.text
      return
    }
    if (event.type === 'open') {
      const parent = frameAt(stack, stack.length - 1)
      const grand = frameAt(stack, stack.length - 2)
      // The family comes from the document's own root object, whatever wraps it.
      if (kind === null && isScreenRoot(event.name)) kind = SCREEN_FAMILIES[event.name] as string

      if (event.name === 'Name') {
        buffer = ''
        if (nameOf(parent) === 'AttributeList' && grand !== undefined && isScreenRoot(grand.name)) {
          capture = { target: 'screenName' }
        } else if (nameOf(parent) === 'Tag' && pending !== null) {
          capture = { target: 'tagName' }
        }
      }

      // A control's control name is the literal `<ObjectName>` element inside its own
      // `<AttributeList>`. It is NOT `<AttributeList>/<Name>`: measured exports also carry a
      // `<Name>` on animation objects (`RangeAppearanceAnimation`), on layers and on the
      // multilingual texts, and taking that as the control name would label every animation
      // tag with the animation instead of the button it belongs to.
      if (event.name === 'ObjectName' && nameOf(parent) === 'AttributeList') {
        buffer = ''
        capture = { target: 'objectName' }
        objectNameOwner = grand ?? null
      }

      const frame: Frame = { name: event.name }
      if (event.name === 'Tag' && event.attrs['TargetID'] === '@OpenLink') {
        pending = { objectName: enclosingObjectName(), name: '' }
      }
      stack.push(frame)
      return
    }

    if (event.name === 'Name' || event.name === 'ObjectName') finish()
    stack.pop()

    if (event.name === 'Tag' && pending !== null) {
      if (pending.name.length > 0) {
        references.push({ screen, kind: kind ?? 'screens', hmiTag: pending.name, objectName: pending.objectName, file })
      }
      pending = null
    }
  })

  return {
    screen: screen.length > 0 ? screen : basename(file).replace(/\.xml$/i, ''),
    kind: kind ?? 'screens',
    references,
  }
}

/** Reads one PLC tag-table XML (`SW.Tags.PlcTagTable`). */
export function parsePlcTagTable(text: string, file: string): PlcTagTable {
  const table: PlcTagTable = { name: '', file, tags: [] }
  const stack: Frame[] = []
  let capture: { target: 'tableName' | 'tagName' | 'dataType' | 'logicalAddress'; frame?: Frame } | null = null
  let buffer = ''

  const finish = (): void => {
    if (capture === null) return
    const value = buffer.trim()
    const { target, frame } = capture
    capture = null
    buffer = ''
    if (target === 'tableName') {
      table.name = value
      return
    }
    const tag = frame?.plcTag
    if (tag === undefined) return
    if (target === 'tagName') tag.name = value
    else if (target === 'dataType') tag.dataType = value
    else tag.logicalAddress = value
  }

  scanXml(text, (event) => {
    if (event.type === 'text') {
      if (capture !== null) buffer += event.text
      return
    }
    if (event.type === 'open') {
      const parent = frameAt(stack, stack.length - 1)
      const grand = frameAt(stack, stack.length - 2)
      if (nameOf(parent) === 'AttributeList' && grand !== undefined) {
        if (event.name === 'Name') {
          buffer = ''
          if (grand.name === 'SW.Tags.PlcTagTable') capture = { target: 'tableName', frame: grand }
          else if (grand.name === 'SW.Tags.PlcTag') capture = { target: 'tagName', frame: grand }
        } else if (event.name === 'DataTypeName' && grand.plcTag !== undefined) {
          buffer = ''
          capture = { target: 'dataType', frame: grand }
        } else if (event.name === 'LogicalAddress' && grand.plcTag !== undefined) {
          buffer = ''
          capture = { target: 'logicalAddress', frame: grand }
        }
      }
      const frame: Frame = { name: event.name }
      if (event.name === 'SW.Tags.PlcTag') frame.plcTag = { table: '', name: '', file }
      stack.push(frame)
      return
    }

    if (event.name === 'Name' || event.name === 'DataTypeName' || event.name === 'LogicalAddress') finish()
    const frame = stack.pop()
    if (frame?.plcTag === undefined) return
    frame.plcTag.table = table.name
    if (frame.plcTag.name.length > 0) table.tags.push(frame.plcTag)
    frame.plcTag = undefined
  })

  return table
}

// ---------------------------------------------------------------- file discovery

/** Above this many files a directory walk is refused rather than followed. */
const MAX_FILES = 20000

/** Above this many bytes a single XML file is skipped (the largest real export is 5.95 MB). */
const MAX_FILE_BYTES = 64 * 1024 * 1024

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory()
  } catch {
    return false
  }
}

async function fileExists(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile()
  } catch {
    return false
  }
}

/** Every `.xml` file below `root`, depth-first and lexically sorted so reports are stable. */
async function listXmlFiles(root: string, skipped: string[] = []): Promise<string[]> {
  const found: string[] = []
  const visit = async (directory: string): Promise<void> => {
    if (found.length >= MAX_FILES) return
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      skipped.push(directory)
      return
    }
    entries.sort((left, right) => left.name.localeCompare(right.name))
    for (const entry of entries) {
      if (found.length >= MAX_FILES) return
      const child = join(directory, entry.name)
      if (entry.isDirectory()) await visit(child)
      else if (entry.isFile() && /\.xml$/i.test(entry.name)) found.push(child)
    }
  }
  await visit(root)
  return found
}

async function readXml(path: string, warnings: string[]): Promise<string | null> {
  try {
    const info = await stat(path)
    if (info.size > MAX_FILE_BYTES) {
      warnings.push(`${path} is ${info.size} bytes, above the ${MAX_FILE_BYTES} byte read limit; skipped.`)
      return null
    }
    const text = await readFile(path, 'utf8')
    return text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  } catch (error) {
    warnings.push(`${path} could not be read: ${error instanceof Error ? error.message : String(error)}`)
    return null
  }
}

// ---------------------------------------------------------------- matching

/**
 * Splits `DB名.字段路径` at the **first** dot.
 *
 * The first dot is the only correct split: a binding such as
 * `Com_Server_PLC_DB_SAUFI.HMI.Com_Status` names database `Com_Server_PLC_DB_SAUFI` and field
 * `HMI.Com_Status`, and a quoted database name (`"201_System_recipe".Work.Version`) keeps the
 * dots inside its quotes in the table part.
 *
 * @returns `null` when the string has no usable dot (a bare global tag name).
 */
export function splitPlcPath(path: string): { table: string; field: string } | null {
  const trimmed = path.trim()
  const dot = trimmed.indexOf('.')
  if (dot <= 0 || dot === trimmed.length - 1) return null
  let table = trimmed.slice(0, dot)
  if (table.length >= 2 && table.startsWith('"') && table.endsWith('"')) table = table.slice(1, -1)
  const field = trimmed.slice(dot + 1)
  if (table.length === 0 || field.length === 0) return null
  return { table, field }
}

/** The PLC-side universe one run compares against. */
interface PlcIndex {
  tables: PlcTagTable[]
  /** `table.tag` → tag. */
  bySymbol: Map<string, PlcTag>
  bySymbolLower: Map<string, PlcTag>
  /** bare tag name → every tag with that name. */
  byName: Map<string, PlcTag[]>
  byNameLower: Map<string, PlcTag[]>
  tableNames: Set<string>
}

function buildPlcIndex(tables: PlcTagTable[]): PlcIndex {
  const index: PlcIndex = {
    tables,
    bySymbol: new Map(),
    bySymbolLower: new Map(),
    byName: new Map(),
    byNameLower: new Map(),
    tableNames: new Set(),
  }
  for (const table of tables) {
    index.tableNames.add(table.name)
    for (const tag of table.tags) {
      const symbol = `${table.name}.${tag.name}`
      index.bySymbol.set(symbol, tag)
      index.bySymbolLower.set(symbol.toLowerCase(), tag)
      const exact = index.byName.get(tag.name)
      if (exact === undefined) index.byName.set(tag.name, [tag])
      else exact.push(tag)
      const lowerKey = tag.name.toLowerCase()
      const lower = index.byNameLower.get(lowerKey)
      if (lower === undefined) index.byNameLower.set(lowerKey, [tag])
      else lower.push(tag)
    }
  }
  return index
}

/** A resolved binding, or the reason it did not resolve. */
interface Resolution {
  tag?: PlcTag
  reason?: UnmatchedReason
  matchedBy?: 'db_tag' | 'global_tag' | 'case_insensitive'
  table?: string
  field?: string
}

/** Resolves one `ControllerTag/Name` against the PLC tag index. */
export function resolvePlcPath(path: string, index: PlcIndex): Resolution {
  const trimmed = path.trim()
  if (trimmed.length === 0) return { reason: 'empty_path' }

  const split = splitPlcPath(trimmed)
  if (split === null) {
    // No dot: a global tag, matched by name alone.
    const exact = index.byName.get(trimmed)
    if (exact !== undefined && exact.length > 0) return { tag: exact[0], matchedBy: 'global_tag' }
    const lower = index.byNameLower.get(trimmed.toLowerCase())
    if (lower !== undefined && lower.length > 0) return { tag: lower[0], matchedBy: 'case_insensitive' }
    const reason: UnmatchedReason = trimmed.indexOf('.') === 0 ? 'not_a_db_path' : 'plc_tag_not_found'
    return { reason }
  }

  const symbol = `${split.table}.${split.field}`
  const exact = index.bySymbol.get(symbol)
  if (exact !== undefined) return { tag: exact, matchedBy: 'db_tag', table: split.table, field: split.field }
  const lower = index.bySymbolLower.get(symbol.toLowerCase())
  if (lower !== undefined) return { tag: lower, matchedBy: 'case_insensitive', table: split.table, field: split.field }
  if (!index.tableNames.has(split.table)) {
    return { reason: 'plc_table_not_found', table: split.table, field: split.field }
  }
  return { reason: 'plc_tag_not_found', table: split.table, field: split.field }
}

// ---------------------------------------------------------------- the check itself

/** Everything {@link crossCheck} needs. */
export interface CrossCheckOptions {
  /** The `hmi_export` tree (holds `tag_tables/`, `screens/`, `_manifest.json`). */
  hmiSourceDir: string
  /** `<workspace>/source`, holding one directory per device. */
  plcSourceRoot: string
  deviceName?: string
  plcDeviceName?: string
  checks?: readonly CrossCheckName[]
  maxItems?: number
}

/** One device under `source/` that has an exported `tag_tables/` directory. */
interface PlcDeviceChoice {
  device: string
  tagTablesDir: string
}

/** The devices `source/` offers, plus the one the caller asked for when it exists. */
async function choosePlcDevice(
  plcSourceRoot: string,
  requested: string | undefined,
): Promise<{ choice?: PlcDeviceChoice; candidates: string[]; requestedFound: boolean }> {
  const candidates: string[] = []
  let entries: Array<{ name: string; directory: boolean }> = []
  try {
    const listing = await readdir(plcSourceRoot, { withFileTypes: true })
    entries = listing.map((entry) => ({ name: entry.name, directory: entry.isDirectory() }))
  } catch {
    return { candidates, requestedFound: false }
  }
  entries.sort((left, right) => left.name.localeCompare(right.name))
  for (const entry of entries) {
    if (!entry.directory) continue
    if (await isDirectory(join(plcSourceRoot, entry.name, 'tag_tables'))) candidates.push(entry.name)
  }
  if (requested !== undefined && requested.length > 0) {
    const hit = candidates.find((candidate) => candidate.toLowerCase() === requested.toLowerCase())
    if (hit === undefined) return { candidates, requestedFound: false }
    return { choice: { device: hit, tagTablesDir: join(plcSourceRoot, hit, 'tag_tables') }, candidates, requestedFound: true }
  }
  if (candidates.length === 1) {
    const only = candidates[0] as string
    return { choice: { device: only, tagTablesDir: join(plcSourceRoot, only, 'tag_tables') }, candidates, requestedFound: true }
  }
  return { candidates, requestedFound: false }
}

/** Reads the export manifest; every field is optional by nature. */
async function readManifest(hmiSourceDir: string): Promise<JsonRecord | null> {
  const path = join(hmiSourceDir, '_manifest.json')
  if (!(await fileExists(path))) return null
  try {
    const parsed: unknown = JSON.parse(await readFile(path, 'utf8'))
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? (parsed as JsonRecord) : null
  } catch {
    return null
  }
}

function textOf(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined
}

function stringsOf(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []
}

/** Cuts a list at `max` while keeping the real length. */
function truncate<T>(items: T[], max: number): { items: T[]; total: number; truncated: boolean } {
  return { items: items.slice(0, max), total: items.length, truncated: items.length > max }
}

function bump<K>(map: Map<K, number>, key: K): void {
  map.set(key, (map.get(key) ?? 0) + 1)
}

function objectOf<K extends string>(map: Map<K, number>): Record<string, number> {
  const result: Record<string, number> = {}
  for (const key of [...map.keys()].sort((left, right) => left.localeCompare(right))) {
    result[key] = map.get(key) as number
  }
  return result
}

/**
 * Counts how many of the databases an unmatched binding names exist as an exported block.
 *
 * Only **file names** are compared (the `<DB>.xml` names below the device's `blocks/` folder),
 * so this adds one directory walk and parses no block XML: the reference project's blocks tree
 * is 73 MB over 1,154 files, and reading it is exactly what this check promises not to do. The
 * number exists so the note can say "N of these M databases are exported blocks, so a
 * DB-interface reader would resolve them" instead of leaving the caller with unmatched rows and
 * no next step.
 */
async function countDatabasesWithBlocks(
  tagTablesDir: string,
  unbound: UnboundTag[],
): Promise<{ asked: number; withBlock: number }> {
  const asked = new Set<string>()
  for (const entry of unbound) {
    if (entry.reason !== 'plc_table_not_found' || entry.table === undefined) continue
    asked.add(entry.table.toLowerCase())
  }
  if (asked.size === 0) return { asked: 0, withBlock: 0 }

  const blocksDir = join(dirname(tagTablesDir), 'blocks')
  if (!(await isDirectory(blocksDir))) return { asked: asked.size, withBlock: 0 }

  const present = new Set<string>()
  const walk = async (directory: string): Promise<void> => {
    let entries
    try {
      entries = await readdir(directory, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory()) {
        await walk(join(directory, entry.name))
        continue
      }
      if (!/\.xml$/i.test(entry.name)) continue
      present.add(entry.name.replace(/\.xml$/i, '').toLowerCase())
      if (present.size >= asked.size && asked.size > 0) {
        let all = true
        for (const name of asked) {
          if (!present.has(name)) {
            all = false
            break
          }
        }
        if (all) return
      }
    }
  }
  await walk(blocksDir)

  let withBlock = 0
  for (const name of asked) if (present.has(name)) withBlock += 1
  return { asked: asked.size, withBlock }
}

/** The fixture-free part: reads both trees and returns every measured fact. */
async function readTrees(
  options: CrossCheckOptions,
  warnings: string[],
): Promise<{
  hmiSourceDir: string
  manifest: JsonRecord | null
  hmiTables: HmiTagTable[]
  hmiTags: HmiTag[]
  plcSourceRoot: string
  device: string
  tagTablesDir: string
  plcTables: PlcTagTable[]
}> {
  const hmiSourceDir = resolve(options.hmiSourceDir)
  if (!(await isDirectory(hmiSourceDir))) {
    throw new CrossCheckFailure(
      'hmi_source_unavailable',
      `The HMI export root ${hmiSourceDir} does not exist or is not a directory, so no tag XML could be read.`,
      {
        hmiSourceDir,
        hint:
          'Pass the output_dir a previous hmi_export wrote (the directory holding _manifest.json and ' +
          "tag_tables/), or run hmi_export({output_dir: ..., categories: ['tag_tables','screens','popups'], dry_run: false}) first.",
      },
    )
  }

  const manifest = await readManifest(hmiSourceDir)
  const tagTablesDir = join(hmiSourceDir, 'tag_tables')
  const hmiTagTableFiles = (await isDirectory(tagTablesDir)) ? await listXmlFiles(tagTablesDir) : []
  if (hmiTagTableFiles.length === 0) {
    const device = textOf(manifest?.['device']) ?? options.deviceName ?? '<hmi device>'
    throw new CrossCheckFailure(
      'hmi_tags_unavailable',
      `No HMI tag-table XML was found under ${tagTablesDir}. Both directions of the check need the HMI tag list, so nothing was compared.`,
      {
        hmiSourceDir,
        tagTablesDir,
        hint:
          `Run hmi_export({device_name: ${JSON.stringify(device)}, output_dir: ${JSON.stringify(hmiSourceDir)}, ` +
          "categories: ['tag_tables'], dry_run: false}) and call hmi_cross_check again.",
      },
    )
  }

  const hmiTables: HmiTagTable[] = []
  const hmiTags: HmiTag[] = []
  for (const file of hmiTagTableFiles) {
    const text = await readXml(file, warnings)
    if (text === null) continue
    const parsed = parseHmiTagTable(text, file)
    if (parsed.tags.length === 0 && parsed.name.length === 0) continue
    hmiTables.push(parsed)
    for (const tag of parsed.tags) hmiTags.push(tag)
  }

  const plcSourceRoot = resolve(options.plcSourceRoot)
  const selection = await choosePlcDevice(plcSourceRoot, options.plcDeviceName)
  // More than one device with tag tables: the issue says "omit plc_device_name and the only PLC
  // is used", so several candidates is a question for the caller, not a guess. Checked before
  // "no device matched", because an omitted name is not a failed name.
  if (selection.choice === undefined && options.plcDeviceName === undefined && selection.candidates.length > 1) {
    throw new CrossCheckFailure(
      'plc_tags_unavailable',
      `${selection.candidates.length} devices under ${plcSourceRoot} have exported tag tables ` +
        `(${selection.candidates.join(', ')}); the PLC side cannot be picked automatically, so nothing was compared.`,
      {
        plcSourceRoot,
        candidates: selection.candidates,
        hint:
          `Call hmi_cross_check again with plc_device_name set to one of: ${selection.candidates.join(', ')}; ` +
          `without it the only candidate would be used, and here there are ${selection.candidates.length}.`,
      },
    )
  }
  if (selection.choice === undefined) {
    const requested = options.plcDeviceName
    const expected = join(plcSourceRoot, requested ?? '<plc device>', 'tag_tables')
    const message =
      requested !== undefined && requested.length > 0
        ? `No exported PLC tag tables were found for device ${JSON.stringify(requested)} under ${plcSourceRoot} ` +
          `(the directory ${expected} is missing or empty), so the PLC side of the cross-check could not be read.`
        : `No PLC device with an exported tag_tables/ directory was found under ${plcSourceRoot}, so the PLC side of the ` +
          'cross-check could not be read. This is never reported as "no problems": the check needs the tree to exist.'
    throw new CrossCheckFailure('plc_tags_unavailable', message, {
      plcSourceRoot,
      requestedDevice: requested ?? null,
      candidates: selection.candidates,
      hint:
        `Run export_blocks({device_name: ${JSON.stringify(requested ?? '<plc device>')}, categories: ['tag_tables'], ` +
        `dry_run: false}) so that ${expected} holds one XML per PLC tag table, then call hmi_cross_check again. ` +
        'create_engineering_project() writes the same tree when it exports the source of a project.',
    })
  }

  const device = selection.choice.device
  const plcTagTableFiles = await listXmlFiles(selection.choice.tagTablesDir)
  const plcTables: PlcTagTable[] = []
  for (const file of plcTagTableFiles) {
    const text = await readXml(file, warnings)
    if (text === null) continue
    const parsed = parsePlcTagTable(text, file)
    if (parsed.tags.length === 0 && parsed.name.length === 0) continue
    plcTables.push(parsed)
  }
  let plcTagCount = 0
  for (const table of plcTables) plcTagCount += table.tags.length
  if (plcTagCount === 0) {
    throw new CrossCheckFailure(
      'plc_tags_unavailable',
      `The tag-table export under ${selection.choice.tagTablesDir} holds no PLC tag (${plcTagTableFiles.length} file(s)), so there is nothing to compare against.`,
      {
        plcSourceRoot,
        plcTagTablesDir: selection.choice.tagTablesDir,
        files: plcTagTableFiles.length,
        hint:
          `Re-run export_blocks({device_name: ${JSON.stringify(device)}, categories: ['tag_tables'], dry_run: false}); ` +
          'an empty export usually means the call was planned (dry_run) instead of executed.',
      },
    )
  }

  return {
    hmiSourceDir,
    manifest,
    hmiTables,
    hmiTags,
    plcSourceRoot,
    device,
    tagTablesDir: selection.choice.tagTablesDir,
    plcTables,
  }
}

/**
 * Runs the requested checks over already-exported XML trees.
 *
 * Throws {@link CrossCheckFailure} for every condition the caller has to act on (a missing PLC
 * tag-table tree, an ambiguous device, a self-inconsistent tag XML). A single unreadable file is
 * a warning instead, because one broken screen must not cost the other 268.
 */
export async function crossCheck(options: CrossCheckOptions): Promise<CrossCheckReport> {
  const checks =
    options.checks === undefined || options.checks.length === 0 ? [...CROSS_CHECKS] : [...new Set(options.checks)]
  for (const name of checks) {
    if (!CROSS_CHECKS.includes(name)) {
      throw new CrossCheckFailure('invalid_params', `Unknown check ${JSON.stringify(name)}.`, {
        checks: [...CROSS_CHECKS],
        hint: 'Pass one or more of: tag_binding, screen_references, orphan_plc_tags.',
      })
    }
  }
  const maxItems = Math.max(1, Math.min(Math.trunc(options.maxItems ?? 200), 10000))
  const warnings: string[] = []

  const trees = await readTrees(options, warnings)
  const plcIndex = buildPlcIndex(trees.plcTables)
  let plcTagCount = 0
  for (const table of trees.plcTables) plcTagCount += table.tags.length

  // ------------------------------------------------------- chain 1: HMI tag → PLC tag
  const bound: HmiTag[] = []
  const unbound: UnboundTag[] = []
  const reasonCounts = new Map<UnmatchedReason, number>()
  const matchedBy = new Map<'db_tag' | 'global_tag' | 'case_insensitive', number>()
  /** `table.tag` of every PLC tag an HMI tag resolved to — the orphan check's input. */
  const referencedSymbols = new Set<string>()

  for (const tag of trees.hmiTags) {
    const path = tag.plcPath
    // No <ControllerTag> element at all: the tag is simply not bound. That is a project fact
    // and not a defect, so it is neither `bound` nor `unmatched` — putting it in `unmatched`
    // would turn every unbound tag into a reported problem.
    if (path === undefined && !tag.hasControllerTag) continue
    if (path === undefined || path.trim().length === 0) {
      // A <ControllerTag> that names nothing — `<ControllerTag/>` or `<ControllerTag><Name/></ControllerTag>`:
      // the tag claims a binding and gives no target. Reported, because "claims a binding" is the
      // interesting half of the fact.
      bump(reasonCounts, 'empty_path')
      unbound.push({ hmiTag: tag.name, plcPath: '', reason: 'empty_path' })
      continue
    }
    const resolution = resolvePlcPath(path, plcIndex)
    if (resolution.tag !== undefined) {
      bound.push(tag)
      if (resolution.matchedBy !== undefined) bump(matchedBy, resolution.matchedBy)
      referencedSymbols.add(`${resolution.tag.table}.${resolution.tag.name}`)
      continue
    }
    const entry: UnboundTag = { hmiTag: tag.name, plcPath: path, reason: resolution.reason ?? 'plc_tag_not_found' }
    if (resolution.table !== undefined) entry.table = resolution.table
    if (resolution.field !== undefined) entry.field = resolution.field
    bump(reasonCounts, entry.reason)
    unbound.push(entry)
  }

  // ------------------------------------------------------- connections (derived)
  // `enumerable: false` is a fact: HmiTarget.Connections yields nothing, so the name is read
  // out of the tag XML. Every tag that carries a <Connection> is counted, which is exactly the
  // set of bound tags — the self-check below asserts the XML agrees with itself.
  const connectionCounts = new Map<string, number>()
  let tagsWithConnection = 0
  for (const tag of trees.hmiTags) {
    if (!tag.hasConnection) continue
    tagsWithConnection += 1
    const name = tag.connection?.trim()
    bump(connectionCounts, name === undefined || name.length === 0 ? '<empty>' : name)
  }
  const derived = [...connectionCounts.keys()]
    .sort((left, right) => left.localeCompare(right))
    .map((name) => ({ name, tagCount: connectionCounts.get(name) as number }))

  // The XML can be checked against itself: a bound tag has BOTH a <ControllerTag> and a
  // <Connection>. If that ever fails, the numbers this tool would report contradict each other,
  // and a failed call is better than a contradiction.
  const tagsWithControllerTag = trees.hmiTags.filter((tag) => tag.hasControllerTag).length
  if (tagsWithControllerTag !== tagsWithConnection) {
    throw new CrossCheckFailure(
      'internal_inconsistency',
      `The HMI tag XML disagrees with itself: ${tagsWithControllerTag} tag(s) carry a <ControllerTag> but ` +
        `${tagsWithConnection} tag(s) carry a <Connection>. Reporting a binding count and a derived connection count ` +
        'that cannot both be true would be worse than failing, so the check stopped.',
      {
        controllerTagCount: tagsWithControllerTag,
        connectionCount: tagsWithConnection,
        byConnection: derived,
        hint:
          "Re-export the tag tables (hmi_export with categories: ['tag_tables'], dry_run: false) and retry; " +
          'if the mismatch persists, the export itself is inconsistent and worth reporting.',
      },
    )
  }

  // ------------------------------------------------------- chain 2: screen → HMI tag
  const screens: ParsedScreen[] = []
  for (const family of ['screens', 'popups', 'slideins', 'templates']) {
    const directory = join(trees.hmiSourceDir, family)
    if (!(await isDirectory(directory))) continue
    for (const file of await listXmlFiles(directory)) {
      const text = await readXml(file, warnings)
      if (text === null) continue
      screens.push(parseScreen(text, file))
    }
  }

  const hmiTagNames = new Set<string>()
  for (const tag of trees.hmiTags) hmiTagNames.add(tag.name)
  const hmiTagNamesLower = new Set<string>()
  for (const tag of trees.hmiTags) hmiTagNamesLower.add(tag.name.toLowerCase())

  const perScreen = new Map<string, { distinct: Set<string>; occurrences: number; missing: Set<string> }>()
  const unmatchedReferences = new Map<string, UnmatchedReference>()
  /** Every HMI tag name any screen references, de-duplicated across the whole export. */
  const referencedTags = new Set<string>()
  let referenceOccurrences = 0
  for (const screen of screens) {
    let bucket = perScreen.get(screen.screen)
    if (bucket === undefined) {
      bucket = { distinct: new Set(), occurrences: 0, missing: new Set() }
      perScreen.set(screen.screen, bucket)
    }
    for (const reference of screen.references) {
      referenceOccurrences += 1
      referencedTags.add(reference.hmiTag)
      bucket.distinct.add(reference.hmiTag)
      bucket.occurrences += 1
      if (hmiTagNames.has(reference.hmiTag) || hmiTagNamesLower.has(reference.hmiTag.toLowerCase())) continue
      bucket.missing.add(reference.hmiTag)
      const key = `${screen.screen}\u0000${reference.hmiTag}`
      const existing = unmatchedReferences.get(key)
      if (existing !== undefined) {
        existing.occurrences += 1
        if (existing.objectName.length === 0) existing.objectName = reference.objectName
        continue
      }
      unmatchedReferences.set(key, {
        screen: screen.screen,
        objectName: reference.objectName,
        hmiTag: reference.hmiTag,
        reason: 'hmi_tag_not_found',
        occurrences: 1,
      })
    }
  }
  // Distinct HMI tags referenced across the whole export. The per-screen sums would double
  // count a tag used on two screens, so this is the union, not a sum (the reference project's
  // `0001_Start` alone holds 209 raw links over far fewer distinct tags).
  const distinctReferences = referencedTags.size

  const byScreen: ScreenSummary[] = [...perScreen.entries()]
    .sort((left, right) => left[0].localeCompare(right[0]))
    .map(([screen, bucket]) => ({
      screen,
      distinctTags: bucket.distinct.size,
      occurrences: bucket.occurrences,
      missingTags: bucket.missing.size,
    }))

  const unmatchedRefList = [...unmatchedReferences.values()].sort((left, right) => {
    const byName = left.screen.localeCompare(right.screen)
    return byName !== 0 ? byName : left.hmiTag.localeCompare(right.hmiTag)
  })

  // ------------------------------------------------------- orphans
  const orphans: OrphanPlcTag[] = []
  for (const table of trees.plcTables) {
    for (const tag of table.tags) {
      if (referencedSymbols.has(`${table.name}.${tag.name}`)) continue
      orphans.push({
        plcPath: `${table.name}.${tag.name}`,
        table: table.name,
        tag: tag.name,
        ...(tag.dataType === undefined ? {} : { dataType: tag.dataType }),
        ...(tag.logicalAddress === undefined ? {} : { logicalAddress: tag.logicalAddress }),
      })
    }
  }

  // ------------------------------------------------------- notes
  const notes: string[] = []
  const manifestCategories = stringsOf(trees.manifest?.['categories'])
  if (manifestCategories.length > 0) {
    notes.push(
      `The HMI tag list is whatever this export wrote (${manifestCategories.join(', ')}); a screen reference to a tag ` +
        "of a family that was not exported is reported as unmatched. Export with categories: ['tag_tables','screens','popups','slideins','templates'] to cover everything.",
    )
  }
  const missingTables = reasonCounts.get('plc_table_not_found') ?? 0
  let dbCoverage: { asked: number; withBlock: number } | undefined
  if (missingTables > 0) {
    // The next step the caller can actually take: a database a binding names is a *block*, so
    // the block export already holds its interface. Only file names are compared here — no
    // block XML is parsed, which keeps this module's "never walk a 73 MB blocks tree" promise.
    dbCoverage = await countDatabasesWithBlocks(trees.tagTablesDir, unbound)
    notes.push(
      `${missingTables} binding(s) name a database that no PLC tag table defines. PLC tag tables hold global tags only ` +
        "(SW.Tags.PlcTagTable / SW.Tags.PlcTag); a database's nested variables live in source/<device>/blocks/<DB>.xml, " +
        'which this check deliberately does not parse. Those bindings are reported unmatched, not dropped. ' +
        `${dbCoverage.withBlock} of the ${dbCoverage.asked} distinct databases they name do exist as an exported block, ` +
        'so a DB-interface reader (the L2 step named in the issue) would resolve that share.',
    )
  }
  if (reasonCounts.get('empty_path') !== undefined) {
    notes.push(
      `${reasonCounts.get('empty_path') as number} HMI tag(s) carry an empty <ControllerTag><Name>. An empty binding is a ` +
        'project fact (the tag exists but points nowhere), so it is reported instead of being treated as unbound-and-fine.',
    )
  }
  if (derived.length === 1 && (derived[0] as { name: string }).name === 'HMI_Liaison_1') {
    const measured = (derived[0] as { tagCount: number }).tagCount
    if (measured !== RESEARCH_REPORTED_CONNECTION_TAGS) {
      notes.push(
        `connections.derived measured ${measured} tag(s) on HMI_Liaison_1 in this export, while ` +
          `docs/research/openness-hmi-v17.md §3.2 records ${RESEARCH_REPORTED_CONNECTION_TAGS}. Both are reported as ` +
          `measured; neither this tool nor the report reconciles them, and ${trees.hmiTags.length} is the total tag count. ` +
          'Do not substitute one number for another.',
      )
    }
  }
  if (unbound.length === 0 && trees.hmiTags.length > 0) {
    notes.push('Every HMI tag that carries a <ControllerTag> resolved to a PLC tag of this export.')
  }
  if (warnings.length > 0) notes.push(...warnings.slice(0, 20))

  // ------------------------------------------------------- report
  const report: CrossCheckReport = {
    hmi: {
      sourceDir: trees.hmiSourceDir,
      ...omitUndefined({
        device: textOf(trees.manifest?.['device']) ?? options.deviceName,
        software: textOf(trees.manifest?.['software']),
      }),
      tagTables: trees.hmiTables.length,
      tags: trees.hmiTags.length,
      boundTags: bound.length,
      unboundTags: unbound.length,
      // Tags that carry no <ControllerTag> at all. Kept as its own count so
      // `tags = boundTags + unboundTags + unbindableTags` always adds up: "not bound by fact"
      // and "bound to something that does not exist" are different findings.
      unbindableTags: trees.hmiTags.filter((tag) => !tag.hasControllerTag).length,
      screens: screens.length,
      ...(manifestCategories.length === 0 ? {} : { manifestCategories }),
    },
    plc: {
      tagTablesDir: trees.tagTablesDir,
      device: trees.device,
      tagTables: trees.plcTables.length,
      tags: plcTagCount,
      holdsGlobalTagsOnly: true,
      ...(dbCoverage === undefined
        ? {}
        : { dbNamesAskedFor: dbCoverage.asked, dbNamesWithBlock: dbCoverage.withBlock }),
    },
    checks,
    connections: {
      enumerable: false,
      note: 'Integrated connections are not exposed through HmiTarget.Connections; derived from tag XML.',
      derived,
      tagsWithConnection,
      reportedByResearch: RESEARCH_REPORTED_CONNECTION_TAGS,
    },
    notes,
  }

  if (checks.includes('tag_binding')) {
    const shown = truncate(unbound, maxItems)
    report.tagBinding = {
      bound: bound.length,
      unmatchedTotal: shown.total,
      unmatched: shown.items,
      truncated: shown.truncated,
      reasonCounts: objectOf(reasonCounts),
      matchedBy: objectOf(matchedBy),
    }
  }

  if (checks.includes('screen_references')) {
    const shownUnmatched = truncate(unmatchedRefList, maxItems)
    const shownByScreen = truncate(byScreen, maxItems)
    report.screenReferences = {
      screens: screens.length,
      referenced: distinctReferences,
      occurrences: referenceOccurrences,
      byScreenTotal: shownByScreen.total,
      byScreen: shownByScreen.items,
      byScreenTruncated: shownByScreen.truncated,
      unmatchedTotal: shownUnmatched.total,
      unmatched: shownUnmatched.items,
      truncated: shownUnmatched.truncated,
    }
  }

  if (checks.includes('orphan_plc_tags')) {
    const shown = truncate(orphans, maxItems)
    report.orphanPlcTags = {
      plcTags: plcTagCount,
      referencedByHmi: plcTagCount - shown.total,
      unreferencedTotal: shown.total,
      unreferenced: shown.items,
      truncated: shown.truncated,
    }
  }

  return report
}

/** Drops optional fields that came out undefined, so the payload has no `"key": null` noise. */
function omitUndefined(record: Record<string, string | undefined>): Record<string, string> {
  const result: Record<string, string> = {}
  for (const [key, value] of Object.entries(record)) {
    if (value !== undefined) result[key] = value
  }
  return result
}

// ---------------------------------------------------------------- the tool entry

/** The tool-facing parameters, already resolved against the workspace. */
export interface CrossCheckRequest {
  /**
   * The `hmi_export` tree. Typed as possibly-undefined on purpose: the tool schema cannot
   * express "required" for a string here, so a missing value arrives as `undefined` and is
   * answered with an `invalid_params` failure instead of a type-level impossibility.
   */
  hmiSourceDir: string | undefined
  workspace?: string
  deviceName?: string
  plcDeviceName?: string
  checks?: readonly CrossCheckName[]
  maxItems?: number
}

/** Walks up from the export root until a directory holding `source/` is found. */
async function workspaceAbove(hmiSourceDir: string): Promise<string | undefined> {
  let current = dirname(resolve(hmiSourceDir))
  for (let depth = 0; depth < 6; depth++) {
    if (await isDirectory(join(current, 'source'))) return current
    const parent = dirname(current)
    if (parent === current) return undefined
    current = parent
  }
  return undefined
}

/**
 * The `hmi_cross_check` body as a local tool outcome.
 *
 * Local on purpose: the whole check is XML reading, so it has to work in a session with no
 * controller and no TIA Portal (an offline review of a committed `source/` tree). The
 * controller operation of the same name stays a `not_implemented` placeholder; the tool never
 * calls it.
 */
export async function runHmiCrossCheck(request: CrossCheckRequest): Promise<ToolOutcome> {
  const operation = 'HmiCrossCheck'
  const started = Date.now()

  if (typeof request.hmiSourceDir !== 'string' || request.hmiSourceDir.trim().length === 0) {
    return localFailure(operation, 'invalid_params', "'hmi_source_dir' could not be resolved.", {
      hint:
        'The tool defaults it to <workspace>/hmi, which needs a session working directory. Either open a workspace ' +
        'or pass the output_dir a previous hmi_export wrote (the directory holding _manifest.json and tag_tables/).',
    })
  }
  const given = request.hmiSourceDir.trim()
  const hmiSourceDir = isAbsolute(given) ? given : resolve(request.workspace ?? process.cwd(), given)

  let plcSourceRoot: string | undefined
  if (request.workspace !== undefined && request.workspace.trim().length > 0) {
    plcSourceRoot = join(resolve(request.workspace.trim()), 'source')
    if (!(await isDirectory(plcSourceRoot))) plcSourceRoot = undefined
  }
  if (plcSourceRoot === undefined) {
    const above = await workspaceAbove(hmiSourceDir)
    if (above !== undefined) plcSourceRoot = join(above, 'source')
  }
  if (plcSourceRoot === undefined) {
    return localFailure(
      operation,
      'plc_tags_unavailable',
      'No workspace root holding a source/ tree was available, so <workspace>/source/<device>/tag_tables could not be ' +
        'located. The PLC side of the cross-check has to come from an existing export; it is never guessed and never ' +
        'reported as an empty result.',
      {
        hmiSourceDir,
        hint:
          "Call the tool from a session whose workspace holds the project's source/ tree, or export it first with " +
          "export_blocks({categories: ['tag_tables'], dry_run: false}). The HMI side alone is not enough for a cross-check.",
      },
    )
  }

  try {
    const report = await crossCheck({
      hmiSourceDir,
      plcSourceRoot,
      ...omitUndefined({
        deviceName: request.deviceName,
        plcDeviceName: request.plcDeviceName,
      }),
      ...(request.checks === undefined ? {} : { checks: request.checks }),
      ...(request.maxItems === undefined ? {} : { maxItems: request.maxItems }),
    })

    const parts: string[] = []
    parts.push(
      `Compared ${report.hmi.tags} HMI tag(s) in ${report.hmi.tagTables} table(s) with ${report.plc.tags} PLC tag(s) in ` +
        `${report.plc.tagTables} table(s) of device ${report.plc.device}`,
    )
    if (report.tagBinding !== undefined) {
      parts.push(`${report.tagBinding.bound} bound, ${report.tagBinding.unmatchedTotal} unmatched`)
    }
    if (report.screenReferences !== undefined) {
      parts.push(
        `${report.screenReferences.occurrences} screen tag reference(s) over ${report.screenReferences.screens} screen(s), ` +
          `${report.screenReferences.referenced} distinct HMI tag(s), ${report.screenReferences.unmatchedTotal} missing`,
      )
    }
    if (report.orphanPlcTags !== undefined) {
      parts.push(`${report.orphanPlcTags.unreferencedTotal} PLC tag(s) not referenced by any HMI tag`)
    }
    const connectionText =
      report.connections.derived.length === 0
        ? 'no <Connection> element was found'
        : report.connections.derived.map((entry) => `${entry.name} (${entry.tagCount})`).join(', ')
    parts.push(
      `connections derived from tag XML: ${connectionText}; HmiTarget.Connections is not enumerable, which is a fact, not a failure`,
    )

    return {
      ok: true,
      operation,
      dryRun: true,
      summary: `${parts.join('; ')}.`,
      data: report as unknown as JsonRecord,
      changes: [],
      diagnostics: report.notes
        .slice(0, 20)
        .map((message) => ({ level: 'info', message, source: 'hmi_cross_check' })),
      error: null,
      durationMs: Date.now() - started,
    }
  } catch (error) {
    if (error instanceof CrossCheckFailure) {
      return localFailure(operation, error.code, error.message, error.details)
    }
    return localFailure(
      operation,
      'cross_check_failed',
      `The static cross-check failed: ${error instanceof Error ? error.message : String(error)}`,
      { hmiSourceDir, plcSourceRoot },
    )
  }
}
