/**
 * The sidebar template (`src/web/template.ts`).
 *
 * What this file has to prove, and why each one is a real failure rather than a style note:
 *
 *   1. The page is self-contained. The CPU serves pages out of data blocks, so an external
 *      stylesheet or script is a request nothing can answer — measured as an "anonymous 200
 *      redirect stub" that looks like success. No `<link>`, no `<script src>`, no `url()`.
 *   2. The sidebar is in every page and marks exactly one link current. A page set whose nav
 *      silently loses its "you are here" is worse than no nav, because the operator cannot
 *      tell a stale page from a live one.
 *   3. Values stay AWP reads. The whole point of the layout is that it carries real numbers
 *      with no JavaScript, so every value must still be a `:=`<tag>`:` substitution.
 *   4. The page passes the AWP validator. A pretty page that does not compile is the one
 *      outcome this project keeps having to guard against.
 *   5. The chrome fits the budget. It is repeated in every page, so its size is multiplied by
 *      the number of pages — the one place where the 64 KB fragment limit can actually bite.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import { AWP_LIMITS, problemCounts, validateAwp } from '../lib/web/awp.js'
import { chromeBytes, renderSitePage } from '../lib/web/template.js'

const LAYOUT = {
  brand: 'PEI SinoARP',
  tagline: 'SWT2 · Line A',
  active: 'alarm.html',
  groups: [
    {
      label: 'Overview',
      links: [
        { label: 'Line status', href: 'index.html' },
        { label: 'Alarms', href: 'alarm.html' },
      ],
    },
    {
      label: 'Process',
      links: [{ label: 'Cavity A', href: 'cavity-a.html' }],
    },
  ],
}

/** A page with one value of each kind, so both card shapes are exercised. */
function page(overrides = {}) {
  return {
    title: 'Alarms',
    subtitle: 'Active program diagnostics.',
    layout: LAYOUT,
    sections: [
      {
        title: 'Messages',
        items: [
          { db: 'ReadProgramAlarm_DB', path: 'AlarmText1', label: 'Alarm 1', kind: 'text' },
        ],
      },
      {
        title: 'Severity',
        items: [
          { db: 'ReadProgramAlarm_DB', path: 'PRIO', label: 'Priority', unit: '' },
          { db: 'ReadProgramAlarm_DB', path: 'State', label: 'State' },
        ],
      },
    ],
    note: 'Read by the CPU on each request.',
    ...overrides,
  }
}

test('the page carries its own CSS and asks the CPU for nothing', () => {
  const html = renderSitePage(page())

  // A <link rel=stylesheet>, a <script src>, or any url() would be a second request. The
  // manual tells you to copy "associated source files" into the directory but never says what
  // GenerateBlocks does with them, and pages are served from data blocks, so none of those
  // requests can be answered. This is the constraint that forces the CSS inline.
  assert.doesNotMatch(html, /<link\b/iu)
  assert.doesNotMatch(html, /<script\b/iu)
  assert.doesNotMatch(html, /url\s*\(/iu)
  assert.doesNotMatch(html, /@import/iu)
  assert.doesNotMatch(html, /src\s*=/iu)

  // The stylesheet is present, and inline.
  assert.match(html, /<style>[\s\S]{2000,}<\/style>/u)
})

test('the sidebar appears on every page, with exactly one current link', () => {
  const html = renderSitePage(page())

  // Every link, in order, no matter which page is being rendered: a nav that only lists the
  // siblings of the current page would hide the way back.
  for (const label of ['Line status', 'Alarms', 'Cavity A']) {
    assert.match(html, new RegExp(`>${label}</span>`, 'u'))
  }
  for (const group of ['Overview', 'Process']) {
    assert.match(html, new RegExp(`class="grp">${group}<`, 'u'))
  }

  // Exactly one link is marked current, and it is the one named by `active`.
  const current = html.match(/class="itm on"[^>]*href="([^"]+)"/u)
  assert.notEqual(current, null)
  assert.equal(current[1], 'alarm.html')
  assert.equal((html.match(/class="itm on"/gu) ?? []).length, 1)

  // Switching pages moves the marker rather than dropping it.
  const other = renderSitePage(page({ layout: { ...LAYOUT, active: 'cavity-a.html' } }))
  assert.equal(other.match(/class="itm on"[^>]*href="([^"]+)"/u)[1], 'cavity-a.html')
})

test('a layout with no active page marks nothing rather than guessing', () => {
  const html = renderSitePage(page({ layout: { ...LAYOUT, active: undefined } }))
  assert.equal((html.match(/class="itm on"/gu) ?? []).length, 0)
})

test('every value is still a server-side read, in both card shapes', () => {
  const html = renderSitePage(page())

  // Metric cards and text cards both render through renderRead, so the substitution the CPU
  // performs is the same one the flat dashboard already proved works.
  assert.match(html, /:="ReadProgramAlarm_DB"\.AlarmText1:/u)
  assert.match(html, /:="ReadProgramAlarm_DB"\.PRIO:/u)
  assert.match(html, /:="ReadProgramAlarm_DB"\.State:/u)

  // No JavaScript and no client-side templating: the only dynamic thing is the substitution.
  assert.doesNotMatch(html, /\baddEventListener\b/u)
  assert.doesNotMatch(html, /\bfetch\s*\(/u)
})

test('a generated page passes the AWP validator', () => {
  const html = renderSitePage(page())
  const report = validateAwp({ path: 'alarm.html', text: html })
  assert.deepEqual(
    report.problems,
    [],
    `the template emits an invalid page: ${problemCounts(report.problems)}`,
  )
})

test('the chrome fits the fragment budget with room for the values', () => {
  const chrome = chromeBytes(LAYOUT)
  // The whole page has to be cut into fragments under 64 KB. The chrome is the part that
  // cannot be split, so it is the part with a hard ceiling.
  assert.ok(chrome < AWP_LIMITS.fragmentBytes / 4, `chrome is ${chrome} B, too much of the budget`)

  // And it scales with the nav, so a caller can budget a large site before generating it.
  const small = chromeBytes({ brand: 'x', groups: [] })
  assert.ok(chrome > small, 'a longer nav must cost more than an empty one')
})

test('a page with no values is refused instead of rendering an empty shell', () => {
  assert.throws(() => renderSitePage(page({ sections: [] })), /at least one section/u)
  assert.throws(
    () => renderSitePage(page({ sections: [{ title: 'Empty', items: [] }] })),
    /at least one value/u,
  )
})

test('labels and notes are escaped, so a tag name cannot become markup', () => {
  const html = renderSitePage(
    page({
      title: '<script>alert(1)</script>',
      note: 'a & b < c',
      sections: [
        {
          title: 'X & Y',
          items: [{ docPath: '', path: 'P', label: '<b>bold</b>', kind: 'text' }].map(
            ({ docPath, ...rest }) => ({ db: 'D', ...rest }),
          ),
        },
      ],
    }),
  )
  assert.doesNotMatch(html, /<script>/u)
  assert.match(html, /&lt;script&gt;/u)
  assert.match(html, /a &amp; b &lt; c/u)
  assert.match(html, /X &amp; Y/u)
  assert.match(html, /&lt;b&gt;bold&lt;\/b&gt;/u)
})

test('the number of columns a card spans is controllable, and text cards default wide', () => {
  const html = renderSitePage(
    page({
      sections: [
        {
          items: [
            { db: 'D', path: 'A', label: 'narrow' },
            { db: 'D', path: 'B', label: 'explicit', span: 2 },
            { db: 'D', path: 'C', label: 'message', kind: 'text' },
          ],
        },
      ],
    }),
  )
  assert.equal((html.match(/class="card"/gu) ?? []).length, 1)
  assert.equal((html.match(/class="card w"/gu) ?? []).length, 1)
  assert.equal((html.match(/class="card t w"/gu) ?? []).length, 1)
})

test('a plain PLC tag renders without a block prefix', () => {
  const html = renderSitePage(
    page({ sections: [{ items: [{ path: 'MyTag', label: 'Plain' }] }] }),
  )
  assert.match(html, /:="MyTag":/u)
  assert.doesNotMatch(html, /"undefined"/u)
})

test('an enum map turns a code into text, and an undeclared reference is refused', () => {
  const html = renderSitePage(
    page({
      enums: [{ name: 'MODE', values: { 0: 'Setup', 3: 'Automatic' } }],
      sections: [
        {
          items: [
            { db: 'ReadProgramAlarm_DB', path: 'OperateMode', label: 'Mode', enumRef: 'MODE' },
            { db: 'ReadProgramAlarm_DB', path: 'PRIO', label: 'Priority' },
          ],
        },
      ],
    }),
  )

  // The definition appears once, and the reference names the tag it applies to.
  assert.equal((html.match(/AWP_Enum_Def/gu) ?? []).length, 1)
  assert.match(html, /AWP_Enum_Def Name='MODE' Values='0:"Setup",3:"Automatic"'/u)
  assert.match(html, /AWP_Enum_Ref Name='"ReadProgramAlarm_DB"\.OperateMode' Enum='MODE'/u)

  // The reference comes before the read it modifies: the CPU walks the page top-down, so a
  // reference that arrives after the substitution would change nothing and fail silently.
  const ref = html.indexOf('AWP_Enum_Ref')
  const read = html.indexOf(':="ReadProgramAlarm_DB".OperateMode:')
  assert.ok(ref !== -1 && read !== -1 && ref < read, 'the enum reference must precede the read')

  // The page still validates, and the unmapped value is untouched.
  assert.deepEqual(validateAwp({ path: 'p.html', text: html }).problems, [])
  assert.match(html, /:="ReadProgramAlarm_DB"\.PRIO:/u)

  // A reference with no definition would render a bare number with no sign that a mapping was
  // expected, so it is refused instead.
  assert.throws(
    () =>
      renderSitePage(
        page({ sections: [{ items: [{ db: 'D', path: 'P', label: 'L', enumRef: 'NOPE' }] }] }),
      ),
    /does not declare/u,
  )
})

test('duplicate or malformed enum definitions are refused', () => {
  const dup = () =>
    renderSitePage(
      page({
        enums: [
          { name: 'X', values: { 0: 'a' } },
          { name: 'X', values: { 1: 'b' } },
        ],
      }),
    )
  assert.throws(dup, /declared twice/u)

  assert.throws(
    () => renderSitePage(page({ enums: [{ name: 'has space', values: { 0: 'a' } }] })),
    /not a usable/u,
  )
})

test('the shipped demo site has no dead links and no orphaned pages', async () => {
  // A renamed page leaves the old file behind and the nav pointing at a page that is not
  // there. The operator gets a 404 from the CPU with no hint that the nav was the problem,
  // so this is checked rather than trusted.
  //
  // The site is built here rather than read from `templates/awp-site/out/`, because that
  // directory is gitignored — a fresh checkout would have no files to check, and the test
  // would pass over an empty set.
  const { execFileSync } = await import('node:child_process')
  const { mkdtempSync, readdirSync, readFileSync, rmSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')

  const out = mkdtempSync(join(tmpdir(), 'awp-site-'))
  try {
    const script = new URL('../templates/awp-site/build.mjs', import.meta.url).pathname.replace(
      /^\/([A-Za-z]:)/u,
      '$1',
    )
    execFileSync(process.execPath, [script, '--out', out], { stdio: 'pipe' })

    const files = readdirSync(out).filter((name) => name.endsWith('.html'))
    assert.ok(files.length > 0, 'the demo site generated no pages')

    const linked = new Set()
    for (const file of files) {
      const html = readFileSync(join(out, file), 'utf8')
      for (const href of html.matchAll(/class="itm[^"]*" href="([^"]+)"/gu)) {
        linked.add(href[1])
      }
    }

    // Every page must be reachable from the nav, and every nav link must resolve to a page.
    assert.deepEqual(
      [...linked].sort(),
      [...files].sort(),
      'the nav and the generated files disagree: ' +
        `linked=${[...linked].sort().join(',')} files=${[...files].sort().join(',')}`,
    )

    // And every page carries the same nav, so no page is a dead end.
    for (const file of files) {
      const html = readFileSync(join(out, file), 'utf8')
      assert.equal(
        (html.match(/class="itm on"/gu) ?? []).length,
        1,
        `${file} must mark exactly one nav link current`,
      )
      // Each generated page must also be a valid AWP page: this is the check that ties the
      // shipped content to the rules, not just the renderer's unit cases.
      assert.deepEqual(
        validateAwp({ path: file, text: html }).problems,
        [],
        `${file} does not pass the AWP validator`,
      )
    }
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

