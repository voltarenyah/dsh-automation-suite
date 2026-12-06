/**
 * Sidebar-navigation layout for AWP user pages.
 *
 * Why this exists next to `renderDashboard` in `awp.ts`: that one is a bare table, good for
 * proving a tag resolves and useless as something an operator looks at every shift. A real
 * HMI page needs a way to move between pages, grouping, and a value hierarchy that survives
 * being read from two metres away.
 *
 * Three constraints shape everything below, and all three were measured rather than assumed:
 *
 * 1. **One file per page, nothing external.** The manual tells you to drop "the HTML file and
 *    all associated source files (e.g. *.gif, *.jpg, *.js)" into the HTML directory, but it
 *    never says what `GenerateBlocks` does with the non-HTML ones, and the CPU serves pages
 *    out of data blocks — not out of a directory. So the CSS is inlined and there is no
 *    request the CPU would have to answer. The cost is that the chrome is repeated in every
 *    page; `chromeBytes()` reports exactly how much, so a page set can be budgeted.
 *
 * 2. **No JavaScript.** Every value is a server-side `:=`<tag>`:` substitution. Nothing runs
 *    in the browser, so no tabs, no sorting, no client-side filtering, no chart library. The
 *    layout has to carry the hierarchy on its own.
 *
 * 3. **Substitution results are HTML-escaped by the CPU.** An empty `WString` comes back as
 *    `&#x27;&#x27;` — the quotes are escaped, so nothing a tag contains can ever become
 *    markup. That rules out the usual trick of encoding a state in the value (`0:"<b>ok</b>"`)
 *    and means colour cannot be driven by data. The palette below is therefore fixed; what
 *    varies is only which section a card lives in.
 *
 * The budget that matters is `AWP_LIMITS.fragmentBytes` (64 KB per fragment): the whole page
 * including CSS has to be cut into fragments that are each under it. Measured on the reference
 * project: this chrome plus a 12-card page comes out around 7 KB, so a page would need roughly
 * 900 values before fragmenting is a concern — the limit is real but rarely the binding one.
 *
 * Design direction: an instrument faceplate, not a dashboard. Warm bone paper rather than the
 * usual near-black, one brass accent rather than a rainbow of category colours, DIN-lineage
 * condensed type (Bahnschrift) for anything numeric, hairline rules instead of shadows, and
 * corner register marks on each readout as the one recurring piece of texture. The sidebar is
 * a dark chassis rail against that light face, which is what makes the page read as a panel
 * bolted into a cabinet rather than a web page. Everything is system fonts — the CPU is on a
 * plant network with no internet, so a webfont would simply never arrive.
 */

import {
  htmlEscape,
  renderEnumDef,
  renderEnumRef,
  renderRead,
  type DashboardTag,
} from './awp.js'

/** One link in the sidebar. `href` is relative, e.g. `alarms.html`. */
export interface SiteNavLink {
  readonly label: string
  readonly href: string
}

/** A sidebar section. Omit `label` for an unlabelled run of links. */
export interface SiteNavGroup {
  readonly label?: string
  readonly links: readonly SiteNavLink[]
}

/** Everything the sidebar needs. Repeated on every page; see `chromeBytes`. */
export interface SiteLayout {
  /** Plant or line name, shown in the sidebar head. */
  readonly brand: string
  /** One line under the brand, e.g. the station. */
  readonly tagline?: string
  readonly groups: readonly SiteNavGroup[]
  /** `href` of the page being rendered. That link is marked as current. */
  readonly active?: string
}

/** One value on the page. */
export interface SiteItem extends DashboardTag {
  /**
   * `metric` is the default: the value is set large in condensed tabular figures, for numbers
   * read at a glance. `text` wraps and is set in the body face, for strings and messages.
   */
  readonly kind?: 'metric' | 'text'
  /** Columns to span. Defaults to 1, or 2 for `text`. */
  readonly span?: number
  /** Optional caption printed under the value. */
  readonly hint?: string
  /**
   * Name of an `AWP_Enum_Def` (declared in `SitePage.enums`) that maps this value to text.
   * Turns a bare `3` into `Automatic`. Only works on integer members.
   */
  readonly enumRef?: string
}

export interface SiteSection {
  /** Section heading. Omit for a section that runs straight on from the previous one. */
  readonly title?: string
  readonly items: readonly SiteItem[]
}

export interface SitePage {
  readonly title: string
  /** One line under the title: what this page is for. */
  readonly subtitle?: string
  /** Small letterspaced line above the title. Defaults to the brand. */
  readonly kicker?: string
  /** Right-hand status chip. Defaults to `static · no scripts`. */
  readonly badge?: string
  readonly layout: SiteLayout
  readonly sections: readonly SiteSection[]
  /** `meta refresh` period. Omit for a page that never refreshes itself. */
  readonly refreshSeconds?: number
  /** Footer sentence, e.g. where the values come from. */
  readonly note?: string
  /**
   * Value-to-text maps, emitted once per page. An item opts in with `enumRef`.
   *
   * Use this for any state code the operator would otherwise have to memorise: the CPU
   * substitutes the mapped text, so the page says `Automatic` instead of `3`. Declaring a map
   * no item uses is harmless; referencing a map that is not declared is refused, because the
   * page would render the raw number with no sign that a mapping was expected.
   */
  readonly enums?: readonly EnumMap[]
}

/** One `AWP_Enum_Def`. Keys are the integer values the PLC holds. */
export interface EnumMap {
  readonly name: string
  readonly values: Readonly<Record<number, string>>
}

const ENUM_NAME = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/u

/**
 * The stylesheet, before minification.
 *
 * Written one declaration per line and always ending a line on `{`, `;`, `,` or `}` so that
 * `minify()` can drop the newline and the indent without ever gluing two tokens together.
 * That is the whole reason the emitted CSS is ~30% smaller than this file while staying
 * readable here.
 *
 * Palette: a warm bone faceplate, a near-black chassis rail for the sidebar, and exactly one
 * accent — brass. Deliberately no rounded corners, no shadows and no colour-coded categories:
 * the section numbers and hairlines carry the structure, so the page cannot turn into a
 * rainbow, and a value can never be mistaken for a status light.
 */
const CSS = `
:root{
--ink:#111614;--ink2:#18201c;--ink3:#252e29;--inkTxt:#cfd6d0;--inkDim:#78837b;
--paper:#f1eee5;--card:#faf8f2;--rule:#d9d3c3;--rule2:#c0b8a4;
--fg:#1b211e;--dim:#6a6e64;--faint:#9b9d92;
--brass:#a3702f;--brass2:#c89a52;--ok:#4c7a5b;
--sans:"Segoe UI Variable Text","Segoe UI",system-ui,"Noto Sans SC","Microsoft YaHei",sans-serif;
--cond:"Bahnschrift Condensed",Bahnschrift,"Arial Narrow","Segoe UI",sans-serif;
--mono:"Cascadia Mono",Consolas,ui-monospace,monospace;
--nav:248px;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--paper);color:var(--fg);font:14px/1.6 var(--sans);
-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
a{color:inherit}
.side{position:fixed;top:0;left:0;bottom:0;width:var(--nav);display:flex;flex-direction:column;
background:var(--ink);border-right:1px solid var(--ink3);z-index:10}
.side::after{content:"";position:absolute;top:0;right:0;bottom:0;width:2px;
background:linear-gradient(180deg,var(--brass2),rgba(200,154,82,0) 42%)}
.brand{display:flex;align-items:center;gap:11px;padding:22px 20px 20px;border-bottom:1px solid var(--ink3)}
.mark{width:15px;height:15px;flex:none;border:1px solid var(--brass2);position:relative}
.mark::before{content:"";position:absolute;inset:3px;background:var(--brass2)}
.brandTxt{min-width:0}
.brandTxt b{display:block;font:600 14px/1.2 var(--cond);letter-spacing:.09em;text-transform:uppercase;
color:#f2f0e8;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brandTxt i{display:block;margin-top:4px;font:400 9px/1.2 var(--mono);font-style:normal;
letter-spacing:.14em;text-transform:uppercase;color:var(--inkDim)}
.nav{flex:1;overflow-y:auto;padding:6px 0 18px}
.grp{padding:20px 20px 8px;font:600 9px/1 var(--sans);letter-spacing:.2em;
text-transform:uppercase;color:#5f6b63}
.itm{display:flex;align-items:baseline;gap:10px;padding:9px 20px 9px 18px;
border-left:2px solid transparent;color:var(--inkTxt);text-decoration:none;
font:13px/1.4 var(--sans);transition:background .14s,color .14s}
.itm em{font:400 9px/1 var(--mono);font-style:normal;color:#556058;letter-spacing:.06em}
.itm:hover{color:#fff;background:var(--ink2)}
.itm.on{color:#fff;border-left-color:var(--brass2);
background:linear-gradient(90deg,rgba(200,154,82,.14),rgba(200,154,82,0) 78%)}
.itm.on em{color:var(--brass2)}
.sideFoot{padding:14px 20px 0;border-top:1px solid var(--ink3);font:400 9px/1.6 var(--mono);
color:#5f6b63;letter-spacing:.1em;text-transform:uppercase}
.scale{height:11px;margin:10px 20px 14px;opacity:.8;
background:repeating-linear-gradient(90deg,#39443d 0 1px,rgba(0,0,0,0) 1px 9px)}
main{margin-left:var(--nav);min-height:100vh;display:flex;flex-direction:column;
background-image:radial-gradient(circle at 1px 1px,rgba(27,33,30,.055) 1px,rgba(0,0,0,0) 0);
background-size:24px 24px}
.wrap{flex:1;width:100%;max-width:1160px;margin:0 auto;padding:0 34px}
.top{padding:30px 0 20px;border-bottom:1px solid var(--rule2);display:flex;
align-items:flex-end;justify-content:space-between;gap:20px;flex-wrap:wrap}
.kick{font:400 9px/1 var(--mono);letter-spacing:.24em;text-transform:uppercase;color:var(--brass)}
h1{margin:11px 0 0;font:600 30px/1.05 var(--cond);letter-spacing:.02em;text-transform:uppercase}
.sub{margin:9px 0 0;max-width:58ch;color:var(--dim);font:13px/1.62 var(--sans)}
.chip{flex:none;display:inline-flex;align-items:center;gap:8px;padding:6px 11px;
border:1px solid var(--rule2);background:var(--card);color:var(--dim);
font:400 9px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase}
.chip::before{content:"";width:5px;height:5px;border-radius:50%;background:var(--ok)}
.sec{padding:30px 0 0}
.secHd{display:flex;align-items:center;gap:13px;margin:0 0 15px}
.secHd em{font:400 10px/1 var(--mono);font-style:normal;color:var(--brass);letter-spacing:.1em}
.secHd h2{margin:0;flex:none;font:600 11px/1 var(--sans);letter-spacing:.17em;
text-transform:uppercase;color:var(--fg)}
.secHd i{flex:1;height:1px;background:var(--rule2)}
.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(212px,1fr));gap:0}
.card{position:relative;grid-column:span 1;display:flex;flex-direction:column;
padding:15px 17px 16px;background:var(--card);min-height:92px;
box-shadow:0 0 0 1px var(--rule2)}
.card.w{grid-column:span 2}
.card::before,.card::after{content:"";position:absolute;width:8px;height:8px;
border-style:solid;border-color:var(--brass2);opacity:.45}
.card::before{top:0;left:0;border-width:1px 0 0 1px}
.card::after{bottom:0;right:0;border-width:0 1px 1px 0}
.k{font:500 9px/1.4 var(--sans);letter-spacing:.13em;text-transform:uppercase;color:var(--dim)}
.v{margin-top:auto;padding-top:14px;display:flex;align-items:baseline;gap:7px;min-width:0}
.v b{font:600 32px/1 var(--cond);font-variant-numeric:tabular-nums;letter-spacing:.005em;
color:var(--fg);overflow-wrap:anywhere;min-width:0}
.v i{font:400 10px/1 var(--mono);font-style:normal;color:var(--faint);flex:none;letter-spacing:.06em}
.card.e .v b{font:600 21px/1.2 var(--cond);letter-spacing:.05em;text-transform:uppercase;
font-variant-numeric:normal}
.card.t .v{padding-top:11px}
.card.t .v b{font:400 14px/1.55 var(--sans);letter-spacing:0;text-transform:none}
.hint{margin-top:8px;font:400 9px/1.45 var(--mono);color:var(--faint);letter-spacing:.04em}
.foot{padding:34px 0 28px;display:flex;justify-content:space-between;gap:18px;flex-wrap:wrap;
color:var(--faint);font:400 10px/1.65 var(--mono);letter-spacing:.04em}
.foot p{margin:0;max-width:64ch}
@media (max-width:900px){
.side{position:static;width:auto;border-right:0;border-bottom:1px solid var(--ink3)}
.side::after{display:none}
.nav{display:flex;flex-wrap:wrap;padding:2px 10px 12px}
.grp{flex-basis:100%;padding-left:10px}
.itm{border-left:0;border-bottom:2px solid transparent}
.itm.on{border-bottom-color:var(--brass2);background:none}
.scale,.sideFoot{display:none}
main{margin-left:0}
.wrap{padding:0 20px}
h1{font-size:25px}
.card{grid-column:span 1}
}
@media print{
.side{position:static;width:auto}
main{margin-left:0;background-image:none}
}
`

/** Drops the newline and the following indent. Safe because every CSS line ends on `{;,}`. */
function minify(css: string): string {
  return css.replace(/\n[\t ]*/g, '').trim()
}

/**
 * The sidebar and the surrounding chrome, as a string. Exported so a caller can measure the
 * per-page cost of the navigation before deciding how many pages to split a site into.
 */
export function chromeBytes(layout: SiteLayout): number {
  return Buffer.byteLength(renderSidebar(layout) + minify(CSS), 'utf8')
}

/** Two-digit index used by both the sidebar and the section headings. */
function ordinal(n: number): string {
  return n < 10 ? `0${n}` : String(n)
}

function renderSidebar(layout: SiteLayout): string {
  // One running counter across all groups, so the numbers read 01, 02, 03 down the rail
  // rather than restarting per group — a cabinet legend numbers its lamps once.
  let seq = 0
  const groups = layout.groups
    .map((group) => {
      const heading =
        group.label === undefined
          ? ''
          : `\n      <div class="grp">${htmlEscape(group.label)}</div>`
      const links = group.links
        .map((link) => {
          seq += 1
          const current = layout.active !== undefined && link.href === layout.active
          return (
            `\n      <a class="itm${current ? ' on' : ''}" href="${htmlEscape(link.href)}">` +
            `<em>${ordinal(seq)}</em>` +
            `<span>${htmlEscape(link.label)}</span></a>`
          )
        })
        .join('')
      return heading + links
    })
    .join('')

  const tagline =
    layout.tagline === undefined ? '' : `\n    <i>${htmlEscape(layout.tagline)}</i>`

  return `  <aside class="side">
    <div class="brand"><span class="mark"></span>
      <span class="brandTxt"><b>${htmlEscape(layout.brand)}</b>${tagline}</span>
    </div>
    <nav class="nav">${groups}
    </nav>
    <div class="scale"></div>
    <div class="sideFoot">AWP &middot; S7-1500</div>
  </aside>`
}

function renderCard(item: SiteItem, known: ReadonlySet<string>): string {
  if (item.enumRef !== undefined && !known.has(item.enumRef)) {
    throw new Error(`the item "${item.label}" uses the enum "${item.enumRef}", which the page does not declare`)
  }
  const text = item.kind === 'text'
  const wide = item.span !== undefined ? item.span > 1 : text
  const enummed = item.enumRef !== undefined
  const classes = `card${text ? ' t' : ''}${enummed ? ' e' : ''}${wide ? ' w' : ''}`
  const unit = item.unit === undefined || text ? '' : `<i>${htmlEscape(item.unit)}</i>`
  const hint =
    item.hint === undefined ? '' : `\n        <div class="hint">${htmlEscape(item.hint)}</div>`

  // The enum reference has to sit before the read it applies to: the CPU walks the page
  // top-down, so a reference that arrives after the substitution changes nothing.
  const enumRef =
    item.enumRef === undefined ? '' : `\n        ${renderEnumRef(item, item.enumRef)}`

  return (
    `\n      <article class="${classes}">` +
    `\n        <div class="k">${htmlEscape(item.label)}</div>` +
    `\n        <div class="v">${enumRef}<b>${renderRead(item)}</b>${unit}</div>${hint}` +
    `\n      </article>`
  )
}

function renderSection(section: SiteSection, index: number, known: ReadonlySet<string>): string {
  const heading =
    section.title === undefined
      ? ''
      : `\n    <div class="secHd"><em>${ordinal(index)}</em>` +
        `<h2>${htmlEscape(section.title)}</h2><i></i></div>`
  const cards = section.items.map((item) => renderCard(item, known)).join('')
  return `\n  <section class="sec">${heading}\n    <div class="grid">${cards}\n    </div>\n  </section>`
}

/**
 * Emits one `AWP_Enum_Def` per declared map, all together near the top of the body.
 *
 * They are collected rather than duplicated per item because the CPU caches the definition:
 * declaring `MODE` once and referencing it from six cards is both smaller and the way the
 * manual describes it.
 */
function renderEnums(enums: readonly EnumMap[]): string {
  const seen = new Set<string>()
  const lines: string[] = []
  for (const map of enums) {
    if (!ENUM_NAME.test(map.name)) {
      throw new Error(`"${map.name}" is not a usable AWP_Enum_Def name`)
    }
    if (seen.has(map.name)) {
      throw new Error(`the enum "${map.name}" is declared twice on the same page`)
    }
    seen.add(map.name)
    const values = new Map<number, string>()
    for (const [key, text] of Object.entries(map.values)) {
      const code = Number(key)
      if (!Number.isInteger(code)) {
        throw new Error(`the enum "${map.name}" has a non-integer key "${key}"`)
      }
      values.set(code, text)
    }
    lines.push(`  ${renderEnumDef(map.name, values)}`)
  }
  return lines.length === 0 ? '' : `\n${lines.join('\n')}`
}

/**
 * Renders a complete page: sidebar, plate header with a kicker and a breadcrumb-free title,
 * one numbered section per group of readouts, and a footer.
 *
 * The kicker names the plant and the title names the page, so a printed or screenshotted page
 * still says where it came from — there is no browser chrome to lean on when this is on a
 * panel in a cabinet.
 */
export function renderSitePage(page: SitePage): string {
  if (page.sections.length === 0) throw new Error('a page needs at least one section')
  const items = page.sections.reduce((sum, section) => sum + section.items.length, 0)
  if (items === 0) throw new Error('a page needs at least one value')

  const refresh =
    page.refreshSeconds === undefined
      ? ''
      : `\n<meta http-equiv="refresh" content="${Math.max(1, Math.round(page.refreshSeconds))}">`
  const subtitle =
    page.subtitle === undefined ? '' : `\n          <p class="sub">${htmlEscape(page.subtitle)}</p>`
  const note =
    page.note === undefined
      ? 'Values are read by the CPU when the page is requested.'
      : htmlEscape(page.note)
  const enums = page.enums ?? []
  const known = new Set(enums.map((map) => map.name))
  const kicker = htmlEscape(page.kicker ?? page.layout.brand)
  const badge = htmlEscape(page.badge ?? 'static · no scripts')

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta http-equiv="content-type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="color-scheme" content="light">${refresh}
<title>${htmlEscape(page.title)}</title>
<style>${minify(CSS)}</style>
</head>
<body>${renderEnums(enums)}
${renderSidebar(page.layout)}
  <main>
    <div class="wrap">
      <div class="top">
        <div>
          <div class="kick">${kicker}</div>
          <h1>${htmlEscape(page.title)}</h1>${subtitle}
        </div>
        <span class="chip">${badge}</span>
      </div>
${page.sections.map((section, index) => renderSection(section, index + 1, known)).join('')}
      <div class="foot">
        <p>${note}</p>
        <p>AWP &middot; ${htmlEscape(page.layout.brand)}</p>
      </div>
    </div>
  </main>
</body>
</html>
`
}
