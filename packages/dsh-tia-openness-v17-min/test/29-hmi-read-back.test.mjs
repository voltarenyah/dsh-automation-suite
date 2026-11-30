/**
 * `src/hmi/read-back.ts` and `src/hmi/screen-numbers.ts`: the two L2 preconditions that can be
 * answered without TIA Portal.
 *
 * Everything here is pinned against the MEASUREMENTS the modules were built from, because the
 * whole point of a semantic comparator is that its tolerance matches TIA's behaviour:
 *
 * - 268 screen-family objects exported twice from `SWT2_PEI_1026_Night` (2026-11-30), once with
 *   `export_options: 'none'` and once with `'with_defaults'`, are a strict subset / equal-value
 *   pair — so an unchanged round-trip must read as "no change", not as thousands of them;
 * - 47,248 omitted property occurrences over 330 (element type, property) pairs, every one of
 *   which equalled the `with_defaults` value (the HMI_DEFAULTS table);
 * - 147 screens all carry a distinct `<Number>`, while a `WithDefaults` export of all 114
 *   pop-ups contains none.
 *
 * The synthetic cases below are deliberately small so a failure names one rule, not a screen.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

const readBack = await import('../lib/hmi/read-back.js')
const screenNumbers = await import('../lib/hmi/screen-numbers.js')

const { HMI_DEFAULTS, compareReadBack, compareReadBackXml, readHmiShape } = readBack
const { allocateScreenNumber, assertScreenNumberFree, surveyScreenNumbers } = screenNumbers

// ------------------------------------------------------------------ fixtures

/** A minimal document shell, the same shape TIA writes. */
function document(objectXml) {
  return `<?xml version="1.0" encoding="utf-8"?>
<Document>
  <Engineering version="V17" />
  <DocumentInfo>
    <Created>2026-11-30T12:00:00</Created>
  </DocumentInfo>
${objectXml}
</Document>
`
}

/** A screen holding the given controls inside one layer. */
function screen(controls, extra = '') {
  return document(`  <Hmi.Screen.Screen ID="0">
    <AttributeList>
      <Name>0100_Test</Name>
      <Number>1000</Number>
      <Width>800</Width>
${extra}    </AttributeList>
    <ObjectList>
      <Hmi.Screen.ScreenLayer ID="A" CompositionName="Layers">
        <AttributeList>
          <Index>0</Index>
          <Name />
        </AttributeList>
        <ObjectList>
${controls}
        </ObjectList>
      </Hmi.Screen.ScreenLayer>
    </ObjectList>
  </Hmi.Screen.Screen>
`)
}

/** A rectangle whose only non-structural properties are the ones given. */
function rectangle(id, name, properties) {
  const body = [`            <ObjectName>${name}</ObjectName>`]
    .concat(Object.entries(properties).map(([key, value]) => `            <${key}>${value}</${key}>`))
    .join('\n')
  return `          <Hmi.Screen.Rectangle ID="${id}" CompositionName="ScreenItems">
            <AttributeList>
${body}
            </AttributeList>
          </Hmi.Screen.Rectangle>`
}

// ------------------------------------------------------- the comparator's verdicts

test('two identical files are `identical`, with nothing explained away', () => {
  const xml = screen(rectangle('1B', 'Rechteck_1', { Left: '10', Top: '20', Width: '100', Height: '40' }))
  const report = compareReadBackXml(xml, xml)
  assert.equal(report.verdict, 'identical')
  assert.equal(report.totalChanges, 0)
  assert.equal(report.explainedByDefault, 0)
  assert.equal(report.compared, report.equal)
  assert.match(report.summary, /^Identical: \d+ properties? match exactly\.$/)
})

test('a default-valued property dropped by the read-back is not a change', () => {
  // The 47,248 measured omissions are exactly this shape: `none` never writes `TabIndex: -1`,
  // `Flashing: None`, `EdgeStyle: Solid`, …
  const full = screen(rectangle('1B', 'Rechteck_1', { Left: '10', TabIndex: '-1', Flashing: 'None' }))
  const trimmed = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const report = compareReadBackXml(full, trimmed)
  assert.equal(report.verdict, 'semantically-identical')
  assert.equal(report.totalChanges, 0)
  assert.equal(report.explainedByDefault, 2)
  assert.match(report.summary, /Semantically identical/)
  assert.match(report.summary, /2 absence\(s\) all equal the default/)
})

test('a non-default property dropped by the read-back IS a change, with the default quoted', () => {
  // Height's default is 30; expecting 99 and getting nothing means the import lost it.
  const full = screen(rectangle('1B', 'Rechteck_1', { Height: '99' }))
  const trimmed = screen(rectangle('1B', 'Rechteck_1', {}))
  const report = compareReadBackXml(full, trimmed)
  assert.equal(report.verdict, 'different')
  assert.equal(report.totalChanges, 1)
  assert.equal(report.changes[0].kind, 'missing')
  assert.equal(report.changes[0].property, 'Height')
  assert.equal(report.changes[0].expected, '99')
  assert.equal(report.changes[0].default, '30', 'the report names the default it compared against')
})

test('a value that differs from the measured default is reported even though the pair is known', () => {
  const expected = screen(rectangle('1B', 'Rechteck_1', { Flashing: 'Slow' }))
  const actual = screen(rectangle('1B', 'Rechteck_1', { Flashing: 'None' }))
  const report = compareReadBackXml(expected, actual)
  assert.equal(report.verdict, 'different')
  assert.equal(report.changes[0].kind, 'changed')
  assert.equal(report.changes[0].expected, 'Slow')
  assert.equal(report.changes[0].actual, 'None')
})

test('a property that only the read-back carries is a change unless it is a default', () => {
  const without = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const withComment = screen(rectangle('1B', 'Rechteck_1', { Left: '10', Comment: 'hand-added' }))
  let report = compareReadBackXml(without, withComment)
  assert.equal(report.verdict, 'different')
  assert.equal(report.changes[0].kind, 'added')
  assert.equal(report.changes[0].property, 'Comment')

  const withDefault = screen(rectangle('1B', 'Rechteck_1', { Left: '10', Flashing: 'None' }))
  report = compareReadBackXml(without, withDefault)
  assert.equal(report.verdict, 'semantically-identical', 'a default appearing back is not a change either')
})

test('a control the read-back lost is reported as an object, not as a pile of properties', () => {
  const both = screen(
    [rectangle('1B', 'Rechteck_1', { Left: '10' }), rectangle('2C', 'Rechteck_2', { Left: '20' })].join('\n'),
  )
  const lost = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const report = compareReadBackXml(both, lost)
  assert.equal(report.verdict, 'different')
  assert.equal(report.objectsOnlyExpected.length, 1)
  assert.match(report.objectsOnlyExpected[0], /Rechteck_2$/)
  assert.equal(report.objectsOnlyActual.length, 0)
})

test('siblings that share a declared name are compared one by one, never merged', () => {
  // `Bouton_11` appears twice in the reference project — it is what its compile warnings are
  // about — so two controls may legitimately share a name under one parent.
  const first = rectangle('1B', 'Bouton_11', { Left: '10' })
  const second = rectangle('2C', 'Bouton_11', { Left: '900' })
  const expected = screen(`${first}\n${second}`)
  const actual = screen(`${first}\n${rectangle('2C', 'Bouton_11', { Left: '901' })}`)
  const report = compareReadBackXml(expected, actual)
  assert.equal(report.totalChanges, 1, 'only the second twin changed')
  assert.equal(report.changes[0].actual, '901')
  const shape = readHmiShape('x.xml', expected)
  const keys = [...shape.objects.keys()].filter((key) => key.includes('Bouton_11'))
  assert.equal(keys.length, 2)
  assert.notEqual(keys[0], keys[1], 'the twins get distinct keys')
})

test('matching never depends on the Simatic ML ID', () => {
  // An import recreates objects; the IDs happened to be stable across two exports of the same
  // project (3001/3001), but a comparator that keyed on them would report a rename as a change.
  const expected = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const renumbered = screen(rectangle('FF', 'Rechteck_1', { Left: '10' }))
  const report = compareReadBackXml(expected, renumbered)
  assert.equal(report.verdict, 'identical')
  assert.equal(report.totalChanges, 0)
})

test('CRLF and surrounding blanks are formatting, not value', () => {
  const expected = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const actual = expected.replace('<Left>10</Left>', '<Left>  10  </Left>').replace(/\n/g, '\r\n')
  assert.equal(compareReadBackXml(expected, actual).verdict, 'identical')
})

test('nested dynamic blocks are compared on their own, not folded into the owner', () => {
  // A Button's BackColor also appears under RangeAppearanceAnimation/Range; folding the blocks
  // together would compare the wrong one and report a phantom change.
  const withDynamic = (backColor) => screen(`          <Hmi.Screen.Rectangle ID="1B" CompositionName="ScreenItems">
            <AttributeList>
              <BackColor>1, 2, 3</BackColor>
              <Left>10</Left>
            </AttributeList>
            <ObjectList>
              <Hmi.Dynamic.RangeAppearanceAnimation ID="2C" CompositionName="Dynamic">
                <AttributeList>
                  <Name>Appearance</Name>
                </AttributeList>
                <ObjectList>
                  <Hmi.Dynamic.Range ID="3D" CompositionName="Ranges">
                    <AttributeList>
                      <BackColor>${backColor}</BackColor>
                    </AttributeList>
                  </Hmi.Dynamic.Range>
                </ObjectList>
              </Hmi.Dynamic.RangeAppearanceAnimation>
            </ObjectList>
          </Hmi.Screen.Rectangle>`)
  const report = compareReadBackXml(withDynamic('9, 9, 9'), withDynamic('9, 9, 9'))
  assert.equal(report.verdict, 'identical')
  const changed = compareReadBackXml(withDynamic('9, 9, 9'), withDynamic('4, 4, 4'))
  assert.equal(changed.totalChanges, 1)
  assert.equal(changed.changes[0].element, 'Hmi.Dynamic.Range', 'the nested object owns the change')
})

test('the change list is capped while the total stays real', () => {
  const controls = Array.from({ length: 12 }, (_, index) =>
    rectangle(String(index + 1).padStart(2, '0'), `Rechteck_${index}`, { Left: String(index) }),
  ).join('\n')
  const expected = screen(controls)
  const actual = screen(
    controls.replace(/<Left>\d+<\/Left>/g, '<Left>777</Left>'),
  )
  const report = compareReadBackXml(expected, actual, { maxChanges: 3 })
  assert.equal(report.changes.length, 3)
  assert.equal(report.totalChanges, 12)
  assert.equal(report.truncated, true)
})

test('caller-supplied defaults extend the measured table without editing it', () => {
  const full = screen(`          <Hmi.Screen.CustomControl ID="1B" CompositionName="ScreenItems">
            <AttributeList>
              <ObjectName>Fancy_1</ObjectName>
              <Fancyness>7</Fancyness>
            </AttributeList>
          </Hmi.Screen.CustomControl>`)
  const trimmed = screen(`          <Hmi.Screen.CustomControl ID="1B" CompositionName="ScreenItems">
            <AttributeList>
              <ObjectName>Fancy_1</ObjectName>
            </AttributeList>
          </Hmi.Screen.CustomControl>`)
  assert.equal(compareReadBackXml(full, trimmed).verdict, 'different', 'unknown pair is a real difference')
  const withDefault = compareReadBackXml(full, trimmed, { defaults: { 'Hmi.Screen.CustomControl': { Fancyness: '7' } } })
  assert.equal(withDefault.verdict, 'semantically-identical')
})

test('the default table is a measurement, and it is not empty', () => {
  assert.ok(Object.keys(HMI_DEFAULTS).length >= 20, 'the measured table covers the screen families')
  assert.equal(HMI_DEFAULTS['Hmi.Screen.TextField']?.TabIndex, '-1')
  assert.equal(HMI_DEFAULTS['Hmi.Screen.IOField']?.FormatPattern, '999.999')
  // The table is consulted per element type, so a property name alone is never enough.
  const asButtonDefault = HMI_DEFAULTS['Hmi.Screen.Button']?.Height
  const asTextFieldDefault = HMI_DEFAULTS['Hmi.Screen.TextField']?.Height
  assert.equal(asButtonDefault, '30')
  assert.equal(asTextFieldDefault, '30')
  assert.equal(HMI_DEFAULTS['Hmi.Screen.UserView']?.CountVisibleItems, '8')
})

test('an empty file on one side is a difference, never a pass', () => {
  const xml = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const report = compareReadBackXml(xml, document(''))
  assert.equal(report.verdict, 'different')
  assert.ok(report.totalChanges > 0)
})

test('compareReadBack reports the paths it compared, so a caller can name the files', () => {
  const xml = screen(rectangle('1B', 'Rechteck_1', { Left: '10' }))
  const report = compareReadBack(readHmiShape('before.xml', xml), readHmiShape('after.xml', xml))
  assert.equal(report.expectedPath, 'before.xml')
  assert.equal(report.actualPath, 'after.xml')
})

// ------------------------------------------------------------ screen allocation

/** The reference project's real screen numbers (147, measured 2026-11-30). */
const REAL_NUMBERS = [
  1, 2, 3, 25, 100, 110, 200, 210, 230, 250, 251, 260, 261, 262, 264, 267, 268, 269, 301, 400, 500, 504, 505,
  506, 9998, 9999, 10000, 11000, 11100, 11101, 11102, 11103, 11500, 11510, 11511, 11512, 11520, 11530, 11540,
  11550, 11560, 11570, 12000, 12010, 12110, 12120, 12130, 12140, 12141, 12150, 12160, 12161, 12170, 12171,
  12172, 12180, 12200, 12210, 12220, 12222, 12230, 12250, 12300, 12500, 12501, 12502, 12503, 12504, 12601,
  12602, 12700, 12701, 12702, 12800, 13000, 13100, 13101, 13102, 13103, 13200, 13201, 13210, 13220, 13221,
  13222, 13223, 13224, 13225, 13226, 13227, 13230, 21000, 21100, 21101, 21102, 21103, 21500, 21510, 21511,
  21512, 21520, 21530, 21540, 21550, 21560, 21570, 22000, 22010, 22110, 22120, 22130, 22140, 22141, 22150,
  22160, 22161, 22170, 22171, 22172, 22180, 22200, 22210, 22220, 22223, 22230, 22250, 22300, 22500, 22501,
  22502, 22503, 22504, 22601, 22602, 22700, 22701, 22702, 22800, 23000, 23100, 23101, 23102, 23103, 23200,
  23201, 23210, 23230,
]

function asScreens(numbers) {
  return numbers.map((number, index) => ({ name: `Screen_${index}`, number }))
}

test('the real 147-screen export surveys to a clean, duplicate-free range', () => {
  const survey = surveyScreenNumbers(asScreens(REAL_NUMBERS))
  assert.equal(survey.numbered, 147)
  assert.equal(survey.unnumbered, 0)
  assert.deepEqual(survey.duplicates, {})
  assert.equal(survey.lowest, 1)
  assert.equal(survey.highest, 23230)
  assert.equal(survey.inUse.length, 147, 'distinct')
  assert.equal(survey.freeBelowHighest, 23230 - 1 + 1 - 147, '23,083 unused numbers below the maximum')
  assert.match(survey.summary, /147 numbered screen\(s\); range 1…23230; 23083 unused below the maximum\./)
})

test('max + 1 is the default, and it can never collide', () => {
  const survey = surveyScreenNumbers(asScreens(REAL_NUMBERS))
  const allocation = allocateScreenNumber(survey)
  assert.equal(allocation.number, 23231)
  assert.equal(allocation.strategy, 'max_plus_one')
  assert.match(allocation.reason, /highest in use \(23230\) \+ 1/)
  assert.match(allocation.reason, /not derivable from the screen folder/)
  assert.equal(assertScreenNumberFree(allocation.number, survey).ok, true)
})

test('an empty project starts at 1', () => {
  const survey = surveyScreenNumbers([])
  assert.equal(survey.highest, null)
  assert.equal(allocateScreenNumber(survey).number, 1)
  assert.match(allocateScreenNumber(survey).reason, /no screen in the project has a number yet/)
})

test('a preferred number is honoured when free and refused when taken', () => {
  const survey = surveyScreenNumbers(asScreens(REAL_NUMBERS))
  const free = allocateScreenNumber(survey, { strategy: 'preferred', preferred: 12345 })
  assert.equal(free.number, 12345)

  assert.throws(() => allocateScreenNumber(survey, { strategy: 'preferred', preferred: 13223 }), /already used/)
  assert.throws(() => allocateScreenNumber(survey, { strategy: 'preferred', preferred: 0 }), /not a positive integer/)
  assert.throws(() => allocateScreenNumber(survey, { strategy: 'preferred', preferred: 1.5 }), /not a positive integer/)
  assert.throws(() => allocateScreenNumber(survey, { strategy: 'preferred' }), /needs an explicit number/)
})

test('a duplicate in the project is refused rather than silently built upon', () => {
  const survey = surveyScreenNumbers([
    { name: '0001_Start', number: 1 },
    { name: '0001_Start_copy', number: 1 },
    { name: '0100_Setup', number: 100 },
  ])
  assert.deepEqual(survey.duplicates, { 1: ['0001_Start', '0001_Start_copy'] })
  assert.match(survey.summary, /1 DUPLICATE number\(s\)/)
  assert.equal(assertScreenNumberFree(1, survey, [{ name: '0001_Start', number: 1 }]).ok, false)
  assert.match(assertScreenNumberFree(1, survey).reason, /already in use/)
})

test('a band search stays inside the band and still checks the whole project', () => {
  const survey = surveyScreenNumbers(asScreens(REAL_NUMBERS))
  // 11500…11599 is a real, crowded band; 11501 is free inside it.
  const allocation = allocateScreenNumber(survey, { strategy: 'gap_in_band', bandStart: 11500, bandSize: 100 })
  assert.equal(allocation.number, 11501)
  assert.match(allocation.reason, /first free number in the band 11500…11599/)
  assert.match(allocation.reason, /not against the band alone/)
  assert.throws(
    () => allocateScreenNumber(survey, { strategy: 'gap_in_band', bandStart: 1, bandSize: 3 }),
    /no free screen number/,
  )
  assert.throws(() => allocateScreenNumber(survey, { strategy: 'gap_in_band' }), /needs bandStart/)
})

test('screens without a number are counted, never treated as 0', () => {
  const survey = surveyScreenNumbers([
    { name: '0001_Start', number: 1 },
    { name: 'ZZ_New', number: null },
  ])
  assert.equal(survey.numbered, 1)
  assert.equal(survey.unnumbered, 1)
  assert.equal(survey.inUse.includes(0), false, 'a missing number is not 0')
  assert.match(survey.summary, /1 numbered screen\(s\), 1 without a number/)
})

test('a non-screen family claiming a number is surfaced, because TIA would reject it', () => {
  const survey = surveyScreenNumbers(asScreens([1, 2]), {
    nonScreen: [
      { name: '1000_Popup_Alarm', number: 14000 },
      { name: 'OK', number: 1 },
    ],
  })
  assert.equal(survey.nonScreenClaims.length, 2)
  assert.match(survey.summary, /2 non-screen object\(s\) claiming a number/)
})

test('verify-before-import is a separate call, so a stale export cannot slip through', () => {
  const stale = surveyScreenNumbers(asScreens([1, 2, 3]))
  const fresh = surveyScreenNumbers(asScreens([1, 2, 3, 4]))
  assert.equal(assertScreenNumberFree(4, stale).ok, true, 'stale export says 4 is free')
  assert.equal(assertScreenNumberFree(4, fresh).ok, false, 'a fresh read says it was claimed meanwhile')
  assert.match(assertScreenNumberFree(4, fresh).reason, /re-export the project and allocate again/)
})
