/**
 * Structural reader for an exported classic-HMI screen document (L0, issue #28).
 *
 * A screen export is 0.1–1.2 MB of Simatic ML that a model must never see inline, and
 * the object model does not expose any of it: `Screen.GetAttributeInfos()` answers one
 * property (`Name`) and there is no control type at all. So the only way to answer
 * "what is on this screen" is to export it once and read the XML, which is what this
 * module does — from a string, with no TIA Portal, no controller and no file system.
 *
 * <b>Why it is TypeScript and not C#.</b> The controller has to own the two things only
 * it can do (find the screens and export them through Openness, then read the file back
 * to prove it was written). Everything after that is pure text work, and pure text work
 * can be unit-tested against fixture XML — the acceptance for #28 demands exactly that.
 * `hmi_validate` (#30) and `hmi_cross_check` (#31) read the same documents, so this
 * module is the shared reader: {@link readScreenDetail} takes text,
 * {@link readScreenDetailFile} reads a path.
 *
 * <b>What the document looks like</b> (measured on a real `ExportOptions.WithDefaults`
 * export of `0001_Start`, 2026-11-30):
 *
 * ```xml
 * <Document>
 *   <Engineering version="V17" />
 *   <DocumentInfo />
 *   <Hmi.Screen.Screen ID="0">
 *     <AttributeList><Name>0001_Start</Name><Number>1</Number>…</AttributeList>
 *     <LinkList />
 *     <ObjectList>
 *       <Hmi.Screen.ScreenLayer ID="A" CompositionName="Layers">
 *         <ObjectList>
 *           <Hmi.Screen.Button ID="4" CompositionName="ScreenItems">…</Hmi.Screen.Button>
 *           <Hmi.Screen.FaceplateInstance ID="118" CompositionName="ScreenItems">
 *             <AttributeList>
 *               <FaceplateTypeName>999_Bibliotheque@$@… V 2.5.1</FaceplateTypeName>
 *               <ObjectName>HMI_H_M_S_1</ObjectName>…
 *             </AttributeList>
 *             <ObjectList>
 *               <Hmi.Screen.InterfacePropertySimple ID="119">
 *                 <AttributeList><Name>H_M_S</Name></AttributeList>
 *                 <ObjectList>
 *                   <Hmi.Dynamic.TagConnectionDynamic>
 *                     <LinkList><Tag TargetID="@OpenLink"><Name>HMI_Cav_A_DPO_hms</Name></Tag></LinkList>
 *                   </Hmi.Dynamic.TagConnectionDynamic>
 *                 </ObjectList>
 *               </Hmi.Screen.InterfacePropertySimple>
 *             </ObjectList>
 *           </Hmi.Screen.FaceplateInstance>
 *         </ObjectList>
 *       </Hmi.Screen.ScreenLayer>
 *     </ObjectList>
 *   </Hmi.Screen.Screen>
 * </Document>
 * ```
 *
 * <b>The classification rule, and why it is not a guess.</b> A screen item is an element
 * whose name starts with `Hmi.Screen.` and that carries TIA's composition marker
 * (`CompositionName`) or an `ID`; the screen roots and the layer containers are excluded
 * by name. Elements that carry a composition marker but are *not* `Hmi.Screen.*` are
 * reported in `warnings` instead of being dropped — a rule that silently matched nothing
 * would report a full screen as empty, which is the one failure a reader must not have.
 */

import { readFileSync } from 'node:fs'

/** How a screen lives inside the HMI tree. */
export type ScreenFamily = 'screens' | 'popups' | 'slideins' | 'templates' | 'unknown'
/** One interface-property binding of a faceplate instance. */
export interface FaceplateBinding {
  /** The interface property name, from `<Hmi.Screen.InterfacePropertySimple><AttributeList><Name>`. */
  property: string
  /** The HMI tag name, from the `<Tag TargetID="@OpenLink"><Name>` inside that property. */
  tag: string
}

/** One faceplate instance on the screen. */
export interface FaceplateInstance {
  /** `<ObjectName>` of the instance, when the export has one. */
  objectName: string
  /** `<FaceplateTypeName>` — the library path plus version TIA matches on. */
  typeName: string
  /** Interface-property bindings; empty when `includeFaceplateBindings` is false. */
  bindings: FaceplateBinding[]
}

/** The structural reading of one screen document. */
export interface ScreenDetail {
  /** Root object of the export: `Hmi.Screen.Screen`, `…ScreenPopup`, `…ScreenTemplate`, … */
  rootObject: string
  /** The family derived from {@link rootObject}. */
  kind: ScreenFamily
  /** Screen/pop-up name from the object's own `AttributeList`. */
  name: string
  /** `<Number>` of the screen, when the export was taken with `ExportOptions.WithDefaults`. */
  screenNumber?: number
  /** Control counts, grouped by `Hmi.Screen.*` element name. */
  controls: Record<string, number>
  /** Number of counted screen items (the sum of {@link controls}). */
  controlTotal: number
  /** Faceplate instances, in document order. */
  faceplates: FaceplateInstance[]
  /** Number of `<Hmi.Screen.FaceplateInstance>` elements (= `controls['Hmi.Screen.FaceplateInstance']`). */
  faceplateCount: number
  /** Distinct HMI tags referenced by `<Tag TargetID="@OpenLink">`, in first-seen order. */
  referencedTags: string[]
  /** Distinct references found, before the `maxItems` cut. */
  referencedTagTotal: number
  /** True when {@link referencedTags} was cut. */
  referencedTagsTruncated: boolean
  /** Elements that could not be classified, with a count each. Never silently dropped. */
  warnings: string[]
}

/** Options of {@link readScreenDetail}. */
export interface ScreenDetailOptions {
  /** Parse the faceplate interface bindings (default true). */
  includeFaceplateBindings?: boolean
  /** Maximum {@link ScreenDetail.referencedTags} entries (default 200). */
  maxItems?: number
}

// ------------------------------------------------------------------ element names

/** Elements that are structure, not screen items: roots and the layer/region containers. */
const STRUCTURAL_SCREEN_ELEMENTS = new Set([
  'Hmi.Screen.Screen',
  'Hmi.Screen.ScreenPopup',
  'Hmi.Screen.ScreenTemplate',
  'Hmi.Screen.ScreenSlidein',
  'Hmi.Screen.ScreenLayer',
  'Hmi.Screen.ScreenGlobalElements',
  'Hmi.Screen.ScreenOverview',
  'Hmi.Screen.ScreenComposition',
])

/** Document-level elements that precede the exported object. */
const DOCUMENT_HEADERS = new Set(['Engineering', 'DocumentInfo'])

/**
 * True for the containers a screen is built from rather than the items on it.
 *
 * `ScreenLayer` is the one that matters in practice: every item on a screen sits inside one
 * or more layers, and a multi-layer screen repeats the element. Anything whose name ends in
 * `Layer` is treated the same way, so a future `…LayerGroup` cannot silently become a
 * "control" and inflate the count.
 */
function isStructuralScreenElement(name: string): boolean {
  if (STRUCTURAL_SCREEN_ELEMENTS.has(name)) return true
  return name.endsWith('Layer')
}

/** Root object name -> family. */
const FAMILY_OF_ROOT: ReadonlyMap<string, ScreenFamily> = new Map<string, ScreenFamily>([
  ['Hmi.Screen.Screen', 'screens'],
  ['Hmi.Screen.ScreenPopup', 'popups'],
  ['Hmi.Screen.ScreenTemplate', 'templates'],
  ['Hmi.Screen.ScreenSlidein', 'slideins'],
])

const FACEPLATE_ELEMENT = 'Hmi.Screen.FaceplateInstance'
const INTERFACE_PROPERTY_ELEMENT = 'Hmi.Screen.InterfacePropertySimple'

const DEFAULT_MAX_REFERENCED_TAGS = 200

// ------------------------------------------------------------------ DOM

/** One parsed element. Attributes keep their raw names; text is the direct character data. */
export interface XmlElement {
  /** Local name (a `prefix:` is stripped, so `Hmi.Screen.Screen` stays as written). */
  name: string
  attributes: Record<string, string>
  children: XmlElement[]
  text: string
}

/** The local name of a possibly prefixed element name. */
function localName(value: string): string {
  const colon = value.indexOf(':')
  return colon < 0 ? value : value.slice(colon + 1)
}

/**
 * Parses an XML document into elements.
 *
 * Deliberately tolerant: a mismatched end tag is closed implicitly and the parser moves
 * on, because the alternative (throwing) would turn "one odd byte in a 1.2 MB export"
 * into "this screen cannot be inspected". Structural surprises are the caller's
 * `warnings`, which {@link readScreenDetail} fills.
 *
 * @param xml - the document text.
 * @returns the top-level elements (the `Document` root, usually one).
 */
export function parseXmlElements(xml: string): XmlElement[] {
  const roots: XmlElement[] = []
  const stack: XmlElement[] = []
  let index = 0
  const length = xml.length

  const pushText = (chunk: string): void => {
    if (chunk.length === 0) return
    const top = stack[stack.length - 1]
    if (top !== undefined) top.text += chunk
  }

  while (index < length) {
    const open = xml.indexOf('<', index)
    if (open < 0) {
      pushText(xml.slice(index))
      break
    }
    if (open > index) pushText(xml.slice(index, open))

    // Comment.
    if (xml.startsWith('<!--', open)) {
      const end = xml.indexOf('-->', open + 4)
      index = end < 0 ? length : end + 3
      continue
    }
    // CDATA: its body is text, never markup.
    if (xml.startsWith('<![CDATA[', open)) {
      const end = xml.indexOf(']]>', open + 9)
      if (end < 0) {
        pushText(xml.slice(open + 9))
        index = length
        continue
      }
      pushText(xml.slice(open + 9, end))
      index = end + 3
      continue
    }
    // Declaration, DOCTYPE or any other <! … >.
    if (xml.startsWith('<!', open)) {
      const end = xml.indexOf('>', open + 2)
      index = end < 0 ? length : end + 1
      continue
    }
    // Processing instruction.
    if (xml.startsWith('<?', open)) {
      const end = xml.indexOf('?>', open + 2)
      index = end < 0 ? length : end + 2
      continue
    }
    // End tag.
    if (xml.startsWith('</', open)) {
      const end = xml.indexOf('>', open + 2)
      const closing = localName(xml.slice(open + 2, end < 0 ? length : end).trim())
      index = end < 0 ? length : end + 1
      // Close up to and including the matching element; an unmatched tag is ignored.
      for (let depth = stack.length - 1; depth >= 0; depth--) {
        const candidate = stack[depth]
        if (candidate === undefined) continue
        if (candidate.name !== closing) continue
        stack.length = depth
        break
      }
      continue
    }

    // Start tag: find its end while respecting quoted attribute values.
    let cursor = open + 1
    let quote = ''
    while (cursor < length) {
      const character = xml[cursor]
      if (quote !== '') {
        if (character === quote) quote = ''
      } else if (character === '"' || character === "'") {
        quote = character
      } else if (character === '>') {
        break
      }
      cursor++
    }
    if (cursor >= length) break

    const selfClosing = xml[cursor - 1] === '/'
    const body = xml.slice(open + 1, selfClosing ? cursor - 1 : cursor)
    index = cursor + 1

    const element = parseStartTag(body)
    if (element === null) continue

    const parent = stack[stack.length - 1]
    if (parent === undefined) roots.push(element)
    else parent.children.push(element)
    if (!selfClosing) stack.push(element)
  }

  return roots
}

/** Splits `<name attr="v" attr2='v2'>` into an element. Returns null when it is not one. */
function parseStartTag(body: string): XmlElement | null {
  const trimmed = body.trim()
  if (trimmed.length === 0) return null

  let cursor = 0
  while (cursor < trimmed.length && !/\s/.test(trimmed[cursor] ?? '')) cursor++
  const rawName = trimmed.slice(0, cursor)
  if (rawName.length === 0) return null

  const attributes: Record<string, string> = {}
  while (cursor < trimmed.length) {
    while (cursor < trimmed.length && /\s/.test(trimmed[cursor] ?? '')) cursor++
    if (cursor >= trimmed.length) break
    const equals = trimmed.indexOf('=', cursor)
    if (equals < 0) break
    const name = trimmed.slice(cursor, equals).trim()
    cursor = equals + 1
    while (cursor < trimmed.length && /\s/.test(trimmed[cursor] ?? '')) cursor++
    const opener = trimmed[cursor]
    if (opener !== '"' && opener !== "'") break
    const closer = trimmed.indexOf(opener, cursor + 1)
    if (closer < 0) break
    if (name.length > 0) attributes[localName(name)] = trimmed.slice(cursor + 1, closer)
    cursor = closer + 1
  }

  return { name: localName(rawName), attributes, children: [], text: '' }
}

/** First direct child with the given name. */
function childNamed(element: XmlElement, name: string): XmlElement | undefined {
  for (const child of element.children) {
    if (child.name === name) return child
  }
  return undefined
}

/** Direct text of a named child, trimmed, when the child exists and has text. */
function childText(element: XmlElement, name: string): string | undefined {
  const child = childNamed(element, name)
  if (child === undefined) return undefined
  const value = child.text.trim()
  return value.length === 0 ? undefined : value
}

/** The object's own `<AttributeList>` (the first one: nested objects have their own). */
function ownAttributeList(element: XmlElement): XmlElement | undefined {
  return childNamed(element, 'AttributeList')
}

/** `AttributeList/<name>` as trimmed text. */
function attributeListValue(element: XmlElement, name: string): string | undefined {
  const list = ownAttributeList(element)
  return list === undefined ? undefined : childText(list, name)
}

/** Every descendant in document order (iterative: a big export can nest deeply). */
function* descendants(element: XmlElement): Generator<XmlElement> {
  const stack: XmlElement[] = [...element.children].reverse()
  while (stack.length > 0) {
    const next = stack.pop()
    if (next === undefined) continue
    yield next
    for (let i = next.children.length - 1; i >= 0; i--) {
      const child = next.children[i]
      if (child !== undefined) stack.push(child)
    }
  }
}

/**
 * Every element below the given instances, in one pass.
 *
 * Doing this per element instead would be quadratic, and a rich screen carries 200+
 * instances over 1.2 MB of XML.
 */
function descendantsOfAll(instances: readonly XmlElement[]): Set<XmlElement> {
  const inside = new Set<XmlElement>()
  for (const instance of instances) {
    for (const node of descendants(instance)) inside.add(node)
  }
  return inside
}

// ------------------------------------------------------------------ the reader

/**
 * Reads one exported screen document.
 *
 * @param xml - the document text.
 * @param options - see {@link ScreenDetailOptions}.
 * @returns the structural reading; see {@link ScreenDetail}.
 */
export function readScreenDetail(xml: string, options: ScreenDetailOptions = {}): ScreenDetail {
  const includeBindings = options.includeFaceplateBindings ?? true
  const maxItems = options.maxItems !== undefined && options.maxItems > 0 ? options.maxItems : DEFAULT_MAX_REFERENCED_TAGS

  const roots = parseXmlElements(xml)
  const document = roots[0]
  const warnings: string[] = []

  let exported: XmlElement | undefined
  if (document !== undefined) {
    for (const child of document.children) {
      if (DOCUMENT_HEADERS.has(child.name)) continue
      exported = child
      break
    }
    if (exported === undefined && document.name !== 'Document') exported = document
  }
  if (exported === undefined) {
    return {
      rootObject: '',
      kind: 'unknown',
      name: '',
      controls: {},
      controlTotal: 0,
      faceplates: [],
      faceplateCount: 0,
      referencedTags: [],
      referencedTagTotal: 0,
      referencedTagsTruncated: false,
      warnings: ['the document contains no exported object (no element after <Engineering>/<DocumentInfo>)'],
    }
  }

  const rootObject = exported.name
  const kind = FAMILY_OF_ROOT.get(rootObject) ?? 'unknown'
  if (kind === 'unknown') {
    warnings.push(`unexpected root object "${rootObject}": expected one of ${[...FAMILY_OF_ROOT.keys()].join(', ')}`)
  }

  const name = attributeListValue(exported, 'Name') ?? ''
  if (name.length === 0) warnings.push('the exported object has no <Name> in its own <AttributeList>')

  const numberText = attributeListValue(exported, 'Number')
  let screenNumber: number | undefined
  if (numberText !== undefined) {
    const parsed = Number.parseInt(numberText, 10)
    if (Number.isFinite(parsed)) screenNumber = parsed
    else warnings.push(`the screen <Number> element is not an integer: "${numberText}"`)
  }

  // Faceplate instances first: their subtrees must not be counted as top-level controls.
  const faceplateElements: XmlElement[] = []
  for (const node of descendants(exported)) {
    if (node.name === FACEPLATE_ELEMENT) faceplateElements.push(node)
  }
  const faceplateSet = new Set(faceplateElements)
  const insideFaceplate = descendantsOfAll(faceplateElements)

  const counts = new Map<string, number>()
  const unclassified = new Map<string, number>()
  for (const node of descendants(exported)) {
    if (!node.name.startsWith('Hmi.Screen.')) {
      // Only a composition item is a candidate: other elements are dynamic/reference objects.
      if (node.attributes['CompositionName'] !== undefined) {
        unclassified.set(node.name, (unclassified.get(node.name) ?? 0) + 1)
      }
      continue
    }
    if (isStructuralScreenElement(node.name)) continue
    if (faceplateSet.has(node)) {
      counts.set(node.name, (counts.get(node.name) ?? 0) + 1)
      continue
    }
    if (insideFaceplate.has(node)) continue // the instance's own interface objects
    // A screen item carries TIA's composition marker or an id; structure has neither.
    if (node.attributes['CompositionName'] === undefined && node.attributes['ID'] === undefined) continue
    counts.set(node.name, (counts.get(node.name) ?? 0) + 1)
  }

  for (const [name2, count] of unclassified) {
    warnings.push(`${count} element(s) of "${name2}" carry a CompositionName but are not Hmi.Screen.* and were not counted as controls`)
  }

  const controls: Record<string, number> = {}
  let controlTotal = 0
  for (const [key, count] of [...counts].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]))) {
    controls[key] = count
    controlTotal += count
  }

  const faceplates: FaceplateInstance[] = []
  for (const instance of faceplateElements) {
    const objectName = attributeListValue(instance, 'ObjectName') ?? ''
    const typeName = attributeListValue(instance, 'FaceplateTypeName') ?? ''
    if (typeName.length === 0) warnings.push(`a faceplate instance at ID "${instance.attributes['ID'] ?? '?'}" has no <FaceplateTypeName>`)
    const bindings: FaceplateBinding[] = []
    if (includeBindings) {
      for (const node of descendants(instance)) {
        if (node.name !== INTERFACE_PROPERTY_ELEMENT) continue
        const property = attributeListValue(node, 'Name') ?? ''
        let tag = ''
        for (const candidate of descendants(node)) {
          if (candidate.name !== 'Tag') continue
          if (candidate.attributes['TargetID'] !== '@OpenLink') continue
          tag = childText(candidate, 'Name') ?? ''
          if (tag.length > 0) break
        }
        if (property.length === 0 && tag.length === 0) continue
        bindings.push({ property, tag })
      }
    }
    faceplates.push({ objectName, typeName, bindings })
  }

  // Every open-link tag in the document, deduplicated in first-seen order.
  const seen = new Set<string>()
  let referencedTagTotal = 0
  for (const node of descendants(exported)) {
    if (node.name !== 'Tag') continue
    if (node.attributes['TargetID'] !== '@OpenLink') continue
    const tag = childText(node, 'Name')
    if (tag === undefined) continue
    if (seen.has(tag)) continue
    seen.add(tag)
    referencedTagTotal++
  }
  const all = [...seen]
  const referencedTags = all.slice(0, maxItems)
  if (all.length > referencedTags.length) {
    warnings.push(`referencedTags was cut at maxItems=${maxItems}; the document references ${all.length} distinct tags`)
  }

  return {
    rootObject,
    kind,
    name,
    ...(screenNumber === undefined ? {} : { screenNumber }),
    controls,
    controlTotal,
    faceplates,
    faceplateCount: faceplateElements.length,
    referencedTags,
    referencedTagTotal,
    referencedTagsTruncated: all.length > referencedTags.length,
    warnings,
  }
}

/**
 * Reads one exported screen document from disk.
 *
 * @param file - the XML path the controller wrote (already read back and verified there).
 * @param options - see {@link ScreenDetailOptions}.
 */
export function readScreenDetailFile(file: string, options: ScreenDetailOptions = {}): ScreenDetail {
  // The controller is a separate process writing a file this process then reads; a full
  // read is fine (worst case 1.2 MB) and avoids holding a handle on a Windows file.
  return readScreenDetail(readFileSync(file, 'utf8'), options)
}

// ------------------------------------------------------------------ tool-level merge

/** One entry of the controller's `screens` array, as far as this module needs it. */
export interface ScreenDetailExport {
  name?: unknown
  kind?: unknown
  file?: unknown
  verified?: unknown
}

/** What {@link mergeScreenDetails} adds to the controller payload. */
export interface ScreenDetailMerge {
  /** One reading per exported screen, in the order the controller reported them. */
  details: ScreenDetail[]
  /** Flattened counts the generic renderer can print (it renders scalars, not objects). */
  controlTotal: number
  faceplateTotal: number
  /** Screens whose file could not be read or parsed; they stay in `screens` with `detailError`. */
  unreadable: string[]
}

/**
 * Reads the XML the controller exported and merges the structural reading into its payload.
 *
 * The controller owns everything that needs Openness (finding the screens, delete-then-export,
 * the read-back verification); this owns everything that needs only text. Keeping the merge
 * here rather than in the tool body makes it testable without a live controller, which is the
 * whole reason the reader is TypeScript.
 *
 * A file that cannot be read does not throw away the rest: it gets `detailError` and the
 * screen stays in the list, because "we exported it but could not parse it" is a fact the
 * caller must see.
 *
 * @param data - the controller payload of `HmiScreenDetail`.
 * @param options - see {@link ScreenDetailOptions}.
 * @param read - the reader, injectable so a test can substitute one.
 * @returns the merge result; the caller writes `details`/`detailError` back into `data`.
 */
export function mergeScreenDetails(
  data: Record<string, unknown>,
  options: ScreenDetailOptions = {},
  read: (file: string) => ScreenDetail = (file) => readScreenDetailFile(file, options),
): ScreenDetailMerge {
  const screens = Array.isArray(data['screens']) ? data['screens'] : []
  const details: ScreenDetail[] = []
  const unreadable: string[] = []
  let controlTotal = 0
  let faceplateTotal = 0

  for (const entry of screens) {
    if (typeof entry !== 'object' || entry === null) continue
    const screen = entry as Record<string, unknown>
    const file = typeof screen['file'] === 'string' ? screen['file'] : ''
    const name = typeof screen['name'] === 'string' ? screen['name'] : ''
    if (file.length === 0 || screen['verified'] === false) continue
    try {
      const detail = read(file)
      details.push(detail)
      screen['detail'] = detail
      controlTotal += detail.controlTotal
      faceplateTotal += detail.faceplateCount
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      screen['detailError'] = message
      unreadable.push(name.length === 0 ? file : name)
    }
  }

  return { details, controlTotal, faceplateTotal, unreadable }
}
