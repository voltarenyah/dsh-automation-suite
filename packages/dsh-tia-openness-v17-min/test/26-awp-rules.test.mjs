/**
 * The AWP rules engine: quoting, rendering, budget, scanning and validation.
 *
 * Why these tests exist. Every rule below comes from a sentence in the Web server function
 * manual, and every one of them fails *silently* on the CPU — a missing space inside an AWP
 * comment and a stray `:=` both compile "successfully" and produce a page that shows the wrong
 * thing. That combination is what makes a model unreliable here: it cannot read its own output
 * back to check. So each rule is pinned against the manual's own example text, and the
 * generator is then validated by the validator, which is the only closed loop available
 * without a real PLC.
 *
 * Purely static: no TIA Portal, no controller, no network.
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

const awp = await import('../lib/web/awp.js')

/**
 * A minimal page that satisfies every file-level rule, for use as a baseline.
 *
 * The tag reference is written literally (`:="DB".Member:`) and not as `&quot;`: inside HTML
 * text a bare double quote needs no escaping, and the CPU's reader matches the quotes itself.
 * Escaping them would make the reference unreadable to the compiler, which is exactly the
 * mistake `validateAwp` is there to catch.
 */
const CLEAN_PAGE = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta http-equiv="content-type" content="text/html; charset=utf-8">
<title>t</title>
</head>
<body>
<p>:="DB".Member:</p>
<!-- AWP_In_Variable Name='"DB".Written' -->
</body>
</html>
`

// ---------------------------------------------------------------- quoting

test('a tag reference is quoted the way the manual spells it', () => {
  // ":=<Varname>:" with the example list ":=\"Conveying speed\":" / ":=\"My_datablock\".bitmemory1:".
  assert.equal(awp.renderRead({ path: 'Conveying speed' }), ':="Conveying speed":')
  assert.equal(awp.renderRead({ db: 'My_datablock', path: 'bitmemory1' }), ':="My_datablock".bitmemory1:')
})

test('backslash and apostrophe in a name are escaped, and only once', () => {
  // "if the PLC tag name includes the characters \\ (backslash) or ', identify these characters
  // with the escape sequence \\\\ or \\'"
  assert.equal(awp.escapeAwpName("A'B"), "A\\'B")
  assert.equal(awp.escapeAwpName('A\\B'), 'A\\\\B')
  assert.equal(awp.escapeAwpName("A\\'B"), "A\\\\\\'B")
  assert.equal(awp.awpName({ db: "D'B", path: 'X' }), '"D\\\'B".X')
})

test('an absolute address is refused rather than emitted in a form that may be wrong', () => {
  // The manual's example uses :=%MW100: while its rule says absolute addresses take single
  // quotes; this module only emits symbolic block tags, so it says so instead of guessing.
  assert.throws(() => awp.awpName({ path: '%MW100' }), /absolute address/u)
})

// ---------------------------------------------------------------- commands

test('every comment command carries the spaces the manual calls essential', () => {
  // "AWP 命令公式中“<!--”之后的空格和“-->”之前的空格，对于命令的正确编译至关重要。"
  const rendered = [
    awp.renderInVariable([{ path: 'Tag' }]),
    awp.renderEnumDef('E', new Map([[0, 'off']])),
    awp.renderEnumRef({ path: 'Tag' }, 'E'),
    awp.renderStartFragment('f'),
    awp.renderImportFragment('f'),
  ]
  for (const text of rendered) {
    assert.match(text, /^<!-- [^ ].*[^ ] -->$/u, `"${text}" must keep both inner spaces`)
  }
})

test('commands render in the manual’s documented shape', () => {
  assert.equal(
    awp.renderInVariable([{ db: 'Data_block_1', path: 'Braking' }]),
    `<!-- AWP_In_Variable Name='"Data_block_1".Braking' -->`,
  )
  assert.equal(
    awp.renderInVariable([{ path: 'A' }, { path: 'B' }]),
    `<!-- AWP_In_Variable Name='"A"' Name='"B"' -->`,
  )
  // Enum values are ordered numerically, not by insertion, so the page is stable across runs.
  assert.equal(
    awp.renderEnumDef('Mode', new Map([[1, 'on'], [0, 'off'], [2, 'auto']])),
    `<!-- AWP_Enum_Def Name='Mode' Values='0:"off",1:"on",2:"auto"' -->`,
  )
  assert.equal(awp.renderImportFragment('nav'), `<!-- AWP_Import_Fragment Name='nav' -->`)
  assert.equal(
    awp.renderArray({ db: 'DB_Name', path: 'MyArray' }, ':=ArrayIndex: :=value:'),
    `<!-- AWP_Start_Array Name='"DB_Name".MyArray' -->:=ArrayIndex: :=value:<!-- AWP_End_Array -->`,
  )
  assert.equal(
    awp.renderStruct({ db: 'DB_Name', path: 'MyStruct' }, ':=A:'),
    `<!-- AWP_Start_Struct Name='"DB_Name".MyStruct' -->:=A:<!-- AWP_End_Struct -->`,
  )
})

test('a Write command needs one Use= per Name=, and refuses a mismatch', () => {
  assert.throws(() => awp.renderInVariable([{ path: 'A' }, { path: 'B' }], { use: ['x'] }), /one Use= per Name=/u)
  assert.equal(
    awp.renderInVariable([{ path: 'Web' }, { path: 'Plc' }], { use: ['w', 'p'] }),
    `<!-- AWP_In_Variable Name='"Web"' Use='w' Name='"Plc"' Use='p' -->`,
  )
})

// ---------------------------------------------------------------- scanning

test('read-tag areas are found and stray ":=" is separated from them', () => {
  const scan = awp.scanReadAreas('a := b;\n:="T":\nobj.x := y;')
  assert.deepEqual(
    scan.areas.map((area) => area.name),
    ['"T"'],
    'only the quoted reference is a read-tag area',
  )
  // The first lookalike runs up to the next colon and is therefore a closed (if nonsense) name;
  // the second has no colon after it at all. Both are reported, by their own rule.
  assert.deepEqual(scan.stray, [2])
  assert.deepEqual(scan.unterminated, [21], 'offset of the ":=" in "obj.x := y"')
})

test('the array loop keywords and absolute addresses count as read-tag areas', () => {
  // "utilized keywords: ArrayIndex and value" and the manual's own :=%MW100: example.
  const scan = awp.scanReadAreas(':=ArrayIndex: :=value: :=%MW100: :="DB".Arr[3]:')
  assert.deepEqual(
    scan.areas.map((area) => area.name),
    ['ArrayIndex', 'value', '%MW100', '"DB".Arr[3]'],
  )
  assert.deepEqual(scan.stray, [])
})

test('an unclosed read-tag area is reported instead of silently swallowing the rest', () => {
  const scan = awp.scanReadAreas('ok := "T"')
  assert.equal(scan.unterminated.length, 1)
  assert.equal(scan.areas.length, 0)
})

test('a CSS declaration is not mistaken for a stray assignment', () => {
  // `color: red` has no `:=`, which is the point: the rule is about `:=`, not about `:`.
  const scan = awp.scanReadAreas('td { color: red; width: 10px }')
  assert.deepEqual(scan.stray, [])
  assert.deepEqual(scan.areas, [])
})

// ---------------------------------------------------------------- validation

test('a clean page reports nothing', () => {
  const report = awp.validateAwp({ path: 'clean.html', text: CLEAN_PAGE })
  assert.deepEqual(report.problems, [])
  assert.equal(report.bytes, Buffer.byteLength(CLEAN_PAGE, 'utf8'))
})

test('a missing charset declaration is reported', () => {
  const report = awp.validateAwp({ path: 'p.html', text: '<html><body>:="T":</body></html>' })
  const rules = report.problems.map((entry) => entry.rule)
  assert.equal(rules.includes('missing_charset'), true)
  assert.equal(
    rules.every((rule) => rule === 'missing_charset'),
    true,
    'the charset is the only file-level rule this page breaks',
  )
})

test('the forbidden "]]>" sequence is reported wherever it appears', () => {
  const report = awp.validateAwp({
    path: 'p.html',
    text: CLEAN_PAGE.replace('<p>', '<p><![CDATA[x]]>'),
  })
  const problem = report.problems.find((entry) => entry.rule === 'forbidden_cdata_end')
  assert.notEqual(problem, undefined)
  assert.match(problem.message, /\]\]&gt;/u, 'the advice names the replacement')
})

test('a missing space inside an AWP comment is reported with its line and column', () => {
  const text = `${CLEAN_PAGE}<!--AWP_In_Variable Name='"X"' -->\n`
  const report = awp.validateAwp({ path: 'p.html', text })
  const problems = report.problems.filter((entry) => entry.rule === 'comment_spacing')
  assert.equal(problems.length, 1, 'one report: the space after <!-- is the missing one')
  assert.equal(problems[0].line, text.trimEnd().split('\n').length)
  assert.match(problems[0].message, /essential/u)
})

test('an unknown or mis-cased AWP command is reported instead of being ignored', () => {
  // The manual itself prints `AWP_Out_Varible` in one syntax block; the CPU does not know it.
  const typo = awp.validateAwp({ path: 'p.html', text: `${CLEAN_PAGE}<!-- AWP_Out_Varible Name='X' -->\n` })
  assert.equal(typo.problems[0].rule, 'unknown_command', 'a typo is inert, which is worth a report')
  assert.match(typo.problems[0].message, /Known commands/u)

  const lower = awp.validateAwp({ path: 'p.html', text: `${CLEAN_PAGE}<!-- awp_in_variable Name='X' -->\n` })
  assert.equal(lower.problems[0].rule, 'command_case', 'AWP commands are case-sensitive')
})

test('an unclosed array or structure block is reported at the opener', () => {
  const report = awp.validateAwp({
    path: 'p.html',
    text: `${CLEAN_PAGE}<!-- AWP_Start_Array Name='"DB".A' -->\n`,
  })
  assert.equal(report.problems[0].rule, 'unbalanced_block')
  assert.match(report.problems[0].message, /AWP_End_Array/u)
})

test('a page over the byte limit is reported with the exact size', () => {
  const filler = `<!-- ${'x'.repeat(70 * 1024)} -->`
  const report = awp.validateAwp({ path: 'big.html', text: `${CLEAN_PAGE}${filler}` })
  const problem = report.problems.find((entry) => entry.rule === 'file_too_large')
  assert.notEqual(problem, undefined)
  assert.match(problem.message, new RegExp(String(awp.AWP_LIMITS.fragmentBytes), 'u'))
  assert.match(problem.message, /planFragments/u, 'the advice names the tool that fixes it')
})

test('the limit is counted in UTF-8 bytes, not characters', () => {
  // Chinese text is three bytes per character: a page that looks small can exceed 64 KB.
  const chinese = '温'.repeat(30_000) // 90 KB of UTF-8
  const report = awp.validateAwp({ path: 'zh.html', text: `${CLEAN_PAGE}${chinese}` })
  assert.equal(report.bytes, Buffer.byteLength(`${CLEAN_PAGE}${chinese}`, 'utf8'))
  assert.equal(report.problems.some((entry) => entry.rule === 'file_too_large'), true)
})

test('a lone surrogate is caught before it becomes invalid UTF-8', () => {
  const report = awp.validateAwp({ path: 'p.html', text: `${CLEAN_PAGE}\uD83D` })
  assert.equal(report.problems[0].rule, 'not_utf8')
})

test('problemCounts summarises a report in one line', () => {
  assert.equal(awp.problemCounts([]), 'no problems')
  const report = awp.validateAwp({ path: 'p.html', text: `${CLEAN_PAGE}<!--AWP_In_Variable Name='X' --><!--x-->\n` })
  assert.match(awp.problemCounts(report.problems), /comment_spacing×1/u)
})

// ---------------------------------------------------------------- fragments

test('a page that fits is not fragmented, so nothing about it changes', () => {
  const plan = awp.planFragments(CLEAN_PAGE)
  assert.equal(plan.fragmented, false)
  assert.equal(plan.fragments.length, 1)
  assert.equal(plan.fragments[0].text, CLEAN_PAGE, 'an unmodified page compiles exactly as written')
  assert.deepEqual(plan.problems, [])
})

test('a page over the limit is split into fragments that each fit', () => {
  // ~19 bytes per reference: 5000 of them is ~100 KB, comfortably over the 64 KB limit, and
  // the rows are line-separated so the splitter has real boundaries to choose from.
  const rows = Array.from({ length: 5000 }, (_, index) => `<li>:="DB".V${index}:</li>`).join('\n')
  const text = `${CLEAN_PAGE}<ul>\n${rows}\n</ul>`
  assert.equal(Buffer.byteLength(text, 'utf8') > awp.AWP_LIMITS.fragmentBytes, true, 'the fixture is over the limit')

  const plan = awp.planFragments(text)
  assert.deepEqual(plan.problems, [])
  assert.equal(plan.fragmented, true)
  assert.equal(plan.fragments.length > 1, true)

  const limit = awp.AWP_LIMITS.fragmentBytes
  for (const fragment of plan.fragments) {
    assert.equal(fragment.bytes <= limit, true, `fragment ${fragment.index} is ${fragment.bytes} bytes`)
    assert.equal(fragment.bytes, Buffer.byteLength(fragment.text, 'utf8'), 'the reported size is the real one')
    assert.match(fragment.text, /^<!-- AWP_Start_Fragment Name='part\d+' -->\n/u)
  }

  // The pieces must reproduce the page, or the split changed what the operator sees.
  const rejoined = plan.fragments.map((fragment) => fragment.text.replace(/^<!-- AWP_Start_Fragment[^>]*-->\n/u, '')).join('')
  assert.equal(rejoined, text, 'the fragments concatenate back to the original page')
})

test('the split never cuts a read-tag area, a comment or a tag in half', () => {
  const long = `:="DB".${'M'.repeat(200)}:`
  const cuts = awp.safeCutOffsets(`<p>${long}</p>\n<!-- AWP_In_Variable Name='"X"' -->\n<p>a</p>\n`)
  const text = `<p>${long}</p>\n<!-- AWP_In_Variable Name='"X"' -->\n<p>a</p>\n`
  for (const cut of cuts) {
    const before = text.slice(0, cut)
    // A cut inside a read-tag area would leave an odd number of `:=` before an even one after.
    const opens = (before.match(/:=/gu) ?? []).length
    const closes = (before.match(/:/gu) ?? []).length
    assert.equal(opens <= closes, true, `cut at ${cut} lands inside a read-tag area`)
    assert.equal(before.lastIndexOf('<!--') <= before.lastIndexOf('-->'), true, `cut at ${cut} lands inside a comment`)
  }
})

test('an unsplittable line is reported rather than silently truncated', () => {
  // One unbreakable 70 KB token: there is no boundary the splitter may use.
  const text = `<style>${'a'.repeat(70 * 1024)}</style>`
  const plan = awp.planFragments(text)
  assert.equal(plan.fragments.length, 0)
  assert.equal(plan.problems.length, 1)
  assert.match(plan.problems[0], /no safe split point/u)
  assert.match(plan.problems[0], /<style>|data: URI/u, 'the advice names the usual cause')
})

test('an already-fragmented page over the limit is refused instead of re-fragmented', () => {
  const text = `${CLEAN_PAGE}<!-- AWP_Start_Fragment Name='x' -->\n${'y'.repeat(70 * 1024)}`
  const plan = awp.planFragments(text)
  assert.equal(plan.problems.length, 1)
  assert.match(plan.problems[0], /already fragmented/u)
})

// ---------------------------------------------------------------- dashboard

test('a generated dashboard is a complete page that passes its own validator', () => {
  const page = awp.renderDashboard({
    title: 'A 腔体温度',
    refreshSeconds: 5,
    tags: [
      { db: 'DB_CavityIO_A', path: 'Temperature.BPI_Left', label: '上模左', unit: '°C' },
      { db: 'DB_CavityIO_A', path: 'Temperature.MBI_Front', label: '下模前' },
    ],
    note: '来源：DB_CavityIO_A',
  })

  assert.match(page, /<meta http-equiv="content-type" content="text\/html; charset=utf-8">/u)
  assert.match(page, /<meta http-equiv="refresh" content="5">/u)
  assert.match(page, /:="DB_CavityIO_A"\.Temperature\.BPI_Left:/u)
  assert.match(page, /上模左/u)
  assert.match(page, /°C/u)

  // The closed loop: the generator's output must satisfy the validator, or one of them is wrong.
  const report = awp.validateAwp({ path: 'generated.html', text: page })
  assert.deepEqual(report.problems, [])
  assert.equal(report.bytes < awp.AWP_LIMITS.fragmentBytes, true)
})

test('a dashboard escapes labels, units and titles so a stray quote cannot break the page', () => {
  const page = awp.renderDashboard({
    title: 'A "quoted" <title>',
    tags: [{ db: 'DB', path: 'X', label: '<script>alert(1)</script>', unit: 'a&b' }],
  })
  assert.equal(page.includes('<script>alert(1)</script>'), false)
  assert.match(page, /&lt;script&gt;/u)
  assert.match(page, /a&amp;b/u)
  assert.deepEqual(awp.validateAwp({ path: 'g.html', text: page }).problems, [])
})

test('the rendered dashboard carries no JavaScript, so it cannot issue a write', () => {
  const page = awp.renderDashboard({
    title: 't',
    tags: [{ path: 'Tag', label: 'L' }],
    nav: [{ label: '报警', href: 'alarm.html' }],
  })
  assert.equal(/<script/iu.test(page), false)
  assert.match(page, /<a href="alarm\.html">报警<\/a>/u, 'navigation is a plain link')
})

test('a dashboard is refused when it has no tags or an unusable refresh period', () => {
  assert.throws(() => awp.renderDashboard({ title: 't', tags: [] }), /at least one tag/u)
  const tiny = awp.renderDashboard({ title: 't', tags: [{ path: 'T', label: 'L' }], refreshSeconds: 0 })
  assert.match(tiny, /content="1"/u, 'a refresh of zero seconds is clamped to one, never emitted as 0')
})
