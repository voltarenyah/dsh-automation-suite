/**
 * L2-a property editing: change a control's own attribute inside an exported screen XML.
 *
 * This is the operator the L2 round trip was the precondition for. It is deliberately *not* a
 * general XML editor — it enforces the four rules the measurements established, and refuses
 * anything it cannot prove:
 *
 * 1. **Only the object's own `<AttributeList>`.** A Button's `BackColor` appears three times in a
 *    screen (itself, then `RangeAppearanceAnimation/Range`); matching the enclosing block would
 *    rewrite somebody else's property (research report §3.10-D).
 * 2. **Derived properties are recomputed, never trusted.** `Line.Height` is `abs(EndTop-StartTop)`
 *    and `IOField.FieldLength` is the `?` count of `FormatPattern`. TIA *rejects the whole screen*
 *    when they disagree (§3.10-B), so editing a main property rewrites the derived one and says so;
 *    editing a derived one directly is refused unless it already agrees.
 * 3. **Values TIA recomputes itself are refused.** `TabIndex` is renumbered by the import
 *    (`RENUMBERED_PROPERTIES`), so writing it would be a promise the next import breaks.
 * 4. **Ambiguous selectors are refused.** Two controls may share a name in one screen
 *    (`Bouton_11` does in the reference project), so a selector matching more than one object must
 *    be disambiguated with `~2`/`~3`, exactly like the read-back comparator keys them.
 *
 * The module is pure text in, text out: no filesystem, no TIA. That keeps it testable on a bare
 * checkout and lets `hmi_edit_property` run in a session with no controller.
 */

import { RENUMBERED_PROPERTIES } from './read-back.js'
import { decodeXmlText, lineStartsOf, positionAt, scanXmlTags, type XmlTag } from './xml-validate.js'

/** One requested change. */
export interface HmiEditRequest {
  /** `Hmi.Screen.Button#Bouton_1`, or `Bouton_1`, or a `/`-prefixed suffix of the full key. */
  object: string
  /** The attribute element name inside the object's own `AttributeList`, e.g. `BackColor`. */
  property: string
  /** The new value, written verbatim (XML-escaped). An empty string writes an empty element. */
  value: string
}

/** Why a requested change was not applied. */
export interface HmiEditRefusal {
  object: string
  property: string
  reason: string
  /** What to write instead, when the value contradicts a derived property. */
  suggested?: string
}

/** One applied change. */
export interface HmiEditApplied {
  /** The object key, the same one the read-back comparator uses. */
  object: string
  element: string
  property: string
  /** The value before the edit; `null` when the attribute element was absent. */
  previous: string | null
  value: string
  line: number
  /** True when a derived property was rewritten because a main property changed. */
  derived: boolean
  /** The main property that forced this rewrite, when `derived` is true. */
  because?: string
}

/** The whole outcome of an edit run. */
export interface HmiEditReport {
  applied: HmiEditApplied[]
  refused: HmiEditRefusal[]
  /** The edited document. */
  text: string
  /** True when at least one change was applied. */
  changed: boolean
  /** One-line answer for the tool result. */
  summary: string
}

/** One child element of an `AttributeList`. */
interface ChildElement {
  name: string
  /** Offset of the opening tag. */
  start: number
  /** Offset just past the closing tag (or the `/>`). */
  end: number
  /** The decoded text between the tags; `''` for a self-closing child. */
  value: string
}

/** One object of the document, with the key the comparator uses. */
interface LocatedObject {
  key: string
  element: string
  /** Offset of the object's opening tag. */
  start: number
  /** The object's own `<AttributeList>` body, or null when it has none. */
  block: { bodyStart: number; bodyEnd: number } | null
  /** The children of that block, in document order. */
  children: ChildElement[]
}

function integerOf(values: Record<string, string>, name: string): number | null {
  const raw = values[name]
  if (raw === undefined || raw === '') return null
  const parsed = Number(raw)
  return Number.isInteger(parsed) ? parsed : null
}

/** The derived-property rules measured so far. Not exhaustive on purpose. */
const DERIVED_RULES: readonly {
  element: string
  derived: string
  mains: readonly string[]
  compute: (values: Record<string, string>) => string | null
}[] = [
  {
    element: 'Hmi.Screen.Line',
    derived: 'Height',
    mains: ['StartTop', 'EndTop'],
    compute: (values) => {
      const start = integerOf(values, 'StartTop')
      const end = integerOf(values, 'EndTop')
      return start === null || end === null ? null : String(Math.abs(end - start))
    },
  },
  {
    element: 'Hmi.Screen.Line',
    derived: 'Width',
    mains: ['StartLeft', 'EndLeft'],
    compute: (values) => {
      const start = integerOf(values, 'StartLeft')
      const end = integerOf(values, 'EndLeft')
      return start === null || end === null ? null : String(Math.abs(end - start))
    },
  },
  {
    element: 'Hmi.Screen.IOField',
    derived: 'FieldLength',
    mains: ['FormatPattern'],
    compute: (values) => {
      const pattern = values['FormatPattern']
      // Only a pattern that spells its digits with `?` ties FieldLength to the pattern. A numeric
      // pattern such as `999.9` carries none, and the reference project has 44 IOFields where a
      // 0 `?` count does NOT mean FieldLength 0 — anything the corpus does not settle is left to TIA.
      if (pattern === undefined || !pattern.includes('?')) return null
      return String([...pattern].filter((character) => character === '?').length)
    },
  },
]

/** The rules, exported so a test can assert the table is a measurement and names its sources. */
export const HMI_DERIVED_RULES: readonly { element: string; derived: string; mains: readonly string[] }[] =
  DERIVED_RULES.map((rule) => ({ element: rule.element, derived: rule.derived, mains: rule.mains }))

/** Escapes the five XML predefined entities, so a value cannot break the document. */
export function escapeXmlText(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Direct children of an `AttributeList` body, in document order. */
function childElements(text: string, bodyStart: number, bodyEnd: number): ChildElement[] {
  const body = text.slice(bodyStart, bodyEnd)
  const pattern = /<([A-Za-z][A-Za-z0-9_.-]*)(?:\s[^>]*)?(\/?)>/g
  const children: ChildElement[] = []
  let match = pattern.exec(body)
  while (match !== null) {
    const name = match[1]!
    const selfClosing = match[2] === '/'
    const start = bodyStart + match.index
    if (selfClosing) {
      children.push({ name, start, end: start + match[0].length, value: '' })
      match = pattern.exec(body)
      continue
    }
    const close = body.indexOf(`</${name}>`, match.index + match[0].length)
    if (close === -1) break
    const valueStart = bodyStart + match.index + match[0].length
    const valueEnd = bodyStart + close
    children.push({
      name,
      start,
      end: bodyStart + close + `</${name}>`.length,
      value: decodeXmlText(text.slice(valueStart, valueEnd)),
    })
    pattern.lastIndex = close + `</${name}>`.length
    match = pattern.exec(body)
  }
  return children
}

/**
 * Every object of the document, keyed exactly as `read-back.ts` keys them
 * (`Element#DeclaredName`, parent chain, `~2`/`~3` for same-named siblings).
 *
 * Two passes, because an object's declared name lives *inside* its own `<AttributeList>` — which is
 * only reached after the element that opened it. Pass 1 reads every own block and remembers its
 * declared name by offset; pass 2 walks the tree and builds the chain. Getting this wrong is not
 * cosmetic: the key is what a caller writes into a selector, so it has to be the same string a
 * comparator message prints.
 *
 * `Document` and `ObjectList` are structure, not objects, so they never appear as key segments.
 */
export function locateObjects(text: string): LocatedObject[] {
  const lineStarts = lineStartsOf(text)
  const tags = scanXmlTags(text, lineStarts)

  // ---- pass 1: every object's own block and declared name, keyed by the offset of its element
  const own = new Map<number, { bodyStart: number; bodyEnd: number; children: ChildElement[]; declared: string }>()
  const stack: Array<{ tag: XmlTag; ownSeen: boolean }> = []
  for (const tag of tags) {
    if (tag.closing) {
      stack.pop()
      continue
    }
    if (tag.name === 'AttributeList') {
      const parent = stack[stack.length - 1]
      if (parent !== undefined && !parent.ownSeen) {
        parent.ownSeen = true
        const close = text.indexOf('</AttributeList>', tag.end)
        const bodyEnd = close === -1 ? tag.end : close
        const children = childElements(text, tag.end, bodyEnd)
        const declared = children.find((child) => child.name === 'ObjectName')?.value
          ?? children.find((child) => child.name === 'Name')?.value
          ?? ''
        own.set(parent.tag.start, { bodyStart: tag.end, bodyEnd, children, declared })
      }
      if (!tag.selfClosing) stack.push({ tag, ownSeen: true })
      continue
    }
    if (!tag.selfClosing) stack.push({ tag, ownSeen: false })
  }

  // ---- pass 2: the ancestor chain, with the declared names pass 1 recovered
  const found: LocatedObject[] = []
  const used = new Map<string, number>()
  const keyStack: string[] = []
  for (const tag of tags) {
    if (tag.closing) {
      keyStack.pop()
      continue
    }
    const parentKey = keyStack.length === 0 ? '' : keyStack[keyStack.length - 1]!
    const block = own.get(tag.start)
    const structural = tag.name === 'Document' || tag.name === 'ObjectList'
    let key = parentKey
    if (!structural) {
      const declared = block?.declared ?? ''
      const base = declared === '' ? tag.name : `${tag.name}#${declared}`
      const candidate = parentKey === '' ? base : `${parentKey}/${base}`
      const seen = used.get(candidate) ?? 0
      used.set(candidate, seen + 1)
      key = seen > 0 ? `${candidate}~${seen + 1}` : candidate
    }
    if (block !== undefined) {
      found.push({
        key,
        element: tag.name,
        start: tag.start,
        block: { bodyStart: block.bodyStart, bodyEnd: block.bodyEnd },
        children: block.children,
      })
    }
    if (tag.selfClosing) continue
    keyStack.push(key)
  }
  return found
}

/**
 * Resolves one selector to exactly one object, or explains why it could not.
 *
 * Four shapes are accepted, from strictest to loosest, because a caller may quote a comparator
 * message, type a path suffix, or name a control the way the TIA UI shows it:
 *
 * 1. the full key, exactly;
 * 2. a `/`-suffix of it (`Hmi.Screen.Button#Bouton_1`);
 * 3. the last segment, with or without its `~2`/`~3` disambiguator;
 * 4. a bare element type (`Hmi.Screen.Button`), which is how a caller says "every button" —
 *    always ambiguous unless the screen holds exactly one, and the refusal lists them.
 */
function resolveSelector(
  selector: string,
  candidates: readonly LocatedObject[],
): { object: LocatedObject } | { error: string } {
  const wanted = selector.trim()
  if (wanted === '') return { error: 'The object selector is empty.' }

  const one = (object: LocatedObject): { object: LocatedObject } => ({ object })

  const exact = candidates.filter((candidate) => candidate.key === wanted)
  if (exact.length === 1) return one(exact[0]!)

  const suffix = candidates.filter((candidate) => candidate.key.endsWith(`/${wanted}`))
  if (suffix.length === 1) return one(suffix[0]!)

  const bare = candidates.filter((candidate) => {
    const last = candidate.key.slice(candidate.key.lastIndexOf('/') + 1)
    // `Hmi.Screen.Button#Bouton_1` matches both `Hmi.Screen.Button#Bouton_1` and `Bouton_1`, because
    // those are the two things a caller can see: the comparator prints the first, the TIA UI shows
    // the second. A `~2` sibling only matches its numbered form.
    const hash = last.indexOf('#')
    const declared = hash === -1 ? last : last.slice(hash + 1)
    return last === wanted || declared === wanted
  })
  if (bare.length === 1) return one(bare[0]!)

  // An element type names a class of objects. Only a unique one is editable; otherwise the caller
  // is told which objects exist, because guessing would silently rewrite the wrong control.
  const byElement = candidates.filter((candidate) => candidate.element === wanted)
  const ambiguous = bare.length > 1 ? bare : byElement
  if (ambiguous.length > 1) {
    const shown = ambiguous.slice(0, 10).map((candidate) => candidate.key).join(', ')
    const more = ambiguous.length > 10 ? `, … ${ambiguous.length - 10} more` : ''
    return {
      error:
        `"${wanted}" matches ${ambiguous.length} objects: ${shown}${more}. ` +
        'Use the full key (a `~2`/`~3` suffix disambiguates same-named siblings).',
    }
  }
  if (byElement.length === 1) return one(byElement[0]!)

  const known = candidates.map((candidate) => candidate.key).slice(0, 12).join(', ')
  return { error: `No object matches "${wanted}". The file has, for example: ${known}.` }
}

/**
 * Applies the edits and returns the rewritten document plus a per-edit account.
 *
 * Replacements are collected by offset and replayed back-to-front, so an earlier one never
 * invalidates a later one and two attributes of the same object can be edited in one call.
 */
export function editHmiProperties(text: string, requests: readonly HmiEditRequest[]): HmiEditReport {
  const lineStarts = lineStartsOf(text)
  const candidates = locateObjects(text)
  const applied: HmiEditApplied[] = []
  const refused: HmiEditRefusal[] = []
  const replacements = new Map<number, { end: number; text: string }>()

  const valuesOf = (object: LocatedObject): Record<string, string> => {
    const values: Record<string, string> = {}
    for (const child of object.children) values[child.name] = child.value
    return values
  }

  for (const request of requests) {
    const resolved = resolveSelector(request.object, candidates)
    if ('error' in resolved) {
      refused.push({ object: request.object, property: request.property, reason: resolved.error })
      continue
    }
    const object = resolved.object
    if (object.block === null) {
      refused.push({
        object: request.object,
        property: request.property,
        reason: `"${object.key}" has no own <AttributeList>, so it carries no editable property.`,
      })
      continue
    }

    const derivedRule = DERIVED_RULES.find(
      (rule) => rule.element === object.element && rule.derived === request.property,
    )
    if (derivedRule !== undefined) {
      // Writing a derived property directly is only allowed when it already agrees with its mains;
      // TIA rejects the whole screen otherwise (§3.10-B).
      const expected = derivedRule.compute({ ...valuesOf(object), [request.property]: request.value })
      const actualExpected = derivedRule.compute(valuesOf(object))
      if (actualExpected !== null && actualExpected !== request.value) {
        refused.push({
          object: request.object,
          property: request.property,
          reason:
            `"${request.property}" is derived from ${derivedRule.mains.join('/')}. Writing ${request.value} would ` +
            `make it disagree, and TIA rejects the whole screen: 'The dependent property "${request.property}" … ` +
            `has an invalid value. The recommended value is "${actualExpected}".' Change ` +
            `${derivedRule.mains[0]} instead.`,
          suggested: actualExpected,
        })
        continue
      }
      void expected
    }

    if (RENUMBERED_PROPERTIES.has(request.property)) {
      refused.push({
        object: request.object,
        property: request.property,
        reason:
          `"${request.property}" is renumbered by TIA on import (measured: 29 of 61 controls moved by -1 in the ` +
          'first L2 round trip, with the relative order preserved). A value written here would not survive, so it ' +
          'is refused rather than silently dropped.',
      })
      continue
    }

    // The requested value, plus every derived property that value invalidates.
    const planned: Array<{ name: string; value: string; because?: string }> = [
      { name: request.property, value: request.value },
    ]
    for (const rule of DERIVED_RULES) {
      if (rule.element !== object.element || !rule.mains.includes(request.property)) continue
      const expected = rule.compute({ ...valuesOf(object), [request.property]: request.value })
      if (expected === null) continue
      if (valuesOf(object)[rule.derived] === expected) continue
      planned.push({ name: rule.derived, value: expected, because: request.property })
    }

    for (const edit of planned) {
      const target = object.children.find((child) => child.name === edit.name)
      const encoded = escapeXmlText(edit.value)
      const position = positionAt(lineStarts, target?.start ?? object.block.bodyStart)
      if (target !== undefined) {
        if (target.value === edit.value) continue
        replacements.set(target.start, { end: target.end, text: `<${edit.name}>${encoded}</${edit.name}>` })
      } else {
        // Insert in alphabetical order, which is how TIA serialises its own AttributeList.
        const after = object.children.find((child) => child.name.localeCompare(edit.name, 'en') > 0)
        const at = after === undefined ? object.block.bodyEnd : after.start
        replacements.set(at, { end: at, text: `<${edit.name}>${encoded}</${edit.name}>` })
      }
      applied.push({
        object: object.key,
        element: object.element,
        property: edit.name,
        previous: target?.value ?? null,
        value: edit.value,
        line: position.line,
        derived: edit.because !== undefined,
        ...(edit.because === undefined ? {} : { because: edit.because }),
      })
    }
  }

  const ordered = [...replacements.entries()].sort((left, right) => right[0] - left[0])
  let edited = text
  for (const [start, replacement] of ordered) {
    edited = edited.slice(0, start) + replacement.text + edited.slice(replacement.end)
  }

  const changed = applied.length > 0
  const forced = applied.filter((entry) => entry.derived).length
  const summary = changed
    ? `Applied ${applied.length} change(s) to ${new Set(applied.map((entry) => entry.object)).size} object(s)` +
      (forced > 0 ? `, ${forced} of them a derived property the edit forced` : '') +
      (refused.length > 0 ? `; ${refused.length} refused.` : '.')
    : refused.length > 0
      ? `Nothing applied: ${refused.length} change(s) refused.`
      : 'Nothing to do: no changes were requested.'

  return { applied, refused, text: edited, changed, summary }
}
