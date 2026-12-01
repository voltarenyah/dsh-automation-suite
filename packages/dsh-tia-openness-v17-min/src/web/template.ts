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
 * project: this chrome plus a 12-card page comes out around 6 KB, so a page would need roughly
 * 1000 values before fragmenting is a concern — the limit is real but rarely the binding one.
 */

import {
  htmlEscape,
  renderEnumDef,
  renderEnumRef,
  renderRead,
  type DashboardTag,
} from './awp.js'

/** One link in the sidebar. `href` is relative, e.g. `alarm.html`. */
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
   * `metric` is the default: the value is set large in tabular monospace, for numbers read at
   * a glance. `text` wraps and is set in the body face, for strings and messages.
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
 * Palette: a dark cabinet, hairline structure, one amber signal colour. Deliberately no
 * rounded cards and no shadows — the grid gaps are 1px over a border colour, which draws the
 * hairline lattice for free and is what gives the panel its instrument-rack feel.
 */
const CSS = `
:root{
--bg:#0b0f14;--panel:#0d131a;--sunk:#090d12;--line:#19222d;--line2:#243141;
--fg:#dde5ed;--dim:#7d8b9a;--faint:#4a5765;
--amber:#ffb020;--cyan:#4fd6e8;--violet:#a78bfa;--green:#3fb950;
--mono:ui-monospace,"Cascadia Mono","Cascadia Code",Consolas,"Liberation Mono",monospace;
--sans:system-ui,-apple-system,"Segoe UI","Noto Sans SC","Microsoft YaHei",sans-serif;
--nav:230px;
}
*{box-sizing:border-box}
html,body{margin:0;padding:0}
body{background:var(--bg);color:var(--fg);font:14px/1.55 var(--sans);
-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
a{color:inherit}
.side{position:fixed;top:0;left:0;bottom:0;width:var(--nav);display:flex;flex-direction:column;
background:linear-gradient(180deg,#0e141b,#0a0e13);border-right:1px solid var(--line);z-index:10}
.brand{display:flex;align-items:center;gap:10px;padding:20px 18px 18px;border-bottom:1px solid var(--line)}
.mark{width:13px;height:13px;flex:none;background:var(--amber);clip-path:polygon(0 0,100% 0,0 100%)}
.brandTxt{min-width:0}
.brandTxt b{display:block;font:600 14px/1.2 var(--sans);letter-spacing:.01em;
white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.brandTxt i{display:block;margin-top:3px;font:400 10px/1.2 var(--mono);font-style:normal;
letter-spacing:.1em;text-transform:uppercase;color:var(--faint)}
.nav{flex:1;overflow-y:auto;padding:8px 0 16px}
.grp{padding:18px 18px 7px;font:600 9px/1 var(--sans);letter-spacing:.19em;
text-transform:uppercase;color:var(--faint)}
.itm{display:flex;align-items:baseline;gap:9px;padding:8px 18px 8px 15px;border-left:2px solid transparent;
color:var(--dim);text-decoration:none;font:13px/1.45 var(--sans);transition:background .12s,color .12s}
.itm em{font:500 9px/1 var(--mono);font-style:normal;color:var(--faint);letter-spacing:.04em}
.itm:hover{color:var(--fg);background:#131b24}
.itm.on{color:var(--fg);border-left-color:var(--amber);
background:linear-gradient(90deg,rgba(255,176,32,.10),rgba(255,176,32,0) 72%)}
.itm.on em{color:var(--amber)}
.sideFoot{padding:12px 18px;border-top:1px solid var(--line);font:10px/1.5 var(--mono);
color:var(--faint);letter-spacing:.03em}
main{margin-left:var(--nav);min-height:100vh;display:flex;flex-direction:column;
background-image:linear-gradient(rgba(36,49,65,.30) 1px,transparent 1px),linear-gradient(90deg,rgba(36,49,65,.30) 1px,transparent 1px);
background-size:32px 32px;background-position:-1px -1px}
.top{position:sticky;top:0;z-index:5;display:flex;align-items:flex-end;justify-content:space-between;
gap:16px;flex-wrap:wrap;padding:22px 32px 16px;background:rgba(11,15,20,.9);
-webkit-backdrop-filter:blur(8px);backdrop-filter:blur(8px);border-bottom:1px solid var(--line)}
.crumb{font:10px/1 var(--mono);letter-spacing:.12em;text-transform:uppercase;color:var(--faint);margin-bottom:9px}
.crumb s{text-decoration:none;color:var(--faint);opacity:.6;padding:0 5px}
h1{margin:0;font:600 20px/1.25 var(--sans);letter-spacing:.005em}
.sub{margin:7px 0 0;max-width:62ch;color:var(--dim);font:13px/1.6 var(--sans)}
.chip{flex:none;display:inline-flex;align-items:center;gap:7px;padding:5px 10px;border:1px solid var(--line2);
color:var(--dim);font:10px/1 var(--mono);letter-spacing:.09em;text-transform:uppercase}
.chip::before{content:"";width:5px;height:5px;background:var(--green);border-radius:50%}
.sec{padding:26px 32px 0}
.secHd{display:flex;align-items:center;gap:12px;margin:0 0 13px}
.secHd h2{margin:0;flex:none;font:600 11px/1 var(--sans);letter-spacing:.15em;
text-transform:uppercase;color:var(--dim)}
.secHd::after{content:"";flex:1;height:1px;background:var(--line)}
.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(224px,1fr));gap:1px}
.card{position:relative;grid-column:span 1;display:flex;flex-direction:column;
padding:14px 16px 15px;background:var(--panel);min-height:94px;
box-shadow:0 0 0 1px var(--line2),inset 0 1px 0 var(--bar,var(--line2))}
.card.w{grid-column:span 2}
.sec:nth-of-type(4n+1) .card{--bar:var(--amber)}
.sec:nth-of-type(4n+2) .card{--bar:var(--cyan)}
.sec:nth-of-type(4n+3) .card{--bar:var(--violet)}
.sec:nth-of-type(4n+4) .card{--bar:var(--green)}
.k{font:500 10px/1.35 var(--sans);letter-spacing:.07em;text-transform:uppercase;color:var(--dim)}
.v{margin-top:auto;padding-top:12px;display:flex;align-items:baseline;gap:7px;min-width:0}
.v b{font:600 29px/1.05 var(--mono);font-variant-numeric:tabular-nums;letter-spacing:-.025em;
color:var(--fg);overflow-wrap:anywhere;min-width:0}
.v i{font:400 11px/1 var(--sans);font-style:normal;color:var(--faint);flex:none}
.card.t .v b{font:400 15px/1.5 var(--sans);letter-spacing:0;overflow-wrap:anywhere}
.card.t .v{padding-top:9px}
.card.e .v b{font:600 19px/1.25 var(--sans);letter-spacing:-.005em;font-variant-numeric:normal}
.hint{margin-top:7px;font:10px/1.4 var(--mono);color:var(--faint);letter-spacing:.02em}
.foot{margin-top:auto;padding:30px 32px 26px;display:flex;justify-content:space-between;
gap:16px;flex-wrap:wrap;color:var(--faint);font:11px/1.6 var(--mono);letter-spacing:.02em}
.foot p{margin:0;max-width:72ch}
@media (max-width:880px){
.side{position:static;width:auto;flex-direction:column;border-right:0;border-bottom:1px solid var(--line)}
.nav{display:flex;flex-wrap:wrap;padding:4px 8px 10px}
.grp{flex-basis:100%}
.itm{border-left:0;border-bottom:2px solid transparent}
.itm.on{border-bottom-color:var(--amber);background:none}
main{margin-left:0}
.top,.sec,.foot{padding-left:18px;padding-right:18px}
.card{grid-column:span 1}
}
@media print{
.side{position:static;width:auto}
main{margin-left:0;background-image:none}
.top{position:static}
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

function renderSidebar(layout: SiteLayout): string {
  const groups = layout.groups
    .map((group) => {
      const heading =
        group.label === undefined
          ? ''
          : `\n      <div class="grp">${htmlEscape(group.label)}</div>`
      const links = group.links
        .map((link) => {
          const current = layout.active !== undefined && link.href === layout.active
          return (
            `\n      <a class="itm${current ? ' on' : ''}" href="${htmlEscape(link.href)}">` +
            `<em>${htmlEscape(link.href.replace(/\.html?$/iu, ''))}</em>` +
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

function renderSection(section: SiteSection, known: ReadonlySet<string>): string {
  const heading =
    section.title === undefined
      ? ''
      : `\n    <div class="secHd"><h2>${htmlEscape(section.title)}</h2></div>`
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
 * Renders a complete page: sidebar, sticky header with a breadcrumb, one hairline grid of
 * readouts per section, and a footer.
 *
 * The breadcrumb is `brand / title` so a printed or screenshotted page still says where it
 * came from — there is no browser chrome to lean on when this is on a panel in a cabinet.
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
    page.subtitle === undefined ? '' : `\n      <p class="sub">${htmlEscape(page.subtitle)}</p>`
  const note =
    page.note === undefined
      ? 'Values are read by the CPU when the page is requested.'
      : htmlEscape(page.note)
  const enums = page.enums ?? []
  const known = new Set(enums.map((map) => map.name))

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta http-equiv="content-type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${refresh}
<title>${htmlEscape(page.title)}</title>
<style>${minify(CSS)}</style>
</head>
<body>${renderEnums(enums)}
${renderSidebar(page.layout)}
  <main>
    <div class="top">
      <div>
        <div class="crumb">${htmlEscape(page.layout.brand)}<s>/</s>${htmlEscape(page.title)}</div>
        <h1>${htmlEscape(page.title)}</h1>${subtitle}
      </div>
      <span class="chip">static &middot; no scripts</span>
    </div>
${page.sections.map((section) => renderSection(section, known)).join('')}
    <div class="foot">
      <p>${note}</p>
      <p>AWP &middot; ${htmlEscape(page.layout.brand)}</p>
    </div>
  </main>
</body>
</html>
`
}
