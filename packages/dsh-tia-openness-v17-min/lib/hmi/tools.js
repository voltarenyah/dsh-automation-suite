/**
 * Classic-HMI tools (the `./hmi` row, decision D44).
 *
 * Every HMI tool lives here and never in `src/tools.ts`: that file is already 193 KB and
 * D31 §4 names it as the reason a new capability gets its own module. The row registers
 * against the host row's `tiaOpennessRuntime` seam, so no HMI tool owns a process or a
 * configuration of its own.
 *
 * <b>The four operations of this slice</b> (L0 + L1, HMI-PLAN §3–§4):
 *
 * | Tool | Layer | What it answers |
 * |---|---|---|
 * | {@link HmiInventory} | L0 | how big the HMI is and how it is organised — metadata only, no export |
 * | {@link HmiScreenDetail} | L0 | what one screen contains: control counts, faceplate bindings, referenced tags |
 * | {@link HmiExport} | L1 | writes a diffable, auditable tree plus `_manifest.json` |
 * | {@link HmiCompile} | L1 | does it still compile, and what does TIA say |
 * | {@link HmiValidate} | L1 | static pre-import check — the five measured failure modes |
 * | {@link HmiCrossCheck} | L1 | HMI tag ↔ PLC tag in both directions |
 *
 * <b>The capability boundary, stated in every description on purpose</b> (HMI-PLAN §1.2):
 * no download (`HmiTarget.GetService<DownloadProvider>()` returns null), no WinCC Unified
 * (zero `HmiUnified` types in the V17 assemblies), no multi-user projects, no control-level
 * object model (everything is whole-screen XML), and nothing here edits a project.
 *
 * @module @automation-suite/tia-openness-v17/hmi/tools
 */
import { defineTool } from '@deepseek-ai/dsh-tools';
import { readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { join, isAbsolute, dirname, extname } from 'node:path';
import { changesOf, diagnosticsOf, localFailure } from '../protocol.js';
import { runHmiCrossCheck } from './cross-check.js';
import { renderHmiInventory } from './inventory-render.js';
import { mergeScreenDetails } from './screen-detail.js';
import { HMI_RULES, validateHmiFiles } from './xml-validate.js';
import { editHmiProperties, locateObjects } from './edit.js';
/** The controller payload is JSON by construction; this only satisfies the type system. */
function asJson(value) {
    return value;
}
function record(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}
function text(value) {
    if (typeof value === 'string')
        return value;
    if (typeof value === 'number' || typeof value === 'boolean')
        return String(value);
    return undefined;
}
function numberOf(value) {
    return typeof value === 'number' ? value : undefined;
}
function list(value) {
    return Array.isArray(value) ? value : [];
}
/**
 * One-line summary of a controller frame, in the same voice as the PLC tools: a dry run says
 * it validated, a success says what was produced, a failure leads with the controller's own
 * message and its hint.
 */
function summarize(operation, frame) {
    if (frame.ok) {
        if (frame.dryRun === true)
            return `${operation} was validated in dry-run mode; pass dry_run=false to execute it.`;
        return `${operation} completed${frame.durationMs === undefined ? '' : ` in ${frame.durationMs} ms`}.`;
    }
    const message = frame.error?.message ?? 'the controller reported a failure';
    const details = record(frame.error?.details);
    const hint = details === null ? undefined : text(details['hint']);
    return hint === undefined ? message : `${message} ${hint}`;
}
async function runOperation(dependencies, operation, params, signal) {
    const frame = await dependencies.request(operation, params, signal === undefined ? {} : { signal });
    return {
        ok: frame.ok,
        operation,
        dryRun: frame.dryRun === true,
        summary: summarize(operation, frame),
        data: record(frame.data),
        changes: changesOf(frame),
        diagnostics: diagnosticsOf(frame),
        error: frame.ok ? null : (frame.error ?? { code: 'unknown_failure', message: 'The controller reported no error detail.' }),
        durationMs: frame.durationMs ?? 0,
    };
}
/** The canonical output envelope, identical to the PLC tools' so one renderer rule fits both. */
const OUTCOME_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    description: 'Structured outcome of one TIA Portal V17 classic-HMI operation.',
    properties: {
        ok: { type: 'boolean', required: true, description: 'True when the operation itself succeeded.' },
        operation: { type: 'string', required: true, description: 'The controller operation that ran.' },
        dryRun: { type: 'boolean', required: true, description: 'True when nothing was written.' },
        summary: { type: 'string', required: true, description: 'One-line human readable result.' },
        data: { type: 'json', description: 'The controller payload for this operation.' },
        changes: { type: 'array', required: true, items: { type: 'json' }, description: 'What the operation changed.' },
        diagnostics: { type: 'array', required: true, items: { type: 'json' }, description: 'Controller diagnostics.' },
        error: { type: 'json', description: 'Structured failure: code, message and details.' },
        durationMs: { type: 'number', required: true, description: 'Time the controller spent on the operation.' },
    },
};
/**
 * The registry validates the canonical value against the declared schema and rejects anything
 * that is not lossless JSON, so the envelope is converted once here instead of at every return
 * site.
 */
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
// ------------------------------------------------------------ hmi_validate (local)
/**
 * The five checks `hmi_validate` can run, in the order the tool documents them.
 *
 * Derived from `HMI_RULES` (the authority in `xml-validate.ts`) so the tool default
 * and the validator can never drift apart.
 */
const HMI_VALIDATE_CHECKS = [...HMI_RULES];
/**
 * Bound on files one `hmi_validate` call reads, so a directory cannot mean "the disk".
 *
 * 2000, not 400: a full classic-HMI export of the reference project is **406** files
 * (147 screens + 114 pop-ups + 4 slide-ins + 3 templates + 13 tag tables + 86 text lists +
 * 2 graphic lists + 19 cycles + 18 scripts), so a lower bound silently dropped six files
 * of a perfectly normal tree — measured 2026-11-30. Reaching the bound is now a **failure**
 * (see `collectHmiXmlFiles`), never a quiet partial pass: a pre-import gate that checked
 * 95% of a tree and said "no problem found" is worse than no gate.
 */
const MAX_HMI_VALIDATE_FILES = 2000;
/** Reported problems per call; `totalProblems` stays the real count. */
const MAX_HMI_VALIDATE_PROBLEMS = 200;
/** A caller path resolved against the session working directory when it is relative. */
function hmiResolvePath(root, path) {
    if (path === '' || isAbsolute(path))
        return path;
    return root === undefined ? path : join(root, path);
}
/**
 * Expands the caller's `files` (files or directories) into the `.xml` files to read.
 *
 * A directory is walked recursively and sorted, so two runs over the same export tree
 * report in the same order; the walk is capped at {@link MAX_HMI_VALIDATE_FILES} so one
 * call can never walk a whole disk.
 */
async function collectHmiXmlFiles(paths, root) {
    const found = [];
    let truncated = false;
    const visit = async (path, depth) => {
        if (truncated || depth > 32)
            return;
        if (found.length >= MAX_HMI_VALIDATE_FILES) {
            // Hitting the bound is reported, never absorbed: a gate that silently checked part of
            // a tree and said "no problem found" is worse than no gate (2026-11-30, 406-file export
            // against a 400-file cap).
            truncated = true;
            return;
        }
        let info;
        try {
            info = await stat(path);
        }
        catch {
            return; // A missing path is reported as "no file found", not as a crash.
        }
        if (info.isFile()) {
            if (extname(path).toLowerCase() === '.xml')
                found.push(path);
            return;
        }
        if (!info.isDirectory())
            return;
        let entries;
        try {
            entries = await readdir(path, { withFileTypes: true });
        }
        catch {
            return;
        }
        entries.sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
        for (const entry of entries) {
            if (found.length >= MAX_HMI_VALIDATE_FILES) {
                // Same rule inside one directory: stop by reporting, not by going quiet.
                truncated = true;
                return;
            }
            const child = join(path, entry.name);
            if (entry.isDirectory())
                await visit(child, depth + 1);
            else if (entry.isFile() && extname(entry.name).toLowerCase() === '.xml')
                found.push(child);
        }
    };
    for (const path of paths)
        await visit(hmiResolvePath(root, path), 0);
    return { files: found, truncated };
}
/** Reads `{ schemaVersion, types: [] }` (a bare array is accepted too) written by `hmi_export`. */
function parseFaceplateTypes(body, file) {
    let parsed;
    try {
        parsed = JSON.parse(body);
    }
    catch (error) {
        throw new Error(`${file} is not valid JSON: ${error.message}`);
    }
    if (Array.isArray(parsed))
        return parsed.filter((entry) => typeof entry === 'string');
    const container = record(parsed);
    if (container === null)
        throw new Error(`${file} must hold an object with a "types" array.`);
    return list(container['types']).filter((entry) => typeof entry === 'string');
}
/**
 * The screen numbers an `hmi_export` manifest records.
 *
 * Optional context: without it the `screen_number` check still compares the files of the
 * batch among themselves. With it, a copied screen is caught even when the batch holds
 * only the copy — which is the normal case, since the original lives in the project.
 */
function manifestScreenNumbers(body, file) {
    let parsed;
    try {
        parsed = JSON.parse(body);
    }
    catch {
        return [];
    }
    const container = record(parsed);
    if (container === null)
        return [];
    const numbers = [];
    for (const entry of list(container['targets'])) {
        const row = record(entry);
        if (row === null)
            continue;
        const number = numberOf(row['screenNumber']);
        if (number === undefined)
            continue;
        const name = text(row['name']);
        numbers.push(name === undefined ? { number, source: file } : { number, name, source: file });
    }
    return numbers;
}
/**
 * Runs `hmi_validate` entirely in this process.
 *
 * <b>No controller call, by design.</b> The check has to work on a committed `source/`
 * tree and inside a unit test, and a failed import is exactly what it exists to prevent —
 * so it must not need an open project either. The envelope is the same {@link ToolOutcome}
 * every other HMI tool returns, with `dryRun: true` because this tool never writes.
 */
async function validateHmiLocally(paths, checks, faceplateTypesFile, maxProblems, root) {
    const started = Date.now();
    const operation = 'HmiValidate';
    const requested = HMI_RULES.filter((rule) => checks.includes(rule));
    if (requested.length === 0) {
        return localValidateFailure('hmi_validate_no_checks', `None of the requested checks is known. Allowed: ${HMI_RULES.join(', ')}.`, { checks: [...checks] }, started);
    }
    const { files, truncated: filesTruncated } = await collectHmiXmlFiles(paths, root);
    if (files.length === 0) {
        return localValidateFailure('hmi_validate_no_files', `No .xml file was found under ${paths.map((path) => `"${path}"`).join(', ')}. hmi_validate reads exported ` +
            'Simatic ML XML, so point it at the files or the directory hmi_export wrote.', { files: [...paths] }, started);
    }
    if (filesTruncated) {
        // Refuse rather than check part of a tree: whoever calls this is about to import.
        return localValidateFailure('hmi_validate_too_many_files', `The files list expands to more than ${MAX_HMI_VALIDATE_FILES} XML files, so only the first ` +
            `${MAX_HMI_VALIDATE_FILES} would have been read. Validating a part of a tree and reporting "no problem ` +
            'found" would be a false pass, so nothing was validated. Narrow `files` (one family or one folder at a ' +
            'time), or raise the bound in src/hmi/tools.ts if the corpus really is that large.', { files: [...paths], limit: MAX_HMI_VALIDATE_FILES }, started);
    }
    const read = [];
    const unreadable = [];
    for (const file of files) {
        try {
            read.push({ path: file, text: await readFile(file, 'utf8') });
        }
        catch (error) {
            unreadable.push(`${file}: ${error.message}`);
        }
    }
    let faceplateTypes = null;
    let faceplateTypesSource = null;
    const typesFile = faceplateTypesFile === undefined ? undefined : hmiResolvePath(root, faceplateTypesFile);
    if (typesFile !== undefined) {
        try {
            faceplateTypes = parseFaceplateTypes(await readFile(typesFile, 'utf8'), typesFile);
            faceplateTypesSource = typesFile;
        }
        catch (error) {
            // A named-but-unreadable type list must fail: silently skipping would report a
            // skipped check as a pass, which is the one thing this tool must never do.
            return localValidateFailure('hmi_validate_faceplate_types_unreadable', `faceplate_types_file could not be read: ${error.message} The faceplate_types check cannot ` +
                'be answered without it. Re-run hmi_export to rewrite faceplate_types.json, or drop the check.', { faceplate_types_file: typesFile }, started);
        }
    }
    // Screen numbers already taken: a manifest beside the files, or beside the type list.
    // A committed export tree is exactly this shape.
    const knownScreenNumbers = [];
    const manifestDirs = new Set();
    for (const file of files)
        manifestDirs.add(dirname(file));
    if (typesFile !== undefined)
        manifestDirs.add(dirname(typesFile));
    for (const dir of manifestDirs) {
        const manifest = join(dir, '_manifest.json');
        try {
            knownScreenNumbers.push(...manifestScreenNumbers(await readFile(manifest, 'utf8'), manifest));
        }
        catch {
            // No manifest next to these files: the batch comparison still runs.
        }
    }
    const report = validateHmiFiles(read, {
        checks: requested,
        faceplateTypes,
        faceplateTypesSource,
        knownScreenNumbers,
        maxProblems: maxProblems > 0 ? maxProblems : MAX_HMI_VALIDATE_PROBLEMS,
    });
    report.unreadable += unreadable.length;
    const ok = report.totalProblems === 0;
    const ruleCounts = Object.entries(report.problemsByRule)
        .map(([rule, count]) => `${rule}: ${count}`)
        .join(', ');
    const skippedNote = report.checksSkipped.length === 0
        ? ''
        : ` SKIPPED (not passed): ${report.checksSkipped.map((entry) => entry.rule).join(', ')} — see checksSkipped.`;
    const data = {
        filesChecked: report.files,
        unreadable: report.unreadable,
        problemCount: report.totalProblems,
        problemsTruncated: report.truncated,
        problemsByRule: report.problemsByRule,
        checksRun: report.checksRun,
        checksSkipped: report.checksSkipped.map((entry) => ({ rule: entry.rule, reason: entry.reason })),
        rootObjects: report.rootObjects,
        screenNumbers: {
            screens: report.screenNumbers.screens,
            withNumber: report.screenNumbers.withNumber,
            withoutNumber: report.screenNumbers.withoutNumber,
            duplicates: report.screenNumbers.duplicates,
            knownSources: report.screenNumbers.sources,
        },
        faceplateInstances: report.faceplateInstances,
        dependentObjects: { lines: report.dependentObjects.lines, ioFields: report.dependentObjects.ioFields },
        problems: report.problems.map((problem) => ({
            file: problem.file,
            rule: problem.rule,
            line: problem.line,
            column: problem.column,
            message: problem.message,
            suggestion: problem.suggestion,
        })),
        notes: report.notes,
    };
    if (unreadable.length > 0)
        data['unreadableFiles'] = unreadable;
    if (faceplateTypesSource !== null)
        data['faceplateTypesFile'] = faceplateTypesSource;
    const summary = ok
        ? `${operation}: ${report.files} file(s), ${report.checksRun.length} of ${HMI_RULES.length} check(s) ran, ` +
            `no problem found.${skippedNote}`
        : `${operation}: ${report.totalProblems} problem(s) in ${report.files} file(s) (${ruleCounts}). TIA would ` +
            `reject the import; nothing was imported.${skippedNote}`;
    return {
        ok,
        operation,
        dryRun: true,
        summary,
        data,
        changes: [],
        diagnostics: [],
        error: ok
            ? null
            : {
                code: 'hmi_validate_problems',
                message: `${report.totalProblems} pre-import problem(s): ${ruleCounts}. TIA would reject the import, so the ` +
                    `files were not imported.${skippedNote}`,
            },
        durationMs: Date.now() - started,
    };
}
/**
 * Runs `hmi_edit_property` entirely in this process.
 *
 * **No controller, by design.** The operator is text surgery on an export; making it need an open
 * project would put the cheapest, most reversible step of the L2 pipeline behind TIA. It also means
 * the same code runs in a unit test.
 *
 * <b>What it refuses to do.</b> Every refusal comes back as data, never as an exception and never as
 * a silent skip: a caller that asked for five edits and got three must see the other two. When at
 * least one edit could not be applied the outcome is `ok: false` — a partial write the caller did not
 * ask for is exactly what this tool exists to prevent — but the accepted edits are still reported,
 * and `dryRun` says whether the file on disk changed.
 */
async function editHmiLocally(file, edits, outputPath, dryRun, root) {
    const started = Date.now();
    const operation = 'HmiEditProperty';
    const resolve = (path) => (isAbsolute(path) || root === undefined ? path : join(root, path));
    const fail = (code, message, details) => ({
        ok: false,
        operation,
        dryRun,
        summary: `${operation} was not executed: ${message}`,
        data: null,
        changes: [],
        diagnostics: [],
        error: { code, message, details },
        durationMs: Date.now() - started,
    });
    if (file.trim() === '')
        return fail('hmi_edit_no_file', 'A file is required.', { parameter: 'file' });
    if (edits.length === 0)
        return fail('hmi_edit_no_edits', 'At least one edit is required.', { parameter: 'edits' });
    const requests = [];
    for (const [index, entry] of edits.entries()) {
        const row = record(entry);
        const object = text(row?.['object']);
        const property = text(row?.['property']);
        const value = row?.['value'];
        if (object === undefined || property === undefined) {
            return fail('hmi_edit_bad_edit', `Edit ${index + 1} needs both "object" and "property".`, { edit: index + 1 });
        }
        // `value` must be a string: a number would have to be rendered back, and `12` vs `"12"` is
        // exactly the distinction a Simatic ML attribute makes (some are numeric, some are not).
        if (typeof value !== 'string') {
            return fail('hmi_edit_bad_value', `Edit ${index + 1} ("${object}" . "${property}") needs "value" as a STRING, e.g. "98" or "true".`, { edit: index + 1, object, property });
        }
        requests.push({ object, property, value });
    }
    const source = resolve(file);
    let original;
    try {
        original = await readFile(source, 'utf8');
    }
    catch (error) {
        return fail('hmi_edit_unreadable', `Cannot read "${source}": ${error.message}`, { file: source });
    }
    const report = editHmiProperties(original, requests);
    const target = outputPath === undefined || outputPath.trim() === '' ? source : resolve(outputPath);
    const written = !dryRun && report.changed;
    if (written) {
        try {
            await writeFile(target, report.text, 'utf8');
        }
        catch (error) {
            return fail('hmi_edit_unwritable', `Cannot write "${target}": ${error.message}`, { file: target });
        }
    }
    const ok = report.refused.length === 0;
    const data = {
        file: source,
        outputPath: written ? target : null,
        objectsInFile: locateObjects(original).length,
        appliedCount: report.applied.length,
        refusedCount: report.refused.length,
        applied: report.applied.map((entry) => ({
            object: entry.object,
            element: entry.element,
            property: entry.property,
            previous: entry.previous,
            value: entry.value,
            line: entry.line,
            derived: entry.derived,
            ...(entry.because === undefined ? {} : { because: entry.because }),
        })),
        refused: report.refused.map((entry) => ({
            object: entry.object,
            property: entry.property,
            reason: entry.reason,
            ...(entry.suggested === undefined ? {} : { suggested: entry.suggested }),
        })),
        note: dryRun
            ? 'Dry run: the edits were decided and every refusal is final, but nothing was written. Pass dry_run=false to write.'
            : written
                ? `Wrote ${target}. Run hmi_validate on it, then hmi_import.`
                : 'Nothing changed, so nothing was written.',
    };
    return {
        ok,
        operation,
        dryRun,
        summary: report.summary,
        data,
        changes: report.applied.map((entry) => ({
            kind: 'property',
            target: entry.object,
            action: entry.derived ? 'rewrite-derived' : 'set',
            detail: `${entry.property}: ${JSON.stringify(entry.previous)} -> ${JSON.stringify(entry.value)}` +
                (entry.because === undefined ? '' : ` (forced by ${entry.because})`),
        })),
        diagnostics: [],
        error: ok
            ? null
            : {
                code: 'hmi_edit_refused',
                message: `${report.refused.length} of ${requests.length} edit(s) were refused and NOT applied: ` +
                    `${report.refused.map((entry) => `${entry.object}.${entry.property}`).join(', ')}.`,
                details: { refused: report.refused },
            },
        durationMs: Date.now() - started,
    };
}
/** The model-facing text of one `hmi_edit_property` outcome. */
export function renderHmiEditOutcome(outcome, verbose) {
    const appliedCount = typeof outcome.data?.['appliedCount'] === 'number' ? outcome.data['appliedCount'] : 0;
    const header = outcome.ok
        ? outcome.dryRun
            ? `${outcome.operation} planned ${appliedCount} change(s) (dry run — nothing was written).`
            : `${outcome.operation} succeeded.`
        : `${outcome.operation} FAILED.`;
    const parts = [header, outcome.summary];
    for (const entry of list(outcome.data?.['applied'])) {
        const row = record(entry);
        if (row === null)
            continue;
        const from = row['previous'] === null || row['previous'] === undefined ? '(absent)' : JSON.stringify(row['previous']);
        const forced = row['because'] === undefined ? '' : `  [derived, forced by ${String(row['because'])}]`;
        parts.push(`  ${String(row['object'])}.${String(row['property'])}: ${from} -> ${JSON.stringify(row['value'])}${forced}`);
    }
    const refused = list(outcome.data?.['refused']);
    if (refused.length > 0) {
        parts.push('Refused (nothing was written for these):');
        for (const entry of refused) {
            const row = record(entry);
            if (row === null)
                continue;
            parts.push(`  ${String(row['object'])}.${String(row['property'])}: ${String(row['reason'])}`);
            if (row['suggested'] !== undefined)
                parts.push(`    suggested value: ${JSON.stringify(row['suggested'])}`);
        }
    }
    const written = outcome.data?.['outputPath'];
    if (written !== null && written !== undefined)
        parts.push(`Written: ${String(written)}`);
    if (verbose && outcome.data?.['note'] !== undefined)
        parts.push(`Note: ${String(outcome.data['note'])}`);
    return parts.join('\n');
}
/** A local `hmi_validate` failure: no controller was involved, so `dryRun` stays true. */ function localValidateFailure(code, message, details, started) {
    return {
        ok: false,
        operation: 'HmiValidate',
        dryRun: true,
        summary: `HmiValidate was not executed: ${message}`,
        data: null,
        changes: [],
        diagnostics: [],
        error: { code, message, details },
        durationMs: Date.now() - started,
    };
}
/**
 * Appended to every HMI tool description.
 *
 * The boundary paragraph exists because a model that has not read the plan will otherwise
 * promise a download or a Unified edit; the tool description is the one surface it reads
 * immediately before answering.
 */
const HMI_BOUNDARY = 'Classic HMI only (TIA Portal V17 WinCC Comfort/Basic/RT Advanced). There is no download ' +
    '(`HmiTarget` exposes no `DownloadProvider` service), no WinCC Unified (the V17 assemblies contain ' +
    'zero `HmiUnified` types), no multi-user project support and no control-level object model: every ' +
    'HMI edit is whole-screen XML. Read-only; the plugin never writes into the project.';
/**
 * The session working directory, the one fact that ties a tool call to a workspace.
 *
 * The controller resolves a relative path against **its own** process directory
 * (`<plugin>/controller/bin`), which is never the workspace — measured on the PLC side,
 * where the same mistake produced `...\controller\bin\hardware\...`. So a relative
 * `output_dir` is resolved here, exactly as `export_hardware_config` does it.
 */
function hmiSessionCwd(exec) {
    const cwd = exec.agent?.session?.header?.cwd;
    return typeof cwd === 'string' && cwd.trim().length > 0 ? cwd.trim() : undefined;
}
/**
 * The classic-HMI export tree of a workspace.
 *
 * `hmi/` is a first-class workspace directory, beside `source/`: its tree is
 * versioned (see `project_commit({scope: 'hmi'})`) and `hmi_cross_check` finds it
 * without being told. It is **not** a scratch location — `temp/` is the wrong
 * place for the only textual snapshot of 147 screens.
 */
export const HMI_DIR_NAME = 'hmi';
/**
 * The directory an HMI export writes into, when the caller did not name one.
 *
 * A relative `output_dir` resolves against the session workspace, never against
 * the controller's own process directory; an omitted one defaults to
 * `<workspace>/hmi`, the versioned tree.
 *
 * @param explicit - the caller's `output_dir`, when it passed one.
 * @param exec - the per-call execution context, for the workspace root.
 * @returns the absolute directory, or `null` when neither is available.
 */
function hmiDirectory(explicit, exec) {
    const workspace = hmiSessionCwd(exec);
    if (typeof explicit === 'string' && explicit.trim().length > 0) {
        const value = explicit.trim();
        if (isAbsolute(value))
            return value;
        return workspace === undefined ? null : join(workspace, value);
    }
    return workspace === undefined ? null : join(workspace, HMI_DIR_NAME);
}
/**
 * The classic-HMI tools, one per controller operation.
 *
 * @returns the registered tool names, in registration order.
 */
export function registerHmiTools(ctx, dependencies) {
    const { verbose } = dependencies;
    const registered = [];
    const register = (definition) => {
        ctx.tools.register({ ...definition, description: `${definition.description} ${HMI_BOUNDARY}` });
        registered.push(definition.name);
    };
    register(defineTool({
        name: 'hmi_inventory',
        description: 'Read-only inventory of the classic HMI in the open project: per HMI device, the panel type identifier and ' +
            'the counts of screens, pop-ups, slide-ins, screen templates, tag tables with their tag totals, text lists, ' +
            'graphic lists, cycles and VB scripts. Counts come from the object model and never touch the project. The one ' +
            'costly number is the faceplate total: faceplate instances exist only inside screen XML (the object model has ' +
            'no faceplate instance type), so they are counted by exporting each screen to one reused temporary file — ' +
            'seconds per hundred screens, reported in `faceplateScan`. Drop `faceplates` from include to skip that scan ' +
            'and get a pure-metadata answer. Use include to narrow the families, max_items to bound each listing ' +
            '(truncation only, no offset) and recursive=false to skip user sub-folders. `connections.total` is 0 by ' +
            'fact, not by failure: integrated connections are not enumerable through the API, so the names must be ' +
            'derived from exported tag XML (hmi_cross_check). A project with no HMI device returns `devices: []` plus ' +
            'an explanation instead of an error.',
        parameters: {
            device_name: { type: 'string', description: 'Only this HMI device; omit for every HMI device in the project.' },
            include: {
                type: 'array',
                items: {
                    type: 'string',
                    enum: ['screens', 'popups', 'slideins', 'templates', 'tags', 'text_lists', 'graphics', 'cycles', 'scripts', 'faceplates'],
                },
                description: "Which families to report (default: all of them, including the faceplate scan). Drop 'faceplates' to skip " +
                    'the screen-XML scan.',
            },
            recursive: {
                type: 'boolean',
                description: 'Walk the screen/tag/script user-folder trees (default true; false reports only the roots).',
            },
            max_items: {
                type: 'integer',
                description: 'Maximum items listed per family per device (default 1000). `total` stays the real count.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            // The generic renderer prints one line per top-level key and cuts a nested object at
            // 300 characters of JSON — that would swallow `connections` (a 0 plus the sentence
            // that says it is not a failure) and every family's `truncated` flag. Inventory is
            // the one HMI tool whose payload is a per-family tree, so it renders itself.
            render: (_args, value) => [
                { type: 'text', text: renderHmiInventory(value, verbose) },
            ],
        },
        async execute(args, exec) {
            const params = {};
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            params['include'] = args.include ?? [
                'screens', 'popups', 'slideins', 'templates', 'tags', 'text_lists', 'graphics', 'cycles', 'scripts', 'faceplates',
            ];
            params['recursive'] = args.recursive ?? true;
            params['max_items'] = args.max_items ?? 1000;
            return asJsonOutcome(await runOperation(dependencies, 'HmiInventory', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hmi_screen_detail',
        description: 'Inspect specific screens. Exports each named screen/pop-up into output_dir (Openness never overwrites, so an ' +
            'existing file is replaced first) and reports, per screen: the control counts grouped by `Hmi.Screen.*` ' +
            'element, the faceplate instances with their type name and interface-property tag bindings, the HMI tags the ' +
            'screen references, and any element it could not classify. The XML itself stays in output_dir — a single ' +
            'screen is 0.1–1.2 MB and must never be returned inline. Use this after hmi_inventory has told you which ' +
            'screens exist.',
        parameters: {
            device_name: { type: 'string', description: 'HMI device name; omit when the project has exactly one HMI.' },
            screen_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Screen (or pop-up) names to inspect. Required.',
            },
            output_dir: {
                type: 'string',
                description: 'Directory the exported XML is written to. Required; a relative path resolves against the workspace.',
            },
            include_faceplate_bindings: {
                type: 'boolean',
                description: 'Parse the faceplate interface bindings (default true).',
            },
            max_screens: { type: 'integer', description: 'Maximum screens per call (default and cap: 20).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
        },
        async execute(args, exec) {
            const includeBindings = args.include_faceplate_bindings ?? true;
            // A relative output_dir belongs to the workspace, not to the controller's process
            // directory, so it is resolved here and always sent absolute.
            const requested = typeof args.output_dir === 'string' ? args.output_dir.trim() : '';
            const workspace = hmiSessionCwd(exec);
            const outputDir = isAbsolute(requested) ? requested : workspace === undefined ? requested : join(workspace, requested);
            const params = {
                screen_names: args.screen_names,
                output_dir: outputDir,
                include_faceplate_bindings: includeBindings,
                max_screens: args.max_screens ?? 20,
            };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            const outcome = await runOperation(dependencies, 'HmiScreenDetail', params, exec.signal);
            if (!outcome.ok || outcome.data === null)
                return asJsonOutcome(outcome);
            // The controller owned everything that needs Openness (find, delete-then-export,
            // read back and verify). The structural reading is pure text, so it happens here:
            // that is what makes it testable against fixture XML with no TIA Portal.
            const merged = mergeScreenDetails(outcome.data, { includeFaceplateBindings: includeBindings });
            outcome.data['controlTotal'] = merged.controlTotal;
            outcome.data['faceplateTotal'] = merged.faceplateTotal;
            outcome.data['detailErrorCount'] = merged.unreadable.length;
            if (merged.unreadable.length === 0)
                return asJsonOutcome(outcome);
            // `ToolOutcome` is readonly, so the extra diagnostic is a new outcome rather than a
            // push into the controller's list.
            outcome.data['detailErrors'] = merged.unreadable;
            const enriched = {
                ...outcome,
                diagnostics: [
                    ...outcome.diagnostics,
                    {
                        level: 'warning',
                        message: `${merged.unreadable.length} exported screen(s) could not be parsed and carry detailError: ` +
                            `${merged.unreadable.join(', ')}. Their XML is on disk in ${outputDir}.`,
                    },
                ],
            };
            return asJsonOutcome(enriched);
        },
    }));
    register(defineTool({
        name: 'hmi_export',
        description: 'Export the classic HMI to a diffable, auditable file tree plus `_manifest.json`: screens/pop-ups/slide-ins/' +
            'templates under their user-folder paths, tag tables, text lists, graphic lists, cycles and VB scripts. Each ' +
            'target records bytes, sha256, a read-back `verified` flag, and — for screens — `screenNumber` and ' +
            '`faceplateInstanceCount`; the sum of the latter is how you assert that no faceplate was dropped (336 on the ' +
            'reference project). A second run into the same directory reports `skipped` instead of failing. ' +
            '`faceplate_types.json` is written alongside for hmi_validate. The default output_dir is `<workspace>/hmi`, the ' +
            'versioned tree (commit it with project_commit({scope: \'hmi\'})); use a scratch directory only for throwaway ' +
            'experiments. dry_run defaults to true and exports nothing; pass dry_run=false to write the files.',
        parameters: {
            device_name: { type: 'string', description: 'HMI device name; omit for every HMI device (one call per device).' },
            output_dir: {
                type: 'string',
                description: 'Export root. Optional: defaults to `<workspace>/hmi`, the versioned tree. A relative path resolves against ' +
                    'the workspace.',
            },
            categories: {
                type: 'array',
                items: {
                    type: 'string',
                    enum: ['screens', 'popups', 'slideins', 'templates', 'tag_tables', 'text_lists', 'graphic_lists', 'cycles', 'scripts'],
                },
                description: 'Families to export (default: all).',
            },
            screen_kinds: {
                type: 'array',
                items: { type: 'string', enum: ['screens', 'popups', 'slideins', 'templates'] },
                description: 'Screen sub-families to export (default: all four).',
            },
            screen_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Export only these screens by name; the other families are unaffected.',
            },
            max_items: {
                type: 'integer',
                description: 'Maximum targets/failures listed in the result (default 1000). `total` and `truncated` stay truthful.',
            },
            write_manifest: { type: 'boolean', description: 'Write `_manifest.json` (default true).' },
            export_options: {
                type: 'string',
                enum: ['none', 'with_defaults', 'with_read_only'],
                description: "Openness ExportOptions (default 'none', which writes only explicitly set attributes).",
            },
            dry_run: { type: 'boolean', description: 'Plan the export without writing anything (default true).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
        },
        async execute(args, exec) {
            // The default tree is the versioned `<workspace>/hmi`, not a scratch directory;
            // a relative `output_dir` belongs to the workspace, not to the controller's
            // process directory. Both are resolved here and sent absolute.
            const outputDir = hmiDirectory(args.output_dir, exec);
            if (outputDir === null) {
                // No workspace and no explicit directory: the tree has nowhere to go, and
                // guessing the controller's process directory would scatter XML outside the
                // project. Refused as data, with the one argument that fixes it.
                return asJsonOutcome(localFailure('HmiExport', 'workspace_unavailable', 'This session has no working directory, so the default hmi/ tree cannot be resolved. ' +
                    'Pass an absolute output_dir.', { parameter: 'output_dir' }));
            }
            const params = {
                output_dir: outputDir,
                categories: args.categories ?? ['screens', 'popups', 'slideins', 'templates', 'tag_tables', 'text_lists', 'graphic_lists', 'cycles', 'scripts'],
                screen_kinds: args.screen_kinds ?? ['screens', 'popups', 'slideins', 'templates'],
                write_manifest: args.write_manifest ?? true,
                max_items: args.max_items ?? 1000,
                export_options: args.export_options ?? 'none',
                dry_run: args.dry_run ?? true,
            };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.screen_names !== undefined)
                params['screen_names'] = args.screen_names;
            return asJsonOutcome(await runOperation(dependencies, 'HmiExport', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hmi_compile',
        description: 'Compile the HMI software (`ICompilable.Compile()`) and report state, error and warning counts, duration and ' +
            'the messages. Problems lead the list and the rest are cut at max_messages — the reference project reports ' +
            '638 warnings, and shipping them whole would bury the one that matters. Baseline: 29.9 s (compile 22.1 s), ' +
            '0 errors, 638 warnings. Compiling writes TIA compile state, so dry_run is accepted but does not skip it (the same ' +
            'contract as compile_plc).',
        parameters: {
            device_name: { type: 'string', description: 'HMI device name; omit when the project has exactly one HMI.' },
            software_name: { type: 'string', description: 'HMI software name, when the device has more than one.' },
            dry_run: { type: 'boolean', description: 'Accepted for symmetry with compile_plc; a compile is never a no-op.' },
            max_messages: { type: 'integer', description: 'Maximum messages returned (default 200). Counts stay complete.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                dry_run: args.dry_run ?? true,
                max_messages: args.max_messages ?? 200,
            };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            return asJsonOutcome(await runOperation(dependencies, 'HmiCompile', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hmi_validate',
        description: 'Static pre-import check of HMI XML files. Pure file reading: no TIA Portal, no open project. Checks the five ' +
            'failure modes measured on real imports — `root_object` (a single-tag XML handed to a table import), ' +
            '`unique_ids` (a cloned object kept its Simatic ML ID), `screen_number` (a copied screen kept its number), ' +
            '`faceplate_types` (a FaceplateTypeName the project does not have) and `dependent_properties` (a derived ' +
            'property that contradicts its main property) — and reports each problem with a line, a message and an ' +
            'executable suggestion. It never modifies a file: fixing XML belongs to the L2 operators. Measured against ' +
            '406 healthy exports, it must report nothing. Runs entirely in this process — no controller, no TIA — so it ' +
            'works on a committed export tree or a fixture and returns the same envelope with dryRun true. The ' +
            '`faceplate_types` check needs `faceplate_types_file`; without it that check is reported as SKIPPED in ' +
            '`checksSkipped`, never as passed.',
        parameters: {
            files: { type: 'array', items: { type: 'string' }, description: 'XML files or directories to validate. Required.' },
            checks: {
                type: 'array',
                items: { type: 'string', enum: ['root_object', 'unique_ids', 'screen_number', 'faceplate_types', 'dependent_properties'] },
                description: 'Which checks to run (default: all five).',
            },
            faceplate_types_file: {
                type: 'string',
                description: 'The `faceplate_types.json` written by hmi_export. Without it the faceplate_types check is skipped and says so.',
            },
            max_problems: { type: 'integer', description: 'Maximum problems reported (default 200).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [
                { type: 'text', text: renderHmiValidateOutcome(value, verbose) },
            ],
        },
        async execute(args, exec) {
            // Local on purpose: the check must run offline and must not need an open
            // project. The controller keeps a `HmiValidate` placeholder that answers
            // `not_implemented`; this tool never routes there.
            return asJsonOutcome(await validateHmiLocally(args.files ?? [], args.checks ?? [...HMI_VALIDATE_CHECKS], args.faceplate_types_file, args.max_problems ?? MAX_HMI_VALIDATE_PROBLEMS, exec.agent?.session?.header?.cwd));
        },
    }));
    register(defineTool({
        name: 'hmi_cross_check',
        description: 'Cross-check HMI variable bindings against the PLC program in both directions, over an exported HMI tree: ' +
            '`tag_binding` (every HMI tag\'s <ControllerTag> name against the PLC tag tables), `screen_references` ' +
            '(every screen control tag against the HMI tags that exist) and `orphan_plc_tags` (PLC tags no HMI tag ' +
            'references). Pure static analysis over XML, so it also runs on a committed source/ tree with no TIA open. ' +
            'The PLC side is read from `<source>/<device>/tag_tables/*.xml`; when that tree is absent the call fails with ' +
            '`plc_tags_unavailable` and the exact export command to run instead of returning an empty result. The ' +
            '`connections` section reports `enumerable: false` as a fact — integrated connections are not exposed by the ' +
            'API and are derived from the tag XML instead. Implemented locally in TypeScript (the controller operation of ' +
            'the same name stays a placeholder): pure file reading, so it runs in a session with no controller at all.',
        parameters: {
            hmi_source_dir: {
                type: 'string',
                description: 'The directory hmi_export wrote (the one holding `_manifest.json`). Optional: defaults to `<workspace>/hmi`.',
            },
            device_name: { type: 'string', description: 'HMI device, when the export root holds more than one.' },
            plc_device_name: {
                type: 'string',
                description: 'PLC device providing the tag tables; omit to match the only PLC under `source/`.',
            },
            checks: {
                type: 'array',
                items: { type: 'string', enum: ['tag_binding', 'screen_references', 'orphan_plc_tags'] },
                description: 'Which checks to run (default: all three).',
            },
            max_items: { type: 'integer', description: 'Maximum items listed per problem class (default 200). `total` stays real.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
        },
        async execute(args, exec) {
            // Static, local implementation (src/hmi/cross-check.ts): the whole check is XML
            // reading, so it must work without a controller and without TIA. The controller
            // operation `HmiCrossCheck` stays a `not_implemented` placeholder on purpose.
            // The default tree is the versioned `<workspace>/hmi`, so the call needs no
            // directory argument at all in a normal workspace.
            const hmiSourceDir = args.hmi_source_dir ?? hmiDirectory(undefined, exec) ?? undefined;
            return asJsonOutcome(await runHmiCrossCheck({
                hmiSourceDir,
                workspace: exec.agent?.session?.header?.cwd,
                ...(args.device_name === undefined ? {} : { deviceName: args.device_name }),
                ...(args.plc_device_name === undefined ? {} : { plcDeviceName: args.plc_device_name }),
                ...(args.checks === undefined ? {} : { checks: args.checks }),
                ...(args.max_items === undefined ? {} : { maxItems: args.max_items }),
            }));
        },
    }));
    register(defineTool({
        name: 'hmi_import',
        description: 'Import classic-HMI XML back into the open project: the write half of `hmi_export`, and the one primitive ' +
            'every L2 edit is built on. The object family (screen / pop-up / slide-in / template / tag table / text list / ' +
            'graphic list / cycle / VB script) is read from the XML root element, never passed in, so a file cannot be ' +
            'handed to the wrong composition. Two identity rules are applied for you, because they are the two failures ' +
            'measured on real imports: a copy needs **both** a new declared `<Name>` (`name_suffix`) **and** a free screen ' +
            '`<Number>` (`screen_number: \'next_free\'`) — renaming alone dies with "screen number … is not unique"; and ' +
            'only the object\'s own `<AttributeList>` is touched, so a Button\'s BackColor inside its ' +
            '`RangeAppearanceAnimation` is never rewritten. Your files are never modified: the tool writes a staged copy ' +
            'carrying the identity changes and imports that. `dry_run` defaults to true and imports nothing (it still ' +
            'stages, so you can diff exactly what TIA would receive). A failed import poisons every handle on that HMI ' +
            'target, so one failure marks the remaining files as not attempted instead of producing meaningless errors — ' +
            'reopen the project before retrying. Not importable here: permanent areas (`ScreenGlobalElements`), single ' +
            'tags, single connections.',
        parameters: {
            import_paths: {
                type: 'array',
                items: { type: 'string' },
                description: 'XML files or directories to import (directories are walked recursively). Required. Give the objects you ' +
                    'want, not a whole export tree: re-importing everything only makes sense with `import_options: \'override\'`.',
            },
            device_name: { type: 'string', description: 'HMI device name; omit when the project has exactly one HMI.' },
            software_name: { type: 'string', description: 'HMI software name, when the device has more than one.' },
            import_options: {
                type: 'string',
                enum: ['none', 'override'],
                description: "'none' (default) creates new objects and refuses a name that already exists; 'override' replaces the " +
                    'existing object of the same name.',
            },
            name_suffix: {
                type: 'string',
                description: "Appended to every declared name, e.g. '$Default' or '_Cav_A'. Required to import a copy without override.",
            },
            screen_number: {
                type: 'string',
                enum: ['keep', 'next_free'],
                description: "'keep' (default) keeps each file's own `<Number>` and refuses one already in use; 'next_free' allocates " +
                    'max(in use) + 1 per file, which is what a copied screen needs.',
            },
            preferred_number: {
                type: 'integer',
                description: "Start the 'next_free' allocation from this number instead of max(in use) + 1.",
            },
            staging_dir: {
                type: 'string',
                description: 'Where the staged copies go. Optional: defaults to `%TEMP%\\tia-hmi-import`. Relative paths resolve ' +
                    'against the workspace.',
            },
            dry_run: { type: 'boolean', description: 'Decide and stage, but import nothing (default true).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                import_paths: args.import_paths ?? [],
                import_options: args.import_options ?? 'none',
                screen_number: args.screen_number ?? 'keep',
                dry_run: args.dry_run ?? true,
            };
            if (args.name_suffix !== undefined)
                params['name_suffix'] = args.name_suffix;
            if (args.preferred_number !== undefined)
                params['preferred_number'] = args.preferred_number;
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            if (args.staging_dir !== undefined) {
                // Same rule as output_dir: a relative path belongs to the workspace, not to the
                // controller's process directory.
                const resolved = hmiDirectory(args.staging_dir, exec);
                if (resolved === null) {
                    return asJsonOutcome(localFailure('HmiImport', 'workspace_unavailable', 'This session has no working directory, so a relative staging_dir cannot be resolved. ' +
                        'Pass an absolute staging_dir.', { parameter: 'staging_dir' }));
                }
                params['staging_dir'] = resolved;
            }
            return asJsonOutcome(await runOperation(dependencies, 'HmiImport', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hmi_edit_property',
        description: 'Change a control\'s own attribute inside an exported screen XML — the L2-a property operator, and the only ' +
            'HMI tool that rewrites a file. Four rules are enforced, all measured on real imports: (1) only the object\'s ' +
            'own `<AttributeList>` is touched, so a Button\'s BackColor inside its `RangeAppearanceAnimation` is not ' +
            'clobbered (a real screen carries it three times); (2) a **derived** property is recomputed instead of ' +
            'trusted — `Line.Height` ← `StartTop`/`EndTop`, `Line.Width` ← `StartLeft`/`EndLeft`, `IOField.FieldLength` ← ' +
            '`FormatPattern` — because TIA rejects the whole screen when they disagree, so editing an endpoint rewrites ' +
            'the height and says so; (3) `TabIndex` is refused, because TIA renumbers it on import (29 of 61 controls ' +
            'moved by -1 in the first real round trip); (4) an ambiguous selector is refused with the list of what does ' +
            'exist, never guessed. `object` accepts the full key a `compareReadBack` message prints ' +
            '(`Hmi.Screen.Button#Bouton_1`), a bare declared name (`Bouton_1`), or an element type when the file holds ' +
            'exactly one. Runs entirely in this process — no controller, no TIA — so it works on a committed export tree. ' +
            '`dry_run` defaults to true and writes nothing. The result is meant to be handed to `hmi_validate` and then ' +
            '`hmi_import`.',
        parameters: {
            file: { type: 'string', description: 'The exported screen XML to edit. Required.' },
            edits: {
                type: 'array',
                items: { type: 'json' },
                description: 'The changes: `[{ "object": "Hmi.Screen.Button#Bouton_1", "property": "Top", "value": "98" }]`. Required.',
            },
            output_path: {
                type: 'string',
                description: 'Where to write the result. Optional: defaults to the input file, but only when `dry_run` is false. ' +
                    'Relative paths resolve against the workspace.',
            },
            dry_run: { type: 'boolean', description: 'Decide only, write nothing (default true).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderHmiEditOutcome(value, verbose) }],
        },
        async execute(args, exec) {
            return asJsonOutcome(await editHmiLocally(String(args.file ?? ''), Array.isArray(args.edits) ? args.edits : [], args.output_path, args.dry_run ?? true, hmiSessionCwd(exec)));
        },
    }));
    return registered;
}
// ---------------------------------------------------------------- rendering
/**
 * Bridges the schema-inferred render value back to the envelope the renderer reads.
 *
 * The registry types a render callback by the declared output schema, where `data`/`error` are
 * optional JSON values; the renderer wants the canonical {@link ToolOutcome} shape. The cast is
 * safe by construction: {@link asJsonOutcome} is the only producer of that value.
 */
function renderHmiValue(value, verbose) {
    return renderHmiOutcome(value, verbose);
}
/** Problems listed in the rendered text; `max_problems` bounds `data`, this bounds the view. */
const MAX_RENDERED_VALIDATE_PROBLEMS = 20;
/**
 * The model-facing text of one `hmi_validate` outcome.
 *
 * A generic `key: value` dump renders `problems` as one long JSON blob, which is the
 * one thing the model must read: a problem is only actionable with its rule, its
 * `file:line`, its message and its suggestion. So each kept problem gets two lines,
 * the counts lead, and the skipped checks are stated outright — a check that did not
 * run must never look like a check that passed.
 */
export function renderHmiValidateOutcome(outcome, verbose) {
    const header = outcome.ok
        ? `${outcome.operation} succeeded (dry run — nothing was written).`
        : `${outcome.operation} FAILED.`;
    const parts = [header, outcome.summary];
    const data = outcome.data;
    if (data !== null) {
        const files = numberOf(data['filesChecked']);
        const problems = numberOf(data['problemCount']);
        const counts = [];
        if (files !== undefined)
            counts.push(`${files} file(s)`);
        if (problems !== undefined)
            counts.push(`${problems} problem(s)`);
        const ruleCounts = record(data['problemsByRule']);
        if (ruleCounts !== null && Object.keys(ruleCounts).length > 0) {
            counts.push(Object.entries(ruleCounts)
                .map(([rule, count]) => `${rule}: ${renderScalar(count)}`)
                .join(', '));
        }
        const checksRun = list(data['checksRun']);
        if (checksRun.length > 0)
            counts.push(`checks that ran: ${checksRun.map((rule) => renderScalar(rule)).join(', ')}`);
        if (counts.length > 0)
            parts.push(`  ${counts.join(' · ')}`);
        // Skipped checks always print, whatever the verbosity: "not checked" is a fact the
        // caller must see next to the verdict.
        for (const entry of list(data['checksSkipped'])) {
            const skipped = record(entry);
            if (skipped === null)
                continue;
            const rule = text(skipped['rule']) ?? '?';
            const reason = text(skipped['reason']) ?? '';
            parts.push(`  SKIPPED ${rule} (not passed): ${reason}`);
        }
        const rootObjects = record(data['rootObjects']);
        if (rootObjects !== null) {
            const shapes = Object.entries(rootObjects)
                .map(([root, count]) => `${root} ×${renderScalar(count)}`)
                .join(', ');
            if (shapes.length > 0)
                parts.push(`  root objects: ${shapes}`);
        }
        const numbers = record(data['screenNumbers']);
        if (numbers !== null) {
            const screens = numberOf(numbers['screens']);
            if (screens !== undefined && screens > 0) {
                parts.push(`  screen numbers: ${renderScalar(numbers['withNumber'])} declared, ` +
                    `${renderScalar(numbers['withoutNumber'])} without a <Number> (ExportOptions.None writes none), ` +
                    `${renderScalar(numbers['duplicates'])} duplicate(s)`);
            }
        }
        const problemsShown = list(data['problems']);
        if (problemsShown.length > 0) {
            const lines = [];
            for (const entry of problemsShown.slice(0, MAX_RENDERED_VALIDATE_PROBLEMS)) {
                const problem = record(entry);
                if (problem === null)
                    continue;
                const rule = text(problem['rule']) ?? '?';
                const file = text(problem['file']) ?? '?';
                const line = numberOf(problem['line']);
                const column = numberOf(problem['column']);
                const where = line === undefined ? file : `${file}:${line}${column === undefined ? '' : `:${column}`}`;
                lines.push(`  [${rule}] ${where}\n    ${text(problem['message']) ?? ''}`);
                const suggestion = text(problem['suggestion']);
                if (suggestion !== undefined)
                    lines.push(`    → ${suggestion}`);
            }
            parts.push(`Problems:\n${lines.join('\n')}`);
            if (data['problemsTruncated'] === true) {
                parts.push(`  … the list was cut at ${problemsShown.length} of ${renderScalar(data['problemCount'])}; ` +
                    're-run with a larger max_problems to see the rest.');
            }
        }
        for (const note of list(data['notes']))
            parts.push(`  note: ${renderScalar(note)}`);
        if (verbose) {
            const unreadable = list(data['unreadableFiles']);
            for (const entry of unreadable)
                parts.push(`  unreadable: ${renderScalar(entry)}`);
        }
    }
    if (outcome.error !== null) {
        const code = text(outcome.error['code']) ?? 'unknown_failure';
        const message = text(outcome.error['message']) ?? '';
        parts.push(`  error: ${code} — ${message}`);
        const details = record(outcome.error['details']);
        if (details !== null) {
            for (const [key, value] of Object.entries(details))
                parts.push(`    ${key}: ${renderScalar(value)}`);
        }
    }
    if (outcome.durationMs > 0)
        parts.push(`(${outcome.durationMs} ms, local — no controller was called)`);
    return parts.filter((part) => part.length > 0).join('\n');
}
/** One `key: value` line, with lists and nested objects kept on one line and bounded. */
function renderScalar(value) {
    if (Array.isArray(value))
        return value.map((item) => renderScalar(item)).join(', ');
    if (value !== null && typeof value === 'object') {
        const json = JSON.stringify(value);
        return json.length > 300 ? `${json.slice(0, 300)}…` : json;
    }
    return String(value);
}
/**
 * The model-facing text of one HMI outcome: the operation header, the summary, then the payload
 * one key per line so counts stay readable, then the errors, changes and diagnostics.
 *
 * Verbose mode appends the complete controller payload, exactly like the PLC tools.
 */
export function renderHmiOutcome(outcome, verbose) {
    const header = outcome.ok
        ? `${outcome.operation} succeeded${outcome.dryRun ? ' (dry run — nothing was written)' : ''}.`
        : `${outcome.operation} FAILED.`;
    const parts = [header, outcome.summary];
    const data = outcome.data;
    if (data !== null && Object.keys(data).length > 0) {
        const detail = [];
        for (const [key, value] of Object.entries(data)) {
            if (!verbose && (key === 'diagnostics' || key === 'files' || key === 'targets'))
                continue;
            detail.push(`  ${key}: ${renderScalar(value)}`);
        }
        if (detail.length > 0)
            parts.push(detail.join('\n'));
    }
    if (outcome.error !== null) {
        const code = text(outcome.error['code']) ?? 'unknown_failure';
        const message = text(outcome.error['message']) ?? '';
        parts.push(`  error: ${code} — ${message}`);
        const details = record(outcome.error['details']);
        if (details !== null) {
            for (const [key, value] of Object.entries(details))
                parts.push(`    ${key}: ${renderScalar(value)}`);
        }
    }
    if (outcome.changes.length > 0) {
        const lines = outcome.changes.map((change) => {
            const kind = text(change['kind']) ?? '?';
            const target = text(change['target']) ?? '?';
            const action = text(change['action']) ?? '?';
            const detail = text(change['detail']);
            return `  ${kind} ${target}: ${action}${detail === undefined ? '' : ` (${detail})`}`;
        });
        parts.push(`Changes:\n${lines.join('\n')}`);
    }
    if (outcome.diagnostics.length > 0) {
        const lines = outcome.diagnostics.slice(0, 20).map((entry) => {
            const level = text(entry['level']) ?? 'info';
            const message = text(entry['message']) ?? '';
            return `  [${level}] ${message}`;
        });
        parts.push(`Diagnostics:\n${lines.join('\n')}`);
    }
    if (outcome.durationMs > 0)
        parts.push(`(${outcome.durationMs} ms in the controller)`);
    const total = numberOf(outcome.data?.['count']);
    if (total !== undefined && total > 0)
        parts.push(`Total: ${total}`);
    return parts.filter((part) => part.length > 0).join('\n');
}
/** Re-exported so a test can assert the tool list without importing the module twice. */
export const HMI_TOOL_NAMES = [
    'hmi_inventory',
    'hmi_screen_detail',
    'hmi_export',
    'hmi_compile',
    'hmi_validate',
    'hmi_cross_check',
    'hmi_import',
    'hmi_edit_property',
];
/** Keeps `list` used for future per-tool renderers without tripping `noUnusedLocals`. */
export function hmiList(value) {
    return list(value);
}
