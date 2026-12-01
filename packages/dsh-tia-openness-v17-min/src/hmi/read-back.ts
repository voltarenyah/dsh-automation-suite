/**
 * Semantic read-back comparison for classic-HMI XML (L2 precondition §2.2).
 *
 * <b>The problem this exists for.</b> TIA omits every property whose value is the default
 * of its object type. Export → import → export therefore never round-trips byte-for-byte:
 * the second export is missing thousands of elements that the first one wrote. Comparing
 * the two files naively reports thousands of "changes" for an import that changed nothing,
 * and — worse — the inverse mistake is just as easy: treating <i>every</i> absence as benign
 * would hide a property that really was dropped.
 *
 * <b>What was measured</b> (2026-11-30, `SWT2_PEI_1026_Night`, 268 screen-family objects
 * exported twice from the same project, once with `export_options: 'none'` and once with
 * `'with_defaults'`):
 *
 * - the `none` export is a <b>strict subset</b> of the `with_defaults` export:
 *   0 properties present in `none` and absent in `with_defaults`, over 268 files;
 * - where both carry a property, the value is <b>identical</b>: 0 differences;
 * - 47,248 property occurrences are omitted by `none`, across <b>330</b>
 *   (element type, property) pairs, and in every single case the omitted value equals the
 *   `with_defaults` value — the same number for the same pair, on every object, in every
 *   file (0 pairs whose "default" was not constant).
 *
 * So "absent" is decidable: for a given (element type, property) pair the default is a
 * constant, and {@link HMI_DEFAULTS} is that table. A property may be reported as absent
 * <i>only</i> when the value it should have had is exactly that constant; anything else is
 * a real difference, because TIA would have had to print it.
 *
 * <b>What this module does not assume.</b> It does not assume the two files carry the same
 * Simatic ML `ID`s. IDs happened to be stable across two independent exports of the same
 * project (3001 of 3001 identical), but an import recreates objects and may renumber them,
 * so objects are matched by <b>position + declared name</b>, never by `ID`.
 */

import { decodeXmlText, lineStartsOf, positionAt, scanXmlTags } from './xml-validate.js'
import type { XmlTag } from './xml-validate.js'

/**
 * The measured default of every (element type, property) pair TIA omits when the value is
 * unchanged.
 *
 * Generated from a double export of the reference project (see the module comment). Keys are
 * the Simatic ML component names; values are the exact strings TIA writes. Treat it as a
 * measurement, not as documentation: if a future project shows a pair whose omitted value
 * differs, the table is wrong and the tool must say so rather than bend the comparison.
 */
export const HMI_DEFAULTS: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  'Hmi.Screen.Bar': {
    BackColor: '192, 192, 192',
    BarEdgeStyle: 'Solid',
    BarOrientation: 'Up',
    CornerRadius: '0',
    CountSubDivisions: '5',
    Flashing: 'None',
    FlashingOnLimitViolation: 'false',
    ForeColor: '0, 255, 0',
    RangeNormalEnabled: 'true',
    ScaleGradation: '0',
    ScalePosition: 'RightDown',
    SegmentColoring: 'Entire',
    ShowLimitMarkers: 'false',
    ShowLimitRanges: 'false',
    ShowProcessValue: 'true',
    ShowTickLabels: 'true',
    TabIndex: '-1',
    Unit: '',
    UseAutoScaling: 'true',
    UseExponentialFormat: 'false',
  },
  'Hmi.Screen.Button': {
    BackFillStyle: 'Solid',
    BitNumber: '0',
    BorderBackColor: '255, 255, 255',
    BorderWidth: '1',
    CornerRadius: '0',
    EdgeStyle: 'Solid',
    Enabled: 'true',
    FirstGradientColor: '211, 211, 211',
    FirstGradientOffset: '14',
    FitToLargest: 'false',
    Flashing: 'None',
    FocusColor: '0, 0, 0',
    FocusWidth: '1',
    ForeColor: '0, 0, 0',
    Height: '30',
    HorizontalAlignment: 'Center',
    HorizontalPictureAlignment: 'Center',
    HotKey: '0',
    Left: '0',
    MiddleGradientColor: '128, 128, 128',
    Mode: 'Text',
    PictureAreaBottomMargin: '0',
    PictureAreaLeftMargin: '0',
    PictureAreaRightMargin: '0',
    PictureAreaTopMargin: '0',
    PictureAutoSizing: 'StretchPicture',
    SecondGradientColor: '169, 169, 169',
    SecondGradientOffset: '14',
    TabIndex: '1',
    TextAreaBottomMargin: '0',
    TextAreaLeftMargin: '0',
    TextAreaRightMargin: '0',
    TextAreaTopMargin: '0',
    TextOrientation: 'Horizontal',
    Top: '0',
    UseDesignColorSchema: 'true',
    UseFirstGradient: 'false',
    UseSecondGradient: 'false',
    UseTwoHandOperation: 'false',
    VerticalAlignment: 'Middle',
    VerticalPictureAlignment: 'Middle',
    Width: '60',
  },
  'Hmi.Screen.Circle': {
    BackFillStyle: 'Solid',
    BorderWidth: '1',
    EdgeStyle: 'Solid',
    Flashing: 'None',
    Height: '30',
    TabIndex: '-1',
    Width: '30',
  },
  'Hmi.Screen.DateTimeField': {
    BackColor: '255, 255, 255',
    BackFillStyle: 'Solid',
    BottomMargin: '2',
    Enabled: 'true',
    FitToLargest: 'true',
    Flashing: 'None',
    ForeColor: '0, 0, 0',
    HorizontalAlignment: 'Left',
    LongDateTimeFormat: 'false',
    Mode: 'Output',
    RightMargin: '2',
    ShowDate: 'true',
    ShowTime: 'true',
    TextOrientation: 'Horizontal',
    TopMargin: '2',
    UseDesignColorSchema: 'false',
    UseTwoHandOperation: 'false',
  },
  'Hmi.Screen.Ellipse': {
    BackFillStyle: 'Solid',
    BorderWidth: '1',
    EdgeStyle: 'Solid',
    Flashing: 'None',
    TabIndex: '-1',
  },
  'Hmi.Screen.Gauge': {
    AngleMax: '45',
    AngleMin: '-225',
    BorderBackColor: '255, 255, 255',
    CornerRadius: '0',
    DialFillStyle: 'Solid',
    EdgeStyle: 'Solid',
    Gradation: '10',
    InnerDialInnerDistance: '0.08',
    InnerDialOuterDistance: '0.9',
    Left: '0',
    LockSquaredExtent: 'true',
    MinimumValue: '0',
    RangeLower1Color: '255, 255, 0',
    RangeLower1Enabled: 'true',
    RangeLower2Color: '255, 0, 0',
    RangeLower2Enabled: 'true',
    RangeNormalEnabled: 'true',
    RangeUpper1Enabled: 'true',
    RangeUpper2Enabled: 'true',
    ShowDecimalPoint: 'false',
    ShowInnerDial: 'false',
    ShowLimitRanges: 'false',
    ShowPeakValuePointer: 'false',
    TabIndex: '-1',
  },
  'Hmi.Screen.GraphicIOField': {
    AutoSizing: 'StretchPicture',
    BitNumber: '0',
    BorderColor: '0, 0, 0',
    BorderWidth: '1',
    EdgeStyle: 'Solid',
    Enabled: 'true',
    FitToLargest: 'false',
    Flashing: 'None',
    FlashingOnLimitViolation: 'false',
    OnValue: '1',
    ScrollBarOrientation: 'Vertical',
    TransparentColor: '255, 0, 255',
    UseTransparentColor: 'false',
  },
  'Hmi.Screen.GraphicView': {
    AutoSizing: 'StretchPicture',
    BackFillStyle: 'Solid',
    BorderColor: '0, 0, 0',
    EdgeStyle: 'Solid',
    FitToLargest: 'false',
    Flashing: 'None',
    Left: '0',
    TabIndex: '-1',
    TransparentColor: '255, 0, 255',
    UseTransparentColor: 'false',
  },
  'Hmi.Screen.Group': {
    TabIndex: '-1',
  },
  'Hmi.Screen.IOField': {
    AboveUpperLimitColor: '255, 0, 0',
    BackColor: '128, 128, 128',
    BackFillStyle: 'Solid',
    BelowLowerLimitColor: '255, 255, 0',
    BorderBackColor: '255, 255, 255',
    BorderWidth: '1',
    BottomMargin: '0',
    CornerRadius: '0',
    DataFormat: 'Decimal',
    EdgeStyle: 'Solid',
    Enabled: 'true',
    FieldLength: '10',
    FitToLargest: 'false',
    Flashing: 'None',
    ForeColor: '0, 0, 0',
    FormatPattern: '999.999',
    Height: '30',
    HiddenInput: 'false',
    HorizontalAlignment: 'Left',
    LeftMargin: '0',
    Mode: 'InOutput',
    RightMargin: '0',
    ShiftDecimalPoint: '0',
    ShowLeadingZeros: 'false',
    TabIndex: '1',
    TextOrientation: 'Horizontal',
    TopMargin: '0',
    Unit: '',
    UseTwoHandOperation: 'false',
    VerticalAlignment: 'Top',
    Width: '60',
  },
  'Hmi.Screen.Line': {
    BackColor: '255, 255, 255',
    Color: '0, 0, 0',
    EndStyle: 'NoEnd',
    FillStyle: 'Transparent',
    Flashing: 'None',
    LineEndShapeStyle: 'Round',
    LineWidth: '1',
    StartStyle: 'NoEnd',
    Style: 'Solid',
    TabIndex: '-1',
  },
  'Hmi.Screen.Polygon': {
    BackFillStyle: 'Solid',
    BorderWidth: '1',
    EdgeStyle: 'Solid',
    Flashing: 'None',
    TabIndex: '-1',
  },
  'Hmi.Screen.Rectangle': {
    BackColor: '128, 128, 128',
    BackFillStyle: 'Solid',
    BorderColor: '0, 0, 0',
    BorderWidth: '1',
    EdgeStyle: 'Solid',
    Flashing: 'None',
    Height: '30',
    Left: '0',
    RoundCornerHeight: '20',
    RoundCornerWidth: '20',
    TabIndex: '-1',
    Top: '0',
    UseDesignColorSchema: 'true',
  },
  'Hmi.Screen.Screen': {
    ActiveLayer: '0',
    BackColor: '192, 192, 192',
    GridColor: '0, 0, 0',
    Number: '1',
    Visible: 'true',
    Width: '800',
  },
  'Hmi.Screen.ScreenPopup': {
    ActiveLayer: '0',
    GridColor: '0, 0, 0',
    ScrollbarBackgroundColor: '230, 230, 232',
    ScrollbarForegroundColor: '24, 28, 49',
  },
  'Hmi.Screen.ScreenSlidein': {
    ActiveLayer: '0',
    Enabled: 'true',
    GridColor: '0, 0, 0',
    LineColor1: '223, 223, 223',
    LineColor2: '32, 32, 32',
    OperatableAreaColor: '128, 128, 128',
  },
  'Hmi.Screen.ScreenTemplate': {
    ActiveLayer: '0',
    GridColor: '0, 0, 0',
    SetTabOrderInFront: 'true',
    Width: '800',
  },
  'Hmi.Screen.Switch': {
    BackFillStyle: 'Solid',
    BorderBackColor: '255, 255, 255',
    CornerRadius: '0',
    EdgeStyle: 'Solid',
    Enabled: 'true',
    FitToLargest: 'false',
    Flashing: 'None',
    FlashingOnLimitViolation: 'false',
    ForeColor: '0, 0, 0',
    HorizontalAlignment: 'Center',
    HorizontalPictureAlignment: 'Center',
    InnerBackColorOff: '255, 0, 0',
    Mode: 'Switch',
    OnValue: '1',
    PictureAreaBottomMargin: '0',
    PictureAreaLeftMargin: '0',
    PictureAreaRightMargin: '0',
    PictureAreaTopMargin: '0',
    PictureAutoSizing: 'StretchPicture',
    ShowCaption: 'true',
    SwitchOrientation: 'LeftToRight',
    TabIndex: '1',
    TextAreaBottomMargin: '0',
    TextAreaLeftMargin: '0',
    TextAreaRightMargin: '0',
    TextAreaTopMargin: '0',
    TextOrientation: 'Horizontal',
    UseDesignColorSchema: 'false',
    UseFirstGradient: 'false',
    UseSecondGradient: 'false',
    VerticalAlignment: 'Middle',
    VerticalPictureAlignment: 'Middle',
  },
  'Hmi.Screen.SymbolicIOField': {
    BackFillStyle: 'Solid',
    BitNumber: '0',
    BorderWidth: '1',
    BottomMargin: '2',
    CornerRadius: '0',
    CountVisibleItems: '3',
    EdgeStyle: 'Solid',
    Enabled: 'true',
    EvenRowBackColor: '230, 230, 232',
    FitToLargest: 'false',
    Flashing: 'None',
    FlashingOnLimitViolation: 'false',
    ForeColor: '0, 0, 0',
    Height: '30',
    HorizontalAlignment: 'Left',
    LeftMargin: '2',
    Mode: 'InOutput',
    OnValue: '1',
    RightMargin: '2',
    SelectBackColor: '0, 0, 0',
    SelectForeColor: '255, 255, 255',
    ShowDropDownButton: 'true',
    ShowDropDownList: 'true',
    TabIndex: '1',
    TextOrientation: 'Horizontal',
    Top: '0',
    TopMargin: '2',
    UseDesignColorSchema: 'true',
  },
  'Hmi.Screen.SymbolLibrary': {
    AboveUpperLimitColor: '255, 0, 0',
    BackColor: '192, 192, 192',
    BackFillStyle: 'Transparent',
    BelowLowerLimitColor: '255, 255, 0',
    BlinkColor: '0, 0, 255',
    Enabled: 'true',
    FillColorMode: 'Original',
    FixedAspectRatio: 'false',
    Flashing: 'None',
    FlashingOnLimitViolation: 'false',
    Flip: 'None',
    ForeColor: '0, 0, 0',
    Rotation: 'Angle0',
  },
  'Hmi.Screen.TextField': {
    BackFillStyle: 'Solid',
    BorderBackColor: '255, 255, 255',
    BorderColor: '0, 0, 0',
    BorderWidth: '1',
    BottomMargin: '0',
    CornerRadius: '0',
    EdgeStyle: 'Solid',
    FitToLargest: 'true',
    Flashing: 'None',
    ForeColor: '0, 0, 0',
    Height: '30',
    HorizontalAlignment: 'Left',
    Left: '0',
    LeftMargin: '0',
    RightMargin: '0',
    TabIndex: '-1',
    TextOrientation: 'Horizontal',
    Top: '0',
    TopMargin: '0',
    UseDesignColorSchema: 'true',
    VerticalAlignment: 'Top',
  },
  'Hmi.Screen.UserView': {
    Appearance: 'AppearanceFlat',
    CountVisibleItems: '8',
    EdgeStyle: 'Solid',
    Enabled: 'true',
    FitToSize: 'false',
    Flashing: 'None',
    Left: '0',
    ShowTableGridlines: 'true',
    TabIndex: '1',
    TableBackColor: '255, 255, 255',
    TableEvenRowBackColor: '230, 230, 232',
    TableHeaderFirstGradientOffset: '15',
    TableHeaderSecondGradientOffset: '15',
    UseDesignColorSchema: 'false',
    UseTableHeaderFirstGradient: 'true',
    UseTableHeaderSecondGradient: 'true',
    VerticalScrolling: 'false',
    ViewType: 'ViewTypeComplex',
  },
}

/** One property of one object, as it appears in a file. */
export interface HmiProperty {
  /** Position + declared name, e.g. `Screen/Content/Button#Bouton_1`. */
  object: string
  /** The Simatic ML component name of the owning object. */
  element: string
  /** The property element name, e.g. `BackColor`. */
  property: string
  value: string
  line: number
  column: number
}

/** One object found in a file, with the properties it carries. */
export interface HmiObjectShape {
  /**
   * The key the comparison matches on: the ancestor chain of
   * `Element#DeclaredName` segments, with `~2`, `~3`… appended for same-named siblings.
   */
  object: string
  element: string
  /** The key of the enclosing object; `''` for the document object. */
  parent: string
  /** Declared `ObjectName` / `Name`, when the object has one. */
  name: string | null
  /** How many earlier siblings share this object's element + declared name. */
  siblingIndex: number
  properties: Map<string, HmiProperty>
}

/** What one file contributes to the comparison. */
export interface HmiFileShape {
  path: string
  rootObject: string | null
  objects: Map<string, HmiObjectShape>
  /** Properties that could not be attributed to an object (no own `<AttributeList>`). */
  unattributed: number
}

/**
 * Why one property differs.
 *
 * `explained-by-default` is the only kind that is <b>not</b> a difference: the property is
 * absent from the read-back file and its expected value is exactly the measured default of
 * its (element type, property) pair, so TIA was entitled to omit it.
 */
export type ReadBackChangeKind = 'changed' | 'missing' | 'added' | 'explained-by-default' | 'renumbered'

/**
 * Fields TIA recomputes itself, so their *value* is not something an edit can claim.
 *
 * `TabIndex` is here because it was measured (2026-11-30, the first real L2 round trip): importing
 * a copy renumbered 29 of 61 controls by exactly -1 and left a gap (`6` was never used, so the
 * sequence went 5,7,8,9...). The relative order was preserved in all 61 objects — this is TIA
 * compacting the sequence, not losing the user's tab order. Comparing the raw numbers therefore
 * reported 29 phantom changes, which would have made every L2 operator's verdict meaningless.
 *
 * They are still listed in `changes` (kind `renumbered`) so nothing is hidden; they are not
 * counted in `totalChanges`, which is what the verdict is decided on.
 */
export const RENUMBERED_PROPERTIES: ReadonlySet<string> = new Set(['TabIndex'])

/** One difference, or one absence explained by a default. */
export interface ReadBackChange {
  kind: ReadBackChangeKind
  /** The first object affected, for a message. */
  object: string
  element: string
  property: string
  expected: string | null
  actual: string | null
  /** The measured default that explains an absence, when `kind` is `explained-by-default`. */
  default?: string
  line: number
  column: number
}

/** The verdict of one comparison. */
export type ReadBackVerdict = 'identical' | 'semantically-identical' | 'different'

/** The result of comparing two files. */
export interface ReadBackReport {
  expectedPath: string
  actualPath: string
  /** Properties present in both files. */
  compared: number
  /** Of those, how many are equal. */
  equal: number
  /** Absences explained by a measured default — not differences. */
  explainedByDefault: number
  /** Values TIA recomputes on import (see {@link RENUMBERED_PROPERTIES}) — reported, not counted. */
  renumbered: number
  /** Real differences (`changed`, `missing`, `added`), capped at `maxChanges`. */
  changes: ReadBackChange[]
  /** The real number of differences over the whole comparison. */
  totalChanges: number
  /** True when {@link changes} was cut. */
  truncated: boolean
  /**
   * `identical` — the two files carry the same properties with the same values, no
   * absences at all. `semantically-identical` — the only absences are explained by
   * defaults, so an unchanged import reads as no change. `different` — at least one real
   * difference.
   */
  verdict: ReadBackVerdict
  /** Objects only in one file, e.g. a control the import dropped. */
  objectsOnlyExpected: string[]
  objectsOnlyActual: string[]
  /** Human-readable one-line answer, the same shape as the other HMI tools use. */
  summary: string
}

/** Knobs for {@link compareReadBack}. */
export interface ReadBackOptions {
  /** Differences kept in the report (default 200). `totalChanges` stays real. */
  maxChanges?: number
  /**
   * Extra defaults, merged over {@link HMI_DEFAULTS}. A project that shows a pair the
   * measured table does not know can supply it here instead of patching this file.
   */
  defaults?: Readonly<Record<string, Readonly<Record<string, string>>>>
}

const MAX_CHANGES_DEFAULT = 200

/** The `ObjectName` and `Name` properties are identity, not data; both are kept. */
const NAME_PROPERTIES = ['ObjectName', 'Name'] as const

/**
 * Reads one file into a shape the comparator can match positionally.
 *
 * Nested objects (`RangeAppearanceAnimation/Range`, an interface property, a screen layer)
 * each get their own entry: a Button's `BackColor` appears three times in a screen, and
 * folding them together would compare the wrong one. The key is the ancestor chain of
 * (element, declared name) pairs, so two files that agree on structure line up even if
 * their Simatic ML `ID`s were renumbered by an import.
 */
export function readHmiShape(path: string, text: string): HmiFileShape {
  const starts = lineStartsOf(text)
  const tags = scanXmlTags(text, starts)
  const objects = new Map<string, HmiObjectShape>()
  const stack: Array<{ tag: XmlTag; ownAttributeListSeen: boolean; key: string }> = []
  let unattributed = 0
  let rootObject: string | null = null

  for (const tag of tags) {
    if (tag.closing) {
      stack.pop()
      continue
    }
    const parent = stack[stack.length - 1]
    const parentKey = parent === undefined ? '' : parent.key
    // The document object is the first Hmi.*/SW.* element after Engineering/DocumentInfo;
    // it is the only one whose parent is <Document>.
    if (
      rootObject === null &&
      parent !== undefined &&
      parent.tag.name === 'Document' &&
      !tag.selfClosing &&
      (tag.name.startsWith('Hmi.') || tag.name.startsWith('SW.'))
    ) {
      rootObject = tag.name
    }

    if (tag.name === 'AttributeList') {
      if (parent === undefined) {
        unattributed += 1
      } else if (!parent.ownAttributeListSeen) {
        parent.ownAttributeListSeen = true
        const close = text.indexOf('</AttributeList>', tag.end)
        const blockEnd = close === -1 ? tag.end : close
        const properties = readProperties(text, tag.end, blockEnd, starts, parent)
        const shape: HmiObjectShape = {
          object: parent.key,
          element: parent.tag.name,
          parent: '',
          name: properties.get('ObjectName')?.value ?? properties.get('Name')?.value ?? null,
          siblingIndex: 0,
          properties,
        }
        objects.set(parent.key, shape)
      }
      // An `<AttributeList>` never owns children worth keying on.
      if (!tag.selfClosing) stack.push({ tag, ownAttributeListSeen: true, key: parent === undefined ? '' : parent.key })
      continue
    }
    if (tag.selfClosing) continue
    const raw = tag.attributes
    const declared = raw['ObjectName'] ?? raw['Name'] ?? raw['ID'] ?? ''
    // `Document` and the `ObjectList` containers are structure, not objects: folding them into
    // the key would make every message read `Document/Hmi.Screen.Screen#0/ObjectList/...`
    // and buy nothing, because a Simatic ML object is always reached through one of them.
    const structural = tag.name === 'Document' || tag.name === 'ObjectList'
    const key = structural
      ? parentKey
      : parentKey === ''
        ? tag.name
        : `${parentKey}/${tag.name}${declared === '' ? '' : `#${declared}`}`
    stack.push({ tag, ownAttributeListSeen: false, key })
  }

  // The key used while walking is not final for the object itself (its declared name is a
  // property inside its own block), so re-key once every block has been read.
  return renameByDeclaredName(path, rootObject, objects, unattributed)
}

/**
 * Re-keys objects as `parent/Element#DeclaredName`, so the key does not depend on `ID`.
 *
 * Two files exported from the same project agree on element types and declared names; they
 * need not agree on `ID`s after an import, and matching on those would report a rename.
 */
function renameByDeclaredName(
  path: string,
  rootObject: string | null,
  objects: Map<string, HmiObjectShape>,
  unattributed: number,
): HmiFileShape {
  const renamed = new Map<string, HmiObjectShape>()
  const used = new Map<string, number>()
  // `objects` is in document order, so a parent is always keyed before its children.
  const byOldKey = new Map<string, HmiObjectShape>()
  for (const shape of objects.values()) byOldKey.set(shape.object, shape)
  const newKeys = new Map<string, string>()
  for (const shape of objects.values()) {
    const slash = shape.object.lastIndexOf('/')
    const parentOld = slash === -1 ? '' : shape.object.slice(0, slash)
    const parentNew = parentOld === '' ? '' : newKeys.get(parentOld) ?? parentOld
    const name = shape.name
    let candidate = name === null || name === ''
      ? (parentNew === '' ? shape.element : `${parentNew}/${shape.element}`)
      : (parentNew === '' ? `${shape.element}#${name}` : `${parentNew}/${shape.element}#${name}`)
    // Two controls may legitimately share a name inside one parent (`Bouton_11` is exactly
    // what the reference project's compile warnings are about), so keep them apart.
    const seen = used.get(candidate) ?? 0
    used.set(candidate, seen + 1)
    if (seen > 0) candidate = `${candidate}~${seen + 1}`
    newKeys.set(shape.object, candidate)
    const copy: HmiObjectShape = {
      object: candidate,
      element: shape.element,
      parent: parentNew,
      name,
      siblingIndex: seen,
      properties: shape.properties,
    }
    for (const property of copy.properties.values()) property.object = candidate
    renamed.set(candidate, copy)
  }
  return { path, rootObject, objects: renamed, unattributed }
}

/** Reads the direct property elements of one `<AttributeList>` block. */
function readProperties(
  text: string,
  from: number,
  to: number,
  starts: readonly number[],
  owner: { tag: XmlTag; key: string },
): Map<string, HmiProperty> {
  const properties = new Map<string, HmiProperty>()
  const block = text.slice(from, to)
  const pattern = /<([A-Za-z][\w.]*)((?:\s+[\w.]+="[^"]*")*)\s*(\/?)>/g
  let match: RegExpExecArray | null
  let depth = 0
  let cursor = 0
  while ((match = pattern.exec(block)) !== null) {
    const [whole, name = '', , selfClosing = ''] = match
    if (depth === 0 && selfClosing !== '/') {
      const closeTag = `</${name}>`
      const closeAt = block.indexOf(closeTag, pattern.lastIndex)
      const valueEnd = closeAt === -1 ? block.length : closeAt
      const value = decodeXmlText(block.slice(pattern.lastIndex, valueEnd)).trim()
      const position = positionAt(starts, from + cursor + match.index)
      if (!properties.has(name)) {
        properties.set(name, {
          object: owner.key,
          element: owner.tag.name,
          property: name,
          value,
          line: position.line,
          column: position.column,
        })
      }
      // Skip past this property's value so nested elements are never read as properties.
      if (closeAt !== -1) pattern.lastIndex = closeAt + closeTag.length
    } else if (whole.startsWith('</')) {
      depth -= 1
    } else if (selfClosing !== '/') {
      depth += 1
    }
    cursor = 0
  }
  return properties
}

/** Applies {@link HMI_DEFAULTS} plus caller overrides. */
function mergeDefaults(
  overrides: Readonly<Record<string, Readonly<Record<string, string>>>> | undefined,
): Map<string, Readonly<Record<string, string>>> {
  const merged = new Map<string, Readonly<Record<string, string>>>()
  for (const [element, pairs] of Object.entries(HMI_DEFAULTS)) merged.set(element, pairs)
  if (overrides !== undefined) {
    for (const [element, pairs] of Object.entries(overrides)) {
      merged.set(element, { ...(merged.get(element) ?? {}), ...pairs })
    }
  }
  return merged
}

/**
 * Compares what was written against what a read-back produced.
 *
 * `expected` is the file the caller authored (or the pre-import export); `actual` is the
 * export taken after the import. A property absent from `actual` is only forgiven when the
 * value it should have carried is the measured default for its (element type, property)
 * pair — which is precisely the case where TIA never prints it.
 */
export function compareReadBack(
  expected: HmiFileShape,
  actual: HmiFileShape,
  options: ReadBackOptions = {},
): ReadBackReport {
  const maxChanges = options.maxChanges !== undefined && options.maxChanges > 0 ? options.maxChanges : MAX_CHANGES_DEFAULT
  const defaults = mergeDefaults(options.defaults)
  const changes: ReadBackChange[] = []
  const kept = (change: ReadBackChange): void => {
    if (change.kind !== 'explained-by-default' && changes.length < maxChanges) changes.push(change)
  }

  let compared = 0
  let equal = 0
  let explainedByDefault = 0
  let renumbered = 0
  let totalChanges = 0

  for (const [objectKey, expectedObject] of expected.objects) {
    const actualObject = actual.objects.get(objectKey)
    if (actualObject === undefined) {
      totalChanges += 1
      kept({
        kind: 'missing',
        object: objectKey,
        element: expectedObject.element,
        property: '',
        expected: null,
        actual: null,
        line: 1,
        column: 1,
      })
      continue
    }
    for (const [propertyName, expectedProperty] of expectedObject.properties) {
      const actualProperty = actualObject.properties.get(propertyName)
      if (actualProperty === undefined) {
        const fallback = defaults.get(expectedObject.element)?.[propertyName]
        if (fallback !== undefined && fallback === expectedProperty.value) {
          explainedByDefault += 1
          continue
        }
        totalChanges += 1
        kept({
          kind: 'missing',
          object: objectKey,
          element: expectedObject.element,
          property: propertyName,
          expected: expectedProperty.value,
          actual: null,
          ...(fallback === undefined ? {} : { default: fallback }),
          line: expectedProperty.line,
          column: expectedProperty.column,
        })
        continue
      }
      compared += 1
      if (normalize(expectedProperty.value) === normalize(actualProperty.value)) {
        equal += 1
        continue
      }
      if (RENUMBERED_PROPERTIES.has(propertyName)) {
        // TIA recomputes these (see RENUMBERED_PROPERTIES). Reported, not counted: the verdict is
        // about what an edit claims, and an edit cannot claim a number TIA assigns itself.
        renumbered += 1
        kept({
          kind: 'renumbered',
          object: objectKey,
          element: expectedObject.element,
          property: propertyName,
          expected: expectedProperty.value,
          actual: actualProperty.value,
          line: actualProperty.line,
          column: actualProperty.column,
        })
        continue
      }
      totalChanges += 1
      kept({
        kind: 'changed',
        object: objectKey,
        element: expectedObject.element,
        property: propertyName,
        expected: expectedProperty.value,
        actual: actualProperty.value,
        line: actualProperty.line,
        column: actualProperty.column,
      })
    }
    for (const [propertyName, actualProperty] of actualObject.properties) {
      if (expectedObject.properties.has(propertyName)) continue
      // A property the expected file does not carry is genuinely new information only when
      // it is not a default; otherwise the expected file simply omitted it, which is what a
      // `none` export does everywhere.
      const fallback = defaults.get(actualObject.element)?.[propertyName]
      if (fallback !== undefined && fallback === actualProperty.value) {
        explainedByDefault += 1
        continue
      }
      totalChanges += 1
      kept({
        kind: 'added',
        object: objectKey,
        element: actualObject.element,
        property: propertyName,
        expected: null,
        actual: actualProperty.value,
        line: actualProperty.line,
        column: actualProperty.column,
      })
    }
  }

  const objectsOnlyExpected = [...expected.objects.keys()].filter((key) => !actual.objects.has(key))
  const objectsOnlyActual = [...actual.objects.keys()].filter((key) => !expected.objects.has(key))
  for (const key of objectsOnlyActual) {
    const shape = actual.objects.get(key)
    if (shape === undefined) continue
    totalChanges += 1
    kept({
      kind: 'added',
      object: key,
      element: shape.element,
      property: '',
      expected: null,
      actual: null,
      line: 1,
      column: 1,
    })
  }

  const verdict: ReadBackVerdict =
    totalChanges > 0 ? 'different' : explainedByDefault > 0 ? 'semantically-identical' : 'identical'
  const truncated = totalChanges > changes.length
  const aside =
    (explainedByDefault > 0 ? ` (${explainedByDefault} absence(s) explained by defaults and not counted)` : '') +
    (renumbered > 0 ? ` (${renumbered} value(s) TIA renumbers on import and therefore not counted: ${[...RENUMBERED_PROPERTIES].join(', ')})` : '')
  const summary =
    verdict === 'identical'
      ? `Identical: ${compared} propert${compared === 1 ? 'y' : 'ies'} match exactly${aside}.`
      : verdict === 'semantically-identical'
        ? `Semantically identical: ${compared} propert${compared === 1 ? 'y' : 'ies'} match and the ` +
          `${explainedByDefault} absence(s) all equal the default TIA omits${aside}.`
        : `Different: ${totalChanges} real difference(s) over ${compared} compared propert` +
          `${compared === 1 ? 'y' : 'ies'}${aside}.`

  return {
    expectedPath: expected.path,
    actualPath: actual.path,
    compared,
    equal,
    explainedByDefault,
    renumbered,
    changes,
    totalChanges,
    truncated,
    verdict,
    objectsOnlyExpected,
    objectsOnlyActual,
    summary,
  }
}

/**
 * Normalises what is formatting rather than value.
 *
 * Three measured cases (2026-11-30, the first real L2 round trip through `hmi_import`):
 *
 * 1. `\r\n` vs `\n` — the export uses CRLF, a hand-edited file may not;
 * 2. leading/trailing whitespace around a value;
 * 3. **whitespace between tags inside a markup value.** TIA reformats the multilingual text body
 *    on import: `<body><p>CM VQM<br />en cours</p></body>` comes back as
 *    `<body>\r\n      <p>CM VQM<br />en cours</p>\r\n    </body>`. That accounted for **all 28**
 *    reported differences of the round trip — the words were identical. Collapsing `>…<` runs is
 *    the narrowest rule that fixes it without touching text that is not adjacent to a tag (a value
 *    like `"a   b"` keeps its spacing).
 */
function normalize(value: string): string {
  return value
    .replace(/\r\n/g, '\n')
    .replace(/>[ \t\r\n]+</g, '><')
    .trim()
}

/** Convenience wrapper: read both files and compare them. */
export function compareReadBackXml(expectedXml: string, actualXml: string, options: ReadBackOptions = {}): ReadBackReport {
  return compareReadBack(readHmiShape('expected', expectedXml), readHmiShape('actual', actualXml), options)
}

export { NAME_PROPERTIES }





