/**
 * Answers "can a web page read this block, and which of its members" from exported block XML.
 *
 * Why this exists. A tag on a user page is resolved by the CPU's web server, which refuses
 * anything the block does not expose. The exports already in `source/` carry that answer —
 * `DBAccessibleFromWebserver` on the block plus `ExternalAccessible` / `ExternalVisible` /
 * `ExternalWritable` on every member — but nothing in this suite read them, so the question
 * could only be answered by opening TIA, or by grepping XML by hand.
 *
 * The reference project is the reason this matters: 5 of its 1154 blocks are not web-accessible,
 * and they are exactly the ones a machine dashboard wants first — `DB_CavityStatus_A/B` (995/997)
 * and `DB_CavityIO_A/B` (996/998), plus `VocCommCTR` (951). Generating a page from them produces
 * HTML that compiles, downloads, and then shows nothing, with no error anywhere.
 *
 * Purely static: it reads the text of an Openness export. No TIA Portal, no controller.
 *
 * @module @automation-suite/tia-openness-v17/web/access-check
 */

/** One member of a block, flattened. */
export interface BlockMember {
  /** Dotted path inside the block, e.g. `Temperature.BPI_Left`. */
  readonly path: string
  /** Declared data type as written in the export (`Real`, `Array[0..31] of DInt`, `"UDT_X"`). */
  readonly datatype: string
  /** Depth, where 0 is a direct member of the block. */
  readonly depth: number
  /** `ExternalAccessible`, when the export states it. */
  readonly accessible?: boolean
  /** `ExternalVisible`, when the export states it. */
  readonly visible?: boolean
  /** `ExternalWritable`, when the export states it. */
  readonly writable?: boolean
}

/** What an export says about one block. */
export interface BlockAccess {
  /** Block name as the export writes it. */
  readonly name: string
  /** Block number, when the export states it (`DB995` → `995`). */
  readonly number?: number
  /** `DBAccessibleFromWebserver`. `undefined` means the export does not say. */
  readonly webAccessible?: boolean
  /** `DBAccessibleFromOPCUA`, for comparison when the web server is off. */
  readonly opcUaAccessible?: boolean
  /** Optimized vs standard access, which changes how a web page may address a member. */
  readonly memoryLayout?: string
  /** Every declared member, flattened depth-first. */
  readonly members: readonly BlockMember[]
  /** How many `External*` attributes the export actually carried. */
  readonly externalAttributeCount: number
}

/**
 * Reads one boolean field from an `<AttributeList>` body.
 *
 * The export writes bare elements (`<DBAccessibleFromWebserver>true<…>`), so this is a direct
 * match rather than an attribute lookup.
 */
function readFlag(text: string, field: string): boolean | undefined {
  const match = new RegExp(`<${field}>\\s*(true|false)\\s*</${field}>`, 'u').exec(text)
  const value = match?.[1]
  return value === undefined ? undefined : value === 'true'
}

/**
 * Reads the block's own name.
 *
 * The exports write the block name as a bare `<Name>` element inside the block's
 * `<AttributeList>`, *after* the nested `<Interface>` tree — so "the first `<Name>` after the
 * `SW.Blocks.*` opening tag" is the block's name, while members carry theirs as a `Name=`
 * attribute and never as an element. The window is bounded generously because the interface
 * of a large block (the reference project has one with 146 members) sits in between.
 */
function readName(text: string): string {
  const start = /<SW\.Blocks\.[A-Za-z]+\b/u.exec(text)
  if (start === null) return ''
  const tail = text.slice(start.index + start[0].length)
  const named = /<Name>([^<]*)<\/Name>/u.exec(tail)
  return named?.[1] === undefined ? '' : decodeXmlText(named[1])
}

/** Reads the block number, which the export writes as bare digits. */
function readNumber(text: string): number | undefined {
  const match = /<Number>\s*(\d+)\s*<\/Number>/u.exec(text)
  const digits = match?.[1]
  return digits === undefined ? undefined : Number.parseInt(digits, 10)
}

/** Decodes the five predefined XML entities the exports use. */
export function decodeXmlText(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, '&')
}

/**
 * Flattens the `<Member>` tree of one block, carrying each member's `External*` attributes.
 *
 * Deliberately a linear scan rather than a DOM parse: the exports are large (the reference
 * project is 1154 files) and the only structure this needs is "a member's attributes follow
 * its opening tag, and a member ends at `</Member>`".
 */
export function readMembers(text: string): BlockMember[] {
  const members: BlockMember[] = []
  /** Open members, outermost first: their paths prefix the current one. */
  const open: string[] = []
  const re = /<Member\b([^>]*?)(\/?)>|<\/Member>/gu

  for (const match of text.matchAll(re)) {
    const whole = match[0]
    if (whole === '</Member>') {
      open.pop()
      continue
    }

    const attributes = match[1] ?? ''
    const name = /\bName="([^"]*)"/u.exec(attributes)?.[1]
    if (name === undefined) continue
    const datatype = /\bDatatype="([^"]*)"/u.exec(attributes)?.[1] ?? ''

    const path = [...open, decodeXmlText(name)].join('.')
    // The member's own `<AttributeList>` follows its opening tag, but so does everything it
    // nests. Cut the window at the first nested member/section so a parent can never borrow a
    // child's flags — that would report an accessible parent for an inaccessible child.
    const tagEnd = (match.index ?? 0) + whole.length
    const after = text.slice(tagEnd, tagEnd + 600)
    const stop = after.search(/<Member\b|<Sections\b|<\/Member>/u)
    const flags = readExternalFlags(stop < 0 ? after : after.slice(0, stop))

    members.push({
      path,
      datatype: decodeXmlText(datatype),
      depth: open.length,
      ...(flags.accessible === undefined ? {} : { accessible: flags.accessible }),
      ...(flags.visible === undefined ? {} : { visible: flags.visible }),
      ...(flags.writable === undefined ? {} : { writable: flags.writable }),
    })

    // Every non-self-closing member nests: a `Struct` holds its own members, and a typedef or
    // array member holds nothing, so pushing it is harmless (its `</Member>` pops it at once).
    if (match[2] !== '/') open.push(decodeXmlText(name))
  }

  return members
}

/** Reads the three `External*` booleans, which the export writes as `<BooleanAttribute>`. */
function readExternalFlags(text: string): {
  accessible?: boolean
  visible?: boolean
  writable?: boolean
  count: number
} {
  const read = (field: string): boolean | undefined => {
    const match = new RegExp(`<BooleanAttribute Name="${field}"[^>]*>\\s*(true|false)\\s*<`, 'u').exec(text)
    const value = match?.[1]
    return value === undefined ? undefined : value === 'true'
  }
  const accessible = read('ExternalAccessible')
  const visible = read('ExternalVisible')
  const writable = read('ExternalWritable')
  const count = [accessible, visible, writable].filter((value) => value !== undefined).length
  return {
    ...(accessible === undefined ? {} : { accessible }),
    ...(visible === undefined ? {} : { visible }),
    ...(writable === undefined ? {} : { writable }),
    count,
  }
}

/**
 * Reads everything a page-generation step needs to know about one exported block.
 *
 * @param text - the whole XML document of one block, as `export_blocks` writes it.
 */
export function readBlockAccess(text: string): BlockAccess {
  // The block-level flags sit directly under the block's `<AttributeList>`, *before* the nested
  // `<Interface>` tree, so the head of the document is the right and only place to look. Reading
  // the whole `<AttributeList>` would drag in every member's flags.
  const head = /<SW\.Blocks\.[A-Za-z]+\b[\s\S]{0,0}/u.exec(text)
  const start = head?.index ?? 0
  const interfaceAt = text.indexOf('<Interface>', start)
  const flagSource = text.slice(start, interfaceAt < 0 ? start + 4000 : interfaceAt)
  const members = readMembers(text)
  const layout = /<MemoryLayout>\s*([^<]*?)\s*<\/MemoryLayout>/u.exec(text)?.[1]
  const number = readNumber(text)
  const accessible = readFlag(flagSource, 'DBAccessibleFromWebserver')
  const opcUa = readFlag(flagSource, 'DBAccessibleFromOPCUA')

  return {
    name: readName(text),
    ...(number === undefined ? {} : { number }),
    ...(accessible === undefined ? {} : { webAccessible: accessible }),
    ...(opcUa === undefined ? {} : { opcUaAccessible: opcUa }),
    ...(layout === undefined ? {} : { memoryLayout: decodeXmlText(layout) }),
    members,
    externalAttributeCount: members.reduce((total, member) => total + (member.accessible === undefined ? 0 : 1), 0),
  }
}

/** One member a page may not read, and why. */
export interface AccessBlocker {
  /** Block name. */
  readonly block: string
  /** Member path, or the empty string when the whole block is the blocker. */
  readonly path: string
  /** Which condition failed. */
  readonly reason: 'block_not_web_accessible' | 'member_not_accessible' | 'member_not_visible'
  /** One sentence a report can print as-is. */
  readonly message: string
}

/**
 * Lists every reason a set of requested tags cannot be read from a web page.
 *
 * A tag is readable when its block is web-accessible and every member on its path is
 * `ExternalAccessible` (and, for anything the page displays, `ExternalVisible`). Block-level
 * failure is reported once per block rather than once per tag, because the fix is one checkbox.
 *
 * @param access - the blocks, as read by {@link readBlockAccess}.
 * @param requests - `{ block, path }` pairs the page wants, `path` relative to the block.
 */
export function findBlockers(
  access: readonly BlockAccess[],
  requests: readonly { readonly block: string; readonly path: string }[],
): AccessBlocker[] {
  const byName = new Map(access.map((entry) => [entry.name, entry]))
  const blockers: AccessBlocker[] = []
  const reportedBlocks = new Set<string>()

  for (const request of requests) {
    const entry = byName.get(request.block)
    if (entry === undefined) {
      blockers.push({
        block: request.block,
        path: request.path,
        reason: 'block_not_web_accessible',
        message: `block "${request.block}" is not in the exports, so whether it is web-accessible is unknown`,
      })
      continue
    }

    if (entry.webAccessible === false) {
      if (!reportedBlocks.has(entry.name)) {
        reportedBlocks.add(entry.name)
        blockers.push({
          block: entry.name,
          path: '',
          reason: 'block_not_web_accessible',
          message:
            `block "${entry.name}"${entry.number === undefined ? '' : ` (DB${entry.number})`} is not ` +
            'web-accessible: tick "Data block accessible from web server" in its properties and download again',
        })
      }
      continue
    }

    const member = entry.members.find((candidate) => candidate.path === request.path)
    if (member === undefined) {
      blockers.push({
        block: entry.name,
        path: request.path,
        reason: 'member_not_accessible',
        message: `"${request.path}" is not declared in "${entry.name}": check the member path`,
      })
      continue
    }
    if (member.accessible === false) {
      blockers.push({
        block: entry.name,
        path: request.path,
        reason: 'member_not_accessible',
        message:
          `"${entry.name}".${request.path} is not externally accessible: ` +
          'tick its "Accessible" attribute in the block editor, then download again',
      })
    } else if (member.visible === false) {
      blockers.push({
        block: entry.name,
        path: request.path,
        reason: 'member_not_visible',
        message:
          `"${entry.name}".${request.path} is externally accessible but not visible, ` +
          'so a monitoring page should not show it',
      })
    }
  }

  return blockers
}

/** A one-line summary of an access survey, for a tool result. */
export function summariseAccess(access: readonly BlockAccess[]): string {
  const denied = access.filter((entry) => entry.webAccessible === false)
  const unknown = access.filter((entry) => entry.webAccessible === undefined)
  const parts = [`${access.length} blocks read`]
  parts.push(denied.length === 0 ? 'all web-accessible' : `${denied.length} not web-accessible`)
  if (unknown.length > 0) parts.push(`${unknown.length} without the flag`)
  return parts.join(', ')
}
