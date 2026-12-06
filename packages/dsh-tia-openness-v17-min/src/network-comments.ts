/**
 * The `[dsh …]` annotations this suite writes into a network's `Comment`, read
 * and cleared on **exported Simatic ML files on disk**.
 *
 * Why this exists (decisions D37): the agent changes a block by editing the XML
 * and importing it, and that leaves no trace a reviewer can see inside TIA. A
 * one-line note on the touched network — when, and *why* — turns a diff nobody
 * reads into something the operator sees in the editor. D37 rules out generating
 * those notes automatically: a tool can only restate the edit, while the reason
 * for an edit lives in the agent that reasoned about the program. So this module
 * deliberately offers **no add path**. It lists what is already there and removes
 * what this suite wrote, leaving every note the user wrote untouched.
 *
 * Where a network's comment lives (measured on real V17 exports): a
 * `<SW.Blocks.CompileUnit>` owns an `<ObjectList>` with **two** `MultilingualText`
 * children — `CompositionName="Title"` (the title the operator sees above the
 * network) and `CompositionName="Comment"` (the explanatory text). Only the
 * second one is ours; writing into `Title` would overwrite user-facing headings.
 * A block also carries a `MultilingualText CompositionName="Comment"` of its own,
 * directly under the block's `<ObjectList>` rather than inside any `CompileUnit`;
 * that one is the **block** comment and is out of scope here.
 *
 * Each `MultilingualText` holds one `MultilingualTextItem` per language, and TIA
 * pre-allocates a dozen of them (`fr-FR`, `de-DE`, `en-GB`, `pl-PL`, `en-US`,
 * `en-NZ`, `zh-CN`, `es-MX`, `kok-IN`, …) with an empty `<Text />`. **Which** of
 * those TIA actually displays is not measured yet (VERIFICATION-PLAN item 8), so
 * nothing here names a culture: the code works on whatever items the file has.
 *
 * Purely static: it reads and rewrites text, needs no TIA Portal and no
 * controller.
 */

/**
 * The prefix that marks a line as written by this suite.
 *
 * The trailing space is part of it: a user line that happens to start with
 * `[dshx]` is theirs. Matching is done on the trimmed start of a line, so an
 * indented annotation is still ours.
 */
export const DSH_COMMENT_PREFIX = '[dsh '

/** One non-empty comment line, as it sits in the file. */
export interface NetworkComment {
  /** The file the comment was read from, as the caller named it. */
  file: string
  /** The `CompileUnit` `ID` attribute, hex in TIA's own exports (`B`, `1A`). */
  compileUnit: string
  /** 1-based network ordinal inside the file, the same numbering the LAD pre-check uses. */
  network: number
  /** The `Culture` of the item the line sits in, e.g. `zh-CN`. */
  culture: string
  /** The line itself, entities decoded, without its trailing newline. */
  text: string
  /** True when this line carries {@link DSH_COMMENT_PREFIX}. */
  dsh: boolean
}

/** What one file holds. */
export interface NetworkCommentScan {
  /** `CompileUnit` elements seen in the file. */
  compileUnits: number
  /** `CompileUnit`s that carry no `CompositionName="Comment"` element at all. */
  withoutComment: number
  /** Every non-empty comment line, in document order. */
  comments: NetworkComment[]
}

/** One `<Text>` rewrite, expressed against the original text. */
export interface TextEdit {
  /** Index of the first character of the element's inner content. */
  start: number
  /** Index just past the inner content. */
  end: number
  /** The replacement, already encoded for XML. */
  replacement: string
  /** Replace the whole element instead of only its inner content. */
  whole: boolean
  /** The whole element's bounds, used when `whole` is set. */
  elementStart: number
  elementEnd: number
}

/** The result of clearing annotations out of one file. */
export interface CommentRemoval {
  /** Annotations removed (one per line). */
  removed: string[]
  /** Comment lines kept — every line the user wrote. */
  kept: number
  /** The rewritten document; identical to the input when nothing was removed. */
  text: string
  /** True when `text` differs from the input. */
  changed: boolean
}

// ---------------------------------------------------------------- XML scanning

interface ScannedTag {
  start: number
  end: number
  name: string
  attrs: Record<string, string>
  closing: boolean
  selfClosing: boolean
}

/** One element's position; offsets are absolute in the text handed to the finder. */
interface ElementRegion {
  start: number
  end: number
  innerStart: number
  innerEnd: number
  attrs: Record<string, string>
  selfClosing: boolean
}

/**
 * Elements, closing tags, self-closing tags, comments and processing
 * instructions. The attribute part deliberately accepts quoted `>` so an
 * attribute value may contain one.
 */
const TAG_PATTERN =
  /<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g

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

/** Every tag in `[from, to)`, with absolute offsets. */
function scanTags(text: string, from: number, to: number): ScannedTag[] {
  const tags: ScannedTag[] = []
  const slice = text.slice(from, to)
  TAG_PATTERN.lastIndex = 0
  let match = TAG_PATTERN.exec(slice)
  while (match !== null) {
    const name = match[2]
    // Comments, CDATA and processing instructions carry no element name.
    if (name !== undefined && !match[0].startsWith('<!')) {
      tags.push({
        start: from + match.index,
        end: from + match.index + match[0].length,
        name,
        attrs: attributesOf(match[3] ?? ''),
        closing: match[1] === '/',
        selfClosing: match[4] === '/',
      })
    }
    match = TAG_PATTERN.exec(slice)
  }
  return tags
}

/** Finds every outermost `<tagName>` in `[from, to)`. */
function findElementRegions(text: string, tagName: string, from = 0, to = text.length): ElementRegion[] {
  const regions: ElementRegion[] = []
  let depth = 0
  let open: ScannedTag | null = null
  for (const tag of scanTags(text, from, to)) {
    if (tag.name !== tagName) continue
    if (tag.closing) {
      if (depth === 0) continue
      depth -= 1
      if (depth === 0 && open !== null) {
        regions.push({
          start: open.start,
          end: tag.end,
          innerStart: open.end,
          innerEnd: tag.start,
          attrs: open.attrs,
          selfClosing: false,
        })
        open = null
      }
      continue
    }
    if (tag.selfClosing) {
      if (depth === 0) {
        regions.push({ start: tag.start, end: tag.end, innerStart: tag.end, innerEnd: tag.end, attrs: tag.attrs, selfClosing: true })
      }
      continue
    }
    if (depth === 0) open = tag
    depth += 1
  }
  return regions
}

// -------------------------------------------------------------- text encoding

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }

/** Decodes the entities TIA writes into comment text. */
export function decodeXmlText(value: string): string {
  return value.replace(/&(#x[0-9A-Fa-f]+|#[0-9]+|[A-Za-z][A-Za-z0-9]*);/g, (whole, body: string) => {
    if (body.startsWith('#x') || body.startsWith('#X')) {
      const code = Number.parseInt(body.slice(2), 16)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    if (body.startsWith('#')) {
      const code = Number.parseInt(body.slice(1), 10)
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : whole
    }
    return NAMED_ENTITIES[body] ?? whole
  })
}

/** Encodes the three characters XML forbids raw inside an element. */
export function encodeXmlText(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

/** Splits a comment into lines, keeping the separator so a rewrite can restore it. */
function splitLines(value: string): { lines: string[]; separator: string } {
  const separator = value.includes('\r\n') ? '\r\n' : '\n'
  return { lines: value.split(/\r\n|\n|\r/), separator }
}

/** True when a comment line was written by this suite. */
export function isDshComment(line: string): boolean {
  return line.trimStart().startsWith(DSH_COMMENT_PREFIX)
}

/**
 * The part of an annotation a reviewer wants in a list: the text after the
 * prefix's closing bracket, or the line itself when it is a user comment.
 */
export function commentSummary(line: string): string {
  const trimmed = line.trim()
  if (!isDshComment(trimmed)) return trimmed
  const close = trimmed.indexOf(']')
  const body = close >= 0 ? trimmed.slice(close + 1).trim() : trimmed.slice(DSH_COMMENT_PREFIX.length).trim()
  return body.length > 0 ? body : trimmed
}

// ------------------------------------------------------------------- reading

/** Reads every non-empty comment line of one file. */
export function readNetworkComments(file: string, text: string): NetworkCommentScan {
  const units = findElementRegions(text, 'SW.Blocks.CompileUnit')
  const comments: NetworkComment[] = []
  let withoutComment = 0

  units.forEach((unit, index) => {
    const network = index + 1
    const compileUnit = unit.attrs['ID'] ?? ''
    if (unit.selfClosing) {
      withoutComment += 1
      return
    }
    const commentElements = findElementRegions(text, 'MultilingualText', unit.innerStart, unit.innerEnd).filter(
      (region) => (region.attrs['CompositionName'] ?? '').toLowerCase() === 'comment',
    )
    if (commentElements.length === 0) withoutComment += 1

    for (const comment of commentElements) {
      if (comment.selfClosing) continue
      for (const item of findElementRegions(text, 'MultilingualTextItem', comment.innerStart, comment.innerEnd)) {
        if (item.selfClosing) continue
        const cultureRegion = findElementRegions(text, 'Culture', item.innerStart, item.innerEnd)[0]
        const culture = cultureRegion === undefined ? '' : decodeXmlText(text.slice(cultureRegion.innerStart, cultureRegion.innerEnd)).trim()
        const textRegion = findElementRegions(text, 'Text', item.innerStart, item.innerEnd)[0]
        if (textRegion === undefined) continue
        const value = decodeXmlText(text.slice(textRegion.innerStart, textRegion.innerEnd))
        for (const line of splitLines(value).lines) {
          if (line.trim().length === 0) continue
          comments.push({ file, compileUnit, network, culture, text: line, dsh: isDshComment(line) })
        }
      }
    }
  })

  return { compileUnits: units.length, withoutComment, comments }
}

// ------------------------------------------------------------------- clearing

/**
 * Removes every `[dsh …]` line from one document and leaves the rest byte for
 * byte.
 *
 * A `<Text>` that held only annotations becomes `<Text />` — the empty form TIA
 * writes itself — so the element stays in place and the document's shape does
 * not change. Lines the user wrote are never touched, whatever they contain.
 *
 * @param text - the exported Simatic ML document.
 * @param network - 1-based network ordinal to restrict the work to; omitted for
 *   every network in the file. It scopes the removal exactly as it scopes the
 *   report, so `network_comments action=remove network=N` cannot clear a
 *   neighbour the caller did not name.
 * @returns the rewritten document plus what was removed and what was kept.
 */
export function removeDshComments(text: string, network?: number): CommentRemoval {
  const edits: TextEdit[] = []
  const removed: string[] = []
  let kept = 0

  findElementRegions(text, 'SW.Blocks.CompileUnit').forEach((unit, index) => {
    if (unit.selfClosing) return
    if (network !== undefined && index + 1 !== network) return
    const commentElements = findElementRegions(text, 'MultilingualText', unit.innerStart, unit.innerEnd).filter(
      (region) => (region.attrs['CompositionName'] ?? '').toLowerCase() === 'comment',
    )
    for (const comment of commentElements) {
      if (comment.selfClosing) continue
      for (const item of findElementRegions(text, 'MultilingualTextItem', comment.innerStart, comment.innerEnd)) {
        if (item.selfClosing) continue
        const region = findElementRegions(text, 'Text', item.innerStart, item.innerEnd)[0]
        if (region === undefined || region.selfClosing) continue

        const raw = text.slice(region.innerStart, region.innerEnd)
        const { lines, separator } = splitLines(decodeXmlText(raw))
        const survivors: string[] = []
        let touched = false
        for (const line of lines) {
          if (isDshComment(line)) {
            removed.push(line.trim())
            touched = true
          } else {
            // A blank line that only separated annotations is not worth keeping,
            // but one between user paragraphs is: decide on the survivors below.
            survivors.push(line)
            if (line.trim().length > 0) kept += 1
          }
        }
        if (!touched) continue

        // Drop blank lines that only ever separated the annotations we removed.
        const meaningful = survivors.some((line) => line.trim().length > 0)
        const body = meaningful ? survivors.join(separator) : ''
        if (body.length === 0) {
          edits.push({ start: region.innerStart, end: region.innerEnd, replacement: '', whole: true, elementStart: region.start, elementEnd: region.end })
        } else {
          edits.push({
            start: region.innerStart,
            end: region.innerEnd,
            replacement: encodeXmlText(body),
            whole: false,
            elementStart: region.start,
            elementEnd: region.end,
          })
        }
      }
    }
  })

  if (edits.length === 0) return { removed: [], kept, text, changed: false }

  // Apply from the end so earlier offsets stay valid.
  const ordered = [...edits].sort((a, b) => b.start - a.start)
  let result = text
  for (const edit of ordered) {
    if (edit.whole) {
      result = result.slice(0, edit.elementStart) + '<Text />' + result.slice(edit.elementEnd)
    } else {
      result = result.slice(0, edit.start) + edit.replacement + result.slice(edit.end)
    }
  }
  return { removed, kept, text: result, changed: result !== text }
}
