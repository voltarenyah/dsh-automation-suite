/**
 * AWP (Automation Web Programming): the rules engine behind S7-1500 user pages.
 *
 * Why this module exists. A user page is HTML that the CPU parses at *compile* time and
 * rewrites at *request* time. Both halves fail silently:
 *
 * - the compiler does not validate HTML at all ("STEP 7 不会对 HTML 语法进行任何验证"), and
 * - the two mistakes that do break the compile — a missing space inside an AWP comment, and
 *   the `:=` sequence outside a read-tag area — are reported nowhere at all. The manual says
 *   of the missing space: "疏漏空格字符可能导致编译器无法生成正确代码。这种情况下，编译器不会显示错误。"
 * - the `:=` rule is the one that bites a page carrying JavaScript: any `a := b` in a script,
 *   or in a CSS value, becomes a read-tag area from `:=` to the next colon, so the CPU
 *   substitutes a garbage "tag name" and the page still loads.
 *
 * So an agent that writes 300 tag references cannot verify its own output by reading it back.
 * This module turns every one of those rules into a function: quoting, rendering, budget
 * accounting in UTF-8 bytes, and a validator that answers "would STEP 7 accept this, and did
 * it mean what I meant". It is deliberately free of any TIA dependency — like
 * `lad-validate.ts` and `hmi/xml-validate.ts`, it reads text and needs no controller.
 *
 * Sources (Web server Function Manual, 11/2023 A5E03484625-AK §4.16; S7-1200 system manual
 * V4.5 §12.8 carries the same command set in Chinese):
 *
 * - `:=<Varname>:` reads a tag; every other command is `<!-- AWP_<command> -->`.
 * - A tag name is `"..."`; a DB path is `"DB name".member`; `\` and `'` are escaped `\\`, `\'`.
 * - A file containing AWP commands must be UTF-8, must not contain `]]>`, must not contain
 *   `:=` outside a read-tag area, is case-sensitive, and must not exceed 64 KB — a bigger
 *   file is split into fragments, each of which must itself stay under 64 KB.
 *
 * @module @automation-suite/tia-openness-v17/web/awp
 */
/**
 * The published size limits.
 *
 * `fragmentBytes` is the only hard one: it is enforced per file that contains AWP commands,
 * and per fragment after splitting. `fileBytes` is the manual's recommendation for any single
 * file ("problems can occur when sending the file from the Web server to the web browser")
 * and `totalBytes` is where caching stops ("if the sum of the HTML pages > 1 MB, performance
 * losses may occur as only 1 MB data is saved in the cache").
 */
export const AWP_LIMITS = {
    /** Hard: a file with AWP commands, and each fragment of one, stays at or below this. */
    fragmentBytes: 64 * 1024,
    /** Advisory: the manual's per-file recommendation for anything the server must send. */
    fileBytes: 512 * 1024,
    /** Advisory: above this total, only the first 1 MB stays cached. */
    totalBytes: 1024 * 1024,
};
/**
 * Every command the CPU understands, spelled exactly as it must appear.
 *
 * The list is closed on purpose: a typo is indistinguishable from a comment to the compiler,
 * so the validator reports an unknown `AWP_` name instead of ignoring it. (The Siemens manual
 * itself prints one such typo, `AWP_Out_Varible`, in its special-tags syntax block.)
 */
export const AWP_COMMANDS = [
    'AWP_In_Variable',
    'AWP_Out_Variable',
    'AWP_Enum_Def',
    'AWP_Enum_Ref',
    'AWP_Start_Fragment',
    'AWP_Import_Fragment',
    'AWP_Start_Array',
    'AWP_End_Array',
    'AWP_Start_Struct',
    'AWP_End_Struct',
];
// ---------------------------------------------------------------- text helpers
/** Line-start offsets, so a report can name a line without rescanning per problem. */
export function lineStartsOf(text) {
    const starts = [0];
    for (let i = 0; i < text.length; i += 1) {
        if (text.charCodeAt(i) === 0x0a)
            starts.push(i + 1);
    }
    return starts;
}
/** Converts an offset to a 1-based line/column pair. */
export function positionAt(starts, offset) {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const mid = Math.ceil((low + high) / 2);
        const start = starts[mid];
        if (start === undefined || start > offset)
            high = mid - 1;
        else
            low = mid;
    }
    const lineStart = starts[low] ?? 0;
    return { line: low + 1, column: offset - lineStart + 1 };
}
/** True when the text contains a lone surrogate, i.e. cannot be encoded as valid UTF-8. */
export function hasLoneSurrogate(text) {
    for (let i = 0; i < text.length; i += 1) {
        const unit = text.charCodeAt(i);
        if (unit >= 0xd800 && unit <= 0xdbff) {
            const next = text.charCodeAt(i + 1);
            if (!(next >= 0xdc00 && next <= 0xdfff))
                return true;
            i += 1;
        }
        else if (unit >= 0xdc00 && unit <= 0xdfff) {
            return true;
        }
    }
    return false;
}
// ---------------------------------------------------------------- quoting
/**
 * Escapes the two characters the manual allows to be escaped in a tag or block name.
 *
 * `\` becomes `\\` and `'` becomes `\'`. Done once, on the raw name: the escape mechanism is
 * AWP's own, so a name already escaped must not be escaped again by the surrounding quoting.
 */
export function escapeAwpName(text) {
    return text.replace(/\\/g, '\\\\').replace(/'/g, "\\'");
}
/**
 * Renders a tag reference the way `Name='...'` expects it: `'"DB".member'` or `'"Tag"'`.
 *
 * The caller wraps the result in single quotes; this function supplies the double quotes the
 * manual requires around each name and around the block name.
 *
 * @throws when the path is an absolute address, which this module refuses on purpose.
 */
export function awpName(tag) {
    const path = tag.path.trim();
    if (path.startsWith('%')) {
        throw new Error(`absolute address "${path}" is not supported: the manual's syntax example and its quoting rule disagree about ` +
            'absolute addresses, and this module only emits symbolic DB tags');
    }
    if (path.length === 0)
        throw new Error('a tag reference needs a non-empty path');
    if (tag.db !== undefined) {
        const db = tag.db.trim();
        if (db.length === 0)
            throw new Error('a tag reference with a db needs a non-empty block name');
        return `"${escapeAwpName(db)}".${escapeAwpName(path)}`;
    }
    return `"${escapeAwpName(path)}"`;
}
/** Renders a read-tag area: `:=` + name + `:`. */
export function renderRead(tag) {
    return `:=${awpName(tag)}:`;
}
// ---------------------------------------------------------------- commands
/**
 * Wraps a command body in the comment the CPU requires.
 *
 * The spaces after `<!--` and before `-->` are the ones the manual calls "至关重要": without
 * them the compiler produces wrong code and says nothing. Every renderer below goes through
 * here so no caller can forget them.
 */
function awpComment(body) {
    return `<!-- ${body} -->`;
}
/** `<!-- AWP_In_Variable Name='…' Name='…' -->` */
export function renderInVariable(tags, options = {}) {
    if (tags.length === 0)
        throw new Error('AWP_In_Variable needs at least one tag');
    const names = tags.map((tag) => {
        const name = awpName(tag);
        return `Name='${name}'`;
    });
    if (options.use !== undefined) {
        if (options.use.length !== tags.length) {
            throw new Error('AWP_In_Variable needs one Use= per Name=');
        }
        return awpComment(`AWP_In_Variable ${names.map((name, index) => `${name} Use='${options.use?.[index] ?? ''}'`).join(' ')}`);
    }
    return awpComment(`AWP_In_Variable ${names.join(' ')}`);
}
/** `<!-- AWP_Out_Variable Name='HEADER:Location' Use='"Tag"' -->` */
export function renderOutVariable(name, options = {}) {
    const use = options.use === undefined ? '' : ` Use='${awpName(options.use)}'`;
    return awpComment(`AWP_Out_Variable Name='${escapeAwpName(name)}'${use}`);
}
/** `<!-- AWP_Enum_Def Name='E' Values='0:"off",1:"on"' -->` */
export function renderEnumDef(name, values) {
    if (values.size === 0)
        throw new Error('AWP_Enum_Def needs at least one value');
    const entries = [...values.entries()]
        .sort((a, b) => a[0] - b[0])
        .map(([key, text]) => `${key}:"${text.replace(/"/g, '')}"`)
        .join(',');
    return awpComment(`AWP_Enum_Def Name='${escapeAwpName(name)}' Values='${entries}'`);
}
/** `<!-- AWP_Enum_Ref Name='"DB".Tag' Enum='E' -->` */
export function renderEnumRef(tag, enumName) {
    return awpComment(`AWP_Enum_Ref Name='${awpName(tag)}' Enum='${escapeAwpName(enumName)}'`);
}
/**
 * `<!-- AWP_Start_Fragment Name='…' -->`
 *
 * `Type` is left unset on purpose: the default is `automatic`, which is what every page here
 * wants, and the manual's syntax line (`Type=<Typ>`) and its prose (`"automatic"`) disagree
 * about quoting.
 */
export function renderStartFragment(name, options = {}) {
    const parts = [`Name='${escapeAwpName(name)}'`];
    if (options.id !== undefined)
        parts.push(`ID="${options.id}"`);
    if (options.mode !== undefined)
        parts.push(`Mode="${options.mode}"`);
    return awpComment(`AWP_Start_Fragment ${parts.join(' ')}`);
}
/** `<!-- AWP_Import_Fragment Name='…' -->` */
export function renderImportFragment(name) {
    return awpComment(`AWP_Import_Fragment Name='${escapeAwpName(name)}'`);
}
/** `<!-- AWP_Start_Array Name='"DB".Array' -->…<!-- AWP_End_Array -->` */
export function renderArray(tag, body) {
    return `${awpComment(`AWP_Start_Array Name='${awpName(tag)}'`)}${body}${awpComment('AWP_End_Array')}`;
}
/** `<!-- AWP_Start_Struct Name='"DB".Struct' -->…<!-- AWP_End_Struct -->` */
export function renderStruct(tag, body) {
    return `${awpComment(`AWP_Start_Struct Name='${awpName(tag)}'`)}${body}${awpComment('AWP_End_Struct')}`;
}
/** Finds every HTML comment, which is where every AWP command must live. */
function scanComments(text) {
    const comments = [];
    let cursor = 0;
    for (;;) {
        const start = text.indexOf('<!--', cursor);
        if (start < 0)
            break;
        const close = text.indexOf('-->', start + 4);
        if (close < 0) {
            comments.push({ start, end: text.length, inner: text.slice(start + 4) });
            break;
        }
        comments.push({ start, end: close + 3, inner: text.slice(start + 4, close) });
        cursor = close + 3;
    }
    return comments;
}
/**
 * What may sit between `:=` and `:`.
 *
 * Three forms are legal, and the list is closed on purpose:
 *
 * - a quoted name, optionally with a member path or array index —
 *   `:="Conveying speed":`, `:="DB".Temperature.BPI_Left:`, `:="DB".Arr[3]:`;
 * - an absolute address, `:=%MW100:`, which the manual's own example uses;
 * - the two loop keywords the array command substitutes, `:=ArrayIndex:` and `:=value:`.
 *
 * Anything else is the manual's forbidden sequence. Being strict here is the whole value of
 * the check: a bare identifier is *not* accepted, because a real tag must be quoted, while
 * `x := y` in a script is exactly the accident this catches.
 */
const READ_NAME = /^(?:"[^"]*"|'[^']*')(?:\.(?:[A-Za-z_][A-Za-z0-9_]*|"[^"]*")|\[\d+\])*$|^%[A-Za-z]{1,2}\d+(?:\.\d+)?$|^(?:ArrayIndex|value)$/u;
/**
 * Finds read-tag areas, and the `:=` sequences that are not one.
 *
 * The CPU treats every `:=` as the start of a read-tag area and substitutes everything up to
 * the next colon as a tag name. So the useful question is not "does `:=` appear" but "does
 * what follows look like a tag name" — a `:=` whose name does not is the manual's forbidden
 * sequence, and it silently corrupts the page.
 */
export function scanReadAreas(text) {
    const areas = [];
    const stray = [];
    const unterminated = [];
    let cursor = 0;
    for (;;) {
        const start = text.indexOf(':=', cursor);
        if (start < 0)
            break;
        const close = text.indexOf(':', start + 2);
        if (close < 0) {
            unterminated.push(start);
            break;
        }
        const name = text.slice(start + 2, close);
        if (READ_NAME.test(name)) {
            areas.push({ start, end: close, name });
            cursor = close + 1;
            continue;
        }
        // `:=` that cannot be a tag reference. Resume one character past it so a later, real
        // read-tag area is still found.
        stray.push(start);
        cursor = start + 2;
    }
    return { areas, stray, unterminated };
}
/**
 * Answers "would STEP 7 accept this page, and did it mean what I meant".
 *
 * Every rule here comes from the manual; none of them is an HTML-style lint. The function
 * reports rather than throws, so a caller can show all problems at once.
 */
export function validateAwp(file, options = {}) {
    const { path, text } = file;
    const limit = options.limitBytes ?? AWP_LIMITS.fragmentBytes;
    const requireCharset = options.requireCharset ?? true;
    const starts = lineStartsOf(text);
    const problems = [];
    const bytes = Buffer.byteLength(text, 'utf8');
    const report = (rule, offset, message) => {
        const { line, column } = positionAt(starts, Math.max(0, Math.min(offset, text.length)));
        problems.push({ rule, path, line, column, message });
    };
    if (hasLoneSurrogate(text)) {
        report('not_utf8', 0, 'the page contains a lone surrogate and cannot be encoded as UTF-8; a file with AWP commands must be UTF-8. ' +
            'Find the stray character (often a truncated emoji) and remove it.');
    }
    if (requireCharset) {
        const meta = /<meta\b[^>]*charset\s*=?\s*["']?\s*utf-8/iu.exec(text);
        if (meta === null) {
            report('missing_charset', 0, 'no "<meta ... charset=utf-8>" in the page. A file with AWP commands must be UTF-8 and must say so; ' +
                'add <meta http-equiv="content-type" content="text/html; charset=utf-8"> to <head>.');
        }
    }
    const cdataEnd = text.indexOf(']]>');
    if (cdataEnd >= 0) {
        report('forbidden_cdata_end', cdataEnd, 'the sequence "]]>" may not appear anywhere in a file with AWP commands. ' +
            'Escape it as "]]&gt;" or split the two closing brackets.');
    }
    const scan = scanReadAreas(text);
    for (const offset of scan.stray) {
        const excerpt = text.slice(offset, Math.min(offset + 24, text.length)).replace(/\r?\n/gu, ' ');
        report('stray_assign', offset, `":=" outside a read-tag area: the CPU starts a tag read at every ":=" and substitutes everything up to the ` +
            `next ":" as a tag name, so "${excerpt}" corrupts the page. The manual forbids ":=" outside ":="<Varname>":"; ` +
            'write the assignment as "=" or keep it out of the page.');
    }
    for (const offset of scan.unterminated) {
        report('unterminated_read', offset, 'a ":=" opens a read-tag area but the page never closes it with ":". ' +
            'Write the reference as :="DB".Member: or :="Tag":.');
    }
    for (const comment of scanComments(text)) {
        const inner = comment.inner;
        const isAwp = /^\s*AWP_/iu.test(inner) || /^\s*awp_/u.test(inner);
        if (!isAwp)
            continue;
        if (!/^ /u.test(inner)) {
            report('comment_spacing', comment.start, 'an AWP command must be separated from "<!--" by a space. The manual calls this space essential: without it ' +
                'the compiler produces wrong code and reports nothing.');
        }
        if (!/ $/u.test(inner)) {
            report('comment_spacing', comment.start, 'an AWP command must be separated from "-->" by a space. The manual calls this space essential: without it ' +
                'the compiler produces wrong code and reports nothing.');
        }
        const token = /^AWP_([A-Za-z0-9_]+)/u.exec(inner.trimStart());
        if (token !== null) {
            const spelled = `AWP_${token[1] ?? ''}`;
            if (!AWP_COMMANDS.includes(spelled)) {
                report('unknown_command', comment.start, `"${spelled}" is not an AWP command the CPU knows, so this comment is inert. Known commands: ` +
                    `${AWP_COMMANDS.join(', ')}.`);
            }
        }
        else if (/^[Aa][Ww][Pp]_/u.test(inner.trimStart())) {
            report('command_case', comment.start, 'AWP commands are case-sensitive: the name must be spelled "AWP_…" exactly. ' +
                'A lower-case or mixed-case spelling is compiled as an ordinary comment and does nothing.');
        }
    }
    for (const problem of blockBalance(text)) {
        report(problem.rule, problem.offset, problem.message);
    }
    if (bytes > limit) {
        // An already-fragmented page is checked fragment by fragment (each fragment carries its own
        // marker and must fit on its own); reporting the whole file again would be noise.
        if (!text.includes('AWP_Start_Fragment')) {
            report('file_too_large', text.length, `the page is ${bytes} bytes; a file with AWP commands must stay at or below ${limit} bytes. ` +
                'Split it with planFragments(), which inserts AWP_Start_Fragment markers at safe boundaries.');
        }
    }
    return { path, bytes, problems };
}
/** Checks that every `Start_Array` / `Start_Struct` is closed. */
function blockBalance(text) {
    const found = [];
    const stack = [];
    const re = /<!--\s*(AWP_(?:Start|End)_(?:Array|Struct))\b[^>]*-->/gu;
    for (const match of text.matchAll(re)) {
        const command = match[1];
        const offset = match.index ?? 0;
        if (command === 'AWP_Start_Array' || command === 'AWP_Start_Struct') {
            stack.push({ command, offset });
            continue;
        }
        const expected = command === 'AWP_End_Array' ? 'AWP_Start_Array' : 'AWP_Start_Struct';
        const open = stack.pop();
        if (open === undefined || open.command !== expected) {
            found.push({
                rule: 'unbalanced_block',
                offset,
                message: `${command} without a matching ${expected}. Array and structure blocks must nest and close.`,
            });
        }
    }
    for (const open of stack) {
        const closer = open.command === 'AWP_Start_Array' ? 'AWP_End_Array' : 'AWP_End_Struct';
        found.push({
            rule: 'unbalanced_block',
            offset: open.offset,
            message: `${open.command} is never closed; add <!-- ${closer} -->.`,
        });
    }
    return found;
}
// ---------------------------------------------------------------- fragments
/**
 * Offsets a fragment may be cut at: right after a newline that is not inside a tag, a comment
 * or a read-tag area.
 *
 * Cutting inside any of those three would split an AWP command from its arguments or a tag
 * reference from its closing colon, which is the failure this planner exists to prevent.
 */
export function safeCutOffsets(text) {
    const cuts = [0];
    let i = 0;
    let inTag = false;
    let inComment = false;
    let inRead = false;
    while (i < text.length) {
        if (inComment) {
            if (text.startsWith('-->', i)) {
                inComment = false;
                i += 3;
                continue;
            }
            i += 1;
            continue;
        }
        if (inRead) {
            if (text.charCodeAt(i) === 0x3a)
                inRead = false;
            i += 1;
            continue;
        }
        if (inTag) {
            if (text.charCodeAt(i) === 0x3e)
                inTag = false;
            i += 1;
            continue;
        }
        if (text.startsWith('<!--', i)) {
            inComment = true;
            i += 4;
            continue;
        }
        if (text.startsWith(':=', i)) {
            inRead = true;
            i += 2;
            continue;
        }
        if (text.charCodeAt(i) === 0x3c) {
            inTag = true;
            i += 1;
            continue;
        }
        if (text.charCodeAt(i) === 0x0a) {
            cuts.push(i + 1);
            i += 1;
            continue;
        }
        i += 1;
    }
    if (cuts[cuts.length - 1] !== text.length)
        cuts.push(text.length);
    return cuts;
}
/**
 * Splits a page into fragments that each stay within the byte limit.
 *
 * A page that already fits is returned unchanged as a single fragment — no marker is added,
 * because a marker changes what the page compiles to and a page that fits does not need one.
 * A larger page is cut at {@link safeCutOffsets} boundaries and each piece is prefixed with
 * `AWP_Start_Fragment`, which is how the CPU is told where one compiled section ends.
 */
export function planFragments(text, options = {}) {
    const limit = options.limitBytes ?? AWP_LIMITS.fragmentBytes;
    const prefix = options.prefix ?? 'part';
    const totalBytes = Buffer.byteLength(text, 'utf8');
    const fits = (name, body) => Buffer.byteLength(renderStartFragment(name), 'utf8') + 1 + Buffer.byteLength(body, 'utf8');
    if (totalBytes <= limit) {
        return {
            fragments: [{ index: 1, name: `${prefix}1`, bytes: totalBytes, text }],
            totalBytes,
            fragmented: false,
            problems: [],
        };
    }
    if (text.includes('AWP_Start_Fragment')) {
        return {
            fragments: [],
            totalBytes,
            fragmented: false,
            problems: [
                'the page is already fragmented and is still over the limit: AWP_Start_Fragment already appears in it, so ' +
                    'splitting again would change the compiled layout. Split the source that produced those fragments instead.',
            ],
        };
    }
    const cuts = safeCutOffsets(text);
    const fragments = [];
    const problems = [];
    let cursor = 0;
    let index = 1;
    while (cursor < text.length) {
        const name = `${prefix}${index}`;
        const marker = renderStartFragment(name);
        const reserve = Buffer.byteLength(marker, 'utf8') + 1;
        const budget = limit - reserve;
        if (budget <= 0) {
            problems.push(`the fragment marker alone (${reserve} bytes) does not fit the ${limit}-byte limit; use a shorter prefix`);
            break;
        }
        let best = -1;
        for (const cut of cuts) {
            if (cut <= cursor)
                continue;
            if (Buffer.byteLength(text.slice(cursor, cut), 'utf8') <= budget)
                best = cut;
            else
                break;
        }
        if (best < 0) {
            const window = text.slice(cursor, Math.min(cursor + budget, text.length));
            const longestLine = window.split('\n').reduce((longest, line) => (line.length > longest.length ? line : longest), '');
            problems.push(`no safe split point within ${budget} bytes at offset ${cursor}: the next unbreakable run is a single line of ` +
                `${Buffer.byteLength(longestLine, 'utf8')} bytes. Break that line (an inline <style> or a long data: URI is ` +
                'the usual cause) or move it to a static file.');
            break;
        }
        const body = text.slice(cursor, best);
        fragments.push({ index, name, bytes: fits(name, body), text: `${marker}\n${body}` });
        cursor = best;
        index += 1;
    }
    return { fragments, totalBytes, fragmented: fragments.length > 1, problems };
}
// ---------------------------------------------------------------- rendering
/** Escapes text for HTML content and double-quoted attributes. */
export function htmlEscape(text) {
    return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;');
}
/**
 * Builds a complete, self-contained dashboard page from a tag list.
 *
 * No JavaScript: every value is a server-side `:=`<tag>`:` substitution, so the page shows
 * real values even in a browser with scripting disabled, and nothing on it can issue a write.
 * The page is deliberately plain — the 64 KB budget is spent on content, not on a framework
 * the CPU would have to re-emit on every request.
 */
export function renderDashboard(spec) {
    if (spec.tags.length === 0)
        throw new Error('a dashboard needs at least one tag');
    const rows = spec.tags
        .map((tag) => {
        const unit = tag.unit === undefined ? '' : ` <span class="unit">${htmlEscape(tag.unit)}</span>`;
        return (`      <tr><th scope="row">${htmlEscape(tag.label)}</th>` +
            `<td class="value">${renderRead(tag)}${unit}</td></tr>`);
    })
        .join('\n');
    const nav = spec.nav === undefined || spec.nav.length === 0
        ? ''
        : `\n    <nav>${spec.nav
            .map((link) => `<a href="${htmlEscape(link.href)}">${htmlEscape(link.label)}</a>`)
            .join('')}</nav>`;
    const refresh = spec.refreshSeconds === undefined
        ? ''
        : `\n<meta http-equiv="refresh" content="${Math.max(1, Math.round(spec.refreshSeconds))}">`;
    const note = spec.note === undefined ? '' : `\n    <footer>${htmlEscape(spec.note)}</footer>`;
    return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta http-equiv="content-type" content="text/html; charset=utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">${refresh}
<title>${htmlEscape(spec.title)}</title>
<style>
:root { --bg:#0f172a; --fg:#e2e8f0; --dim:#94a3b8; --line:#1e293b; --accent:#38bdf8; }
* { box-sizing:border-box; }
body { margin:0; padding:16px; background:var(--bg); color:var(--fg);
  font:15px/1.5 system-ui,-apple-system,"Segoe UI","Noto Sans SC",sans-serif; }
header { display:flex; flex-wrap:wrap; align-items:baseline; gap:12px; padding-bottom:12px;
  border-bottom:1px solid var(--line); }
h1 { margin:0; font-size:18px; font-weight:600; letter-spacing:.02em; }
nav { display:flex; gap:12px; font-size:13px; }
nav a { color:var(--accent); text-decoration:none; }
table { width:100%; border-collapse:collapse; margin-top:16px; }
th,td { padding:9px 10px; text-align:left; border-bottom:1px solid var(--line); }
th { font-weight:500; color:var(--dim); font-size:13px; }
td.value { font-variant-numeric:tabular-nums; font-weight:600; }
.unit { color:var(--dim); font-weight:400; font-size:12px; }
footer { margin-top:16px; color:var(--dim); font-size:12px; }
</style>
</head>
<body>
    <header>
    <h1>${htmlEscape(spec.title)}</h1>${nav}
    </header>
    <table>
${rows}
    </table>${note}
</body>
</html>
`;
}
// ---------------------------------------------------------------- reporting
/** How many problems of each rule a report holds, for a one-line summary. */
export function problemCounts(problems) {
    if (problems.length === 0)
        return 'no problems';
    const byRule = new Map();
    for (const problem of problems)
        byRule.set(problem.rule, (byRule.get(problem.rule) ?? 0) + 1);
    return [...byRule.entries()].map(([rule, count]) => `${rule}×${count}`).join(', ');
}
