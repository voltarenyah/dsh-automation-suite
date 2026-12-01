/**
 * The AWP page tools: generation, validation and the web-access precheck.
 *
 * Why these three tools and not a controller operation. A user page fails in two places, and
 * only one of them is TIA's. The other is the page itself: the CPU's compiler validates no
 * HTML, silently ignores a mis-spaced AWP comment, and substitutes garbage for any `:=` outside
 * a read-tag area — and a tag it cannot resolve renders as nothing at all, with no error in the
 * browser, in TIA, or anywhere else. All three of those are decidable from text, so they are
 * decided here, before a block is ever generated.
 *
 * That split is also what makes this row usable today: 5 of the reference project's 1154 blocks
 * refuse web access and 479 export no flag at all, so "which tags may a page show" has a
 * concrete answer that requires no controller, no download and no PLC.
 *
 * The controller-backed half — `WebserverUserDefinedPages.GenerateBlocks` — is deliberately not
 * here yet: it needs a real Web-DB download to mean anything, and the reference project's web
 * server is currently switched off.
 *
 * @module @automation-suite/tia-openness-v17/web/tools
 */
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { AWP_LIMITS, planFragments, problemCounts, renderDashboard, scanReadAreas, validateAwp, } from './awp.js';
import { chromeBytes, renderSitePage, } from './template.js';
import { findBlockers, readBlockAccess, summariseAccess } from './access-check.js';
import { SAFE_FRAGMENT_START, WEB_DB_NUMBER, checkWebServerConfig, } from './config-check.js';
import { checkLivePage } from './live-check.js';
/** The canonical output envelope, identical to the PLC and HMI tools' so one renderer fits all. */
const OUTCOME_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    description: 'Structured outcome of one AWP web-page operation.',
    properties: {
        ok: { type: 'boolean', required: true, description: 'True when the operation itself succeeded.' },
        operation: { type: 'string', required: true, description: 'The operation that ran.' },
        dryRun: { type: 'boolean', required: true, description: 'True when nothing was written to disk.' },
        summary: { type: 'string', required: true, description: 'One-line human readable result.' },
        data: { type: 'json', description: 'Report payload: pages, problems, blocks, tags.' },
        changes: { type: 'array', required: true, items: { type: 'json' }, description: 'Files written.' },
        diagnostics: { type: 'array', required: true, items: { type: 'json' }, description: 'Local diagnostics.' },
        error: { type: 'json', description: 'Structured failure: code, message and details.' },
        durationMs: { type: 'number', required: true, description: 'Time spent, in milliseconds.' },
    },
};
function asJson(value) {
    return value;
}
function asJsonOutcome(outcome) {
    return {
        ok: outcome.ok,
        operation: outcome.operation,
        dryRun: outcome.dryRun,
        summary: outcome.summary,
        data: asJson(outcome.data),
        changes: outcome.changes.map((change) => asJson(change)),
        diagnostics: outcome.diagnostics.map((entry) => asJson(entry)),
        error: asJson(outcome.error),
        durationMs: outcome.durationMs,
    };
}
/** Builds a completed local outcome (nothing reached a controller, so `dryRun` is explicit). */
function localOutcome(operation, started, parts) {
    return {
        ok: parts.ok,
        operation,
        dryRun: parts.dryRun ?? false,
        summary: parts.summary,
        data: parts.data,
        changes: parts.changes ?? [],
        diagnostics: parts.diagnostics ?? [],
        error: parts.error === undefined ? null : parts.error,
        durationMs: Date.now() - started,
    };
}
/**
 * Resolves a caller-supplied path against the session working directory.
 *
 * The plugin process never runs in the workspace, so an unresolved relative path would silently
 * address the controller's `bin/` directory. Measured on the PLC side, where the same mistake
 * produced `…\controller\bin\hardware\…`.
 */
function sessionPath(value, exec) {
    if (isAbsolute(value))
        return value;
    const cwd = exec.agent?.session?.header?.cwd;
    const base = typeof cwd === 'string' && cwd.trim().length > 0 ? cwd.trim() : process.cwd();
    return resolve(base, value);
}
/** A problem list as JSON rows a report can print one per line. */
function problemsToRows(problems) {
    return problems.map((problem) => ({
        rule: problem.rule,
        path: problem.path,
        line: problem.line,
        column: problem.column,
        message: problem.message,
    }));
}
/**
 * Renders an outcome for the model.
 *
 * The generic renderer prints one line per top-level key and cuts nested JSON at 300 characters,
 * which would swallow the per-file and per-block trees these tools return — a problem list is
 * only useful if every problem is visible. So each tool renders its own summary lines, and the
 * full payload stays in `data` for anything that wants it.
 */
function renderOutcome(value) {
    const data = value.data;
    const lines = [value.summary];
    const problems = data?.['problems'];
    const pages = data?.['pages'];
    const blockers = data?.['blockers'];
    const fragments = data?.['fragments'];
    if (Array.isArray(pages)) {
        for (const page of pages) {
            if (typeof page !== 'object' || page === null)
                continue;
            const record = page;
            const list = Array.isArray(record['problems']) ? record['problems'] : [];
            if (list.length === 0)
                continue;
            lines.push(`  ${String(record['path'] ?? '')} (${String(record['bytes'] ?? '?')} bytes)`);
            for (const problem of list) {
                lines.push(`    L${String(problem['line'] ?? '?')}:${String(problem['column'] ?? '?')} [${String(problem['rule'] ?? '')}] ${String(problem['message'] ?? '')}`);
            }
        }
    }
    if (Array.isArray(problems)) {
        for (const problem of problems) {
            if (typeof problem !== 'object' || problem === null)
                continue;
            const record = problem;
            lines.push(`  L${String(record['line'] ?? '?')}:${String(record['column'] ?? '?')} [${String(record['rule'] ?? '')}] ${String(record['message'] ?? '')}`);
        }
    }
    if (Array.isArray(blockers)) {
        for (const blocker of blockers) {
            if (typeof blocker !== 'object' || blocker === null)
                continue;
            const record = blocker;
            lines.push(`  [${String(record['reason'] ?? '')}] ${String(record['message'] ?? '')}`);
        }
    }
    // Configuration findings: the severity and the TIA dialog matter more than the rule name, so
    // each one prints as "severity field: message → fix".
    const findings = data?.['findings'];
    if (Array.isArray(findings)) {
        for (const finding of findings) {
            if (typeof finding !== 'object' || finding === null)
                continue;
            const record = finding;
            const severity = String(record['severity'] ?? '');
            const field = String(record['field'] ?? '');
            const current = record['current'] === undefined ? '' : String(record['current']);
            const expected = record['expected'] === undefined ? undefined : String(record['expected']);
            lines.push(`  ${severity.toUpperCase()} ${field} = ${current}${expected === undefined ? '' : ` (expected ${expected})`}: ${String(record['message'] ?? '')}`);
            if (record['fix'] !== undefined)
                lines.push(`    fix: ${String(record['fix'])}`);
        }
    }
    // Live-check values: one line per tag position, so a wrong value is visible without JSON.
    const values = data?.['values'];
    if (Array.isArray(values)) {
        for (const entry of values) {
            if (typeof entry !== 'object' || entry === null)
                continue;
            const record = entry;
            const value = String(record['value'] ?? '');
            lines.push(`  ${String(record['tag'] ?? '')} = ${value.length === 0 ? '(empty)' : value}`);
        }
    }
    const notes = data?.['notes'];
    if (Array.isArray(notes)) {
        for (const note of notes)
            lines.push(`  note: ${String(note)}`);
    }
    if (Array.isArray(fragments)) {
        const sizes = fragments
            .map((fragment) => (typeof fragment === 'object' && fragment !== null ? String(fragment['bytes'] ?? '?') : '?'))
            .join(', ');
        if (fragments.length > 1)
            lines.push(`  fragments: ${fragments.length} (bytes: ${sizes})`);
    }
    if (data !== null && typeof data['nextStep'] === 'string')
        lines.push(`  ${data['nextStep']}`);
    const failure = value.error;
    if (failure !== null && typeof failure === 'object' && 'message' in failure) {
        lines.push(`  error: ${String(failure.message ?? '')}`);
    }
    return [{ type: 'text', text: lines.join('\n') }];
}
/**
 * The bound on files one `web_page_check` call reads.
 *
 * A user-page directory is a handful of files, not a tree of exports; 200 is generous while
 * still refusing "check the whole disk" by accident.
 */
const MAX_PAGES = 200;
/** Every `.html` / `.htm` under a directory, depth-first, bounded by {@link MAX_PAGES}. */
async function collectPages(root) {
    const files = [];
    let truncated = false;
    const walk = async (directory) => {
        for (const entry of await readdir(directory, { withFileTypes: true })) {
            if (files.length >= MAX_PAGES) {
                truncated = true;
                return;
            }
            const full = join(directory, entry.name);
            if (entry.isDirectory()) {
                await walk(full);
                continue;
            }
            if (/\.html?$/iu.test(entry.name))
                files.push(full);
        }
    };
    await walk(root);
    return { files, truncated };
}
/**
 * Turns the caller's `{ "3": "Automatic" }` into the renderer's keyed form.
 *
 * The JSON schema cannot say "integer keys", so the keys arrive as strings and are validated
 * here rather than silently ignored: a map with a non-integer key would emit an `AWP_Enum_Def`
 * the CPU rejects, and the page would fail to compile with no hint about which map caused it.
 */
function toEnumMap(map) {
    const values = {};
    for (const entry of map.values ?? []) {
        if (!Number.isInteger(entry.value)) {
            throw new Error(`the enum "${map.name}" has a non-integer value "${entry.value}"`);
        }
        values[entry.value] = entry.text;
    }
    return { name: map.name, values };
}
/**
 * Normalises the caller's layout into a `SiteLayout`, inventing the minimum that keeps the
 * sidebar useful when the caller passed none: the page title becomes the brand and the sidebar
 * says so instead of rendering empty.
 */
function siteLayout(layout) {
    if (layout === undefined) {
        return { brand: 'S7-1500 AWP', groups: [] };
    }
    return {
        brand: layout.brand,
        ...(layout.tagline === undefined ? {} : { tagline: layout.tagline }),
        ...(layout.active === undefined ? {} : { active: layout.active }),
        groups: (layout.groups ?? []).map((group) => ({
            ...(group.label === undefined ? {} : { label: group.label }),
            links: (group.links ?? []).map((link) => ({ label: link.label, href: link.href })),
        })),
    };
}
/**
 * Registers the three AWP tools.
 *
 * @returns the registered tool names, in registration order.
 */
export function registerWebTools(ctx, dependencies) {
    const { verbose } = dependencies;
    const registered = [];
    const register = (definition) => {
        ctx.tools.register({ ...definition, description: `${definition.description} ${WEB_BOUNDARY}` });
        registered.push(definition.name);
    };
    // ------------------------------------------------------------ web_page_check
    register(defineTool({
        name: 'web_page_check',
        description: 'Check user-page HTML against the rules the CPU enforces at compile time — the rules that are NOT reported ' +
            'anywhere when broken. Reports, per file: the UTF-8 byte size against the 64 KB limit; a missing ' +
            '"<meta charset=utf-8>"; the forbidden "]]>" sequence; every ":=" outside a read-tag area (the one that ' +
            'silently corrupts a page carrying JavaScript); an AWP comment that lost the space after "<!--" or before ' +
            '"-->"; an unknown or mis-cased AWP command name; an unclosed AWP_Start_Array/Start_Struct; and text that ' +
            'cannot be encoded as UTF-8. Each problem carries file, line, column and one sentence of advice. Pass a ' +
            'directory to walk every .html/.htm file under it (bounded at 200 files), or name files explicitly. ' +
            'Purely local: no TIA Portal, no controller, no PLC.',
        parameters: {
            paths: {
                type: 'array',
                items: { type: 'string' },
                required: true,
                description: 'Files or directories to check. A relative path resolves against the session working directory.',
            },
            require_charset: {
                type: 'boolean',
                description: 'Require the "<meta charset=utf-8>" declaration (default true). Set false only when checking a ' +
                    'stylesheet or script where the declaration belongs in the page that includes it.',
            },
            fail_on_problems: {
                type: 'boolean',
                description: 'Return ok=false when any problem is found (default true). False makes this a pure report.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => renderOutcome(value),
        },
        async execute(args, exec) {
            const started = Date.now();
            const operation = 'WebPageCheck';
            const requireCharset = args.require_charset ?? true;
            const failOnProblems = args.fail_on_problems ?? true;
            const targets = [];
            const missing = [];
            for (const raw of args.paths) {
                const resolved = sessionPath(raw, exec);
                try {
                    const info = await stat(resolved);
                    if (info.isDirectory()) {
                        const found = await collectPages(resolved);
                        targets.push(...found.files);
                    }
                    else {
                        targets.push(resolved);
                    }
                }
                catch {
                    missing.push(raw);
                }
            }
            if (targets.length === 0) {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    summary: 'no page was checked: none of the given paths exists',
                    data: { missing },
                    error: {
                        code: 'no_pages',
                        message: `none of the given paths exists: ${args.paths.join(', ')}`,
                        details: { missing },
                    },
                }));
            }
            const reports = [];
            const allProblems = [];
            for (const target of targets) {
                const text = await readFile(target, 'utf8');
                const report = validateAwp({ path: target, text }, { requireCharset });
                allProblems.push(...report.problems);
                reports.push({ path: target, bytes: report.bytes, problems: problemsToRows(report.problems) });
            }
            const overLimit = reports.filter((report) => report.bytes > AWP_LIMITS.fragmentBytes).length;
            const ok = failOnProblems ? allProblems.length === 0 : true;
            const summary = allProblems.length === 0
                ? `${reports.length} page(s) pass every AWP rule; none is over ${AWP_LIMITS.fragmentBytes} bytes.`
                : `${allProblems.length} problem(s) in ${reports.filter((report) => report.problems.length > 0).length} of ` +
                    `${reports.length} page(s): ${problemCounts(allProblems)}.`;
            return asJsonOutcome(localOutcome(operation, started, {
                ok,
                summary,
                data: {
                    pages: reports,
                    problemTotal: allProblems.length,
                    overLimit,
                    limitBytes: AWP_LIMITS.fragmentBytes,
                    ...(missing.length === 0 ? {} : { missing }),
                    verbose,
                },
                ...(ok
                    ? {}
                    : {
                        error: {
                            code: 'awp_problems',
                            message: `${allProblems.length} AWP problem(s) found: ${problemCounts(allProblems)}`,
                            details: { problemTotal: allProblems.length, overLimit },
                        },
                    }),
            }));
        },
    }));
    // ------------------------------------------------------------ web_tags_precheck
    register(defineTool({
        name: 'web_tags_precheck',
        description: 'Answer "can a web page read these tags" from the block exports already in the workspace, before any page is ' +
            'written. Reads each block\'s "Data block accessible from web server" flag and every member\'s ' +
            'ExternalAccessible/ExternalVisible attributes, then reports one blocker per problem: a block that refuses ' +
            'web access (named with its DB number and the exact checkbox to tick), a member that is not externally ' +
            'accessible, a member that is accessible but not visible (so a monitoring page should not show it), or a ' +
            'block missing from the exports (reported as unknown, never as allowed). Also lists the readable members of ' +
            'the named blocks, so a page can be built from what is actually reachable. Outputs the survey for the whole ' +
            'directory when block_names is omitted. Purely local: reads exported XML, needs no TIA Portal and no PLC.',
        parameters: {
            blocks_dir: {
                type: 'string',
                required: true,
                description: 'Directory holding exported block XML (typically "source/<device>"). Relative paths resolve against ' +
                    'the session working directory.',
            },
            block_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Only these blocks. Omit to survey every block in the directory — that is the cheap way to see which ' +
                    'blocks are closed to the web server.',
            },
            requests: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        block: { type: 'string', required: true, description: 'Block name.' },
                        path: { type: 'string', required: true, description: 'Member path inside the block, e.g. Temperature.BPI_Left.' },
                    },
                },
                description: 'Specific tags the page intends to read. Each is checked against the block flag and every member on its ' +
                    'path; omit to get the survey only.',
            },
            max_members: {
                type: 'integer',
                description: 'Maximum readable members listed per block (default 200). Totals stay real.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => renderOutcome(value),
        },
        async execute(args, exec) {
            const started = Date.now();
            const operation = 'WebTagsPrecheck';
            const directory = sessionPath(args.blocks_dir, exec);
            const maxMembers = Math.max(1, args.max_members ?? 200);
            const wanted = new Set(args.block_names ?? []);
            let entries;
            try {
                const info = await stat(directory);
                if (!info.isDirectory()) {
                    return asJsonOutcome(localOutcome(operation, started, {
                        ok: false,
                        summary: 'blocks_dir is a file, not a directory',
                        data: { blocksDir: directory },
                        error: { code: 'not_a_directory', message: `${directory} is not a directory` },
                    }));
                }
                entries = await readdir(directory);
            }
            catch {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    summary: 'blocks_dir does not exist',
                    data: { blocksDir: directory },
                    error: {
                        code: 'missing_directory',
                        message: `${directory} does not exist. Export the blocks first (export_blocks) or point blocks_dir at the ` +
                            'device directory inside source/.',
                    },
                }));
            }
            const blocks = [];
            const unreadable = [];
            const walk = async (current) => {
                for (const entry of await readdir(current, { withFileTypes: true })) {
                    const full = join(current, entry.name);
                    if (entry.isDirectory()) {
                        await walk(full);
                        continue;
                    }
                    if (!entry.name.toLowerCase().endsWith('.xml'))
                        continue;
                    const text = await readFile(full, 'utf8').catch(() => null);
                    if (text === null) {
                        unreadable.push(full);
                        continue;
                    }
                    if (!/<SW\.Blocks\./u.test(text))
                        continue;
                    const block = readBlockAccess(text);
                    if (wanted.size > 0 && !wanted.has(block.name))
                        continue;
                    blocks.push(block);
                }
            };
            await walk(directory);
            if (blocks.length === 0) {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    summary: 'no block export was found',
                    data: { blocksDir: directory, scanned: entries.length },
                    error: {
                        code: 'no_blocks',
                        message: wanted.size === 0 ? `no block XML under ${directory}` : `none of ${[...wanted].join(', ')} was found`,
                    },
                }));
            }
            const blockers = findBlockers(blocks, args.requests ?? []);
            const rows = blocks.map((block) => {
                const readable = block.members.filter((member) => member.accessible !== false && member.visible !== false);
                return {
                    name: block.name,
                    number: block.number ?? null,
                    webAccessible: block.webAccessible ?? null,
                    opcUaAccessible: block.opcUaAccessible ?? null,
                    memoryLayout: block.memoryLayout ?? null,
                    memberTotal: block.members.length,
                    readableTotal: readable.length,
                    readable: readable.slice(0, maxMembers).map((member) => ({ path: member.path, datatype: member.datatype })),
                    truncated: readable.length > maxMembers,
                };
            });
            const denied = blocks.filter((block) => block.webAccessible === false);
            const ok = blockers.length === 0;
            const summary = ok
                ? `${summariseAccess(blocks)}; ${args.requests === undefined ? 'no specific tags requested' : `all ${args.requests.length} requested tag(s) are readable`}.`
                : `${blockers.length} blocker(s): ${denied.length} block(s) refuse web access. ${summariseAccess(blocks)}.`;
            return asJsonOutcome(localOutcome(operation, started, {
                ok,
                summary,
                data: {
                    blocksDir: directory,
                    blocks: rows,
                    blockers: blockers.map((blocker) => ({
                        block: blocker.block,
                        path: blocker.path,
                        reason: blocker.reason,
                        message: blocker.message,
                    })),
                    deniedCount: denied.length,
                    ...(unreadable.length === 0 ? {} : { unreadable }),
                    verbose,
                },
                ...(ok
                    ? {}
                    : {
                        error: {
                            code: 'web_access_blocked',
                            message: `${blockers.length} reason(s) a page cannot read the requested tags`,
                            details: { deniedCount: denied.length },
                        },
                    }),
            }));
        },
    }));
    // ------------------------------------------------------------ web_page_generate
    register(defineTool({
        name: 'web_page_generate',
        description: 'Generate a self-contained AWP dashboard page from a tag list and write it to disk, validating it on the way ' +
            'out. Every value is a server-side tag read (":=<tag>:"), so the page shows real numbers with no JavaScript ' +
            'at all and carries no write path: it cannot change the PLC. Splits the page into AWP fragments when it ' +
            'exceeds 64 KB and reports the byte budget per fragment. When blocks_dir is given, every tag is checked ' +
            'against the exported block flags FIRST and generation refuses to emit a page whose tags the CPU would ' +
            'silently refuse to resolve. Returns the written path, per-fragment byte sizes and the validation result. ' +
            'Nothing is deployed: generating a page does not create the Web DBs, and the operator still downloads them.',
        parameters: {
            output_path: {
                type: 'string',
                required: true,
                description: 'File to write. Relative paths resolve against the session working directory. A typical value is ' +
                    '"web/<page-name>.html"; the directory is created when missing.',
            },
            title: { type: 'string', required: true, description: 'Page heading and <title>.' },
            tags: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        block: { type: 'string', description: 'Data block name, e.g. DB_CavityIO_A. Omit for a plain PLC tag.' },
                        path: { type: 'string', required: true, description: 'Member path inside the block, e.g. Temperature.BPI_Left.' },
                        label: { type: 'string', required: true, description: 'Human label shown next to the value.' },
                        unit: { type: 'string', description: 'Unit shown after the value, e.g. °C.' },
                    },
                },
                description: 'One entry per value on the page, in display order. Use this OR "sections"; with neither, there is ' +
                    'nothing to render.',
            },
            sections: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        title: { type: 'string', description: 'Section heading. Omit to run straight on from the last one.' },
                        items: {
                            type: 'array',
                            items: {
                                type: 'object',
                                additionalProperties: false,
                                properties: {
                                    block: { type: 'string', description: 'Data block name. Omit for a plain PLC tag.' },
                                    path: { type: 'string', required: true, description: 'Member path inside the block.' },
                                    label: { type: 'string', required: true, description: 'Human label.' },
                                    unit: { type: 'string', description: 'Unit, e.g. °C.' },
                                    kind: {
                                        type: 'string',
                                        enum: ['metric', 'text'],
                                        description: '"metric" (default) sets the value large in tabular monospace for numbers read at a ' +
                                            'glance; "text" wraps it in the body face and spans two columns, for messages and names.',
                                    },
                                    span: { type: 'integer', description: 'Columns to span. Defaults to 1, or 2 for "text".' },
                                    hint: { type: 'string', description: 'Caption printed under the value.' },
                                    enum_ref: {
                                        type: 'string',
                                        description: 'Name of an entry in "enums" that maps this value to text, e.g. 3 becomes "Automatic". ' +
                                            'Integer members only.',
                                    },
                                },
                            },
                            description: 'Values in this section, in display order.',
                        },
                    },
                },
                description: 'Values grouped into titled sections. Needs "layout" to render the sidebar; without it the sections ' +
                    'still render as readable groupings.',
            },
            layout: {
                type: 'object',
                additionalProperties: false,
                description: 'Left sidebar navigation. Omit for the plain single-table page. Every page of a set must repeat the ' +
                    'same layout (the CSS and the sidebar are inlined into each page, because the CPU serves pages out of ' +
                    'data blocks rather than out of a directory, so nothing may be requested separately).',
                properties: {
                    brand: { type: 'string', required: true, description: 'Plant or line name, shown in the sidebar head.' },
                    tagline: { type: 'string', description: 'One line under the brand, e.g. the station.' },
                    active: {
                        type: 'string',
                        description: 'href of the page being generated; that sidebar link is marked as current.',
                    },
                    groups: {
                        type: 'array',
                        items: {
                            type: 'object',
                            additionalProperties: false,
                            properties: {
                                label: { type: 'string', description: 'Section heading in the sidebar. Omit for a plain run of links.' },
                                links: {
                                    type: 'array',
                                    items: {
                                        type: 'object',
                                        additionalProperties: false,
                                        properties: {
                                            label: { type: 'string', required: true, description: 'Link text.' },
                                            href: { type: 'string', required: true, description: 'Relative target, e.g. alarm.html.' },
                                        },
                                    },
                                },
                            },
                        },
                        description: 'Sidebar sections, top to bottom.',
                    },
                },
            },
            subtitle: {
                type: 'string',
                description: 'One sentence under the page title saying what the page is for. Needs "layout".',
            },
            enums: {
                type: 'array',
                description: 'Value-to-text maps, emitted once per page as AWP_Enum_Def. Use these for state codes the operator ' +
                    'should not have to memorise. Repeat the SAME list on every page that uses it: each page is ' +
                    'independent, so a map declared only on the page you are editing breaks the others.',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        name: { type: 'string', required: true, description: 'Map name, e.g. OPERATE_MODE. Referenced by enum_ref.' },
                        values: {
                            type: 'array',
                            description: 'One entry per code the PLC can hold, e.g. { value: 3, text: "Automatic" }.',
                            items: {
                                type: 'object',
                                additionalProperties: false,
                                properties: {
                                    value: { type: 'integer', required: true, description: 'The integer the PLC holds.' },
                                    text: { type: 'string', required: true, description: 'The text to show instead.' },
                                },
                            },
                        },
                    },
                },
            },
            blocks_dir: {
                type: 'string',
                description: 'Directory of exported block XML used to precheck the tags. Strongly recommended: without it a tag the ' +
                    'CPU cannot resolve renders as nothing and reports nothing.',
            },
            refresh_seconds: {
                type: 'integer',
                description: 'Auto-refresh period via <meta http-equiv="refresh">. Omit for no refresh. The CPU does NOT refresh ' +
                    'user pages on its own; the configured global update interval does not apply to them.',
            },
            nav: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        label: { type: 'string', required: true, description: 'Link text.' },
                        href: { type: 'string', required: true, description: 'Relative link, e.g. alarm.html.' },
                    },
                },
                description: 'Header links to sibling pages in the same application directory.',
            },
            note: { type: 'string', description: 'Footer sentence, e.g. where the values come from.' },
            dry_run: { type: 'boolean', description: 'Validate and report without writing the file (default false).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => renderOutcome(value),
        },
        async execute(args, exec) {
            const started = Date.now();
            const operation = 'WebPageGenerate';
            const dryRun = args.dry_run ?? false;
            const target = sessionPath(args.output_path, exec);
            const dashboardTags = (args.tags ?? []).map((tag) => ({
                ...(tag.block === undefined ? {} : { db: tag.block }),
                path: tag.path,
                label: tag.label,
                ...(tag.unit === undefined ? {} : { unit: tag.unit }),
            }));
            // The sectioned form is the one the sidebar renders; the flat `tags` form stays because
            // it is what every existing page and test uses, and a caller with six values should not
            // have to invent a section to ask for a table.
            const sections = (args.sections ?? []).map((section) => ({
                ...(section.title === undefined ? {} : { title: section.title }),
                items: (section.items ?? []).map((item) => ({
                    ...(item.block === undefined ? {} : { db: item.block }),
                    path: item.path,
                    label: item.label,
                    ...(item.unit === undefined ? {} : { unit: item.unit }),
                    ...(item.kind === undefined ? {} : { kind: item.kind }),
                    ...(item.span === undefined ? {} : { span: item.span }),
                    ...(item.hint === undefined ? {} : { hint: item.hint }),
                    ...(item.enum_ref === undefined ? {} : { enumRef: item.enum_ref }),
                })),
            }));
            const usesTemplate = args.layout !== undefined || sections.length > 0;
            // Everything the precheck needs to see, whichever shape the caller used.
            const allTags = [
                ...dashboardTags,
                ...sections.flatMap((section) => section.items),
            ];
            if (allTags.length === 0) {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    summary: 'the page was not generated: it would be empty',
                    data: null,
                    error: {
                        code: 'empty_page',
                        message: 'Pass "tags" for a plain table, or "sections" (with "layout") for the sidebar layout.',
                    },
                }));
            }
            // 1. Precheck against the exports: a page whose tags the CPU will not resolve is worse
            //    than no page, because it looks finished.
            let blockers = [];
            if (args.blocks_dir !== undefined) {
                const directory = sessionPath(args.blocks_dir, exec);
                const blocks = [];
                const walk = async (current) => {
                    for (const entry of await readdir(current, { withFileTypes: true })) {
                        const full = join(current, entry.name);
                        if (entry.isDirectory()) {
                            await walk(full);
                        }
                        else if (entry.name.toLowerCase().endsWith('.xml')) {
                            const text = await readFile(full, 'utf8').catch(() => null);
                            if (text !== null && /<SW\.Blocks\./u.test(text))
                                blocks.push(readBlockAccess(text));
                        }
                    }
                };
                try {
                    await walk(directory);
                }
                catch {
                    return asJsonOutcome(localOutcome(operation, started, {
                        ok: false,
                        summary: 'blocks_dir does not exist, so the tags were not prechecked',
                        data: { blocksDir: directory },
                        error: { code: 'missing_directory', message: `${directory} does not exist` },
                    }));
                }
                blockers = findBlockers(blocks, allTags.filter((tag) => tag.db !== undefined).map((tag) => ({ block: tag.db ?? '', path: tag.path })));
                if (blockers.length > 0) {
                    return asJsonOutcome(localOutcome(operation, started, {
                        ok: false,
                        dryRun: true,
                        summary: `the page was not generated: ${blockers.length} requested tag(s) cannot be read from a web page`,
                        data: { blockers: blockers.map((blocker) => ({ ...blocker })), checkedBlocks: blocks.length },
                        error: {
                            code: 'web_access_blocked',
                            message: `${blockers.length} requested tag(s) cannot be read from a web page, so the generated page would ` +
                                'show blank cells with no error anywhere. Fix the block flags, or choose other tags.',
                            details: { blockers: blockers.length },
                        },
                    }));
                }
            }
            // 2. Render, then split: a page over 64 KB does not compile, and the split has to happen
            //    at a boundary that never cuts a command or a tag reference.
            let page;
            try {
                page = usesTemplate
                    ? renderSitePage({
                        title: args.title,
                        ...(args.subtitle === undefined ? {} : { subtitle: args.subtitle }),
                        // A sectioned page without an explicit layout still gets a sidebar: a site of
                        // one page with no way to reach its siblings is the failure this template
                        // exists to prevent, and an empty sidebar is cheaper to fix than a missing one.
                        layout: siteLayout(args.layout),
                        sections: sections.length > 0
                            ? sections
                            : [{ items: dashboardTags.map((tag) => ({ ...tag })) }],
                        ...(args.refresh_seconds === undefined ? {} : { refreshSeconds: args.refresh_seconds }),
                        ...(args.note === undefined ? {} : { note: args.note }),
                        ...(args.enums === undefined ? {} : { enums: args.enums.map(toEnumMap) }),
                    })
                    : renderDashboard({
                        title: args.title,
                        tags: dashboardTags,
                        ...(args.refresh_seconds === undefined ? {} : { refreshSeconds: args.refresh_seconds }),
                        ...(args.nav === undefined ? {} : { nav: args.nav }),
                        ...(args.note === undefined ? {} : { note: args.note }),
                    });
            }
            catch (error) {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    summary: 'the page could not be rendered',
                    data: null,
                    error: {
                        code: 'render_failed',
                        message: error instanceof Error ? error.message : String(error),
                    },
                }));
            }
            const plan = planFragments(page, { prefix: 'part' });
            if (plan.problems.length > 0) {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    dryRun: true,
                    summary: `the page could not be split into fragments: ${plan.problems[0] ?? 'unknown reason'}`,
                    data: { totalBytes: plan.totalBytes, problems: [...plan.problems] },
                    error: {
                        code: 'fragment_failed',
                        message: plan.problems.join(' '),
                        details: { totalBytes: plan.totalBytes },
                    },
                }));
            }
            const text = plan.fragments.map((fragment) => fragment.text).join('');
            const report = validateAwp({ path: target, text });
            const fragmentRows = plan.fragments.map((fragment) => ({
                index: fragment.index,
                name: fragment.name,
                bytes: fragment.bytes,
                withinLimit: fragment.bytes <= AWP_LIMITS.fragmentBytes,
            }));
            // 3. A generated page that fails its own validator is a bug, not a user error: report it
            //    as such rather than writing a file that will not compile.
            if (report.problems.length > 0) {
                return asJsonOutcome(localOutcome(operation, started, {
                    ok: false,
                    dryRun: true,
                    summary: `the generated page breaks ${report.problems.length} AWP rule(s); nothing was written`,
                    data: {
                        problems: problemsToRows(report.problems),
                        fragments: fragmentRows,
                        totalBytes: plan.totalBytes,
                    },
                    error: {
                        code: 'generated_page_invalid',
                        message: `the generated page breaks its own validator: ${problemCounts(report.problems)}`,
                        details: { problemTotal: report.problems.length },
                    },
                }));
            }
            if (!dryRun) {
                await mkdir(dirname(target), { recursive: true });
                await writeFile(target, text, 'utf8');
            }
            const summary = `${dryRun ? 'validated' : 'wrote'} ${target}: ${allTags.length} value(s), ` +
                `${plan.totalBytes} bytes, ${plan.fragments.length} fragment(s), ` +
                `${args.refresh_seconds === undefined ? 'no auto-refresh' : `refreshes every ${args.refresh_seconds}s`}.`;
            const nextStep = 'The page exists on disk only. Deploying it needs the Web DB and fragment DB blocks generated and ' +
                'downloaded by the operator, and the CPU web server switched on.';
            return asJsonOutcome(localOutcome(operation, started, {
                ok: true,
                dryRun,
                summary,
                data: {
                    path: target,
                    totalBytes: plan.totalBytes,
                    limitBytes: AWP_LIMITS.fragmentBytes,
                    fragmented: plan.fragmented,
                    fragments: fragmentRows,
                    tags: allTags.map((tag) => ({
                        block: tag.db ?? null,
                        path: tag.path,
                        reference: `:=${tag.db === undefined ? `"${tag.path}"` : `"${tag.db}".${tag.path}`}:`,
                    })),
                    prechecked: args.blocks_dir !== undefined,
                    nextStep,
                    verbose,
                },
                ...(dryRun
                    ? {}
                    : { changes: [{ kind: 'file', path: target, bytes: plan.totalBytes }] }),
            }));
        },
    }));
    // ------------------------------------------------------------ web_server_config_check
    register(defineTool({
        name: 'web_server_config_check',
        description: 'Judge a CPU\'s web-server settings against what the AWP workflow needs, before anybody presses ' +
            '"Generate blocks". Takes the twelve "Webserver*" attribute values that "hardware_parameters" reads (pass its ' +
            '"webServer" object straight in), optionally the files in the HTML directory, the DB numbers the project ' +
            'already uses, and the extensions that carry AWP commands. Returns one finding per problem with severity ' +
            'error/warning/note, what the project currently holds, the expected value, what breaks if it is left alone, ' +
            'and the exact TIA Portal dialog that holds the field. The checks encode what a live PLC taught: an HTML ' +
            'directory the dialog will not accept, a default page whose extension differs from the file on disk, a ' +
            'fragment DB number that collides with a process DB (which surfaces only as an opaque internal error on ' +
            'download), a Web DB number other than 333, and a page extension missing from "Files with dynamic content". ' +
            'Purely local: reads a snapshot, needs no TIA Portal and no PLC.',
        parameters: {
            web_server: {
                type: 'object',
                required: true,
                additionalProperties: false,
                description: 'The "webServer" object returned by hardware_parameters (mode "values", item = the CPU). Field names are ' +
                    'the attribute names, e.g. WebserverActivate, WebserverHTMLDirectory, WebserverDefaultHTMLPage.',
                properties: {
                    WebserverActivate: { type: 'boolean', description: 'WebserverActivate.' },
                    WebserverHTMLDirectory: { type: 'string', description: 'WebserverHTMLDirectory.' },
                    WebserverDefaultHTMLPage: { type: 'string', description: 'WebserverDefaultHTMLPage.' },
                    WebserverApplicationName: { type: 'string', description: 'WebserverApplicationName.' },
                    WebserverFilesWithDynamicContent: { type: 'string', description: 'WebserverFilesWithDynamicContent.' },
                    WebserverDBNumber: { type: 'integer', description: 'WebserverDBNumber (the manual pins this at 333).' },
                    WebserverFragmentDBStartNumber: { type: 'integer', description: 'WebserverFragmentDBStartNumber.' },
                    WebserverHttpsOnly: { type: 'boolean', description: 'WebserverHttpsOnly.' },
                    WebserverAutomaticUpdate: { type: 'boolean', description: 'WebserverAutomaticUpdate.' },
                    WebserverUpdateInterval: { type: 'string', description: 'WebserverUpdateInterval, in seconds.' },
                    WebserverEntryPage: { type: 'string', description: 'WebserverEntryPage ("0" is the system start page).' },
                },
            },
            html_directory: {
                type: 'string',
                description: 'The HTML directory holding the pages. When given (or defaulted from the snapshot), its file list is read ' +
                    'so "Default HTML page" can be checked against a real file — that mismatch is what makes the dialog ' +
                    'refuse with a message that names no field.',
            },
            blocks_dir: {
                type: 'string',
                description: 'Directory of exported block XML. When given, the DB numbers found there are used to detect a fragment ' +
                    'start number that collides with a real block.',
            },
            awp_page_extensions: {
                type: 'array',
                items: { type: 'string' },
                description: 'Extensions (without the dot) of pages that carry AWP commands, e.g. ["html"]. Checked against "Files with ' +
                    'dynamic content"; a page outside that list delivers its ":=" commands to the browser as text.',
            },
            require_ui_ready: {
                type: 'boolean',
                description: 'Treat an unset HTML directory as an error rather than a warning (default true). Set false when the ' +
                    'caller intends to generate through Openness, whose four-argument overload does not need the field.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => renderOutcome(value),
        },
        async execute(args, exec) {
            const started = Date.now();
            const operation = 'WebServerConfigCheck';
            const snapshot = {
                activate: args.web_server.WebserverActivate,
                htmlDirectory: args.web_server.WebserverHTMLDirectory,
                defaultHtmlPage: args.web_server.WebserverDefaultHTMLPage,
                applicationName: args.web_server.WebserverApplicationName,
                dynamicContent: args.web_server.WebserverFilesWithDynamicContent,
                webDbNumber: args.web_server.WebserverDBNumber,
                fragmentDbStartNumber: args.web_server.WebserverFragmentDBStartNumber,
                httpsOnly: args.web_server.WebserverHttpsOnly,
                automaticUpdate: args.web_server.WebserverAutomaticUpdate,
                updateInterval: args.web_server.WebserverUpdateInterval,
                entryPage: args.web_server.WebserverEntryPage,
            };
            const context = {};
            const diagnostics = [];
            // The directory list is what turns "the name you typed" into "the file that exists".
            const directory = args.html_directory ?? snapshot.htmlDirectory ?? undefined;
            if (directory !== undefined && directory.trim().length > 0) {
                const resolved = sessionPath(directory, exec);
                try {
                    const info = await stat(resolved);
                    if (info.isDirectory()) {
                        const entries = await readdir(resolved, { withFileTypes: true });
                        context.directoryFiles = entries.filter((entry) => entry.isFile()).map((entry) => entry.name);
                        diagnostics.push({ level: 'info', message: `Read ${context.directoryFiles.length} file(s) from ${resolved}.` });
                    }
                    else {
                        diagnostics.push({ level: 'warning', message: `${resolved} is a file, not the HTML directory.` });
                    }
                }
                catch {
                    diagnostics.push({
                        level: 'warning',
                        message: `${resolved} does not exist on this machine, so "Default HTML page" could not be checked against a real file.`,
                    });
                }
            }
            if (args.blocks_dir !== undefined) {
                const resolved = sessionPath(args.blocks_dir, exec);
                const numbers = [];
                const walk = async (current) => {
                    let entries;
                    try {
                        entries = await readdir(current, { withFileTypes: true });
                    }
                    catch {
                        return;
                    }
                    for (const entry of entries) {
                        const full = join(current, entry.name);
                        if (entry.isDirectory()) {
                            await walk(full);
                            continue;
                        }
                        if (!entry.name.toLowerCase().endsWith('.xml'))
                            continue;
                        const text = await readFile(full, 'utf8').catch(() => null);
                        if (text === null || !/<SW\.Blocks\./u.test(text))
                            continue;
                        const block = readBlockAccess(text);
                        if (block.number !== undefined)
                            numbers.push(block.number);
                    }
                };
                await walk(resolved);
                context.usedDbNumbers = numbers;
                diagnostics.push({
                    level: 'info',
                    message: `Collected ${numbers.length} DB number(s) from ${resolved} for the collision check.`,
                });
            }
            if (args.awp_page_extensions !== undefined)
                context.awpPageExtensions = args.awp_page_extensions;
            const report = checkWebServerConfig(snapshot, context, {
                requireUiReady: args.require_ui_ready ?? true,
            });
            const nextStep = report.ok
                ? 'Settings are in place. Next: press "Generate blocks" in that same dialog, then compile and download ' +
                    '(Download > All, not a delta), then run web_page_live_check against the CPU.'
                : 'Fix the errors above in TIA Portal, then call this again. Do not press "Generate blocks" yet: it ' +
                    'either refuses or produces blocks that cannot be reached.';
            return asJsonOutcome(localOutcome(operation, started, {
                ok: report.ok,
                dryRun: true,
                summary: report.summary,
                data: {
                    worst: report.worst,
                    findings: report.findings.map((finding) => ({
                        rule: finding.rule,
                        severity: finding.severity,
                        field: finding.field,
                        current: finding.current,
                        ...(finding.expected === undefined ? {} : { expected: finding.expected }),
                        message: finding.message,
                        ...(finding.fix === undefined ? {} : { fix: finding.fix }),
                    })),
                    webDbNumber: WEB_DB_NUMBER,
                    safeFragmentStart: SAFE_FRAGMENT_START,
                    nextStep,
                    verbose,
                },
                diagnostics,
                ...(report.ok
                    ? {}
                    : {
                        error: {
                            code: 'web_config_incomplete',
                            message: report.summary,
                            details: {
                                errors: report.findings.filter((finding) => finding.severity === 'error').length,
                                warnings: report.findings.filter((finding) => finding.severity === 'warning').length,
                            },
                        },
                    }),
            }));
        },
    }));
    // ------------------------------------------------------------ web_page_live_check
    register(defineTool({
        name: 'web_page_live_check',
        description: 'Prove a generated page is really being served, by logging in to the CPU and fetching it. Answers the one ' +
            'question no static check can: is it live? Logs in through the portal form (FormLogin), reuses the session ' +
            'cookie, then fetches "https://<host>/awp/<application>/<page>" and judges the response: the CPU\'s ' +
            '451-byte redirect stub means the page is missing or the user lacks the "open user-defined web pages" ' +
            'authorization; 404 means the blocks were never downloaded or the URL does not match the CPU properties; a ' +
            'body still containing ":=" means the AWP commands were never compiled. On success it lists the values each ' +
            'tag position rendered. Measured behaviour it encodes: an anonymous request returns the same 200 + redirect ' +
            'stub for a real page, a missing page and a missing application alike, so the login is what makes the answer ' +
            'meaningful. Needs network access to the PLC; no TIA Portal and no controller.',
        parameters: {
            host: {
                type: 'string',
                required: true,
                description: 'PLC address, e.g. 192.168.1.1. An "https://" prefix is accepted.',
            },
            page: {
                type: 'string',
                required: true,
                description: 'Page file name as set in "Default HTML page", e.g. index.html. Must include the extension.',
            },
            application: {
                type: 'string',
                description: 'Application name from the CPU properties. Omit or leave empty when that field is empty — the URL then ' +
                    'has no /awp/<application>/ segment.',
            },
            user: { type: 'string', required: true, description: 'Web server user name, e.g. admin.' },
            password: { type: 'string', required: true, description: 'Password for that user.' },
            page_path: {
                type: 'string',
                description: 'The page source on disk. When given, its ":=" tags are read and paired with the served values, so the ' +
                    'report shows which tag produced which value instead of only that substitution happened.',
            },
            timeout_ms: { type: 'integer', description: 'Per-request timeout in milliseconds (default 20000).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => renderOutcome(value),
        },
        async execute(args, exec) {
            const started = Date.now();
            const operation = 'WebPageLiveCheck';
            // The tags are taken from the source page because the served page no longer contains them:
            // the CPU replaces each one with its value in place.
            let expectedTags = [];
            if (args.page_path !== undefined) {
                const source = sessionPath(args.page_path, exec);
                const text = await readFile(source, 'utf8').catch(() => null);
                if (text !== null)
                    expectedTags = scanReadAreas(text).areas.map((area) => area.name);
            }
            const report = await checkLivePage({
                host: args.host,
                application: args.application ?? '',
                page: args.page,
                credentials: { user: args.user, password: args.password },
                timeoutMs: args.timeout_ms ?? 20000,
            }, expectedTags);
            const nextStep = report.verdict === 'served'
                ? 'The page is live. If a value looks wrong, compare it against the same tag in TIA Portal online: an ' +
                    'empty WString and an unresolved tag both render as nothing.'
                : report.verdict === 'not_found'
                    ? 'Check the application name and the page file name against the CPU properties, then confirm the Web ' +
                        'DB (333) and the fragment DBs were actually downloaded — Download > All, not a delta.'
                    : report.verdict === 'redirected_to_login'
                        ? 'In TIA Portal: Protection & Security > Users and roles > the user used here (or Anonymous for ' +
                            'unauthenticated access) > grant "open user-defined web pages". Download the hardware configuration ' +
                            'afterwards.'
                        : report.verdict === 'substitution_failed'
                            ? 'Add the page extension to "Files with dynamic content" under Web server > Advanced, regenerate ' +
                                'and download.'
                            : 'Confirm the CPU is reachable at that address and the web server is activated.';
            return asJsonOutcome(localOutcome(operation, started, {
                ok: report.ok,
                dryRun: true,
                summary: report.summary,
                data: {
                    verdict: report.verdict,
                    url: report.url,
                    ...(report.status === undefined ? {} : { status: report.status }),
                    ...(report.bytes === undefined ? {} : { bytes: report.bytes }),
                    ...(report.unsubstituted === undefined ? {} : { unsubstitutedSequences: report.unsubstituted }),
                    values: report.values ?? [],
                    expectedTags: expectedTags.length,
                    notes: [...report.notes],
                    nextStep,
                    verbose,
                },
                ...(report.ok
                    ? {}
                    : {
                        error: {
                            code: `page_${report.verdict}`,
                            message: report.summary,
                            details: { url: report.url, ...(report.status === undefined ? {} : { status: report.status }) },
                        },
                    }),
            }));
        },
    }));
    return registered;
}
/**
 * Appended to every web tool description.
 *
 * The boundary paragraph exists because a model that has generated a page will otherwise say it
 * is live: nothing here downloads a block, and the CPU does not refresh user pages by itself.
 */
const WEB_BOUNDARY = 'Boundary: these tools generate, check and verify files, and web_page_live_check reads a running PLC. They do not ' +
    'create the Web DB / fragment DB blocks (press "Generate blocks" in the CPU properties), do not download ' +
    'anything (F-activated PLCs cannot be downloaded through Openness at all), do not switch the CPU web server on, ' +
    'and do not configure user roles or the "open user-defined web pages" authorization — none of that is on the ' +
    'Openness V17 surface. The CPU also does NOT auto-refresh user pages; only a <meta http-equiv="refresh"> or a ' +
    'script refreshes them, unlike the built-in system pages. Workflow: docs/AWP-WORKFLOW.md.';
