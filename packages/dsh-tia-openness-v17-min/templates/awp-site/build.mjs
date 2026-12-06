/**
 * Builds the demo AWP site: four pages, one sidebar, no external files.
 *
 * Why a script and not a folder of HTML: every page repeats the same ~7 KB of chrome, and the
 * sidebar has to be identical on all of them or the "you are here" marker drifts. Generating
 * the set from one navigation definition is the only way to keep that honest — edit `NAV`
 * once and every page follows.
 *
 * What it writes is not the final deliverable: the `:=`tag`:` placeholders stay in the file.
 * The CPU substitutes them when the page is requested. Do not "test" the page by opening it
 * from disk — you will see the raw placeholders, and that is correct.
 *
 * Usage:
 *   node build.mjs                      # writes ./out
 *   node build.mjs --out <dir>          # writes elsewhere, e.g. the CPU's HTML directory
 *   node build.mjs --out <dir> --preview # also fills each placeholder with a sample value
 */

import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))

// The renderer ships with the plugin. Adjust this one path if you move the script.
const { renderSitePage, chromeBytes } = await import(
  pathToFileURL(join(here, '..', '..', 'lib', 'web', 'template.js')).href
)

// ---------------------------------------------------------------- the site

/** The one DB that is actually readable from a web page on the reference project. */
const BLOCK = 'ReadProgramAlarm_DB'

/** Sidebar, top to bottom. Every page renders all of it. */
const NAV = [
  {
    label: 'Overview',
    links: [
      { label: 'Line status', href: 'index.html' },
      { label: 'Alarms', href: 'alarms.html' },
    ],
  },
  {
    label: 'Diagnostics',
    links: [
      { label: 'Alarm buffer', href: 'buffer.html' },
      { label: 'Members', href: 'members.html' },
    ],
  },
]

/**
 * Value-to-text maps, declared on every page that uses them.
 *
 * Each page is an independent file: a map declared only on the page you happen to be editing
 * is missing everywhere else, and the other pages silently render the raw number.
 */
const ENUMS = [
  {
    name: 'OPERATE_MODE',
    values: { 0: 'Setup', 1: 'Manual', 2: 'Step', 3: 'Automatic' },
  },
  { name: 'ALARM_STATE', values: { 0: 'Idle', 1: 'Active', 2: 'Acknowledged', 3: 'Gone' } },
  { name: 'ONOFF', values: { 0: 'Off', 1: 'On' } },
]

/** Which maps each page needs. Declaring all three everywhere costs ~90 B per page. */
const ALL = ENUMS

const layout = (active) => ({
  brand: 'PEI SinoARP',
  tagline: 'SWT2 · Line A',
  active,
  groups: NAV,
})

const PAGES = [
  {
    file: 'index.html',
    title: 'Line status',
    kicker: 'PEI SinoARP · SWT2',
    subtitle: 'The values an operator checks at the start of a shift.',
    refreshSeconds: 5,
    note: 'Read by the CPU on each request; the page refreshes itself every 5 s.',
    sections: [
      {
        title: 'Mode',
        items: [
          { path: 'OperateMode', label: 'Operate mode', enumRef: 'OPERATE_MODE' },
          { path: 'State', label: 'Alarm state', enumRef: 'ALARM_STATE' },
          { path: 'PRIO', label: 'Active priority', hint: '0 = nothing pending' },
        ],
      },
      {
        title: 'Current message',
        items: [
          { path: 'AlarmText1', label: 'Alarm text 1', kind: 'text' },
          { path: 'AlarmText2', label: 'Alarm text 2', kind: 'text' },
        ],
      },
    ],
  },
  {
    file: 'alarms.html',
    title: 'Alarms',
    kicker: 'PEI SinoARP · Diagnostics',
    subtitle: 'Program diagnostics from the running PLC, newest slot first.',
    refreshSeconds: 5,
    note: 'An empty message means that slot holds no alarm.',
    sections: [
      {
        title: 'Messages',
        items: [
          { path: 'AlarmText1', label: 'Alarm text 1', kind: 'text' },
          { path: 'AlarmText2', label: 'Alarm text 2', kind: 'text' },
        ],
      },
      {
        title: 'Classification',
        items: [
          { path: 'PRIO', label: 'Priority', hint: 'higher is more urgent' },
          { path: 'State', label: 'State', enumRef: 'ALARM_STATE' },
          { path: 'OperateMode', label: 'Operate mode', enumRef: 'OPERATE_MODE' },
        ],
      },
    ],
  },
  {
    file: 'buffer.html',
    title: 'Alarm buffer',
    kicker: 'PEI SinoARP · Diagnostics',
    subtitle: 'The two handshakes that drive the alarm instance.',
    refreshSeconds: 10,
    note: 'These members are flagged web-accessible in the block; only the five on the other pages have been measured end to end.',
    sections: [
      {
        title: 'Handshake',
        items: [
          { path: 'startAlarmWatcher', label: 'Start watcher', enumRef: 'ONOFF' },
          { path: 'startAlarmBuffer', label: 'Start buffer', enumRef: 'ONOFF' },
        ],
      },
      {
        title: 'Identity',
        items: [
          { path: 'ProducerID', label: 'Producer ID' },
          { path: 'ID_1', label: 'ID 1' },
          { path: 'ID_2', label: 'ID 2' },
        ],
      },
    ],
  },
  {
    file: 'members.html',
    title: 'Members',
    kicker: 'PEI SinoARP · Reference',
    subtitle: 'Every member this page set reads, and what it means.',
    note: 'A reference sheet: it tells you which DB members the other pages depend on.',
    sections: [
      {
        title: 'Read paths',
        items: [
          { path: 'OperateMode', label: 'Operate mode', enumRef: 'OPERATE_MODE' },
          { path: 'State', label: 'Alarm state', enumRef: 'ALARM_STATE' },
          { path: 'PRIO', label: 'Priority' },
          { path: 'ProducerID', label: 'Producer ID' },
        ],
      },
      {
        title: 'Strings',
        items: [
          { path: 'AlarmText1', label: 'Alarm text 1', kind: 'text' },
          { path: 'AlarmText2', label: 'Alarm text 2', kind: 'text' },
        ],
      },
    ],
  },
]

/** Sample values for `--preview`. Only used to eyeball the design; never deployed. */
const SAMPLE = {
  OperateMode: 'Automatic',
  State: 'Active',
  PRIO: '2',
  AlarmText1: 'Cavity A: preheat below setpoint',
  AlarmText2: 'Waiting for cycle start',
  startAlarmWatcher: 'On',
  startAlarmBuffer: 'Off',
  ProducerID: '1',
  ID_1: '128',
  ID_2: '0',
}

function substitute(html) {
  let out = html
  for (const [member, value] of Object.entries(SAMPLE)) {
    const reference = `:="${BLOCK}".${member}:`
    // The CPU HTML-escapes whatever the tag contains, so mirror that here.
    const escaped = value
      .replace(/&/gu, '&amp;')
      .replace(/</gu, '&lt;')
      .replace(/>/gu, '&gt;')
      .replace(/"/gu, '&quot;')
      .replace(/'/gu, '&#x27;')
    out = out.split(reference).join(escaped)
  }
  // Enum references render the mapped word; the sample already used the word, so the raw
  // substitution above is enough for a visual check.
  return out
}

// ---------------------------------------------------------------- main

const args = process.argv.slice(2)
const outIndex = args.indexOf('--out')
const outDir = resolve(outIndex === -1 ? join(here, 'out') : args[outIndex + 1])
const preview = args.includes('--preview')

let total = 0
for (const page of PAGES) {
  const sections = page.sections.map((section) => ({
    ...section,
    items: section.items.map((item) => ({ ...item, db: BLOCK })),
  }))
  const html = renderSitePage({
    title: page.title,
    kicker: page.kicker,
    subtitle: page.subtitle,
    layout: layout(page.file),
    enums: ALL,
    sections,
    refreshSeconds: page.refreshSeconds,
    note: page.note,
  })
  const target = join(outDir, page.file)
  mkdirSync(dirname(target), { recursive: true })
  writeFileSync(target, preview ? substitute(html) : html, 'utf8')
  const bytes = Buffer.byteLength(html, 'utf8')
  total += bytes
  const count = sections.reduce((sum, s) => sum + s.items.length, 0)
  console.log(`${page.file.padEnd(14)} ${String(bytes).padStart(6)} B  ${count} values`)
}

console.log(`\nchrome per page : ${chromeBytes(layout('index.html'))} B`)
console.log(`whole site      : ${total} B  (per-file limit 512 KB, cache 1 MB)`)
console.log(`written to      : ${outDir}`)
if (!preview) {
  console.log('\nThe := placeholders are intentional. The CPU fills them in; opening the file')
  console.log('from disk shows the raw placeholders, which is correct. Use --preview to eyeball it.')
}
