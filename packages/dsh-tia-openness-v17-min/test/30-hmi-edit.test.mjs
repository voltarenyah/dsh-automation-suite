/**
 * L2-a: the property-editing operator.
 *
 * `editHmiProperties` turns "change this control's attribute" into a rewrite of the exported XML,
 * applying the four rules the measurement established (own AttributeList only; derived properties
 * recomputed; TIA-renumbered properties refused; ambiguous selectors refused).
 *
 * The fixtures are the ones the *other* HMI suites already use, so a rule cannot drift away from
 * the corpus those suites pin:
 *
 *   hmi-export/xml/screens/0001_Start.xml            a real-shaped screen, 9 faceplate instances
 *   cross-check/hmi-export/screens/0001_Start.xml    the same shape plus Button / IOField / TextField
 *   validate/bad/dependent-properties/line-height.xml        the real TIA failure: Height 49 vs 126
 *   validate/bad/dependent-properties/io-field-length.xml    the real TIA failure: FieldLength 16 vs 8
 *
 * The key-agreement tests matter most: the object keys chosen here must equal the keys
 * `compareReadBack` prints, otherwise a model reading a diff message could not name the object it
 * wants to fix.
 */

import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { editHmiProperties, escapeXmlText, HMI_DERIVED_RULES, locateObjects } from '../lib/hmi/edit.js'
import { compareReadBack, readHmiShape, RENUMBERED_PROPERTIES } from '../lib/hmi/read-back.js'

const here = dirname(fileURLToPath(import.meta.url))
const FIXTURES = join(here, 'fixtures', 'hmi')

const PLAIN = join(FIXTURES, 'hmi-export', 'xml', 'screens', '0001_Start.xml')
const DEFAULTS = join(FIXTURES, 'hmi-export', 'xml', 'screens', '0001_Start.defaults.xml')
const RICH = join(FIXTURES, 'cross-check', 'hmi-export', 'screens', '0001_Start.xml')
const BAD_LINE = join(FIXTURES, 'validate', 'bad', 'dependent-properties', 'line-height.xml')
const BAD_FIELD = join(FIXTURES, 'validate', 'bad', 'dependent-properties', 'io-field-length.xml')

const read = (path) => (existsSync(path) ? readFileSync(path, 'utf8') : '')
const missing = (path) => (existsSync(path) ? false : `missing fixture: ${path}`)

const plain = read(PLAIN)
const rich = read(RICH)
const badLine = read(BAD_LINE)
const badField = read(BAD_FIELD)

const WITHOUT_PLAIN = missing(PLAIN)
const WITHOUT_RICH = missing(RICH)
const WITHOUT_LINE = missing(BAD_LINE)
const WITHOUT_FIELD = missing(BAD_FIELD)

// ---------------------------------------------------------------- key agreement

test('the object keys here are the keys compareReadBack reports', { skip: WITHOUT_PLAIN }, () => {
  const shape = readHmiShape(PLAIN, plain)
  const located = locateObjects(plain)
  const compared = new Set(shape.objects.keys())
  const ours = new Set(located.filter((object) => object.block !== null).map((object) => object.key))

  const onlyCompared = [...compared].filter((key) => !ours.has(key))
  const onlyOurs = [...ours].filter((key) => !compared.has(key))

  assert.deepEqual(
    onlyCompared,
    [],
    `every object the comparator keys must be reachable here; missing: ${onlyCompared.slice(0, 5).join(', ')}`,
  )
  assert.deepEqual(onlyOurs, [], 'and this locator must invent no object the comparator does not know')
})

test('the same holds for the richer screen with buttons and fields', { skip: WITHOUT_RICH }, () => {
  const shape = readHmiShape(RICH, rich)
  const compared = new Set(shape.objects.keys())
  const ours = new Set(locateObjects(rich).filter((object) => object.block !== null).map((object) => object.key))
  assert.deepEqual([...compared].filter((key) => !ours.has(key)), [])
  assert.deepEqual([...ours].filter((key) => !compared.has(key)), [])
})

test('a selector copied from a diff message resolves to the object it names', { skip: WITHOUT_PLAIN }, () => {
  const shape = readHmiShape(PLAIN, plain)
  const key = [...shape.objects.keys()].find((candidate) => candidate.includes('FaceplateInstance'))
  assert.ok(key !== undefined, 'the fixture carries faceplate instances')
  const match = locateObjects(plain).find((object) => object.key === key)
  assert.ok(match !== undefined, `${key} must resolve`)
  assert.equal(match.element, 'Hmi.Screen.FaceplateInstance')
})

// ---------------------------------------------------------------- basic edits

test('a control attribute is rewritten, and only that one property changes', { skip: WITHOUT_RICH }, () => {
  const button = locateObjects(rich).find((object) => object.element === 'Hmi.Screen.Button')
  assert.ok(button !== undefined, 'the rich fixture has a button')

  const report = editHmiProperties(rich, [{ object: button.key, property: 'Top', value: '77' }])
  assert.equal(report.refused.length, 0)
  assert.equal(report.changed, true)
  assert.equal(report.applied.length, 1)
  assert.equal(report.applied[0].property, 'Top')
  assert.equal(report.applied[0].previous, '98', 'the previous value is reported, not guessed')

  const after = locateObjects(report.text).find((object) => object.key === button.key)
  assert.equal(after.children.find((child) => child.name === 'Top').value, '77')

  // One change, not several: the button also nests a RangeAppearanceAnimation whose block owns its
  // own <Name>, which is exactly the trap §3.10-D measured for BackColor.
  const diff = compareReadBack(readHmiShape('before', rich), readHmiShape('after', report.text))
  assert.equal(
    diff.totalChanges,
    1,
    `expected one change, got: ${diff.changes.map((entry) => `${entry.object}.${entry.property}`).join('; ')}`,
  )
  assert.equal(diff.changes[0].property, 'Top')
  assert.equal(diff.changes[0].object, button.key)
})

test('a value containing XML metacharacters is escaped, not injected', { skip: WITHOUT_PLAIN }, () => {
  const screen = locateObjects(plain).find((object) => object.element === 'Hmi.Screen.Screen')
  const report = editHmiProperties(plain, [{ object: screen.key, property: 'Name', value: 'A & B <c> "d"' }])
  assert.equal(report.changed, true)
  assert.match(report.text, /<Name>A &amp; B &lt;c&gt; &quot;d&quot;<\/Name>/)
  assert.equal(escapeXmlText("a&b<c>'d'"), 'a&amp;b&lt;c&gt;&apos;d&apos;')
  // The document still parses, which is the point of escaping rather than interpolating.
  assert.doesNotThrow(() => locateObjects(report.text))
})

test('an absent attribute is inserted in alphabetical order, not appended blindly', { skip: WITHOUT_PLAIN }, () => {
  const screen = locateObjects(plain).find((object) => object.element === 'Hmi.Screen.Screen')
  const report = editHmiProperties(plain, [{ object: screen.key, property: 'GridEnabled', value: 'true' }])
  assert.equal(report.changed, true)
  assert.equal(report.applied[0].previous, null, 'an insertion reports that there was no previous value')

  const after = locateObjects(report.text).find((object) => object.key === screen.key)
  const names = after.children.map((child) => child.name)
  assert.deepEqual(names, [...names].sort((left, right) => left.localeCompare(right, 'en')))
  assert.equal(after.children.find((child) => child.name === 'GridEnabled').value, 'true')
})

test('writing the value an object already has is a no-op', { skip: WITHOUT_RICH }, () => {
  const button = locateObjects(rich).find((object) => object.element === 'Hmi.Screen.Button')
  const current = button.children.find((child) => child.name === 'Top')
  const report = editHmiProperties(rich, [{ object: button.key, property: 'Top', value: current.value }])
  assert.equal(report.changed, false)
  assert.equal(report.text, rich, 'an unchanged edit returns the document untouched')
})

test('two attributes of one object can be edited in one call', { skip: WITHOUT_RICH }, () => {
  const button = locateObjects(rich).find((object) => object.element === 'Hmi.Screen.Button')
  const report = editHmiProperties(rich, [
    { object: button.key, property: 'Left', value: '10' },
    { object: button.key, property: 'Top', value: '20' },
  ])
  assert.equal(report.refused.length, 0)
  assert.equal(report.applied.length, 2)
  const after = locateObjects(report.text).find((object) => object.key === button.key)
  assert.equal(after.children.find((child) => child.name === 'Left').value, '10')
  assert.equal(after.children.find((child) => child.name === 'Top').value, '20')
})

// ---------------------------------------------------------------- derived properties

test('a derived property that disagrees is refused, with the value TIA would demand', { skip: WITHOUT_LINE }, () => {
  const line = locateObjects(badLine).find((object) => object.element === 'Hmi.Screen.Line')
  assert.ok(line !== undefined)
  // The fixture is the real failure: endpoints moved to (242,254)→(558,380), Height left at 49.
  assert.equal(line.children.find((child) => child.name === 'Height').value, '49')

  const report = editHmiProperties(badLine, [{ object: line.key, property: 'Height', value: '49' }])
  assert.equal(report.changed, false)
  assert.equal(report.refused.length, 1)
  assert.match(report.refused[0].reason, /dependent property/i)
  assert.equal(report.refused[0].suggested, '126', 'the recommendation TIA itself gives')
})

test('moving an endpoint rewrites Height, and the result passes the validator', { skip: WITHOUT_LINE }, () => {
  const line = locateObjects(badLine).find((object) => object.element === 'Hmi.Screen.Line')
  const report = editHmiProperties(badLine, [{ object: line.key, property: 'EndTop', value: '380' }])
  assert.equal(report.changed, true)

  const forced = report.applied.find((entry) => entry.derived === true)
  assert.ok(forced !== undefined, 'Height must be recomputed when EndTop moves')
  assert.equal(forced.property, 'Height')
  assert.equal(forced.value, '126')
  assert.equal(forced.because, 'EndTop')

  const after = locateObjects(report.text).find((object) => object.key === line.key)
  assert.equal(after.children.find((child) => child.name === 'Height').value, '126')
})

test('FieldLength follows the ? count of FormatPattern', { skip: WITHOUT_FIELD }, () => {
  const field = locateObjects(badField).find((object) => object.element === 'Hmi.Screen.IOField')
  assert.ok(field !== undefined, 'the element name is the measured one, Hmi.Screen.IOField')

  // FieldLength 16 against `????????` (8 places) is the real TIA rejection.
  const refused = editHmiProperties(badField, [{ object: field.key, property: 'FieldLength', value: '16' }])
  assert.equal(refused.changed, false)
  assert.equal(refused.refused[0].suggested, '8')

  const applied = editHmiProperties(badField, [{ object: field.key, property: 'FormatPattern', value: '????' }])
  assert.equal(applied.changed, true)
  const forced = applied.applied.find((entry) => entry.derived === true)
  assert.equal(forced?.property, 'FieldLength')
  assert.equal(forced?.value, '4')
})

test('TabIndex is refused because TIA renumbers it on import', { skip: WITHOUT_RICH }, () => {
  assert.equal(RENUMBERED_PROPERTIES.has('TabIndex'), true, 'the comparator and the editor agree on the set')
  const targets = locateObjects(rich).filter((object) => object.children.some((child) => child.name === 'TabIndex'))
  if (targets.length === 0) return
  const report = editHmiProperties(rich, [{ object: targets[0].key, property: 'TabIndex', value: '99' }])
  assert.equal(report.changed, false)
  assert.match(report.refused[0].reason, /renumbered by TIA on import/)
})

// ---------------------------------------------------------------- selector refusals

test('an ambiguous selector is refused instead of picking one', { skip: WITHOUT_PLAIN }, () => {
  const faces = locateObjects(plain).filter((object) => object.element === 'Hmi.Screen.FaceplateInstance')
  assert.ok(faces.length >= 2, 'the fixture has several faceplate instances')
  const report = editHmiProperties(plain, [{ object: 'Hmi.Screen.FaceplateInstance', property: 'Top', value: '1' }])
  assert.equal(report.changed, false)
  assert.match(report.refused[0].reason, /matches \d+ objects/)
  assert.match(report.refused[0].reason, /~2/, 'the refusal tells the caller how to disambiguate')
})

test('a unique element type is a valid selector', { skip: WITHOUT_FIELD }, () => {
  const report = editHmiProperties(badField, [{ object: 'Hmi.Screen.IOField', property: 'Top', value: '5' }])
  assert.equal(report.refused.length, 0, 'the file holds exactly one IOField, so the class name is unambiguous')
  assert.match(report.applied[0].object, /\/Hmi\.Screen\.IOField#/)
})

test('a bare declared name works, and its ~2 sibling needs the suffix', { skip: WITHOUT_PLAIN }, () => {
  const exact = editHmiProperties(plain, [{ object: 'FP_Appel_1', property: 'Top', value: '7' }])
  assert.equal(exact.refused.length, 0)
  assert.match(exact.applied[0].object, /#FP_Appel_1$/)

  // `Hmi.Screen.FaceplateInstance#FP_Appel_1` is the last segment the comparator prints, and a
  // caller may paste it verbatim; `FP_Appel_1` is what the TIA UI shows. Both must resolve.
  const pasted = editHmiProperties(plain, [
    { object: 'Hmi.Screen.FaceplateInstance#FP_Appel_1', property: 'Top', value: '8' },
  ])
  assert.equal(pasted.refused.length, 0)
  assert.match(pasted.applied[0].object, /#FP_Appel_1$/)
})

test('an unknown object is refused and the message lists what does exist', { skip: WITHOUT_PLAIN }, () => {
  const report = editHmiProperties(plain, [{ object: 'NoSuchControl', property: 'Top', value: '1' }])
  assert.equal(report.changed, false)
  assert.match(report.refused[0].reason, /No object matches "NoSuchControl"/)
  assert.match(report.refused[0].reason, /Hmi\.Screen\.Screen/, 'the refusal shows real keys')
})

test('a refused edit never leaks into the document', { skip: WITHOUT_PLAIN }, () => {
  const report = editHmiProperties(plain, [
    { object: 'FP_Appel_1', property: 'Top', value: '7' },
    { object: 'NoSuchControl', property: 'Top', value: '9' },
  ])
  assert.equal(report.applied.length, 1)
  assert.equal(report.refused.length, 1)
  assert.match(report.summary, /1 change\(s\).*1 refused/)
  // The refusal must not have been written anywhere: the only difference is the accepted edit.
  const diff = compareReadBack(readHmiShape('before', plain), readHmiShape('after', report.text))
  assert.equal(diff.totalChanges, 1)
})

// ---------------------------------------------------------------- the table is a measurement

test('the derived-property table names only pairs the research documented', () => {
  const pairs = HMI_DERIVED_RULES.map((rule) => `${rule.element}.${rule.derived} <- ${rule.mains.join('/')}`)
  assert.deepEqual(pairs.sort(), [
    'Hmi.Screen.IOField.FieldLength <- FormatPattern',
    'Hmi.Screen.Line.Height <- StartTop/EndTop',
    'Hmi.Screen.Line.Width <- StartLeft/EndLeft',
  ])
})

test('a numeric FormatPattern does not force FieldLength to 0', { skip: WITHOUT_RICH }, () => {
  // A pattern such as `999.9` has no `?`; the rule must decline to compute rather than assert 0.
  // The reference project has 44 such IOFields and none of them has FieldLength 0.
  const fields = locateObjects(rich).filter((object) => object.element === 'Hmi.Screen.IOField')
  for (const field of fields) {
    const pattern = field.children.find((child) => child.name === 'FormatPattern')
    if (pattern === undefined || pattern.value.includes('?')) continue
    const report = editHmiProperties(rich, [{ object: field.key, property: 'FormatPattern', value: pattern.value }])
    assert.equal(report.refused.length, 0, 'writing the same pattern back must never be refused')
    return
  }
})

