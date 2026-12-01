/**
 * The web-server configuration judge, against the settings that actually failed.
 *
 * Every fixture here is a real snapshot from the 2026-12-01 live-PLC session or from the manual's
 * stated defaults, because the point of these rules is not to be plausible — it is to catch the
 * four mistakes that cost hours on a real machine:
 *
 *   - an HTML directory the dialog will not accept ("information is incomplete", naming no field);
 *   - `index.htm` typed against an `index.html` on disk;
 *   - fragment DB number 334, which the reference project already used for
 *     `Recipe_NextCycle_Management_Cav_A`, surfacing later as an opaque internal error on download;
 *   - a page extension outside "Files with dynamic content", where `:=` reaches the browser as text.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  DEFAULT_DYNAMIC_EXTENSIONS,
  SAFE_FRAGMENT_START,
  WEB_DB_NUMBER,
  baseNameOf,
  checkWebServerConfig,
  parseExtensions,
} from '../lib/web/config-check.js'

/** The reference CPU's settings before anyone touched them (from hardware_parameters). */
function pristineSnapshot() {
  return {
    activate: true,
    htmlDirectory: null,
    defaultHtmlPage:
      'C:\\Users\\Ansel\\Documents\\Automation\\V17\\PEI_SinoARP_SWT2_SIM\\PEI_SinoARP_Master_V4.1.3\\index.htm',
    applicationName: '',
    dynamicContent: '.htm;.html',
    webDbNumber: 333,
    fragmentDbStartNumber: 334,
    httpsOnly: false,
    automaticUpdate: true,
    updateInterval: '10',
    entryPage: '0',
  }
}

/** The same CPU after the operator fixed every blocking field. */
function workingSnapshot() {
  return {
    activate: true,
    htmlDirectory: 'C:\\Users\\Ansel\\dsh-automation-suite\\web-pages\\pei-alarm',
    defaultHtmlPage: 'index.html',
    applicationName: 'pei-alarm',
    dynamicContent: '.htm;.html',
    webDbNumber: 333,
    fragmentDbStartNumber: 2000,
    httpsOnly: false,
    automaticUpdate: true,
    updateInterval: '10',
    entryPage: '0',
  }
}

/** Finds a finding by rule, or `undefined`. */
function finding(report, rule) {
  return report.findings.find((entry) => entry.rule === rule)
}

test('the twelve-attribute snapshot is judged in one pass and the fixed one passes', () => {
  const before = checkWebServerConfig(pristineSnapshot(), {
    directoryFiles: ['index.html'],
    usedDbNumbers: [334, 528],
  })
  assert.equal(before.ok, false, 'the pristine snapshot must not be called ready')
  assert.equal(before.worst, 'error')

  const after = checkWebServerConfig(workingSnapshot(), {
    directoryFiles: ['index.html'],
    usedDbNumbers: [333, 334, 528],
  })
  assert.equal(after.ok, true, 'the working snapshot must pass: it is what the live PLC runs')
  assert.equal(after.worst, 'note', 'the remaining findings are notes, not blockers')
  // The two notes that always apply: HTTP allowed, and no browser auto-refresh for user pages.
  assert.ok(finding(after, 'https_only_off'), 'HTTP being allowed is worth noting (the API needs https)')
  assert.ok(finding(after, 'update_interval'), 'user pages do not refresh by themselves')
})

test('the fragment DB number collides with a real block and says which one', () => {
  const report = checkWebServerConfig(pristineSnapshot(), { usedDbNumbers: [334] })
  const collision = finding(report, 'fragment_db_number_collides')
  assert.ok(collision, 'DB 334 is in use on the reference project, so this must fire')
  assert.equal(collision.severity, 'error')
  assert.equal(collision.current, '334')
  assert.match(collision.message, /DB 334 already exists/u)
  assert.match(collision.fix ?? '', /Fragment DB start number/u, 'the fix must name the dialog field')
  assert.equal(report.ok, false)
})

test('a collision above the start number is reported even when the start itself is free', () => {
  // Fragments are allocated upwards from the start number, so a used DB at 600 sits inside the
  // range a start at 500 draws from. That is not certain to break — the fragments may fit in the
  // gaps — so it is a warning that names the occupied numbers rather than a flat error.
  const snapshot = { ...workingSnapshot(), fragmentDbStartNumber: 500 }
  const report = checkWebServerConfig(snapshot, { usedDbNumbers: [600] })
  const low = finding(report, 'fragment_db_number_low')
  assert.ok(low, 'a start number with occupied numbers above it is not safe')
  assert.equal(low.severity, 'warning')
  assert.match(low.message, /600/u, 'the occupied numbers must be named, not just counted')
  assert.equal(report.ok, true, 'the start itself is free, so nothing is certain to break')
})

test('the safe threshold itself counts as safe', () => {
  const snapshot = { ...workingSnapshot(), fragmentDbStartNumber: SAFE_FRAGMENT_START }
  const report = checkWebServerConfig(snapshot, { usedDbNumbers: [1200] })
  assert.equal(
    finding(report, 'fragment_db_number_low'),
    undefined,
    'at the documented safe threshold the check must go quiet, so the constant means what it says',
  )
})

test('a low but free fragment number is a warning, not an error', () => {
  const snapshot = { ...workingSnapshot(), fragmentDbStartNumber: 400 }
  const report = checkWebServerConfig(snapshot, { usedDbNumbers: [10, 20] })
  const low = finding(report, 'fragment_db_number_low')
  assert.ok(low)
  assert.equal(low.severity, 'warning')
  assert.equal(report.ok, true, 'nothing blocks the workflow, but the choice is fragile')
  assert.match(low.message, new RegExp(String(SAFE_FRAGMENT_START), 'u'))
})

test('the default page that is not in the directory names the closest real file', () => {
  // The exact failure: `index.htm` typed, `index.html` on disk. The dialog said only
  // "information is incomplete" and highlighted nothing.
  const snapshot = { ...workingSnapshot(), defaultHtmlPage: 'index.htm' }
  const report = checkWebServerConfig(snapshot, { directoryFiles: ['index.html'] })
  const mismatch = finding(report, 'default_page_not_in_directory')
  assert.ok(mismatch, 'a page name that does not exist must be caught before Generate blocks')
  assert.equal(mismatch.severity, 'error')
  assert.equal(mismatch.current, 'index.htm')
  assert.equal(mismatch.expected, 'index.html', 'the closest real file is the whole point of the finding')
  assert.match(mismatch.message, /extension differs/u)
})

test('a default page that is set but not on this machine is not called wrong', () => {
  // Without a directory listing there is nothing to compare against; inventing a failure here
  // would make the tool unusable from a machine that is not the engineering station.
  const report = checkWebServerConfig(workingSnapshot())
  assert.equal(finding(report, 'default_page_not_in_directory'), undefined)
  assert.equal(report.ok, true)
})

test('an absolute default page path is compared by its file name', () => {
  const snapshot = {
    ...pristineSnapshot(),
    defaultHtmlPage: 'C:\\pages\\pei\\index.html',
  }
  const report = checkWebServerConfig(snapshot, { directoryFiles: ['index.html'] })
  assert.equal(
    finding(report, 'default_page_not_in_directory'),
    undefined,
    'TIA stores the absolute path the browse button produced, so it must be reduced to a file name',
  )
  assert.equal(baseNameOf('C:\\pages\\pei\\index.html'), 'index.html')
  assert.equal(baseNameOf('/var/pages/index.htm'), 'index.htm')
})

test('a disabled web server is the first error and blocks everything else', () => {
  const report = checkWebServerConfig({ ...workingSnapshot(), activate: false }, { directoryFiles: ['index.html'] })
  assert.equal(report.ok, false)
  assert.equal(report.findings[0]?.rule, 'webserver_disabled', 'the root cause must lead the list')
  assert.match(report.findings[0].fix ?? '', /Activate web server/u)
})

test('an unset HTML directory is an error for the dialog and only a warning for Openness', () => {
  const snapshot = { ...workingSnapshot(), htmlDirectory: null }

  const forDialog = checkWebServerConfig(snapshot, {}, { requireUiReady: true })
  assert.equal(finding(forDialog, 'html_directory_missing')?.severity, 'error')

  const forOpenness = checkWebServerConfig(snapshot, {}, { requireUiReady: false })
  assert.equal(
    finding(forOpenness, 'html_directory_missing')?.severity,
    'warning',
    'the four-argument overload passes the directory explicitly, so the field may stay empty',
  )
})

test('a page extension outside the dynamic list is an error naming the extension', () => {
  const report = checkWebServerConfig(workingSnapshot(), { awpPageExtensions: ['xhtml'] })
  const missing = finding(report, 'dynamic_content_extension_missing')
  assert.ok(missing)
  assert.equal(missing.severity, 'error')
  assert.match(missing.message, /\.xhtml/u)
  assert.match(missing.fix ?? '', /Files with dynamic content/u)
})

test('the default page extension is itself checked against the dynamic list', () => {
  const report = checkWebServerConfig({ ...workingSnapshot(), dynamicContent: '.htm' }, {})
  const wrong = finding(report, 'default_page_wrong_extension')
  assert.ok(wrong, 'a .html page with only .htm compiled would deliver its := verbatim')
  assert.equal(wrong.severity, 'error')
})

test('an empty dynamic list falls back to the documented defaults', () => {
  assert.deepEqual(parseExtensions('.htm;.html'), ['htm', 'html'])
  assert.deepEqual(parseExtensions(' .HTM ; .xhtml '), ['htm', 'xhtml'])
  assert.deepEqual(parseExtensions(''), [])
  assert.deepEqual(parseExtensions(null), [])
  // An empty attribute means "TIA default", not "nothing compiled".
  const report = checkWebServerConfig({ ...workingSnapshot(), dynamicContent: '' }, { awpPageExtensions: ['html'] })
  assert.equal(finding(report, 'dynamic_content_extension_missing'), undefined)
  assert.deepEqual(DEFAULT_DYNAMIC_EXTENSIONS, ['htm', 'html'])
})

test('changing the Web DB number is a warning because the manual fixes it at 333', () => {
  const report = checkWebServerConfig({ ...workingSnapshot(), webDbNumber: 400 })
  const changed = finding(report, 'web_db_number_changed')
  assert.ok(changed)
  assert.equal(changed.severity, 'warning', 'it still works until the next download, so not an error')
  assert.equal(changed.expected, String(WEB_DB_NUMBER))
  assert.match(changed.message, /W#16#007F/u, 'quote the RET_VAL the manual names')
})

test('an empty application name is a note that explains the URL shape', () => {
  const report = checkWebServerConfig({ ...workingSnapshot(), applicationName: '' })
  const empty = finding(report, 'application_name_empty')
  assert.ok(empty)
  assert.equal(empty.severity, 'note', 'a page at the root works; only the URL differs')
  assert.match(empty.message, /\/awp\//u)
})

test('every finding carries a field and one actionable sentence', () => {
  const report = checkWebServerConfig(
    {
      activate: false,
      htmlDirectory: null,
      defaultHtmlPage: null,
      applicationName: '',
      dynamicContent: '.htm',
      webDbNumber: 400,
      fragmentDbStartNumber: 334,
      httpsOnly: true,
      automaticUpdate: false,
      updateInterval: '10',
      entryPage: '1',
    },
    { usedDbNumbers: [334], awpPageExtensions: ['html'] },
  )

  for (const entry of report.findings) {
    assert.ok(entry.field.length > 0, `${entry.rule} must name the field`)
    assert.ok(entry.message.endsWith('.'), `${entry.rule} message must be one sentence`)
    assert.ok(entry.severity === 'error' || entry.severity === 'warning' || entry.severity === 'note')
  }

  // Errors lead, notes trail: a reader stops at the first finding that explains the symptom.
  const severities = report.findings.map((entry) => entry.severity)
  const firstNote = severities.indexOf('note')
  const lastError = severities.lastIndexOf('error')
  if (firstNote >= 0 && lastError >= 0) assert.ok(lastError < firstNote, 'errors must sort before notes')
})

test('the verdict counts errors and warnings separately', () => {
  const report = checkWebServerConfig({ ...workingSnapshot(), webDbNumber: 400, activate: false })
  assert.match(report.summary, /^1 setting\(s\) block/u)
  assert.match(report.summary, /1 more will bite later/u)
  assert.equal(report.ok, false)
})
