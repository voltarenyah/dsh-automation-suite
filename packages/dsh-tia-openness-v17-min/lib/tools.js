/**
 * The model-facing tools.
 *
 * Every tool returns the same canonical envelope (`ToolOutcome`), so a model
 * always sees `ok`, a one-line `summary`, the controller's structured `data`,
 * the list of `changes` the operation made, the controller `diagnostics`, and a
 * structured `error` when the operation reported a failure.
 *
 * Every operation of `OPERATIONS` (see `protocol.ts`) has exactly one tool here,
 * in the same order: the original block read/write surface, then the project and
 * project-data operations, then the PLC-device operations, then F-related
 * Openness. `controller_status` is answered by the plugin itself and never
 * touches TIA Portal.
 */
import { dirname, extname, isAbsolute, join } from 'node:path';
import { mkdir, readFile, readdir, stat, writeFile } from 'node:fs/promises';
import { defineTool } from '@deepseek-ai/dsh-tools';
import { changesOf, diagnosticsOf, localFailure } from './protocol.js';
import { containsFlgNet, problemCounts, validateLadFiles } from './lad-validate.js';
import { readNetworkComments, removeDshComments } from './network-comments.js';
import { HARD_LIMIT, HARD_MAX_CHARS, InstructionDataError, loadCorpus, pinRows, readPage, renderDoc, resolveTopic, searchInstructions, } from './instruction-tools.js';
/** The controller payload is JSON by construction; this only satisfies the type system. */
function asJson(value) {
    return value;
}
const MAX_LISTED = 20;
function record(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}
function list(value) {
    return Array.isArray(value) ? value : [];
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
/** A compiler message level that carries no problem of its own. */
function isHarmlessLevel(value) {
    const level = typeof value === 'string' ? value.toLowerCase() : '';
    return level === 'success' || level === 'information';
}
/** Sort key for the diagnostics of a compile: errors, then warnings, then the rest. */
function severityRank(value) {
    const level = typeof value === 'string' ? value.toLowerCase() : '';
    if (level === 'error')
        return 0;
    if (level === 'warning')
        return 1;
    return 2;
}
/** One line of a compiler message: level, text, and the affected object. */
function compileMessageLine(entry) {
    const level = text(entry['level']) ?? '?';
    const description = text(entry['description']) ?? '';
    const path = text(entry['path']) ?? '';
    return `  [${level}] ${description} ${path}`.trimEnd();
}
// ------------------------------------------------------------ import pre-check
/** Upstream bound on files a pre-check reads, so one call cannot walk a whole disk. */
const MAX_PRECHECK_FILES = 400;
/** Expands the caller's `import_paths` into the `.xml` files a pre-check reads. */
async function collectXmlFiles(paths, recursive) {
    const found = [];
    const visit = async (path) => {
        if (found.length >= MAX_PRECHECK_FILES)
            return;
        let info;
        try {
            info = await stat(path);
        }
        catch {
            return; // The controller reports a missing path; the pre-check stays out of it.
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
        for (const entry of entries) {
            if (found.length >= MAX_PRECHECK_FILES)
                return;
            const child = join(path, entry.name);
            if (entry.isDirectory()) {
                if (recursive)
                    await visit(child);
            }
            else if (entry.isFile() && extname(entry.name).toLowerCase() === '.xml') {
                found.push(child);
            }
        }
    };
    for (const path of paths)
        await visit(path);
    return found;
}
/** Reads and checks the Simatic ML files among `import_paths`. */
async function precheckSimaticMl(paths, recursive) {
    const candidates = await collectXmlFiles(paths, recursive);
    const read = [];
    for (const path of candidates) {
        try {
            const text = await readFile(path, 'utf8');
            if (containsFlgNet(text))
                read.push({ path, text });
        }
        catch {
            // Unreadable files are the controller's error to report.
        }
    }
    const report = validateLadFiles(read);
    return { files: read.length, networks: report.networks, nodeIds: report.nodeIds, problems: report.problems };
}
/** Turns the pre-check reports into the failure the caller sees. */
function precheckFailure(fileCount, report) {
    const shown = report.problems.slice(0, MAX_LISTED);
    const lines = shown.map((problem) => {
        const where = `${problem.file} · CompileUnit ${problem.compileUnit || '?'} · network ${problem.network}`;
        return `${where}\n    [${problem.rule}] ${problem.message}`;
    });
    const more = report.problems.length > shown.length
        ? `\n  … and ${report.problems.length - shown.length} more problem(s) in the same files.`
        : '';
    return localFailure('ImportBlocks', 'xml_precheck_failed', `${report.problems.length} structural problem(s) in ${fileCount} Simatic ML file(s) ` +
        `(${report.networks} FlgNet network(s) checked: ${problemCounts(report.problems)}). ` +
        'TIA would roll the transaction back on the first of these, so nothing was sent.\n  ' +
        lines.join('\n  ') +
        more +
        '\n  Fix the XML and retry. Pass precheck=false only if you believe the report is wrong.', {
        codes: problemCounts(report.problems),
        filesChecked: fileCount,
        networks: report.networks,
        problemCount: report.problems.length,
        problems: shown.map((problem) => ({
            file: problem.file,
            compileUnit: problem.compileUnit,
            network: problem.network,
            rule: problem.rule,
            message: problem.message,
        })),
    });
}
/**
 * Reads a list of labels out of a payload list that may hold plain strings or
 * records: the controllers use `{name}` for objects and `{culture}` for
 * languages, so the caller names the key it expects.
 */
function labels(value, key = 'name') {
    return list(value).map((item) => text(item) ?? text(field(record(item), key)) ?? '?');
}
/** Reads `data[key]`, falling back to a nested `data.a.b` path when asked. */
function field(data, ...path) {
    let current = data;
    for (const key of path) {
        const container = record(current);
        if (container === null)
            return undefined;
        current = container[key];
    }
    return current;
}
// ------------------------------------------------------------------ rendering
function renderError(error) {
    if (error === null)
        return '';
    const lines = [`Error code: ${error.code}`, `Reason: ${error.message}`];
    const details = record(error.details);
    if (details !== null) {
        const hint = text(details['hint']);
        if (hint !== undefined)
            lines.push(`Hint: ${hint}`);
        for (const [key, value] of Object.entries(details)) {
            if (key === 'hint')
                continue;
            const rendered = JSON.stringify(value);
            if (rendered === undefined)
                continue;
            lines.push(`  ${key}: ${rendered.length > 400 ? `${rendered.slice(0, 400)}…` : rendered}`);
        }
    }
    return lines.join('\n');
}
function renderDiagnostics(diagnostics) {
    if (diagnostics.length === 0)
        return '';
    const interesting = diagnostics.filter((entry) => entry.level === 'error' || entry.level === 'warning');
    const chosen = interesting.length > 0 ? interesting : diagnostics;
    const lines = chosen.slice(0, MAX_LISTED).map((entry) => {
        const source = entry.source === undefined ? '' : ` (${entry.source})`;
        return `  [${entry.level ?? 'info'}]${source} ${entry.message ?? ''}`;
    });
    if (chosen.length > MAX_LISTED)
        lines.push(`  … ${chosen.length - MAX_LISTED} more`);
    return `Diagnostics:\n${lines.join('\n')}`;
}
function renderChanges(changes) {
    if (changes.length === 0)
        return '';
    const lines = changes.slice(0, MAX_LISTED).map((change) => {
        const detail = change.detail === undefined ? '' : ` — ${change.detail}`;
        return `  ${change.kind ?? 'change'} ${change.action ?? 'changed'}: ${change.target ?? ''}${detail}`;
    });
    if (changes.length > MAX_LISTED)
        lines.push(`  … ${changes.length - MAX_LISTED} more`);
    return `Applied changes:\n${lines.join('\n')}`;
}
/** Operation-specific detail lines; unknown payloads fall back to raw JSON. */
function renderData(operation, data, verbose) {
    if (data === null)
        return '';
    const lines = [];
    switch (operation) {
        case 'OpenProject': {
            lines.push(`Project: ${text(data['projectName']) ?? '?'} (${text(data['projectPath']) ?? '?'})`);
            if (data['upgraded'] === true)
                lines.push('The project was upgraded to TIA Portal V17 and rewritten.');
            lines.push(`User interface: ${data['withUserInterface'] === true ? 'visible' : 'headless'}`);
            lines.push(`PLC software instances: ${numberOf(field(data, 'plcSoftware', 'count')) ?? 0}`);
            for (const item of list(field(data, 'plcSoftware', 'items')).slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                lines.push(`  - ${text(entry['device']) ?? '?'} / ${text(entry['software']) ?? '?'} (${numberOf(entry['blockCount']) ?? 0} blocks)`);
            }
            break;
        }
        case 'ExportBlocks': {
            lines.push(`Output directory: ${text(data['outputDir']) ?? '?'}`);
            const categoryCounts = record(data['counts']);
            if (categoryCounts !== null) {
                lines.push(`Categories: blocks=${numberOf(categoryCounts['blocks']) ?? 0}, types=${numberOf(categoryCounts['types']) ?? 0}, tagTables=${numberOf(categoryCounts['tagTables']) ?? 0}`);
            }
            lines.push(`Exported ${numberOf(field(data, 'summary', 'exported')) ?? 0}, skipped ${numberOf(field(data, 'summary', 'skipped')) ?? 0}, ` +
                `refused by Openness ${numberOf(field(data, 'summary', 'failed')) ?? 0}, unreadable after writing ${numberOf(field(data, 'summary', 'verificationFailed')) ?? 0}`);
            const refused = list(data['failures']);
            if (refused.length > 0) {
                lines.push('Openness cannot export these blocks at all (no Simatic ML representation):');
                for (const item of refused.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    const reason = text(entry['message']) ?? '';
                    lines.push(`  ${text(entry['name']) ?? '?'}: ${reason.length > 200 ? `${reason.slice(0, 200)}…` : reason}`);
                }
            }
            for (const item of list(data['files']).slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                const verified = entry['verified'] === true ? 'verified' : 'NOT VERIFIED';
                lines.push(`  ${text(entry['name']) ?? '?'} -> ${text(entry['file']) ?? '?'} [${verified}, ${numberOf(entry['bytes']) ?? 0} bytes]`);
            }
            const manifest = text(data['manifest']);
            if (manifest !== undefined)
                lines.push(`Manifest: ${manifest}`);
            break;
        }
        case 'ImportBlocks': {
            lines.push(`Files: ${numberOf(data['fileCount']) ?? 0}, import options: ${text(data['importOptions']) ?? 'none'}`);
            const conflicts = list(data['conflicts']);
            if (conflicts.length > 0) {
                lines.push(`Conflicts with existing blocks: ${conflicts.map((item) => text(item) ?? '?').join(', ')}`);
                lines.push("Pass import_options 'override' to replace them, or import different block names.");
            }
            if (data['dryRun'] === true) {
                lines.push(`Ready to import: ${data['ready'] === true ? 'yes' : 'no'}`);
            }
            for (const item of list(data['plan']).slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                lines.push(`  ${text(entry['action']) ?? '?'} ${text(entry['blockName']) ?? text(entry['file']) ?? '?'}` +
                    ` (${text(entry['format']) ?? '?'}, exists: ${entry['existsInProject'] === true ? 'yes' : 'no'})`);
            }
            if (data['dryRun'] !== true) {
                lines.push(`Committed: ${data['committed'] === true ? 'yes' : 'no'}`);
            }
            // The pre-check runs in this layer (before the controller), so its counts are not part of
            // the controller frame. Rendering them is what makes a dry run's "validated" mean something:
            // attaching them to `data` alone left them invisible, because the framework delivers only
            // what this renderer returns (found by the real-machine acceptance run, 2026-11-29).
            const precheck = record(data['xmlPrecheck']);
            if (precheck !== null) {
                lines.push(`Pre-check: ${numberOf(precheck['networks']) ?? 0} FlgNet network(s) in ` +
                    `${numberOf(precheck['files']) ?? 0} file(s) — ${numberOf(precheck['problems']) ?? 0} structural problem(s) ` +
                    `(${numberOf(precheck['nodeIds']) ?? 0} UIds). TIA was never asked to roll anything back.`);
            }
            const verification = record(data['verification']);
            if (verification !== null) {
                lines.push(`Read-back verification: ${verification['passed'] === true ? 'passed' : 'FAILED'} ` +
                    `(${numberOf(verification['confirmedCount']) ?? 0}/${numberOf(verification['checked']) ?? 0} confirmed)`);
                const missing = list(verification['missing']);
                if (missing.length > 0)
                    lines.push(`  Missing after import: ${missing.map((item) => text(item) ?? '?').join(', ')}`);
                const advisory = list(verification['advisoryNotConfirmed']);
                if (advisory.length > 0) {
                    lines.push(`  Not confirmed (external source names): ${advisory.map((item) => text(item) ?? '?').join(', ')}`);
                }
            }
            break;
        }
        case 'CompilePlc': {
            const errors = numberOf(data['errorCount']) ?? 0;
            const warnings = numberOf(data['warningCount']) ?? 0;
            lines.push(`Compile state: ${text(data['state']) ?? '?'}, errors: ${errors}, warnings: ${warnings}, ` +
                `messages: ${numberOf(data['messageCount']) ?? 0}`);
            const messages = list(data['messages'])
                .map((item) => record(item))
                .filter((entry) => entry !== null);
            // Warnings and errors lead and are never cut. A real project compiles into hundreds
            // of Success lines; listing the frame in order is what buried the single warning a
            // session needed twice over (it re-ran the compile with a larger max_messages and
            // still never saw the text).
            const problems = messages
                .filter((entry) => !isHarmlessLevel(entry['level']))
                .sort((left, right) => severityRank(left['level']) - severityRank(right['level']));
            const rest = messages.filter((entry) => isHarmlessLevel(entry['level']));
            for (const entry of problems)
                lines.push(compileMessageLine(entry));
            const budget = Math.max(0, MAX_LISTED - problems.length);
            for (const entry of rest.slice(0, budget))
                lines.push(compileMessageLine(entry));
            if (rest.length > budget) {
                lines.push(`  … ${rest.length - budget} success/information message(s) not listed`);
            }
            if (problems.length === 0 && (errors > 0 || warnings > 0)) {
                // The controller orders problems first, so reaching this means the frame was cut
                // before the plugin saw them; say so instead of implying the compile was clean.
                lines.push('  (the compiler reported problems but no message text arrived — re-run with verbose to see the payload)');
            }
            const byLevel = record(data['messagesByLevel']);
            if (byLevel !== null) {
                const parts = Object.entries(byLevel).map(([level, count]) => `${level} ${numberOf(count) ?? '?'}`);
                if (parts.length > 0)
                    lines.push(`  By level: ${parts.join(', ')}`);
            }
            if (data['messagesTruncated'] === true)
                lines.push('  … message list truncated by max_messages');
            break;
        }
        case 'CloseProject': {
            lines.push(`Project: ${text(data['projectName']) ?? '?'}`);
            if (data['dryRun'] === true) {
                lines.push(`Would save: ${data['wouldSave'] === true ? 'yes' : 'no'}, would close the TIA Portal instance: ${data['wouldClosePortal'] === true ? 'yes' : 'no'}`);
                break;
            }
            lines.push(`Saved: ${data['saved'] === true ? 'yes' : 'no'}, closed: ${data['closed'] === true ? 'yes' : 'no'}, TIA Portal closed: ${data['portalClosed'] === true ? 'yes' : 'no'}`);
            break;
        }
        case 'CreateProject': {
            lines.push(`Project: ${text(data['projectName']) ?? '?'} in ${text(data['projectDir']) ?? '?'}`);
            const targetPath = text(data['targetPath']) ?? text(data['projectPath']);
            if (targetPath !== undefined)
                lines.push(`Target path: ${targetPath}`);
            lines.push(`Created: ${data['created'] === true ? 'yes' : 'no'}, user interface: ${data['withUserInterface'] === true ? 'visible' : 'headless'}`);
            const author = text(data['author']);
            if (author !== undefined)
                lines.push(`Author: ${author}`);
            const comment = text(data['comment']);
            if (comment !== undefined)
                lines.push(`Comment: ${comment}`);
            const software = record(data['plcSoftware']);
            if (software !== null)
                lines.push(`PLC software instances: ${numberOf(software['count']) ?? list(software['items']).length}`);
            break;
        }
        case 'SaveProject': {
            lines.push(`Project: ${text(data['projectName']) ?? '?'} (${text(data['projectPath']) ?? '?'})`);
            lines.push(`Saved: ${data['saved'] === true ? 'yes' : 'no'}, modified before saving: ${data['isModifiedBeforeSave'] === true ? 'yes' : 'no'}, ` +
                `modified now: ${data['isModified'] === true ? 'yes' : 'no'}`);
            const savedAs = text(data['savedAs']);
            if (savedAs !== undefined) {
                const requested = text(data['requestedSaveAsDir']);
                lines.push(`Saved as: ${savedAs}`);
                if (requested !== undefined && requested !== savedAs) {
                    // TIA decides the layout below the requested directory and the project
                    // name is not changeable, so the two legitimately differ.
                    lines.push(`Requested directory: ${requested} (TIA chose the path above; the project name is unchanged)`);
                }
                if (data['locationChanged'] === false) {
                    lines.push('The persistence location did not change.');
                }
            }
            break;
        }
        case 'ArchiveProject': {
            if ((text(data['action']) ?? 'archive') === 'retrieve') {
                lines.push(`Retrieve archive: ${text(data['archivePath']) ?? '?'} -> ${text(data['targetDir']) ?? '?'}`);
                lines.push(`Project open mode: ${text(data['projectOpenMode']) ?? 'primary'}, upgrade: ${data['upgraded'] === true ? 'yes' : 'no'}`);
                lines.push(`Project: ${text(data['projectName']) ?? '?'} (${text(data['projectPath']) ?? '?'})`);
                const software = record(data['plcSoftware']);
                if (software !== null)
                    lines.push(`PLC software instances: ${numberOf(software['count']) ?? list(software['items']).length}`);
                break;
            }
            lines.push(`Archive project: ${text(data['projectName']) ?? '?'} (${text(data['projectPath']) ?? '?'})`);
            lines.push(`Target: ${text(data['targetDir']) ?? '?'} / ${text(data['targetName']) ?? '?'} (mode ${text(data['mode']) ?? 'compressed'})`);
            const archivedPath = text(data['archivedPath']);
            if (archivedPath !== undefined)
                lines.push(`Archive: ${archivedPath}`);
            lines.push(`Modified before archiving: ${data['isModifiedBeforeArchive'] === true ? 'yes' : 'no'}`);
            break;
        }
        case 'ProjectInfo': {
            const attributes = record(data['attributes']);
            if (attributes !== null) {
                lines.push(`Project: ${text(attributes['name']) ?? '?'} (${text(attributes['path']) ?? '?'})`);
                lines.push(`Author: ${text(attributes['author']) ?? '?'}, family: ${text(attributes['family']) ?? '?'}, ` +
                    `version: ${text(attributes['version']) ?? '?'}, size: ${numberOf(attributes['sizeKB']) ?? 0} KB`);
                lines.push(`Modified: ${attributes['isModified'] === true ? 'yes' : 'no'}, last modified ${text(attributes['lastModified']) ?? '?'} ` +
                    `by ${text(attributes['lastModifiedBy']) ?? '?'}`);
                const infos = list(attributes['attributeInfos']);
                if (infos.length > 0) {
                    lines.push(`Attribute infos: ${infos.length}`);
                    for (const item of infos.slice(0, MAX_LISTED)) {
                        const entry = record(item);
                        if (entry === null)
                            continue;
                        lines.push(`  - ${text(entry['name']) ?? '?'} (${text(entry['accessMode']) ?? '?'})`);
                    }
                }
            }
            const comment = record(data['comment']);
            if (comment !== null) {
                const entries = list(comment['languages']);
                lines.push(`Comment languages: ${entries.length}`);
                for (const item of entries.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    const body = text(entry['text']) ?? '';
                    lines.push(`  - ${text(entry['culture']) ?? '?'}: ${body.length > 120 ? `${body.slice(0, 120)}…` : body}`);
                }
            }
            const languages = record(data['languages']);
            if (languages !== null) {
                const active = labels(languages['activeLanguages'], 'culture');
                lines.push(`Languages: ${numberOf(languages['activeCount']) ?? active.length} active of ${numberOf(languages['supportedCount']) ?? 0} supported`);
                if (active.length > 0)
                    lines.push(`  Active: ${active.slice(0, MAX_LISTED).join(', ')}`);
            }
            const history = record(data['history']);
            if (history !== null) {
                lines.push(`History entries: ${numberOf(history['count']) ?? 0}${history['truncated'] === true ? ' (truncated)' : ''}`);
                for (const item of list(history['entries']).slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  - ${text(entry['dateTime']) ?? '?'} ${text(entry['text']) ?? ''}`.trimEnd());
                }
            }
            const products = record(data['products']);
            if (products !== null) {
                lines.push(`Products: ${numberOf(products['count']) ?? 0}`);
                for (const item of list(products['items']).slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  - ${text(entry['name']) ?? '?'} ${text(entry['version']) ?? ''}`.trimEnd());
                }
            }
            const devices = record(data['devices']);
            if (devices !== null) {
                lines.push(`Devices: ${numberOf(devices['deviceCount']) ?? 0} in ${numberOf(devices['deviceGroupCount']) ?? 0} group(s)`);
                const names = labels(devices['devices']);
                if (names.length > 0) {
                    lines.push(`  ${names.slice(0, MAX_LISTED).join(', ')}${names.length > MAX_LISTED ? ` … ${names.length - MAX_LISTED} more` : ''}`);
                }
            }
            const softwareItems = record(data['software']);
            if (softwareItems !== null) {
                lines.push(`PLC software: ${numberOf(softwareItems['count']) ?? 0}`);
                for (const item of list(softwareItems['items']).slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  - ${text(entry['device']) ?? '?'} / ${text(entry['software']) ?? '?'} (${numberOf(entry['blockCount']) ?? 0} blocks)`);
                }
            }
            const settings = record(data['settings']);
            if (settings !== null)
                lines.push(`Portal setting folders: ${numberOf(settings['folderCount']) ?? 0}`);
            break;
        }
        case 'ProjectLanguages': {
            const added = labels(data['added'], 'culture');
            const removed = labels(data['removed'], 'culture');
            if (added.length > 0 || removed.length > 0) {
                lines.push(`Added: ${added.join(', ') || 'none'}`);
                lines.push(`Removed: ${removed.join(', ') || 'none'}`);
            }
            const active = labels(data['activeLanguages'], 'culture');
            lines.push(`Active languages (${numberOf(data['activeCount']) ?? active.length}): ${active.slice(0, MAX_LISTED).join(', ') || 'none'}`);
            const supported = numberOf(data['supportedCount']);
            if (supported !== undefined)
                lines.push(`Supported languages: ${supported}`);
            const editing = text(data['editingLanguage']);
            if (editing !== undefined)
                lines.push(`Editing language: ${editing}`);
            const reference = text(data['referenceLanguage']);
            if (reference !== undefined)
                lines.push(`Reference language: ${reference}`);
            const supportedList = list(data['supportedLanguages']);
            if (supportedList.length > 0) {
                lines.push('Supported language catalog:');
                for (const item of supportedList.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  - ${text(entry['culture']) ?? '?'} ${text(entry['displayName']) ?? text(entry['name']) ?? ''}`.trimEnd());
                }
            }
            break;
        }
        case 'ProjectTexts': {
            const action = text(data['action']) ?? 'export';
            lines.push(`Project texts ${action}: ${text(data['file']) ?? '?'}`);
            if (action === 'export') {
                lines.push(`Source language: ${text(data['sourceLanguage']) ?? '?'}, target language: ${text(data['targetLanguage']) ?? '?'}`);
                lines.push(`Written: ${numberOf(data['bytes']) ?? 0} bytes, sha256 ${text(data['sha256']) ?? '?'}`);
                break;
            }
            lines.push(`Update source language: ${data['updateSourceLanguage'] === true ? 'yes' : 'no'}, state: ${text(data['state']) ?? '?'}`);
            const resultPath = text(data['resultPath']);
            if (resultPath !== undefined)
                lines.push(`Result: ${resultPath}`);
            break;
        }
        case 'UpdateProject': {
            const simulation = record(data['simulationDuringBlockCompilation']);
            if (simulation !== null) {
                lines.push(`Simulation during block compilation: ${simulation['before'] === true ? 'yes' : 'no'} -> ${simulation['after'] === true ? 'yes' : 'no'}` +
                    `${simulation['changed'] === true ? ' (changed)' : ' (unchanged)'}`);
            }
            const comment = record(data['comment']);
            if (comment !== null) {
                lines.push(`Comment (${text(comment['language']) ?? '?'}): ${text(comment['before']) ?? ''} -> ${text(comment['after']) ?? ''}` +
                    `${comment['changed'] === true ? ' (changed)' : ' (unchanged)'}`);
            }
            break;
        }
        case 'PortalSettings': {
            const folders = list(data['folders']);
            if (folders.length > 0) {
                lines.push(`Setting folders: ${numberOf(data['folderCount']) ?? folders.length}`);
                for (const item of folders.slice(0, MAX_LISTED)) {
                    const folder = record(item);
                    if (folder === null)
                        continue;
                    const settings = list(folder['settings']);
                    lines.push(`  ${text(folder['name']) ?? '?'} (${settings.length} setting(s))`);
                    for (const entry of settings.slice(0, MAX_LISTED)) {
                        const setting = record(entry);
                        if (setting === null)
                            continue;
                        lines.push(`    - ${text(setting['name']) ?? '?'} [${text(setting['valueType']) ?? '?'}] = ${text(setting['value']) ?? '?'}` +
                            `${setting['writeable'] === true ? '' : ' (read-only)'}`);
                    }
                }
            }
            const folder = text(data['folder']);
            const setting = text(data['setting']);
            if (folder !== undefined && setting !== undefined) {
                lines.push(`Setting ${folder} / ${setting} [${text(data['valueType']) ?? 'auto'}]: ${text(data['before']) ?? '?'} -> ${text(data['after']) ?? '?'}` +
                    `${data['changed'] === true ? ' (changed)' : ' (unchanged)'}`);
            }
            break;
        }
        case 'ListPlcObjects': {
            lines.push(`PLC software: ${text(data['device']) ?? '?'} / ${text(data['software']) ?? '?'}`);
            const counts = record(data['counts']);
            if (counts !== null) {
                lines.push(`Counts: ${Object.entries(counts).map(([key, value]) => `${key}=${numberOf(value) ?? 0}`).join(', ')}`);
            }
            if (data['truncated'] === true)
                lines.push('The listing was truncated by max_items.');
            for (const [key, heading] of [
                ['blockGroups', 'Block groups'],
                ['typeGroups', 'Type groups'],
                ['tagTableGroups', 'Tag table groups'],
            ]) {
                const groups = list(data[key]);
                if (groups.length > 0)
                    lines.push(`${heading}: ${groups.length}`);
            }
            for (const [key, heading] of [
                ['blocks', 'Blocks'],
                ['types', 'Types'],
                ['tagTables', 'Tag tables'],
                ['externalSources', 'External sources'],
                ['watchTables', 'Watch tables'],
                ['forceTables', 'Force tables'],
                ['units', 'Software units'],
            ]) {
                // Each family arrives as the controller's `{count, items, truncated}`
                // envelope (OperationsPlc.ListPlcObjects), never as a bare array, so the
                // objects sit one level down. Reading the envelope as the list makes
                // `list()` return [] and silently drops every row.
                const entries = list(field(data, key, 'items'));
                if (entries.length === 0)
                    continue;
                const total = numberOf(field(data, key, 'count')) ?? entries.length;
                const names = entries.slice(0, MAX_LISTED).map((item) => text(field(record(item), 'name')) ?? '?');
                const hidden = total - names.length;
                lines.push(`${heading}: ${total} — ${names.join(', ')}${hidden > 0 ? ` … ${hidden} more` : ''}`);
            }
            // Fingerprints are the point of a change-detection call, so an explicitly
            // requested fingerprint list is reported per object instead of being left
            // to the verbose payload.
            const fingerprintRows = [];
            let fingerprintObjects = 0;
            for (const [key, heading] of [
                ['blocks', 'block'],
                ['types', 'type'],
            ]) {
                // Same envelope as above: the fingerprints live on the objects inside
                // `items`, which is the whole point of asking for them.
                for (const item of list(field(data, key, 'items'))) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    const fingerprints = list(entry['fingerprints']);
                    if (fingerprints.length === 0)
                        continue;
                    fingerprintObjects += 1;
                    // Every object counts, but only the page is rendered, so the header
                    // reports the objects the page left out instead of under-reporting.
                    if (fingerprintRows.length >= MAX_LISTED)
                        continue;
                    const rendered = fingerprints
                        .map((fingerprint) => {
                        const pair = record(fingerprint);
                        if (pair === null)
                            return '?';
                        const error = text(pair['error']);
                        if (error !== undefined)
                            return `error: ${error}`;
                        return `${text(pair['id']) ?? '?'}=${text(pair['value']) ?? '?'}`;
                    })
                        .join(' ');
                    fingerprintRows.push(`  ${heading} ${text(entry['name']) ?? '?'}: ${rendered}`);
                }
            }
            if (fingerprintObjects > 0) {
                lines.push(`Fingerprints (${fingerprintObjects} object(s)):`);
                lines.push(...fingerprintRows);
                if (fingerprintObjects > MAX_LISTED)
                    lines.push(`  … ${fingerprintObjects - MAX_LISTED} more`);
            }
            const missing = record(data['missing']);
            if (missing !== null) {
                for (const [family, names] of Object.entries(missing)) {
                    lines.push(`Not found in ${family}: ${list(names).map((name) => text(name) ?? '?').join(', ')}`);
                }
            }
            break;
        }
        case 'CreatePlcObjects': {
            lines.push(`${text(data['kind']) ?? '?'}: ${text(data['name']) ?? text(data['fullPath']) ?? '?'}`);
            const groupPath = text(data['groupPath']);
            if (groupPath !== undefined)
                lines.push(`Parent group: ${groupPath}`);
            const fullPath = text(data['fullPath']);
            if (fullPath !== undefined)
                lines.push(`Full path: ${fullPath}`);
            lines.push(`Created: ${data['created'] === true ? 'yes' : 'no'}`);
            break;
        }
        case 'DeletePlcObjects': {
            const planned = list(data['planned']);
            const deleted = list(data['deleted']);
            const missing = labels(data['missing']);
            lines.push(`Planned: ${planned.length}, deleted: ${deleted.length}, missing: ${missing.length}`);
            const counts = record(data['counts']);
            if (counts !== null) {
                lines.push(`Counts: ${Object.entries(counts).map(([key, value]) => `${key}=${numberOf(value) ?? 0}`).join(', ')}`);
            }
            for (const item of planned.slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                const group = text(entry['group']);
                lines.push(`  ${text(entry['kind']) ?? '?'} ${text(entry['name']) ?? '?'}${group === undefined ? '' : ` in ${group}`} (exists: ${entry['exists'] === true ? 'yes' : 'no'})`);
            }
            if (missing.length > 0)
                lines.push(`Missing: ${missing.slice(0, MAX_LISTED).join(', ')}`);
            break;
        }
        case 'WriteTags': {
            const groupPath = text(data['groupPath']);
            lines.push(`Tag table: ${text(data['tagTable']) ?? '?'}${groupPath === undefined ? '' : ` (group ${groupPath})`}`);
            for (const [key, heading] of [
                ['tags', 'Tags'],
                ['constants', 'Constants'],
            ]) {
                const entries = list(data[key]);
                if (entries.length === 0)
                    continue;
                lines.push(`${heading}: ${entries.length}`);
                for (const item of entries.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    const changes = list(entry['changes']).map((change) => {
                        const changeEntry = record(change);
                        if (changeEntry === null)
                            return '?';
                        return `${text(changeEntry['attribute']) ?? '?'} ${text(changeEntry['before']) ?? '?'} -> ${text(changeEntry['after']) ?? '?'}`;
                    });
                    lines.push(`  ${text(entry['name']) ?? '?'}: ${text(entry['action']) ?? '?'}${changes.length === 0 ? '' : ` (${changes.join('; ')})`}`);
                }
            }
            const deletedTags = labels(data['deletedTags']);
            if (deletedTags.length > 0)
                lines.push(`Deleted tags: ${deletedTags.slice(0, MAX_LISTED).join(', ')}`);
            const deletedConstants = labels(data['deletedConstants']);
            if (deletedConstants.length > 0)
                lines.push(`Deleted constants: ${deletedConstants.slice(0, MAX_LISTED).join(', ')}`);
            break;
        }
        case 'SetBlockAttributes': {
            const attributes = record(data['attributes']);
            lines.push(`Target: ${text(data['target']) ?? 'block'}, attributes requested: ${attributes === null ? 0 : Object.keys(attributes).length}`);
            if (attributes !== null) {
                for (const [name, value] of Object.entries(attributes))
                    lines.push(`  ${name} = ${text(value) ?? JSON.stringify(value) ?? ''}`);
            }
            for (const item of list(data['applied']).slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                const changes = list(entry['changes']).map((change) => {
                    const changeEntry = record(change);
                    if (changeEntry === null)
                        return '?';
                    return `${text(changeEntry['attribute']) ?? '?'} ${text(changeEntry['before']) ?? '?'} -> ${text(changeEntry['after']) ?? '?'}`;
                });
                const group = text(entry['group']);
                lines.push(`  ${text(entry['name']) ?? '?'}${group === undefined ? '' : ` (${group})`}: ${changes.length === 0 ? 'unchanged' : changes.join('; ')}`);
            }
            break;
        }
        case 'ProtectBlocks': {
            const counts = record(data['counts']);
            lines.push(`Action: ${text(data['action']) ?? '?'}${counts === null ? '' : `, protected ${numberOf(counts['protected']) ?? 0}, failed ${numberOf(counts['failed']) ?? 0}`}`);
            const protectedBlocks = labels(data['protected']);
            if (protectedBlocks.length > 0)
                lines.push(`Protected: ${protectedBlocks.slice(0, MAX_LISTED).join(', ')}`);
            for (const item of list(data['failed']).slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                lines.push(`  FAILED ${text(entry['name']) ?? '?'}: ${text(entry['code']) ?? '?'} — ${text(entry['message']) ?? ''}`.trimEnd());
            }
            break;
        }
        case 'GenerateSource': {
            lines.push(`Source file: ${text(data['outputFile']) ?? '?'} (${text(data['extension']) ?? '?'})`);
            lines.push(`Blocks: ${numberOf(data['blockCount']) ?? 0}, types: ${numberOf(data['typeCount']) ?? 0}, ` +
                `with dependencies: ${data['withDependencies'] === true ? 'yes' : 'no'}`);
            lines.push(`Written: ${numberOf(data['bytes']) ?? 0} bytes, sha256 ${text(data['sha256']) ?? '?'}`);
            break;
        }
        case 'WatchAndForceTables': {
            const action = text(data['action']) ?? '?';
            lines.push(`Action: ${action}, kind: ${text(data['kind']) ?? 'watch'}`);
            const table = [text(data['name']), text(data['group'])].filter((part) => part !== undefined).join(' / ');
            if (table.length > 0)
                lines.push(`Table: ${table}`);
            if (action === 'import') {
                const imported = list(data['imported']);
                lines.push(`Imported: ${imported.length}, committed: ${data['committed'] === true ? 'yes' : 'no'}`);
                for (const item of imported.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  ${text(entry['name']) ?? '?'} <- ${text(entry['file']) ?? '?'}`);
                }
                break;
            }
            if (action === 'export') {
                lines.push(`File: ${text(data['file']) ?? '?'} (${numberOf(data['bytes']) ?? 0} bytes, sha256 ${text(data['sha256']) ?? '?'})`);
                break;
            }
            lines.push(`${action === 'create' ? 'Created' : 'Deleted'}: ${data[action === 'create' ? 'created' : 'deleted'] === true ? 'yes' : 'no'}`);
            break;
        }
        case 'SoftwareUnits': {
            const units = list(data['units']);
            if (units.length > 0 || data['available'] !== undefined) {
                lines.push(`Software units available: ${data['available'] === true ? 'yes' : 'no'}, count: ${numberOf(data['unitCount']) ?? units.length}`);
            }
            for (const item of units.slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                lines.push(`  ${text(entry['name']) ?? '?'}: ${numberOf(entry['blockCount']) ?? 0} blocks, ${numberOf(entry['typeCount']) ?? 0} types, ` +
                    `${numberOf(entry['tagTableCount']) ?? 0} tag tables, ${numberOf(entry['externalSourceCount']) ?? 0} external sources, ` +
                    `${list(entry['relations']).length} relation(s)`);
            }
            const action = text(data['action']);
            const name = text(data['name']);
            if (action !== undefined && name !== undefined) {
                const related = text(data['relatedObject']);
                const relationType = text(data['relationType']);
                lines.push(`${action}: ${name}${related === undefined ? '' : ` -> ${related}`}${relationType === undefined ? '' : ` (${relationType})`}` +
                    `${data['created'] !== undefined ? `, created: ${data['created'] === true ? 'yes' : 'no'}` : ''}` +
                    `${data['deleted'] !== undefined ? `, deleted: ${data['deleted'] === true ? 'yes' : 'no'}` : ''}`);
            }
            break;
        }
        case 'ShowBlocksInEditor': {
            const opened = list(data['opened']);
            lines.push(`Blocks opened in the TIA Portal block editor: ${numberOf(data['count']) ?? opened.length} of ` +
                `${numberOf(data['requestedCount']) ?? opened.length} requested`);
            const device = text(data['device']);
            const software = text(data['software']);
            if (device !== undefined || software !== undefined) {
                lines.push(`PLC software: ${[device, software].filter((part) => part !== undefined).join(' / ')}`);
            }
            for (const item of opened.slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null)
                    continue;
                const group = text(entry['group']);
                const language = text(entry['programmingLanguage']);
                lines.push(`  ${text(entry['name']) ?? '?'}${group === undefined ? '' : ` (${group})`} — ${text(entry['kind']) ?? '?'}` +
                    `${language === undefined ? '' : `, ${language}`}`);
            }
            const failed = list(data['failed']);
            if (failed.length > 0) {
                lines.push(`Could not be opened: ${failed.length}`);
                for (const item of failed.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  FAILED ${text(entry['name']) ?? '?'}: ${text(entry['code']) ?? '?'} — ${text(entry['message']) ?? ''}`.trimEnd());
                }
            }
            break;
        }
        case 'SafetyStatus': {
            const globalSettings = record(data['globalSettings']);
            if (globalSettings !== null) {
                const reason = text(globalSettings['reason']);
                lines.push(`Global settings: ${globalSettings['available'] === true ? 'available' : 'NOT AVAILABLE'}${reason === undefined ? '' : ` (${reason})`}`);
                if (globalSettings['available'] === true) {
                    lines.push(`  Safety modifications possible: ${globalSettings['safetyModificationsPossible'] === true ? 'yes' : 'no'}, ` +
                        `F-change history user: ${text(globalSettings['usernameForFChangeHistory']) ?? '?'}`);
                }
            }
            const settings = record(data['settings']);
            if (settings !== null) {
                const reason = text(settings['reason']);
                lines.push(`Safety settings: ${settings['available'] === true ? 'available' : 'NOT AVAILABLE'}${reason === undefined ? '' : ` (${reason})`}`);
                if (settings['available'] === true) {
                    lines.push(`  Safety mode can be disabled: ${settings['safetyModeCanBeDisabled'] === true ? 'yes' : 'no'}, ` +
                        `system version: ${text(settings['safetySystemVersion']) ?? '?'}`);
                }
            }
            const administration = record(data['administration']);
            if (administration !== null) {
                const reason = text(administration['reason']);
                lines.push(`Safety administration: ${administration['available'] === true ? 'available' : 'NOT AVAILABLE'}${reason === undefined ? '' : ` (${reason})`}`);
                if (administration['available'] === true) {
                    lines.push(`  Logged on to safety offline program: ${administration['isLoggedOnToSafetyOfflineProgram'] === true ? 'yes' : 'no'}, ` +
                        `password set: ${administration['isSafetyOfflineProgramPasswordSet'] === true ? 'yes' : 'no'}`);
                }
            }
            const runtimeGroups = list(data['runtimeGroups']);
            if (runtimeGroups.length > 0) {
                lines.push(`Runtime groups: ${runtimeGroups.length}`);
                for (const item of runtimeGroups.slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  ${text(entry['name']) ?? '?'} (FOB ${text(entry['fobName']) ?? '?'}, main safety block ${text(entry['mainSafetyBlockName']) ?? '?'})`);
                }
            }
            break;
        }
        case 'SetSafetySettings': {
            const modifications = record(data['safetyModificationsPossible']);
            if (modifications !== null) {
                lines.push(`Safety modifications possible: ${modifications['before'] === true ? 'yes' : 'no'} -> ${modifications['after'] === true ? 'yes' : 'no'}` +
                    `${modifications['changed'] === true ? ' (changed)' : ' (unchanged)'}`);
            }
            const username = record(data['usernameForFChangeHistory']);
            if (username !== null) {
                lines.push(`F-change history user: ${text(username['before']) ?? '?'} -> ${text(username['after']) ?? '?'}` +
                    `${username['changed'] === true ? ' (changed)' : ' (unchanged)'}`);
            }
            break;
        }
        case 'SafetySignatures': {
            lines.push(`PLC software: ${text(data['device']) ?? '?'} / ${text(data['software']) ?? '?'}`);
            lines.push(`Signature type: ${text(data['signatureType']) ?? 'block_offline_signature'}, ` +
                `F blocks: ${numberOf(data['fBlockCount']) ?? 0}, non-F blocks: ${numberOf(data['nonFBlockCount']) ?? 0}`);
            for (const item of list(data['blocks']).slice(0, MAX_LISTED)) {
                const entry = record(item);
                if (entry === null || entry['isFBlock'] !== true)
                    continue;
                const group = text(entry['group']);
                lines.push(`  ${text(entry['name']) ?? '?'}${group === undefined ? '' : ` (${group})`}: signature ${text(entry['value']) ?? 0}`);
            }
            break;
        }
        case 'ProjectLibrary': {
            const action = text(data['action']) ?? '?';
            lines.push(`Library action: ${action}${data['kind'] === undefined ? '' : ` (${text(data['kind'])})`}`);
            if (action === 'browse') {
                const counts = record(data['counts']);
                if (counts !== null) {
                    lines.push(`Types: ${numberOf(counts['types']) ?? 0} (${numberOf(counts['typeVersions']) ?? 0} versions), ` +
                        `master copies: ${numberOf(counts['masterCopies']) ?? 0}`);
                }
                for (const item of list(field(data, 'types', 'items')).slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    const versions = list(entry['versions']);
                    lines.push(`  type ${text(entry['folder']) ?? ''}/${text(entry['name']) ?? '?'}` +
                        (entry['defaultVersion'] === undefined ? '' : ` (default ${text(entry['defaultVersion'])})`) +
                        ` — ${versions.length} version(s), ${text(entry['status']) ?? '?'}`);
                }
                for (const item of list(field(data, 'masterCopies', 'items')).slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  master copy ${text(entry['folder']) ?? ''}/${text(entry['name']) ?? '?'} ` +
                        `[${text(entry['primaryType']) ?? '?'}]`);
                }
            }
            else if (action === 'read') {
                lines.push(`File: ${text(data['file']) ?? '?'} (${numberOf(data['bytes']) ?? 0} bytes)`);
                const header = record(data['header']);
                if (header !== null) {
                    lines.push(`Object: ${text(header['element']) ?? '?'} / ${text(header['kind']) ?? '?'} / ${text(header['name']) ?? '?'}`);
                    const library = record(header['libraryTypeVersion']);
                    if (library !== null) {
                        lines.push(`Library version: ${text(library['typeName']) ?? '?'} ${text(library['version']) ?? '?'} ` +
                            `(${text(library['typeGuid']) ?? '?'})`);
                    }
                }
            }
            else if (action === 'export') {
                const counts = record(data['counts']);
                if (counts !== null) {
                    lines.push(`Exported ${numberOf(counts['files']) ?? 0} file(s): ` +
                        `${numberOf(counts['types']) ?? 0} type(s) / ${numberOf(counts['typeVersions']) ?? 0} version(s), ` +
                        `${numberOf(counts['masterCopies']) ?? 0} master copy/copies; ` +
                        `skipped ${numberOf(counts['skipped']) ?? 0}, failed ${numberOf(counts['failed']) ?? 0}`);
                }
                lines.push(`Directory: ${text(data['outputDir']) ?? '?'}`);
                lines.push(`Manifest: ${text(data['manifest']) ?? '?'}`);
                for (const item of list(data['failures']).slice(0, MAX_LISTED)) {
                    const entry = record(item);
                    if (entry === null)
                        continue;
                    lines.push(`  failed ${text(entry['kind']) ?? '?'} ${text(entry['name']) ?? '?'}` +
                        (entry['version'] === undefined ? '' : `@${text(entry['version'])}`) +
                        `: ${text(entry['code']) ?? '?'} ${text(entry['message']) ?? ''}`.trimEnd());
                }
            }
            else if (action === 'publish' || action === 'write') {
                lines.push(`Target: ${text(data['targetFolder']) ?? '(root)'}/${text(data['targetName']) ?? '?'} ` +
                    `(${text(data['mode']) ?? '?'}, ${data['dryRun'] === true ? 'dry run' : 'written'})`);
                if (data['fallback'] === true)
                    lines.push('Published as an unversioned master copy (V17 cannot publish type versions).');
                if (data['contentNameWarning'] !== undefined)
                    lines.push(text(data['contentNameWarning']) ?? '');
                const previous = record(data['previous']);
                if (previous !== null)
                    lines.push(`Previous master copy: ${text(previous['action']) ?? '?'} ${text(previous['previousName']) ?? ''}`);
                const created = record(data['masterCopy']);
                if (created !== null) {
                    for (const item of list(created['content']).slice(0, MAX_LISTED)) {
                        const entry = record(item);
                        if (entry !== null)
                            lines.push(`  content: ${text(entry['name']) ?? '?'} [${text(entry['type']) ?? '?'}]`);
                    }
                }
            }
            else if (action === 'organize') {
                lines.push(`${text(data['operation']) ?? '?'} ${text(data['kind']) ?? '?'}: ` +
                    `${text(data['folder']) ?? ''}/${text(data['name']) ?? '?'}` +
                    (data['newName'] === undefined ? '' : ` -> ${text(data['newName'])}`) +
                    ` (${data['dryRun'] === true ? 'dry run' : 'written'})`);
            }
            else if (action === 'use') {
                lines.push(`${text(data['operation']) ?? '?'} ${text(data['kind']) ?? ''}: ` +
                    `${text(data['name']) ?? text(data['objectName']) ?? '?'}` +
                    (data['version'] === undefined ? '' : `@${text(data['version'])}`));
                if (data['count'] !== undefined)
                    lines.push(`Instances: ${numberOf(data['count']) ?? 0}`);
                if (data['messageCount'] !== undefined)
                    lines.push(`Update-check messages: ${numberOf(data['messageCount']) ?? 0}`);
            }
            break;
        }
        case 'ControllerStatus': {
            // The status tool already renders every line into the summary.
            break;
        }
        default: {
            lines.push(JSON.stringify(data, null, 2));
            break;
        }
    }
    if (verbose)
        lines.push(`Controller payload:\n${JSON.stringify(data, null, 2)}`);
    return lines.join('\n');
}
/** Bridges the inferred schema value back to the envelope the renderer reads. */
function renderValue(value, verbose) {
    return renderOutcome(value, verbose);
}
/**
 * Everything below the first line of {@link renderOutcome}: the operation detail,
 * the structured error, the applied changes, the diagnostics and the duration.
 *
 * The slash-command cards (`/tia-…`) need this: their collapsed row shows the
 * text's first line, so a command prepends its own human headline and appends
 * this body instead of the tool's `"<Operation> succeeded."` boilerplate.
 *
 * @param outcome - one controller outcome.
 * @param verbose - true to append the full controller payload.
 * @returns the detail lines, joined by newlines; empty when there is nothing.
 */
export function renderOutcomeBody(outcome, verbose) {
    const parts = [];
    const detail = renderData(outcome.operation, outcome.data, verbose);
    if (detail.length > 0)
        parts.push(detail);
    const error = renderError(outcome.error);
    if (error.length > 0)
        parts.push(error);
    const changes = renderChanges(outcome.changes);
    if (changes.length > 0)
        parts.push(changes);
    const diagnostics = renderDiagnostics(outcome.diagnostics);
    if (diagnostics.length > 0)
        parts.push(diagnostics);
    if (outcome.durationMs > 0)
        parts.push(`(${outcome.durationMs} ms in the controller)`);
    return parts.filter((part) => part.length > 0).join('\n');
}
/** The single place that turns a controller frame into the model-facing text. */
export function renderOutcome(outcome, verbose) {
    const header = outcome.ok
        ? `${outcome.operation} succeeded${outcome.dryRun ? ' (dry run — nothing was written)' : ''}.`
        : `${outcome.operation} FAILED.`;
    const body = renderOutcomeBody(outcome, verbose);
    const parts = [header, outcome.summary, body];
    return parts.filter((part) => part.length > 0).join('\n');
}
// ------------------------------------------------- workspace-relative artifacts
/** Folder below the workspace root that holds hardware exports. */
const HARDWARE_DIR_NAME = 'hardware';
/**
 * The session working directory, the one fact that ties a tool call to a workspace.
 *
 * @param exec - the per-call execution context.
 * @returns the recorded cwd, or undefined when the harness supplied none.
 */
function sessionCwd(exec) {
    const cwd = exec.agent?.session?.header?.cwd;
    return typeof cwd === 'string' && cwd.trim().length > 0 ? cwd.trim() : undefined;
}
/**
 * The directory a hardware export writes into.
 *
 * A hardware export is a workspace artifact, so the default is
 * `<workspace>/hardware` rather than a caller-supplied drop location. An explicit
 * `output_dir` overrides it; a relative one is resolved against the workspace and
 * not against the controller's own process directory, which is a different place.
 *
 * @param explicit - the caller's `output_dir`, when it passed one.
 * @param exec - the per-call execution context, for the workspace root.
 * @returns the absolute directory, or `null` when no workspace is available.
 */
/** The export file name inside the hardware directory. */
const HARDWARE_AML_NAME = 'globalHardware.aml';
/**
 * Absolute path of the export the readers default to.
 *
 * The controller resolves a missing `aml_path` against its **own** process directory
 * (`<plugin>/controller/bin`), which is never the workspace — measured in a real run,
 * where the default produced `...\controller\bin\hardware\globalHardware.aml`. The
 * workspace is only known here, so the default is resolved on this side and always sent.
 *
 * @returns the absolute path, or `null` when the session has no working directory.
 */
function defaultAmlPath(exec) {
    const dir = hardwareDirectory(undefined, exec);
    return dir === null ? null : join(dir, HARDWARE_AML_NAME);
}
function hardwareDirectory(explicit, exec) {
    const workspace = sessionCwd(exec);
    if (typeof explicit === 'string' && explicit.trim().length > 0) {
        const value = explicit.trim();
        if (isAbsolute(value))
            return value;
        return workspace === undefined ? null : join(workspace, value);
    }
    return workspace === undefined ? null : join(workspace, HARDWARE_DIR_NAME);
}
// --------------------------------------------------- project-library artifacts
/** Folder below the workspace root that holds project-library XML exports. */
const LIBRARY_DIR_NAME = 'library';
/**
 * Sanitizes one path segment of a library export name.
 *
 * Non-ASCII names are common in TIA projects (`Fonctions méthode`,
 * `55_Cavité_STD`), so this only replaces the characters Windows forbids in a
 * file name and never transliterates.
 */
function safeLibrarySegment(value) {
    const cleaned = value.replace(/[\\/:*?"<>|]+/g, '_').trim();
    return cleaned.length === 0 ? 'unnamed' : cleaned;
}
/**
 * The file an `action=read` export writes into.
 *
 * A library export is a workspace artifact, so the default is
 * `<workspace>/library/...`; an explicit `output_file` wins, and a relative one
 * resolves against the workspace rather than the controller's process directory.
 */
function libraryOutputPath(args, exec) {
    const workspace = sessionCwd(exec);
    const explicit = typeof args.output_file === 'string' ? args.output_file.trim() : '';
    if (explicit.length > 0) {
        if (isAbsolute(explicit))
            return explicit;
        return workspace === undefined ? null : join(workspace, explicit);
    }
    if (workspace === undefined)
        return null;
    const name = safeLibrarySegment(args.name ?? args.guid ?? 'library-object');
    if (args.kind === 'master_copy') {
        return join(workspace, LIBRARY_DIR_NAME, 'master-copies', `${name}.xml`);
    }
    return join(workspace, LIBRARY_DIR_NAME, 'types', `${name}@${safeLibrarySegment(args.version ?? 'default')}.xml`);
}
// ----------------------------------------------------------------- network comments
/** Folder below the workspace root that holds a managed project's exported sources. */
const SOURCE_DIR_NAME = 'source';
/** Folder below a device's export that holds the block XML files. */
const BLOCKS_DIR_NAME = 'blocks';
/** Files one comment listing reads, so a stray path cannot walk a whole disk. */
const MAX_COMMENT_FILES = 400;
/**
 * Collects the Simatic ML files a comment request addresses.
 *
 * A block comment lives on a network of one block, so the caller names either a
 * file or a block plus the directory to look in. Both are resolved against the
 * workspace, never against the controller's process directory: the export is a
 * workspace artifact (the same rule the hardware readers follow).
 *
 * @param args - `file`, or `block` plus `source_dir`.
 * @param exec - the per-call execution context, for the workspace root.
 * @returns the absolute candidate paths, an empty list when the request names
 *   nothing, or `null` when no workspace is available to resolve a relative path.
 */
function commentTargets(args, exec) {
    const workspace = sessionCwd(exec);
    const resolve = (value) => isAbsolute(value) ? value : workspace === undefined ? null : join(workspace, value);
    const explicitFile = typeof args.file === 'string' ? args.file.trim() : '';
    if (explicitFile.length > 0) {
        const resolved = resolve(explicitFile);
        return resolved === null ? null : { paths: [resolved], all: false };
    }
    const block = typeof args.block === 'string' ? args.block.trim() : '';
    const dir = typeof args.source_dir === 'string' && args.source_dir.trim().length > 0 ? args.source_dir.trim() : SOURCE_DIR_NAME;
    if (block.length === 0) {
        const resolved = resolve(dir);
        return resolved === null ? null : { paths: [resolved], all: true };
    }
    const base = resolve(dir);
    if (base === null)
        return null;
    const name = extname(block).toLowerCase() === '.xml' ? block : `${block}.xml`;
    // A block name may be a group path (`Motors/FB_Motor`), so try it as written
    // before falling back to the workspace-wide search the caller asked for.
    return { paths: [join(base, name), join(base, name.split(/[\\/]/).pop() ?? name)], all: false };
}
/** Reads the block XML files among `paths`, honouring `all_blocks` for directories. */
async function collectBlockXml(paths, recursive) {
    const found = [];
    const seen = new Set();
    /** True for a path that is a directory the caller wants walked. */
    const visit = async (path, walk) => {
        if (found.length >= MAX_COMMENT_FILES)
            return;
        let info;
        try {
            info = await stat(path);
        }
        catch {
            return;
        }
        if (info.isFile()) {
            if (extname(path).toLowerCase() !== '.xml' || seen.has(path))
                return;
            seen.add(path);
            try {
                found.push({ path, text: await readFile(path, 'utf8') });
            }
            catch {
                // Unreadable files are reported as missing by the caller's summary.
            }
            return;
        }
        if (!info.isDirectory() || !walk)
            return;
        let entries;
        try {
            entries = await readdir(path, { withFileTypes: true });
        }
        catch {
            return;
        }
        for (const entry of entries) {
            if (found.length >= MAX_COMMENT_FILES)
                return;
            const child = join(path, entry.name);
            if (entry.isDirectory())
                await visit(child, true);
            else if (entry.isFile())
                await visit(child, false);
        }
    };
    for (const path of paths)
        await visit(path, recursive);
    return found;
}
/** Reads and clears annotations across one request's files. */
async function networkCommentsOutcome(dependencies, args, exec) {
    const operation = 'NetworkComments';
    const dryRun = args.action === 'list' ? true : args.dry_run !== false;
    const targets = commentTargets(args, exec);
    if (targets === null) {
        return localFailure(operation, 'scope_unavailable', 'Comment work is done on exported block XML inside the workspace, but this session supplied no working directory. ' +
            'Pass an absolute `file` or `source_dir`.');
    }
    const files = await collectBlockXml(targets.paths, targets.all || args.all_blocks === true);
    if (files.length === 0) {
        const where = targets.paths.join(', ');
        dependencies.log.warn(`network-comments: no block XML found at ${where}`);
        return localFailure(operation, 'no_files_found', `No block XML file was found at ${where}. Export the block first (export_blocks) and pass the file or its ` +
            'directory; nothing was read.', { searched: targets.paths });
    }
    const wanted = typeof args.network === 'number' && args.network > 0 ? args.network : undefined;
    const collected = [];
    const changes = [];
    const filesChanged = [];
    let kept = 0;
    let compileUnits = 0;
    let withoutComment = 0;
    let scanned = 0;
    for (const entry of files) {
        const scan = readNetworkComments(entry.path, entry.text);
        // A file with no CompileUnit is not a program block (a DB, a type); it holds
        // no networks, so it is not a candidate and costs no report line.
        if (scan.compileUnits === 0)
            continue;
        scanned += 1;
        compileUnits += scan.compileUnits;
        withoutComment += scan.withoutComment;
        const relevant = wanted === undefined ? scan.comments : scan.comments.filter((comment) => comment.network === wanted);
        collected.push(...relevant);
        if (args.action !== 'remove')
            continue;
        const removal = removeDshComments(entry.text, wanted);
        kept += removal.kept;
        if (!removal.changed)
            continue;
        filesChanged.push({ file: entry.path, removed: removal.removed.length });
        if (dryRun)
            continue;
        try {
            await writeFile(entry.path, removal.text, 'utf8');
        }
        catch (error) {
            return localFailure(operation, 'write_failed', `The annotations were cleared in memory but ${entry.path} could not be rewritten: ${error.message}`);
        }
        for (const line of removal.removed) {
            changes.push({ kind: 'network_comment', target: entry.path, action: 'removed', detail: line });
        }
    }
    const annotations = collected.filter((comment) => comment.dsh);
    const userLines = collected.filter((comment) => !comment.dsh);
    const removedTotal = filesChanged.reduce((total, entry) => total + entry.removed, 0);
    if (args.action === 'list') {
        const scope = wanted === undefined ? '' : ` on network ${wanted}`;
        const lines = [
            `Scanned ${scanned} block file(s), ${compileUnits} network(s)${scope}.`,
            `${annotations.length} "${'[dsh '}" annotation line(s), ${userLines.length} user comment line(s).`,
            withoutComment > 0 ? `${withoutComment} network(s) carry no Comment element at all.` : '',
        ].filter((line) => line.length > 0);
        for (const comment of annotations.slice(0, MAX_LISTED)) {
            lines.push(`  ${comment.file} · network ${comment.network} · ${comment.culture || 'no culture'}`);
            lines.push(`    ${comment.text.trim()}`);
        }
        if (annotations.length > MAX_LISTED)
            lines.push(`  … and ${annotations.length - MAX_LISTED} more annotation(s).`);
        if (annotations.length === 0) {
            lines.push('Nothing was annotated yet. Annotations are written by you, not by a tool: after changing a network, add a ' +
                '`[dsh YYYY-MM-DD HH:mm · why]` line to that network\'s Comment and import the block again.');
        }
        return {
            ok: true,
            operation,
            dryRun: true,
            summary: lines.join('\n'),
            data: {
                files: scanned,
                compileUnits,
                networksWithoutComment: withoutComment,
                annotations: annotations.length,
                userComments: userLines.length,
                items: annotations.slice(0, MAX_LISTED).map((comment) => ({
                    file: comment.file,
                    compileUnit: comment.compileUnit,
                    network: comment.network,
                    culture: comment.culture,
                    text: comment.text.trim(),
                })),
            },
            changes: [],
            diagnostics: [],
            error: null,
            durationMs: 0,
        };
    }
    const lines = [
        dryRun
            ? `Dry run: ${removedTotal} annotation line(s) in ${filesChanged.length} file(s) would be removed; nothing was written.`
            : `Removed ${removedTotal} annotation line(s) from ${filesChanged.length} file(s).`,
        `${kept} user comment line(s) kept — lines without the "${'[dsh '}" prefix are never touched.`,
        `Scanned ${scanned} block file(s), ${compileUnits} network(s).`,
    ];
    for (const entry of filesChanged.slice(0, MAX_LISTED)) {
        lines.push(`  ${entry.file}: ${entry.removed} line(s)`);
    }
    if (filesChanged.length === 0)
        lines.push('There was nothing to remove.');
    return {
        ok: true,
        operation,
        dryRun,
        summary: lines.join('\n'),
        data: {
            dryRun,
            files: scanned,
            compileUnits,
            annotationsRemoved: removedTotal,
            userCommentsKept: kept,
            fileChanges: filesChanged,
        },
        changes,
        diagnostics: [],
        error: null,
        durationMs: 0,
    };
}
// ------------------------------------------------- instruction knowledge tools
/** Turns a missing or corrupt shipped index into an actionable failure. */
function instructionDataFailure(operation, error) {
    const message = error instanceof InstructionDataError ? error.message : `The instruction data could not be read: ${error.message}`;
    return localFailure(operation, 'instruction_data_unavailable', message);
}
/** `instruction_search`: the instruction pane, without the manual text. */
function instructionSearchOutcome(args) {
    const operation = 'InstructionSearch';
    try {
        const corpus = loadCorpus();
        const hits = searchInstructions(corpus, {
            query: args.query,
            ...(args.language === undefined ? {} : { language: args.language }),
            ...(args.cpu === undefined ? {} : { cpu: args.cpu }),
            ...(args.limit === undefined ? {} : { limit: args.limit }),
        });
        if (hits.length === 0) {
            const filters = [
                args.language === undefined ? '' : `language ${args.language}`,
                args.cpu === undefined ? '' : `cpu ${args.cpu}`,
            ].filter((value) => value.length > 0);
            return {
                ok: true,
                operation,
                dryRun: true,
                summary: `No instruction matches "${args.query}"${filters.length === 0 ? '' : ` (${filters.join(', ')})`}. ` +
                    'Try the XML element name you would write (Eq, Move, S_Move), a shorter fragment, or drop the filters. ' +
                    'The help titles and the XML names differ: "CMP ==" is Eq, "NORM_X" is Normalize.',
                data: { query: args.query, hits: [] },
                changes: [],
                diagnostics: [],
                error: null,
                durationMs: 0,
            };
        }
        const lines = [`${hits.length} instruction(s) for "${args.query}":`];
        for (const hit of hits) {
            const xml = hit.xmlNames.length === 0 ? '' : `  XML: ${hit.xmlNames.join(' / ')}`;
            const retired = hit.legacy ? '  RETIRED — the help files this under a legacy section; prefer the live instruction' : '';
            lines.push(`  ${hit.name} — ${hit.summary}` + (xml.length > 0 ? xml : '') + `  [${hit.languages.join('/')} · ${hit.cpus.join(', ')} · ${hit.parameterCount} parameter(s)]` + retired);
        }
        lines.push('Open one with instruction_doc to get its parameter table and XML usage.');
        return {
            ok: true,
            operation,
            dryRun: true,
            summary: lines.join('\n'),
            data: { query: args.query, hits: hits },
            changes: [],
            diagnostics: [],
            error: null,
            durationMs: 0,
        };
    }
    catch (error) {
        return instructionDataFailure(operation, error);
    }
}
/** `instruction_doc`: one instruction's parameters plus our XML notes. */
function instructionDocOutcome(args) {
    const operation = 'InstructionDoc';
    try {
        const corpus = loadCorpus();
        const resolved = resolveTopic(corpus, args.name, args.language);
        if (resolved === null) {
            return localFailure(operation, 'instruction_not_found', `No instruction in the V17 index is called "${args.name}". instruction_search accepts an XML element ` +
                'name (Eq, Move, S_Move) as well as a help title (CMP ==, MOVE, S_MOVE); this name is neither, or the ' +
                'instruction is not part of the 12 shipped help packages.', { name: args.name });
        }
        const page = readPage(resolved.entry.id);
        const include = (args.include ?? ['parameters', 'example', 'enhance']).filter((value) => value === 'parameters' || value === 'example' || value === 'enhance');
        const rendered = renderDoc(corpus, resolved.entry, page, {
            include: include.length === 0 ? ['parameters', 'example', 'enhance'] : include,
            ...(args.max_chars === undefined ? {} : { maxChars: args.max_chars }),
        });
        const others = resolved.others.map((entry) => `${entry.name} [${entry.languages.join('/')} · ${entry.cpus.join(', ')}]`);
        const summary = rendered.text +
            (others.length === 0
                ? ''
                : `\n\nOther builds of the same title (pass language to switch): ${others.join('; ')}`);
        return {
            ok: true,
            operation,
            dryRun: true,
            summary,
            data: {
                id: resolved.entry.id,
                name: resolved.entry.name,
                languages: resolved.entry.languages,
                cpus: resolved.entry.cpus,
                // The pin count, not the row count: footnotes are dropped here as well
                // (see isFootnoteRow) so the number matches what the table shows.
                parameterCount: pinRows(page).length,
                truncated: rendered.truncated,
                hasEnhancement: rendered.hasEnhancement,
                verified: rendered.verified ?? null,
                otherBuilds: resolved.others.map((entry) => entry.id),
                pageFound: page !== null,
            },
            changes: [],
            diagnostics: [],
            error: null,
            durationMs: 0,
        };
    }
    catch (error) {
        return instructionDataFailure(operation, error);
    }
}
// ----------------------------------------------------------------- the tools
/** The canonical output envelope every tool declares. */
const OUTCOME_SCHEMA = {
    type: 'object',
    additionalProperties: false,
    description: 'Structured outcome of one TIA Portal V17 Openness operation.',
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
/**
 * Builds the controller-status outcome without ever touching TIA Portal.
 *
 * Shared by the `controller_status` tool and the `/tia-status` slash command:
 * the command plane must not start the controller just to ask about it, so this
 * is a pure read of the host row's snapshot. When the controller has never run,
 * the result says so instead of probing Openness.
 *
 * @param dependencies - the host row's controller seam.
 * @param includeControllerOutput - true to keep the captured stdout/stderr tails.
 * @returns the complete outcome, with every line already rendered into `summary`.
 */
export function controllerStatusOutcome(dependencies, includeControllerOutput) {
    const status = dependencies.status();
    const verboseStatus = { ...status };
    if (!includeControllerOutput) {
        delete verboseStatus['stderrTail'];
        delete verboseStatus['unexpectedOutput'];
    }
    const ready = record(status['ready']);
    const openness = ready === null ? null : record(ready['openness']);
    const userGroup = ready === null ? null : record(ready['opennessUserGroup']);
    const parts = [
        `Controller state: ${text(status['state']) ?? 'unknown'}`,
        `Executable: ${text(status['exePath']) ?? '?'} (exists: ${status['exeExists'] === true ? 'yes' : 'no'})`,
    ];
    if (status['pid'] !== null && status['pid'] !== undefined)
        parts.push(`Process id: ${text(status['pid'])}`);
    if (openness !== null) {
        parts.push(`Openness: ${openness['available'] === true ? 'available' : 'NOT AVAILABLE'} at ${text(openness['assemblyPath']) ?? '?'}` +
            (text(openness['fileVersion']) === undefined ? '' : ` (file version ${text(openness['fileVersion'])})`));
        const reason = text(openness['message']);
        if (reason !== undefined && openness['available'] !== true)
            parts.push(reason);
    }
    else {
        parts.push('The controller has not been started yet, so Openness has not been probed.');
    }
    if (userGroup !== null) {
        const member = userGroup['isMember'];
        parts.push(`"${text(userGroup['group']) ?? 'Siemens TIA Openness'}" membership: ${member === null || member === undefined ? 'unknown' : member === true ? 'yes' : 'NO'}`);
        const message = text(userGroup['message']);
        if (message !== undefined)
            parts.push(message);
    }
    parts.push(`Requests served: ${numberOf(status['requestsServed']) ?? 0}, restarts: ${numberOf(status['restarts']) ?? 0}, queued: ${numberOf(status['queueDepth']) ?? 0}`);
    const lastError = record(status['lastError']);
    if (lastError !== null)
        parts.push(`Last error: ${text(lastError['code']) ?? '?'} — ${text(lastError['message']) ?? '?'}`);
    return {
        ok: true,
        operation: 'ControllerStatus',
        dryRun: true,
        summary: parts.join('\n'),
        data: verboseStatus,
        changes: [],
        diagnostics: [],
        error: null,
        durationMs: 0,
    };
}
/**
 * Appended to every tool description of this plugin.
 *
 * The knowledge base ships as a bundled skill (`skills.ts`), and a skill is
 * only useful if the model connects it to the work at hand. The session catalog
 * already lists it, but the tool list is the one surface the model always reads
 * immediately before calling these tools, and the package's own
 * `AGENTS.md` never reaches an agent working in somebody else's project. Hence
 * one short pointer here rather than a paragraph in a file nobody loads.
 */
const KNOWLEDGE_HINT = 'Troubleshooting: load the bundled `tia-openness` skill (Openness symptom→reference index) instead of guessing.';
/**
 * Registers every tool of this plugin on `ctx.tools`. The framework owns the
 * registrations, so their disposers are not managed here.
 *
 * @returns the registered tool names, in registration order.
 */
export function registerTools(ctx, dependencies) {
    const { verbose } = dependencies;
    const registered = [];
    const register = (definition) => {
        ctx.tools.register({ ...definition, description: `${definition.description} ${KNOWLEDGE_HINT}` });
        registered.push(definition.name);
    };
    register(defineTool({
        name: 'open_project',
        description: 'Open a TIA Portal V17 project for the PLC block tools (export/import/compile). By default it starts or ' +
            'attaches to a VISIBLE TIA Portal an operator can watch — it prefers a visible instance that has no project ' +
            'open, and starts a new visible window when the running one already holds a different project — and keeps the ' +
            'project open until close_project is called. Pass with_window=false only for an unattended or batch run: it ' +
            'starts a headless instance nobody can interact with, and a visible request never attaches to a headless ' +
            'one. This is the first call of every workflow that touches a project. ' +
            'Writing: opening never modifies the project unless allow_upgrade is set, which rewrites an older project to ' +
            'V17; that is the explicit opt-in for the only write this tool can perform. dry_run validates the path and ' +
            'reports what would happen without opening anything. ' +
            'Fails with project_not_found, project_already_open (including when the attached window already owns a ' +
            'project — then close that project, or use adopt_open_project), project_open_failed, openness_unavailable or ' +
            'openness_load_failed.',
        parameters: {
            project_path: {
                type: 'string',
                required: true,
                description: 'Absolute path of the TIA Portal project file, for example C:\\Projects\\Line1\\Line1.ap17.',
            },
            with_window: {
                type: 'boolean',
                description: 'True (the default) to attach to a running visible TIA Portal or start a visible one; false starts a ' +
                    'headless instance that no operator can interact with — only for unattended or batch runs.',
            },
            allow_upgrade: {
                type: 'boolean',
                description: 'True to allow TIA Portal to upgrade and rewrite a project created by an older version. Off by default ' +
                    'because it modifies the project file irreversibly.',
            },
            dry_run: {
                type: 'boolean',
                description: 'True to validate the request and report what would happen without opening the project.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            // Sent explicitly rather than left to the controller: the visible window
            // must survive every layer between the tool and TIA Portal.
            const params = { project_path: args.project_path, with_window: args.with_window ?? true };
            if (args.allow_upgrade !== undefined)
                params['allow_upgrade'] = args.allow_upgrade;
            if (args.dry_run !== undefined)
                params['dry_run'] = args.dry_run;
            return asJsonOutcome(await runOperation(dependencies, 'OpenProject', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'export_blocks',
        description: 'Export PLC program objects of the open project to Simatic ML XML files, one file per object: program blocks ' +
            '(the default, including data blocks), PLC types (UDTs) and tag tables, selected with categories. The ' +
            'user-group folder layout is preserved, and each family gets its own folder below output_dir ' +
            '(blocks/ , types/ , tag_tables/), so the families never collide. ' +
            'Read-only for the project: it never modifies the project, only writes the files. ' +
            'Every written file is read back, parsed and compared with the expected block name, and a manifest with the ' +
            'SHA-256 of each file is written next to the exports so an import can be audited. ' +
            "Some blocks have no Simatic ML representation at all — TIA's own ProDiag blocks report the programming " +
            "language 'ProDiag_OB' as unsupported for import and export. Such blocks are reported per block in " +
            'data.failures and the remaining blocks are still exported; the call fails with export_failed only when ' +
            'nothing could be exported, or when a block named in block_names was refused. ' +
            'Requires an open project (open_project first). Fails with block_not_found (listing the available blocks), ' +
            'project_not_open, export_failed or verification_failed.',
        parameters: {
            output_dir: {
                type: 'string',
                required: true,
                description: 'Absolute directory the XML files are written to. It is created when missing.',
            },
            categories: {
                type: 'array',
                items: { type: 'string', enum: ['blocks', 'types', 'tag_tables'] },
                description: "Which object families to export: 'blocks' (default, includes data blocks), 'types' (PLC data types / " +
                    "UDTs) and 'tag_tables'. Blocks are written as <output_dir>/<user group path>/<name>.xml, types under " +
                    '<output_dir>/types/... and tag tables under <output_dir>/tag_tables/..., so the three families never collide.',
            },
            type_names: {
                type: 'array',
                items: { type: 'string' },
                description: "PLC type names to export when 'types' is selected. Omit to export every PLC type.",
            },
            tag_table_names: {
                type: 'array',
                items: { type: 'string' },
                description: "Tag table names to export when 'tag_tables' is selected. Omit to export every tag table.",
            },
            block_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Names of the blocks to export. Omit to export every block of the PLC. An unknown name fails the call ' +
                    'with block_not_found and lists what the project contains.',
            },
            device_name: { type: 'string', description: 'Device that owns the PLC software. Only needed when the project has several PLCs.' },
            software_name: { type: 'string', description: 'PLC software name. Only needed when one device holds several PLC software instances.' },
            recursive: { type: 'boolean', description: 'True (default) to include blocks in user groups.' },
            overwrite: { type: 'boolean', description: 'True to replace existing files; false (default) skips them and reports it.' },
            export_options: {
                type: 'string',
                enum: ['none', 'with_defaults', 'with_read_only'],
                description: "TIA's ExportOptions: 'with_defaults' (default) exports default values, 'with_read_only' adds read-only information.",
            },
            write_manifest: { type: 'boolean', description: 'True (default) to write _manifest.json with sizes and SHA-256 hashes.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                output_dir: args.output_dir,
                categories: args.categories ?? ['blocks'],
                recursive: args.recursive ?? true,
                overwrite: args.overwrite ?? false,
                export_options: args.export_options ?? 'with_defaults',
                write_manifest: args.write_manifest ?? true,
            };
            if (args.block_names !== undefined)
                params['block_names'] = args.block_names;
            if (args.type_names !== undefined)
                params['type_names'] = args.type_names;
            if (args.tag_table_names !== undefined)
                params['tag_table_names'] = args.tag_table_names;
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            return asJsonOutcome(await runOperation(dependencies, 'ExportBlocks', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'import_blocks',
        description: 'Import PLC blocks into the open project from Simatic ML XML files or from SCL/STL external sources. ' +
            'WRITES to the project, and therefore defaults to dry_run: the call validates every file, resolves the target ' +
            'block names, reports whether each one already exists, and lists conflicts — without changing anything. Pass ' +
            'dry_run=false to actually import. ' +
            "The object family of every Simatic ML file is detected from its XML element (SW.Blocks.* = program block, " +
            "SW.Types.* = PLC type, SW.Tags.PlcTagTable = tag table), so the three families can be imported in one call; " +
            "categories narrows that. The import runs inside one TIA Portal exclusive-access transaction. If any file fails, the transaction is " +
            'rolled back and the project is left unchanged. After the transaction commits, the plugin reads the block ' +
            'composition back from the project and reports a verification block; when an expected block is missing the ' +
            'operation fails with verification_failed even though the write happened. ' +
            "Use import_options 'override' to replace blocks that already exist (TIA refuses duplicates with 'none'). " +
            'The files may come from another project or another managed workspace — the controller only reads the paths. When ' +
            'borrowing across projects run `import_preflight` first (engineering-context): it reports language/culture mismatches, ' +
            'dependencies and name collisions before this transaction starts. **Library-managed blocks are refused by default**: ' +
            'a block/type that is an instance of a project-library type version cannot be overwritten by XML import without ' +
            'bypassing TIA\'s check-in/release workflow (the instance detaches and becomes inconsistent). Use the library-aware ' +
            'workflow, or set allow_library_managed_import=true only to override deliberately. TIA ASSIGNS BLOCK NUMBERS on import; a number used in ' +
            'the source project is not a conflict, and the file-name prefix is cosmetic — the NAME is the identity. ' +
            "TIA ASSIGNS BLOCK NUMBERS on import; a number used in " +
            'the source project is not a conflict, and the file-name prefix is cosmetic — the NAME is the identity. ' +
            'Before anything is sent to TIA the files are checked locally (precheck, on by default): decimal Int32 UIds, ' +
            'unique node ids per network, one wire per source end, resolvable references and legal template values. ' +
            'A report there fails the call with xml_precheck_failed and names file/network/UId, so a structural mistake ' +
            'costs no TIA transaction. ' +
            'Fails with invalid_params, invalid_file, xml_precheck_failed, block_not_found, import_failed, verification_failed, ' +
            'library_managed_block or project_not_open.',
        parameters: {
            import_paths: {
                type: 'array',
                required: true,
                items: { type: 'string' },
                description: 'Files or directories to import. Directories are scanned for *.xml, *.scl, *.stl, *.db, *.udt, *.txt and *.src.',
            },
            mode: {
                type: 'string',
                enum: ['auto', 'simatic_ml', 'external_source'],
                description: "'auto' (default) treats *.xml as Simatic ML and every other supported extension as an external source; the " +
                    'other two values force one interpretation.',
            },
            import_options: {
                type: 'string',
                enum: ['none', 'override'],
                description: "'none' (default) fails when a block already exists; 'override' replaces the existing block.",
            },
            sw_import_options: {
                type: 'array',
                items: { type: 'string', enum: ['ignore_structural_changes', 'ignore_missing_referenced_objects', 'ignore_unit_attributes'] },
                description: "TIA's SWImportOptions flags, applied together. Omit for strict importing.",
            },
            generate_option: {
                type: 'string',
                enum: ['none', 'keep_on_error'],
                description: "For external sources: 'none' (default) stops at the first error, 'keep_on_error' generates the blocks that compile.",
            },
            target_group: {
                type: 'string',
                description: "User-group path to import into, for example '999_Kautex' or 'A/B'. This matters: import evaluates block " +
                    'name and number collisions across the whole PLC, so a block that lives in a user group has to be imported ' +
                    'back into that same group — ImportOptions.Override alone cannot overwrite it from the root group ' +
                    '("An object with this name or this number already exists"). Omit it to import into the root block group, ' +
                    'or, for a directory input, to mirror the directory layout.',
            },
            create_group: {
                type: 'boolean',
                description: 'True to create a missing target group instead of failing with group_not_found. Defaults to false.',
            },
            mirror_groups: {
                type: 'boolean',
                description: 'True (default) to derive each file\'s target group from its subdirectory when a directory is imported, ' +
                    'which restores the layout an export wrote. A group that does not exist falls back to the root group with a warning.',
            },
            device_name: { type: 'string', description: 'Device that owns the PLC software. Only needed when the project has several PLCs.' },
            software_name: { type: 'string', description: 'PLC software name. Only needed when one device holds several PLC software instances.' },
            recursive: { type: 'boolean', description: 'True (default) to scan directories recursively.' },
            verify: { type: 'boolean', description: 'True (default) to read the block composition back after committing.' },
            keep_source: { type: 'boolean', description: 'True to keep an imported external source in the project (TIA keeps it by default); false (default) deletes it after generating the blocks.' },
            allow_library_managed_import: {
                type: 'boolean',
                description: 'False (default): refuse to import over a block/type that is an instance of a project-library type version. ' +
                    'Direct XML import bypasses TIA\'s check-in/release workflow, detaches the instance and leaves it inconsistent; ' +
                    'use the library-aware workflow instead. Set true only to override deliberately.',
            },
            reference: {
                type: 'string',
                description: 'Optional provenance label, one line, e.g. "SWT2@4af0a95" when the files came from another workspace. It is echoed in the ' +
                    'result and put into the controller payload as data.reference; pass the same value to project_commit(reference=...) so the ' +
                    'origin is recorded in history.',
            },
            dry_run: { type: 'boolean', description: 'Defaults to true: validate and report only. Set false to write to the project.' },
            precheck: {
                type: 'boolean',
                description: 'True (default) to check the Simatic ML files locally before the controller touches TIA Portal: UIds must be ' +
                    'decimal Int32 and unique per network, a node may be the source of only one wire, references must resolve, ' +
                    'and template values must use their legal form. A report fails the call with xml_precheck_failed without ' +
                    'opening a transaction. Set false only when the report is believed wrong. External SCL/STL sources are not checked.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                import_paths: args.import_paths,
                mode: args.mode ?? 'auto',
                import_options: args.import_options ?? 'none',
                generate_option: args.generate_option ?? 'none',
                create_group: args.create_group ?? false,
                mirror_groups: args.mirror_groups ?? true,
                recursive: args.recursive ?? true,
                verify: args.verify ?? true,
                keep_source: args.keep_source ?? false,
                allow_library_managed_import: args.allow_library_managed_import ?? false,
                dry_run: args.dry_run ?? true,
            };
            if (args.target_group !== undefined)
                params['target_group'] = args.target_group;
            if (args.sw_import_options !== undefined)
                params['sw_import_options'] = args.sw_import_options;
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            // Structural check first: a FlgNet mistake is cheap to find here and costs a
            // full TIA transaction (and a rollback) if it reaches the controller.
            const mode = args.mode ?? 'auto';
            let precheck = null;
            if ((args.precheck ?? true) && mode !== 'external_source') {
                precheck = await precheckSimaticMl(args.import_paths, args.recursive ?? true);
                if (precheck.problems.length > 0)
                    return asJsonOutcome(precheckFailure(precheck.files, precheck));
            }
            const outcome = await runOperation(dependencies, 'ImportBlocks', params, exec.signal);
            const reference = typeof args.reference === 'string' ? args.reference.trim() : '';
            const extra = {};
            if (precheck !== null && precheck.files > 0) {
                extra['xmlPrecheck'] = {
                    files: precheck.files,
                    networks: precheck.networks,
                    nodeIds: precheck.nodeIds,
                    problems: 0,
                };
            }
            if (reference.length > 0)
                extra['reference'] = reference;
            if (Object.keys(extra).length === 0)
                return asJsonOutcome(outcome);
            // `reference` is deliberately not sent to the controller: it is provenance
            // for the caller and its commit message, not an import parameter.
            return asJsonOutcome({
                ...outcome,
                summary: reference.length > 0 ? `${outcome.summary} (reference: ${reference})` : outcome.summary,
                data: { ...(outcome.data ?? {}), ...extra },
            });
        },
    }));
    register(defineTool({
        name: 'compile_plc',
        description: 'Compile the PLC software of the open project and report the compiler result (state, error count, warning ' +
            'count and the individual messages). Use it to verify that imported blocks really are consistent. ' +
            'Compiling changes the project compile state. ' +
            'Compile errors are reported as data (state "Error", errorCount > 0) and are not an error of this tool. ' +
            'Fails with project_not_open, plc_software_not_found, plc_software_ambiguous, compile_provider_unavailable ' +
            'or compile_failed.',
        parameters: {
            device_name: { type: 'string', description: 'Device that owns the PLC software. Only needed when the project has several PLCs.' },
            software_name: { type: 'string', description: 'PLC software name. Only needed when one device holds several PLC software instances.' },
            max_messages: { type: 'integer', description: 'Maximum number of compiler messages to return (default 200).' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {};
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            if (args.max_messages !== undefined)
                params['max_messages'] = args.max_messages;
            return asJsonOutcome(await runOperation(dependencies, 'CompilePlc', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'close_project',
        description: 'Close the TIA Portal project held by the controller and optionally save it first or shut the TIA Portal ' +
            'instance down. Defaults to dry_run because saving or closing a TIA Portal instance is a write to the session; ' +
            'pass dry_run=false to do it. Closing without saving discards unsaved changes, so call compile_plc and inspect ' +
            'its result before closing when you imported blocks. ' +
            'Fails with project_not_open or project_close_failed.',
        parameters: {
            save: { type: 'boolean', description: 'True to save the project before closing it. Defaults to false, which discards unsaved changes.' },
            close_portal: { type: 'boolean', description: 'True to shut down the TIA Portal instance the controller started. Defaults to false.' },
            dry_run: { type: 'boolean', description: 'Defaults to true: report what would happen. Set false to close the project.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                save: args.save ?? false,
                close_portal: args.close_portal ?? false,
                dry_run: args.dry_run ?? true,
            };
            return asJsonOutcome(await runOperation(dependencies, 'CloseProject', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'create_project',
        description: 'Create a new TIA Portal V17 project: make the project folder and .ap17 file below project_dir and open it ' +
            'in the TIA Portal instance the controller holds, so the other project tools can work on it immediately. ' +
            'author and comment are the optional creation parameters, and with_window defaults to true: the project is ' +
            'created in a visible TIA Portal an operator can watch. Pass with_window=false only for an unattended or ' +
            'batch run. Maps to the ' +
            'CreateProject operation. Fails with project_already_open, project_create_failed or invalid_params.',
        parameters: {
            project_dir: {
                type: 'string',
                required: true,
                description: 'Absolute directory the new project folder is created in, for example C:\\Projects\\Line1.',
            },
            project_name: {
                type: 'string',
                required: true,
                description: 'Name of the new project. It is also the name of the project folder created below project_dir.',
            },
            author: { type: 'string', description: 'Optional author stored in the new project.' },
            comment: { type: 'string', description: 'Optional project comment stored in the new project.' },
            with_window: {
                type: 'boolean',
                description: 'True (the default) creates the project in a visible TIA Portal instance; false uses a headless instance, for an unattended run.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                project_dir: args.project_dir,
                project_name: args.project_name,
                with_window: args.with_window ?? true,
            };
            if (args.author !== undefined)
                params['author'] = args.author;
            if (args.comment !== undefined)
                params['comment'] = args.comment;
            return asJsonOutcome(await runOperation(dependencies, 'CreateProject', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'save_project',
        description: 'Save the open TIA Portal project, optionally as a copy: save_as_dir saves the project into a different ' +
            'location. WRITES the project file. Two things about save_as_dir matter: ' +
            '(1) TIA moves the persistence location of the currently open project there, exactly like the UI\'s ' +
            '"Save as" — the original folder keeps its files but stops being the project the controller holds, so later ' +
            'saves and close_project(save=true) write to the new location. (2) SaveAs takes only a target directory: ' +
            'Openness cannot rename a project (Project.Name is read-only and there is no SaveAs(folder, newName) ' +
            'overload), so TIA decides the folder/file layout below that directory and the project name stays as it is. ' +
            'The result therefore reports requestedSaveAsDir, the path TIA actually produced (savedAs / projectPath) and ' +
            'locationChanged — read them instead of assuming the given directory is where the .ap17 lands. The result ' +
            'also reports isModifiedBeforeSave and isModified, which is how you confirm that changes really reached disk ' +
            'before closing. Maps to the SaveProject operation. Fails with project_not_open or project_save_failed.',
        parameters: {
            save_as_dir: {
                type: 'string',
                description: 'Absolute target directory for "save as". Omit to save the project in place. TIA places the project ' +
                    'folder below it and keeps the project name, so the resulting .ap17 path is reported back rather than ' +
                    'assumed.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {};
            if (args.save_as_dir !== undefined)
                params['save_as_dir'] = args.save_as_dir;
            return asJsonOutcome(await runOperation(dependencies, 'SaveProject', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'archive_project',
        description: 'Archive the open project into a .zap17 archive, or retrieve an archive into a new project. action=archive ' +
            '(the default) writes target_dir/target_name using mode none, compressed (the default), ' +
            'discard_restorable_data or discard_restorable_data_and_compressed. action=retrieve reads archive_path into ' +
            'target_dir, optionally upgrading the project (upgrade) and opening it in a visible TIA Portal instance ' +
            '(with_window, the default; false keeps it headless for an unattended run) with project_open_mode primary ' +
            'or secondary. Archiving writes the archive file; ' +
            'retrieving opens a project. Maps to the ArchiveProject operation. Fails with project_not_open, project_not_saved ' +
            '(unsaved changes), archive_failed, project_already_open, archive_not_found or retrieve_failed.',
        parameters: {
            action: {
                type: 'string',
                enum: ['archive', 'retrieve'],
                description: "'archive' (the default) writes an archive of the open project; 'retrieve' creates a project from an archive.",
            },
            target_dir: {
                type: 'string',
                required: true,
                description: 'For archive: directory the archive is written to. For retrieve: directory the retrieved project folder is created in.',
            },
            target_name: { type: 'string', description: 'File name of the archive to write. Required for action archive.' },
            mode: {
                type: 'string',
                enum: ['none', 'compressed', 'discard_restorable_data', 'discard_restorable_data_and_compressed'],
                description: "Archive mode, default 'compressed'. 'discard_restorable_data' variants shrink the archive but drop restorable data.",
            },
            archive_path: { type: 'string', description: 'Absolute path of the .zap17 archive to retrieve. Required for action retrieve.' },
            upgrade: { type: 'boolean', description: 'Retrieve only: true upgrades the retrieved project to V17. Defaults to false.' },
            project_open_mode: {
                type: 'string',
                enum: ['primary', 'secondary'],
                description: "Retrieve only: open the retrieved project as 'primary' (the default) or 'secondary'.",
            },
            with_window: {
                type: 'boolean',
                description: 'Retrieve only: true (the default) opens the retrieved project in a visible TIA Portal instance; false keeps it headless.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const action = args.action ?? 'archive';
            const params = { action };
            if (args.target_dir !== undefined)
                params['target_dir'] = args.target_dir;
            if (action === 'archive') {
                if (args.target_name !== undefined)
                    params['target_name'] = args.target_name;
                params['mode'] = args.mode ?? 'compressed';
            }
            else {
                if (args.archive_path !== undefined)
                    params['archive_path'] = args.archive_path;
                params['upgrade'] = args.upgrade ?? false;
                params['project_open_mode'] = args.project_open_mode ?? 'primary';
                params['with_window'] = args.with_window ?? true;
            }
            return asJsonOutcome(await runOperation(dependencies, 'ArchiveProject', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'project_info',
        description: 'Read the metadata of the open project: attributes, comment, languages, history, installed products, ' +
            'device list, PLC software composition and TIA Portal settings, selected with sections (default: ' +
            'attributes, comment, languages, products, software). Read-only — it never modifies the project and has no ' +
            'dry_run. history_limit caps the history entries (default 50) and max_objects caps the device and software ' +
            'listings (default 200); include_attribute_infos adds the attribute name/accessMode pairs. Maps to the ' +
            'ProjectInfo operation. Fails with project_not_open.',
        parameters: {
            sections: {
                type: 'array',
                items: {
                    type: 'string',
                    enum: ['attributes', 'comment', 'languages', 'history', 'products', 'devices', 'software', 'settings'],
                },
                description: "Which sections to return. Defaults to ['attributes', 'comment', 'languages', 'products', 'software']; add 'history', 'devices' or 'settings' when needed.",
            },
            history_limit: { type: 'integer', description: 'Maximum number of project history entries to return (default 50).' },
            max_objects: { type: 'integer', description: 'Maximum number of devices and software items to list (default 200).' },
            include_attribute_infos: {
                type: 'boolean',
                description: 'True to add the attribute name/accessMode pairs of the project and of every device (default false).',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                sections: args.sections ?? ['attributes', 'comment', 'languages', 'products', 'software'],
                history_limit: args.history_limit ?? 50,
                max_objects: args.max_objects ?? 200,
                include_attribute_infos: args.include_attribute_infos ?? false,
            };
            return asJsonOutcome(await runOperation(dependencies, 'ProjectInfo', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'project_languages',
        description: 'List or change the languages of the open project. action=list (the default) reports the supported ' +
            'language catalog plus the active, editing and reference language; action=set adds or removes ' +
            'active_languages (active_mode add, the default, or remove) and sets editing_language and/or ' +
            'reference_language. Only action=set writes to the project. Maps to the ProjectLanguages operation. Fails with project_not_open, ' +
            'language_not_found (details.available lists the supported cultures) or invalid_params.',
        parameters: {
            action: {
                type: 'string',
                enum: ['list', 'set'],
                description: "'list' (the default) reports the languages; 'set' changes them.",
            },
            active_languages: {
                type: 'array',
                items: { type: 'string' },
                description: "Culture names to add to or remove from the active languages in action=set, for example 'de-DE'.",
            },
            active_mode: {
                type: 'string',
                enum: ['add', 'remove'],
                description: "How active_languages is applied in action=set: 'add' (the default) or 'remove'.",
            },
            editing_language: { type: 'string', description: "Culture name to set as the project's editing language in action=set." },
            reference_language: { type: 'string', description: "Culture name to set as the project's reference language in action=set." },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                action: args.action ?? 'list',
                active_mode: args.active_mode ?? 'add',
            };
            if (args.active_languages !== undefined)
                params['active_languages'] = args.active_languages;
            if (args.editing_language !== undefined)
                params['editing_language'] = args.editing_language;
            if (args.reference_language !== undefined)
                params['reference_language'] = args.reference_language;
            return asJsonOutcome(await runOperation(dependencies, 'ProjectLanguages', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'project_texts',
        description: 'Export the project texts of the open project into an XLSX file, or import them back from one. ' +
            'action=export needs source_language and target_language and writes file; it writes only that file, not the ' +
            'project. action=import reads file into the project and is NOT wrapped in a transaction (the Openness manual ' +
            'forbids ProjectText import inside one), so it cannot be rolled back; update_source_language=true also updates the source language column, and the ' +
            'result reports the import state (Info, Warning or Error) and the result path. Maps to the ProjectTexts ' +
            'operation. Fails with project_not_open, project_text_export_failed, project_text_import_failed or ' +
            'invalid_params.',
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: ['export', 'import'],
                description: "'export' writes the project texts to file; 'import' reads them back from file.",
            },
            file: { type: 'string', required: true, description: 'Absolute path of the XLSX file to write (export) or to read (import).' },
            source_language: { type: 'string', description: "Culture name of the source language column. Required for action=export, for example 'en-US'." },
            target_language: { type: 'string', description: "Culture name of the target language column. Required for action=export, for example 'de-DE'." },
            update_source_language: {
                type: 'boolean',
                description: 'Import only: true also updates the source language column from the file. Defaults to false.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const action = args.action;
            const params = {
                action,
                file: args.file,
            };
            if (args.source_language !== undefined)
                params['source_language'] = args.source_language;
            if (args.target_language !== undefined)
                params['target_language'] = args.target_language;
            if (action === 'import')
                params['update_source_language'] = args.update_source_language ?? false;
            return asJsonOutcome(await runOperation(dependencies, 'ProjectTexts', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'update_project',
        description: "Change project-level settings of the open project: simulation_during_block_compilation and, per " +
            'language, the project comment (comment_language plus comment_text). WRITES to the project; the result reports the before and after value of every item and whether it changed. At ' +
            'least one writable item is required. Maps to the UpdateProject operation. Fails with project_not_open, ' +
            'project_update_failed, language_not_found or invalid_params.',
        parameters: {
            simulation_during_block_compilation: {
                type: 'boolean',
                description: 'New value for the "simulation during block compilation" project setting.',
            },
            comment_language: { type: 'string', description: "Culture name of the project comment to change, for example 'en-US'." },
            comment_text: { type: 'string', description: 'New project comment text for comment_language.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {};
            if (args.simulation_during_block_compilation !== undefined) {
                params['simulation_during_block_compilation'] = args.simulation_during_block_compilation;
            }
            if (args.comment_language !== undefined)
                params['comment_language'] = args.comment_language;
            if (args.comment_text !== undefined)
                params['comment_text'] = args.comment_text;
            return asJsonOutcome(await runOperation(dependencies, 'UpdateProject', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'portal_settings',
        description: 'Read or change TIA Portal settings, which live outside the project. action=list (the default) reports ' +
            'every setting folder and its settings with valueType, value and writeable; action=set changes the single ' +
            'setting named by setting in folder (default General) to value, which the controller converts according to ' +
            'value_type (auto, string, boolean, integer or culture). Only action=set writes; with_window defaults to true ' +
            'and uses a visible TIA Portal instance, which some settings require. Maps to the ' +
            'PortalSettings operation. Fails with setting_not_found (details.availableFolders / ' +
            'details.availableSettings), setting_change_failed or invalid_params.',
        parameters: {
            action: {
                type: 'string',
                enum: ['list', 'set'],
                description: "'list' (the default) reports the settings; 'set' changes one of them.",
            },
            folder: { type: 'string', description: "Setting folder to read or write. Defaults to 'General'." },
            setting: { type: 'string', description: 'Name of the setting to change. Required for action=set.' },
            value: {
                type: 'json',
                description: 'New value for action=set. It may be a string, number or boolean: the controller converts it according to value_type, ' +
                    'which is why it is not declared as one JSON type here.',
            },
            value_type: {
                type: 'string',
                enum: ['auto', 'string', 'boolean', 'integer', 'culture'],
                description: "How value is converted: 'auto' (the default) lets the controller pick the setting's own type.",
            },
            with_window: {
                type: 'boolean',
                description: 'True (the default) to use a visible TIA Portal instance; false uses the headless one, for an unattended run. Some settings only exist with a window.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                action: args.action ?? 'list',
                folder: args.folder ?? 'General',
                value_type: args.value_type ?? 'auto',
                with_window: args.with_window ?? true,
            };
            if (args.setting !== undefined)
                params['setting'] = args.setting;
            if (args.value !== undefined)
                params['value'] = args.value;
            return asJsonOutcome(await runOperation(dependencies, 'PortalSettings', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'list_plc_objects',
        description: 'List the objects of one PLC software of the open project: program blocks, PLC types (UDTs), tag tables, ' +
            'external sources, watch tables, force tables and software units, selected with categories (default: ' +
            'blocks, types, tag_tables). Read-only — it never modifies the project and has no dry_run. recursive ' +
            'defaults to true, name_filter is a case-insensitive substring match on the names, block_names/type_names/' +
            'tag_table_names select exact names instead (a name that matches nothing is reported under data.missing ' +
            'rather than failing), include_tags and include_constants extend the tag tables, include_attributes and ' +
            'include_fingerprints add the attribute and fingerprint lists, and max_items caps the listing (default ' +
            '200, reported through truncated). This is the only way to read block/UDT fingerprints offline: ' +
            'include_fingerprints returns the per-object FingerprintProvider list (id = Code / Interface / Properties / ' +
            'Comments / LibraryType / Texts / … , value = the opaque string to compare), which is what detects changes ' +
            'between two versions of a project. Maps to the ListPlcObjects operation. Fails with project_not_open, ' +
            'plc_software_not_found or plc_software_ambiguous.',
        parameters: {
            categories: {
                type: 'array',
                items: {
                    type: 'string',
                    enum: ['blocks', 'types', 'tag_tables', 'external_sources', 'watch_tables', 'force_tables', 'units'],
                },
                description: "Object families to list. Omit it to get ['blocks', 'types', 'tag_tables'], or — when block_names/type_names/tag_table_names are given — only the families those names select. Add 'external_sources', 'watch_tables', 'force_tables' or 'units' explicitly when needed.",
            },
            device_name: { type: 'string', description: 'Device that owns the PLC software. Only needed when the project has several PLCs.' },
            software_name: { type: 'string', description: 'PLC software name. Only needed when one device holds several PLC software instances.' },
            recursive: { type: 'boolean', description: 'True (the default) to include objects in user groups.' },
            name_filter: { type: 'string', description: 'Case-insensitive substring that an object name must contain to be listed. Ignored for a family for which exact names were given.' },
            block_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Exact block names to list (searched across all user groups). A name that matches nothing appears under data.missing.blocks.',
            },
            type_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Exact PLC type (UDT) names to list. A name that matches nothing appears under data.missing.types.',
            },
            tag_table_names: {
                type: 'array',
                items: { type: 'string' },
                description: 'Exact tag table names to list. A name that matches nothing appears under data.missing.tagTables.',
            },
            include_tags: { type: 'boolean', description: 'True to list the tags of every listed tag table (default false).' },
            include_constants: { type: 'boolean', description: 'True to list the user and system constants of every listed tag table (default false).' },
            include_attributes: { type: 'boolean', description: 'True to add the attribute name/accessMode/value list of every listed object (default false).' },
            include_fingerprints: {
                type: 'boolean',
                description: 'True to add the fingerprint id/value list of every listed block and PLC type (default false). Tag tables have no fingerprints. A block that is not consistent reports an entry with an error instead of failing the call.',
            },
            max_items: { type: 'integer', description: 'Maximum number of objects to return per family (default 200). Truncation is reported as data.truncated.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                recursive: args.recursive ?? true,
                include_tags: args.include_tags ?? false,
                include_constants: args.include_constants ?? false,
                include_attributes: args.include_attributes ?? false,
                include_fingerprints: args.include_fingerprints ?? false,
                max_items: args.max_items ?? 200,
            };
            // categories is deliberately left out when the caller did not name any:
            // the controller then lists exactly the families that block_names /
            // type_names / tag_table_names selected (and all three when nothing was
            // selected at all). Sending a default here would defeat that.
            if (args.categories !== undefined)
                params['categories'] = args.categories;
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            if (args.name_filter !== undefined)
                params['name_filter'] = args.name_filter;
            if (args.block_names !== undefined)
                params['block_names'] = args.block_names;
            if (args.type_names !== undefined)
                params['type_names'] = args.type_names;
            if (args.tag_table_names !== undefined)
                params['tag_table_names'] = args.tag_table_names;
            return asJsonOutcome(await runOperation(dependencies, 'ListPlcObjects', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'create_plc_objects',
        description: 'Create one object in the PLC software of the open project. kind selects a block group, type group, tag ' +
            'table group, tag table, watch table, software unit or instance DB; name is required for everything except ' +
            'the three group kinds, where group_path is the path of the group to create instead. For the other kinds ' +
            'group_path is the parent group, and create_parents=true creates the missing groups on the way. An ' +
            'instance_db also needs instance_of (the function block it instantiates) and takes auto_number and number ' +
            'for its DB number. WRITES to the project. Maps to the CreatePlcObjects ' +
            'operation. Fails with invalid_params, group_not_found, group_create_failed, object_already_exists, ' +
            'object_create_failed or unit_provider_unavailable.',
        parameters: {
            kind: {
                type: 'string',
                required: true,
                enum: ['block_group', 'type_group', 'tag_table_group', 'tag_table', 'watch_table', 'unit', 'instance_db'],
                description: 'Kind of object to create. The three *_group kinds create a group, the others create an object inside a group.',
            },
            name: {
                type: 'string',
                description: 'Name of the object to create. Required for every kind except block_group, type_group and tag_table_group.',
            },
            group_path: {
                type: 'string',
                description: 'For the *_group kinds: path of the group to create. For the other kinds: parent group the object is created in.',
            },
            create_parents: {
                type: 'boolean',
                description: 'True to create the missing groups of group_path instead of failing with group_not_found. Defaults to false.',
            },
            instance_of: { type: 'string', description: 'Name of the function block the new instance DB instantiates. Required for kind instance_db.' },
            auto_number: { type: 'boolean', description: 'instance_db only: true (the default) lets TIA assign the DB number, so number is ignored.' },
            number: { type: 'integer', description: 'instance_db only: DB number to use when auto_number is false. Defaults to 0.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const kind = args.kind;
            const params = {
                kind,
                create_parents: args.create_parents ?? false,
            };
            if (args.name !== undefined)
                params['name'] = args.name;
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            if (args.instance_of !== undefined)
                params['instance_of'] = args.instance_of;
            if (kind === 'instance_db') {
                params['auto_number'] = args.auto_number ?? true;
                params['number'] = args.number ?? 0;
            }
            return asJsonOutcome(await runOperation(dependencies, 'CreatePlcObjects', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'delete_plc_objects',
        description: 'Delete PLC objects of the open project: program blocks, PLC types, tag tables, watch tables and software ' +
            'units by name, whole groups through block_group_paths, type_group_paths and tag_table_group_paths, and ' +
            'individual tags or constants inside the table named by tag_table (otherwise give them as Table.Name). ' +
            'group_path is the parent group the names are looked up in. WRITES to the project, so dry_run defaults to ' +
            'true; the dry run reports every planned object with whether it exists. strict_missing (the default) fails ' +
            'when a name does not exist; false skips it. Maps to the DeletePlcObjects operation. Fails with ' +
            'object_not_found (details.missing / details.available), delete_failed, group_not_empty or ' +
            'project_not_open.',
        parameters: {
            block_names: { type: 'array', items: { type: 'string' }, description: 'Names of the program blocks to delete.' },
            type_names: { type: 'array', items: { type: 'string' }, description: 'Names of the PLC types (UDTs) to delete.' },
            tag_table_names: { type: 'array', items: { type: 'string' }, description: 'Names of the tag tables to delete.' },
            watch_table_names: { type: 'array', items: { type: 'string' }, description: 'Names of the watch tables to delete.' },
            unit_names: { type: 'array', items: { type: 'string' }, description: 'Names of the software units to delete.' },
            block_group_paths: { type: 'array', items: { type: 'string' }, description: 'Paths of the block groups to delete, for example A/B.' },
            type_group_paths: { type: 'array', items: { type: 'string' }, description: 'Paths of the PLC type groups to delete.' },
            tag_table_group_paths: { type: 'array', items: { type: 'string' }, description: 'Paths of the tag table groups to delete.' },
            group_path: { type: 'string', description: 'Parent group the *_names and *_group_paths are resolved in.' },
            tag_table: { type: 'string', description: 'Tag table that tag_names and constant_names belong to. Omit to give them as Table.Name.' },
            tag_names: { type: 'array', items: { type: 'string' }, description: 'Names of the tags to delete, either inside tag_table or as Table.Name.' },
            constant_names: { type: 'array', items: { type: 'string' }, description: 'Names of the user constants to delete, either inside tag_table or as Table.Name.' },
            strict_missing: {
                type: 'boolean',
                description: 'True (the default) fails with object_not_found when one of the names does not exist; false reports it in data.missing and deletes the rest.',
            },
            dry_run: {
                type: 'boolean',
                description: 'Defaults to true because this tool deletes from the project. Set false to delete.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                strict_missing: args.strict_missing ?? true,
                dry_run: args.dry_run ?? true,
            };
            if (args.block_names !== undefined)
                params['block_names'] = args.block_names;
            if (args.type_names !== undefined)
                params['type_names'] = args.type_names;
            if (args.tag_table_names !== undefined)
                params['tag_table_names'] = args.tag_table_names;
            if (args.watch_table_names !== undefined)
                params['watch_table_names'] = args.watch_table_names;
            if (args.unit_names !== undefined)
                params['unit_names'] = args.unit_names;
            if (args.block_group_paths !== undefined)
                params['block_group_paths'] = args.block_group_paths;
            if (args.type_group_paths !== undefined)
                params['type_group_paths'] = args.type_group_paths;
            if (args.tag_table_group_paths !== undefined)
                params['tag_table_group_paths'] = args.tag_table_group_paths;
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            if (args.tag_table !== undefined)
                params['tag_table'] = args.tag_table;
            if (args.tag_names !== undefined)
                params['tag_names'] = args.tag_names;
            if (args.constant_names !== undefined)
                params['constant_names'] = args.constant_names;
            return asJsonOutcome(await runOperation(dependencies, 'DeletePlcObjects', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'write_tags',
        description: 'Create, update or delete tags and user constants of one tag table in the open project. Every entry of ' +
            'tags carries name plus the optional data_type, logical_address, comment and ' +
            'external_accessible/external_visible/external_writable flags; entries of constants carry name plus ' +
            'data_type, value and comment. In both lists create and update decide whether a missing object is created ' +
            'or an existing one is updated, and delete_tags/delete_constants remove names. WRITES to the project, so ' +
            'dry_run defaults to true; the result reports the action (created, updated, unchanged, skipped or ' +
            'deleted) and the before/after value of every changed attribute. Maps to the WriteTags operation. Fails ' +
            'with tag_table_not_found, tag_not_found, tag_create_failed, tag_update_failed, constant_create_failed, ' +
            'constant_update_failed or invalid_params.',
        parameters: {
            tag_table: { type: 'string', required: true, description: 'Name of the tag table to write to.' },
            group_path: { type: 'string', description: 'Group path of the tag table when it does not live in the root group.' },
            tags: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        name: { type: 'string', required: true, description: 'Tag name.' },
                        data_type: { type: 'string', description: "Data type of the tag, for example 'Bool' or 'Int'." },
                        logical_address: { type: 'string', description: "Logical address of the tag, for example '%I0.0'." },
                        comment: { type: 'string', description: 'Comment of the tag.' },
                        external_accessible: { type: 'boolean', description: 'External accessibility flag of the tag.' },
                        external_visible: { type: 'boolean', description: 'External visibility flag of the tag.' },
                        external_writable: { type: 'boolean', description: 'External writability flag of the tag.' },
                        create: { type: 'boolean', description: 'True to create the tag when it does not exist; false to skip it.' },
                        update: { type: 'boolean', description: 'True to update an existing tag; false to leave it unchanged.' },
                    },
                },
                description: 'Tags to create or update. Each entry needs name; the other fields are only written when given.',
            },
            constants: {
                type: 'array',
                items: {
                    type: 'object',
                    additionalProperties: false,
                    properties: {
                        name: { type: 'string', required: true, description: 'Constant name.' },
                        data_type: { type: 'string', description: "Data type of the constant, for example 'Int'." },
                        value: { type: 'json', description: 'Value of the constant: a string, number or boolean, converted to the data type.' },
                        comment: { type: 'string', description: 'Comment of the constant.' },
                        create: { type: 'boolean', description: 'True to create the constant when it does not exist; false to skip it.' },
                        update: { type: 'boolean', description: 'True to update an existing constant; false to leave it unchanged.' },
                    },
                },
                description: 'User constants to create or update. Each entry needs name; the other fields are only written when given.',
            },
            delete_tags: { type: 'array', items: { type: 'string' }, description: 'Names of the tags to delete from the tag table.' },
            delete_constants: { type: 'array', items: { type: 'string' }, description: 'Names of the user constants to delete from the tag table.' },
            dry_run: {
                type: 'boolean',
                description: 'Defaults to true because this tool writes to the project. Set false to write the tags and constants.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                tag_table: args.tag_table,
                dry_run: args.dry_run ?? true,
            };
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            if (args.tags !== undefined)
                params['tags'] = args.tags;
            if (args.constants !== undefined)
                params['constants'] = args.constants;
            if (args.delete_tags !== undefined)
                params['delete_tags'] = args.delete_tags;
            if (args.delete_constants !== undefined)
                params['delete_constants'] = args.delete_constants;
            return asJsonOutcome(await runOperation(dependencies, 'WriteTags', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'set_block_attributes',
        description: 'Write Openness attributes of existing blocks (target block, the default) or PLC types (target type) in ' +
            'the open project: names lists the objects, attributes maps an attribute name to its new value, and ' +
            'value_types optionally maps an attribute name to auto, string, boolean or integer for the conversion. ' +
            'group_path restricts the lookup to one group; omit it to search recursively. WRITES to the project, so ' +
            'dry_run defaults to true and the result reports every before/after pair. Maps to the SetBlockAttributes ' +
            'operation. Fails with block_not_found, type_not_found, attribute_not_writeable, attribute_write_failed ' +
            'or invalid_params.',
        parameters: {
            target: {
                type: 'string',
                enum: ['block', 'type'],
                description: "Object family names refers to: 'block' (the default) or 'type' (PLC types / UDTs).",
            },
            names: { type: 'array', required: true, items: { type: 'string' }, description: 'Names of the blocks or PLC types to change.' },
            group_path: { type: 'string', description: 'Group path the names are looked up in. Omit to search recursively.' },
            attributes: {
                type: 'object',
                required: true,
                additionalProperties: true,
                description: 'Attribute name to new value. Every value is passed through as given, converted according to value_types.',
            },
            value_types: {
                type: 'object',
                additionalProperties: true,
                description: "Optional attribute name to conversion ('auto', 'string', 'boolean' or 'integer'). Attributes without an entry use 'auto'.",
            },
            dry_run: {
                type: 'boolean',
                description: 'Defaults to true because this tool writes to the project. Set false to apply the attributes.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                target: args.target ?? 'block',
                names: args.names,
                attributes: args.attributes,
                dry_run: args.dry_run ?? true,
            };
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            if (args.value_types !== undefined)
                params['value_types'] = args.value_types;
            return asJsonOutcome(await runOperation(dependencies, 'SetBlockAttributes', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'protect_blocks',
        description: 'Protect blocks with a know-how password (action protect) or remove that protection again (action ' +
            'unprotect), applied to every name in block_names and optionally restricted to group_path. The password ' +
            'is handed to Openness as a SecureString and is never echoed back in the result. WRITES to the project, ' +
            'so dry_run defaults to true. The result lists the blocks whose protection changed and, per block, the ' +
            'code and message of the ones that failed, so one bad block does not hide the rest. Maps to the ' +
            'ProtectBlocks operation. Fails with block_not_found, protection_unavailable (the block offers no ' +
            'protection service), protect_failed, unprotect_failed or invalid_params.',
        parameters: {
            block_names: { type: 'array', required: true, items: { type: 'string' }, description: 'Names of the blocks to protect or unprotect.' },
            action: {
                type: 'string',
                required: true,
                enum: ['protect', 'unprotect'],
                description: "'protect' sets the know-how protection; 'unprotect' removes it again.",
            },
            password: {
                type: 'string',
                required: true,
                description: 'Know-how password. It is passed to Openness as a SecureString and is never returned in the result.',
            },
            group_path: { type: 'string', description: 'Group path the block names are looked up in. Omit to search recursively.' },
            dry_run: {
                type: 'boolean',
                description: 'Defaults to true because this tool changes block protection. Set false to protect or unprotect.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                block_names: args.block_names,
                action: args.action,
                password: args.password,
                dry_run: args.dry_run ?? true,
            };
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            return asJsonOutcome(await runOperation(dependencies, 'ProtectBlocks', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'generate_source',
        description: 'Generate SCL/STL source from blocks and PLC types of the open project into one output_file: block_names ' +
            'selects blocks (the extension follows the language — .scl for SCL, .awl for STL, .db for data blocks) ' +
            'and type_names selects PLC types (extension .udt is required); with_dependencies also writes the objects ' +
            'those blocks depend on. Only the file system is written; overwrite=true is ' +
            'required to replace an existing file. Maps to the GenerateSource operation. Fails with invalid_params, ' +
            'object_not_found, file_exists or generate_source_failed.',
        parameters: {
            output_file: { type: 'string', required: true, description: 'Absolute path of the source file to write.' },
            block_names: { type: 'array', items: { type: 'string' }, description: 'Names of the blocks to generate source from.' },
            type_names: { type: 'array', items: { type: 'string' }, description: 'Names of the PLC types to generate; output_file must end in .udt.' },
            with_dependencies: { type: 'boolean', description: 'True to also generate the objects the selected blocks depend on. Defaults to false.' },
            overwrite: { type: 'boolean', description: 'True to replace an existing output_file; false (the default) fails with file_exists.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                output_file: args.output_file,
                with_dependencies: args.with_dependencies ?? false,
                overwrite: args.overwrite ?? false,
            };
            if (args.block_names !== undefined)
                params['block_names'] = args.block_names;
            if (args.type_names !== undefined)
                params['type_names'] = args.type_names;
            return asJsonOutcome(await runOperation(dependencies, 'GenerateSource', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'watch_and_force_tables',
        description: 'Manage watch and force tables of the open project: action create, delete, export or import, with kind ' +
            'watch (the default) or force. create, delete and export need name; export also needs output_file, and ' +
            'import needs import_paths together with import_options none (the default) or override. create_group=true ' +
            'creates a missing group_path and overwrite=true allows replacing an exported file. create/delete change the ' +
            'project and export writes a file; import reports the imported tables and whether the transaction committed. Maps to the ' +
            'WatchAndForceTables operation. Fails with watch_table_not_found, force_table_not_found, ' +
            'table_create_failed, table_delete_failed, export_failed, import_failed or invalid_params.',
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: ['create', 'delete', 'export', 'import'],
                description: 'Operation to perform on the watch or force table.',
            },
            kind: {
                type: 'string',
                enum: ['watch', 'force'],
                description: "Table family: 'watch' (the default) or 'force'.",
            },
            group_path: { type: 'string', description: 'Group path the table lives in, or the parent group a created table goes into.' },
            name: { type: 'string', description: 'Name of the table. Required for action create, delete and export.' },
            output_file: { type: 'string', description: 'Absolute file the table is exported to. Required for action export.' },
            import_paths: { type: 'array', items: { type: 'string' }, description: 'Files to import. Required for action import.' },
            import_options: {
                type: 'string',
                enum: ['none', 'override'],
                description: "Import only: 'none' (the default) fails when a table already exists, 'override' replaces it.",
            },
            create_group: { type: 'boolean', description: 'True to create a missing group_path when creating a table. Defaults to false.' },
            overwrite: { type: 'boolean', description: 'True to replace an existing export file. Defaults to false.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                action: args.action,
                kind: args.kind ?? 'watch',
                import_options: args.import_options ?? 'none',
                create_group: args.create_group ?? false,
                overwrite: args.overwrite ?? false,
            };
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            if (args.name !== undefined)
                params['name'] = args.name;
            if (args.output_file !== undefined)
                params['output_file'] = args.output_file;
            if (args.import_paths !== undefined)
                params['import_paths'] = args.import_paths;
            return asJsonOutcome(await runOperation(dependencies, 'WatchAndForceTables', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'software_units',
        description: 'List and change the software units of the PLC software of the open project. action=list (the default) ' +
            'reports every unit with its object counts and its relations; create and delete add or remove the unit ' +
            'named by name, and relation_create/relation_delete change the relation of that unit to related_object ' +
            'with relation_type software_unit (the default), non_unit_db or to_db. Everything except list writes to the project. Maps to the SoftwareUnits operation. Fails with unit_provider_unavailable ' +
            '(software units are not enabled for this software), unit_not_found, unit_exists, unit_create_failed, ' +
            'unit_delete_failed, relation_create_failed or invalid_params.',
        parameters: {
            action: {
                type: 'string',
                enum: ['list', 'create', 'delete', 'relation_create', 'relation_delete'],
                description: "What to do: 'list' (the default), 'create', 'delete', 'relation_create' or 'relation_delete'.",
            },
            name: { type: 'string', description: 'Name of the software unit. Required for every action except list.' },
            related_object: { type: 'string', description: 'Name of the object the unit is related to. Required for action relation_create.' },
            relation_type: {
                type: 'string',
                enum: ['software_unit', 'non_unit_db', 'to_db'],
                description: "Kind of relation for the relation_* actions: 'software_unit' (the default), 'non_unit_db' or 'to_db'.",
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                action: args.action ?? 'list',
                relation_type: args.relation_type ?? 'software_unit',
            };
            if (args.name !== undefined)
                params['name'] = args.name;
            if (args.related_object !== undefined)
                params['related_object'] = args.related_object;
            return asJsonOutcome(await runOperation(dependencies, 'SoftwareUnits', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'show_blocks_in_editor',
        description: 'Open PLC blocks of the open project in the TIA Portal block editor, one editor per block, in ONE call — ' +
            'the batch form of double-clicking a block in the project tree. The project must be open in a TIA Portal ' +
            'instance WITH a user interface (open_project with with_window=true, which is the default, or ' +
            'adopt_open_project for a project the operator already opened): a headless instance has no editor to put a ' +
            'block in, and the call fails with editor_unavailable before touching any block. ' +
            'Read-only for the project: it opens editors, changes no object and saves nothing, so it has no dry_run. ' +
            'Every name is resolved before the first editor opens, so a typo never leaves half the batch open: an unknown ' +
            'name fails the whole call with block_not_found (listing available blocks when there are few), and a bare ' +
            'name that exists in several user groups fails with block_ambiguous. Names may be plain ("Main") or ' +
            'group-qualified ("Motors/FB_Motor"); a group-qualified name is the way to open one of two same-named blocks. ' +
            'At most 100 blocks per call (too_many_blocks), because TIA keeps one tab per block. ' +
            'A block TIA refuses to open — for example a know-how protected block that raises its password prompt — is ' +
            "reported per block under data.failed while the rest of the batch still opens; the call fails with " +
            'editor_show_failed only when no block could be opened. Program blocks (OB/FB/FC) and data blocks (DB) both ' +
            'have an editor. Fails with project_not_open, editor_unavailable, block_not_found, block_ambiguous, ' +
            'too_many_blocks, editor_show_failed or invalid_params.',
        parameters: {
            block_names: {
                type: 'array',
                required: true,
                items: { type: 'string' },
                description: 'Blocks to open, in this order: plain names ("Main", "FB_Motor") or group-qualified ("Group/Main"). ' +
                    'A name that appears twice is opened once.',
            },
            device_name: { type: 'string', description: 'Device that owns the PLC software. Only needed when the project has several PLCs.' },
            software_name: { type: 'string', description: 'PLC software name. Only needed when one device holds several PLC software instances.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = { block_names: args.block_names ?? [] };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.software_name !== undefined)
                params['software_name'] = args.software_name;
            return asJsonOutcome(await runOperation(dependencies, 'ShowBlocksInEditor', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'safety_status',
        description: 'Report the F-related Openness state of the open project and of one PLC software: the global settings, ' +
            'the safety settings and the safety administration, plus every runtime group when ' +
            'include_runtime_groups is true (the default). A PLC that does not support F is not an error — the ' +
            'affected section reports available=false with a reason. Read-only, with no dry_run; with_window (the default) ' +
            'reads through a visible TIA Portal instance. Maps to the SafetyStatus operation. Fails with ' +
            'project_not_open or openness_unavailable.',
        parameters: {
            include_runtime_groups: { type: 'boolean', description: 'True (the default) to include the F runtime groups with their FOB and cycle times.' },
            include_settings: { type: 'boolean', description: 'True (the default) to include the safety settings section.' },
            with_window: { type: 'boolean', description: 'True (the default) reads through a visible TIA Portal instance; false uses the headless one.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                include_runtime_groups: args.include_runtime_groups ?? true,
                include_settings: args.include_settings ?? true,
                with_window: args.with_window ?? true,
            };
            return asJsonOutcome(await runOperation(dependencies, 'SafetyStatus', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'set_safety_settings',
        description: 'Change the global safety settings of the TIA Portal instance: safety_modifications_possible and ' +
            'username_for_f_change_history, at least one of which is required. WRITES to those settings; the result reports the before and after value of every item and whether it changed. ' +
            'Maps to the SetSafetySettings operation. Fails with global_settings_unavailable, safety_setting_failed ' +
            'or invalid_params.',
        parameters: {
            safety_modifications_possible: {
                type: 'boolean',
                description: 'New value for whether safety modifications are possible in this TIA Portal installation.',
            },
            username_for_f_change_history: {
                type: 'string',
                description: 'New user name recorded in the F-change history.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {};
            if (args.safety_modifications_possible !== undefined) {
                params['safety_modifications_possible'] = args.safety_modifications_possible;
            }
            if (args.username_for_f_change_history !== undefined) {
                params['username_for_f_change_history'] = args.username_for_f_change_history;
            }
            return asJsonOutcome(await runOperation(dependencies, 'SetSafetySettings', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'safety_signatures',
        description: 'Read the safety signatures of the F blocks of one PLC software in the open project: block_names and ' +
            'type_names select the objects (omit both for all blocks) and group_path restricts the lookup. Read-only, ' +
            'with no dry_run. Blocks that are not F blocks are counted but have no signature, and a signature that ' +
            'does not exist or is no longer valid is reported as 0. signature_type is block_offline_signature. Maps ' +
            'to the SafetySignatures operation. Fails with block_not_found, signature_read_failed or ' +
            'project_not_open.',
        parameters: {
            block_names: { type: 'array', items: { type: 'string' }, description: 'Names of the blocks to read signatures from. Omit to read every block.' },
            type_names: { type: 'array', items: { type: 'string' }, description: 'Names of the PLC types to read signatures from.' },
            group_path: { type: 'string', description: 'Group path the names are looked up in. Omit to search recursively.' },
            signature_type: {
                type: 'string',
                enum: ['block_offline_signature'],
                description: "Kind of signature to read. Only 'block_offline_signature' exists, and it is the default.",
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = { signature_type: args.signature_type ?? 'block_offline_signature' };
            if (args.block_names !== undefined)
                params['block_names'] = args.block_names;
            if (args.type_names !== undefined)
                params['type_names'] = args.type_names;
            if (args.group_path !== undefined)
                params['group_path'] = args.group_path;
            return asJsonOutcome(await runOperation(dependencies, 'SafetySignatures', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'adopt_open_project',
        description: 'Take over the project that the TIA Portal UI already has open, instead of opening one by path. Use it when ' +
            'the first connection to a PLC has to be made from the UI anyway: the "trust this self-signed certificate" ' +
            'dialog is a UI decision that Openness has no delegate for (TlsVerificationConfiguration is only reachable ' +
            'from FingerprintDataProvider), so a headless TIA refuses the connection before any download configuration ' +
            'runs. Adopting the UI session keeps that trust and lets download/online run from the controller. The ' +
            'project stays owned by the UI: shutdown does not close it, and close_project is the only way to close it ' +
            'from here. Maps to the AdoptOpenProject operation. Fails with project_not_open (no TIA instance, or no ' +
            'project open in it).',
        parameters: {
            with_window: { type: 'boolean', description: 'Kept for symmetry with open_project; adoption always uses the visible instance that owns the project.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            return asJsonOutcome(await runOperation(dependencies, 'AdoptOpenProject', { with_window: args.with_window ?? true }, exec.signal));
        },
    }));
    register(defineTool({
        name: 'online_targets',
        description: 'Discover how the open project can be reached online. Returns every PLC device with its configured ' +
            '(offline) address and subnet, every connection mode / PC interface / target slot the local machine ' +
            'offers, and a grouped view: subnets[].nodes[] lists the device IPs of that subnet while ' +
            'subnets[].reachableBy[] lists the PC interface and slot that can reach it (kind "virtual" marks the ' +
            'PLCSIM adapter, anything else is a real network interface). Read-only and safe to call at any time; ' +
            'no dry_run. Use it to pick the parameters of online_connect, including a real PLC whose address lives ' +
            'in another subnet. Maps to the OnlineTargets operation. Fails with device_not_found, project_not_open ' +
            'or openness_unavailable.',
        parameters: {
            device_name: { type: 'string', description: 'Restrict discovery to one device. Omit to inspect every device of the project.' },
            include_offline_nodes: { type: 'boolean', description: 'True (the default) to read each device’s configured IP / subnet mask / subnet; false skips that traversal.' },
            max_items: { type: 'integer', description: 'Cap on the nodes reported per device (default 200).' },
            with_window: { type: 'boolean', description: 'True (the default) reads through a visible TIA Portal instance; false uses the headless one.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                include_offline_nodes: args.include_offline_nodes ?? true,
                max_items: args.max_items ?? 200,
                with_window: args.with_window ?? true,
            };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            return asJsonOutcome(await runOperation(dependencies, 'OnlineTargets', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'online_connect',
        description: 'Establish the online connection to one PLC of the open project and keep it in the controller. ' +
            'Name the target the way online_targets reports it: mode + pc_interface + pc_interface_number plus ' +
            'either target_interface (the slot) or address (the PC-side address of the subnet), or address alone. ' +
            'The connection state is polled until OnlineState.Online or timeout_ms; a state such as NotReachable or ' +
            'Protected is reported in the result with ok=false, not thrown. The session survives the request — every ' +
            'later download/compare needs it — and is closed by online_disconnect or controller shutdown. A real ' +
            'PLC is reached through a physical interface (kind "physical") and a PLCSIM instance through the virtual ' +
            'one; the result echoes kind so the caller can tell them apart. Not read-only, but it changes nothing in ' +
            'the project, so there is no dry_run. Maps to the OnlineConnect operation. Fails with ' +
            'project_not_open, online_unavailable, online_mode_not_found, online_interface_not_found, ' +
            'online_target_interface_not_found, online_address_not_found, online_target_required, ' +
            'online_already_connected, online_kind_mismatch or online_configuration_not_applied.',
        parameters: {
            device_name: { type: 'string', description: 'Name of the PLC device to connect to (required).' },
            mode: { type: 'string', description: 'Connection mode; only "PN/IE" exists in practice and it is the default.' },
            pc_interface: { type: 'string', description: 'Name of the PC interface exactly as reported by online_targets.' },
            pc_interface_number: { type: 'integer', description: 'Number of the PC interface (default 1).' },
            target_interface: { type: 'string', description: 'Target slot of that interface (for example "1 X1"), as reported by online_targets.' },
            address: { type: 'string', description: 'PC-side subnet address to apply, or the only parameter when the interface should be discovered from it.' },
            timeout_ms: { type: 'integer', description: 'How long to wait for OnlineState.Online (default 60000).' },
            replace: { type: 'boolean', description: 'True to drop an existing online session instead of failing with online_already_connected.' },
            expect_kind: {
                type: 'string',
                enum: ['virtual', 'physical'],
                description: 'Fail with online_kind_mismatch unless the resolved PC interface is classified as this kind. Use "virtual" to guarantee a PLCSIM target and "physical" to guarantee a real one; the classification itself is a name heuristic (PLCSIM / Virtual).',
            },
            owner: { type: 'string', description: 'Optional label recorded in the session, so a shared controller can say who holds the connection.' },
            with_window: { type: 'boolean', description: 'True (the default) connects through a visible TIA Portal instance; false uses the headless one.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                device_name: args.device_name,
                mode: args.mode ?? 'PN/IE',
                pc_interface_number: args.pc_interface_number ?? 1,
                timeout_ms: args.timeout_ms ?? 60000,
                replace: args.replace ?? false,
                with_window: args.with_window ?? true,
            };
            if (args.pc_interface !== undefined)
                params['pc_interface'] = args.pc_interface;
            if (args.target_interface !== undefined)
                params['target_interface'] = args.target_interface;
            if (args.address !== undefined)
                params['address'] = args.address;
            if (args.expect_kind !== undefined)
                params['expect_kind'] = args.expect_kind;
            if (args.owner !== undefined)
                params['owner'] = args.owner;
            return asJsonOutcome(await runOperation(dependencies, 'OnlineConnect', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'online_status',
        description: 'Report the controller-held online session: connected, the device and target it was opened with, and ' +
            'the live OnlineState (Online, NotReachable, Protected, Incompatible, Offline, Connecting, ' +
            'Disconnecting). Never connects or disconnects. Maps to the OnlineStatus operation; it cannot fail ' +
            'for a missing project because it reads controller state only.',
        parameters: {
            with_window: { type: 'boolean', description: 'True (the default) reads through a visible TIA Portal instance; false uses the headless one.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            return asJsonOutcome(await runOperation(dependencies, 'OnlineStatus', { with_window: args.with_window ?? true }, exec.signal));
        },
    }));
    register(defineTool({
        name: 'online_disconnect',
        description: 'Close the controller-held online session (GoOffline) and forget it. Safe to call when nothing is ' +
            'connected — the result then reports connected=false with a note. Maps to the OnlineDisconnect ' +
            'operation. Fails with project_not_open only.',
        parameters: {
            device_name: { type: 'string', description: 'Device whose online state should be dropped when force=true and the controller holds no session.' },
            force: { type: 'boolean', description: 'True to call GoOffline on the device even when the controller holds no session — needed after adopting a UI project that is still online.' },
            with_window: { type: 'boolean', description: 'True (the default) goes offline through a visible TIA Portal instance; false uses the headless one.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = { force: args.force ?? false, with_window: args.with_window ?? true };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            return asJsonOutcome(await runOperation(dependencies, 'OnlineDisconnect', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'download',
        description: 'Download to a PLC, either through the online session opened by online_connect or, for a virtual target, ' +
            'by resolving the download target directly with pc_interface + target_interface (or address). The direct ' +
            'form is what makes a fresh PLCSIM instance download work: it cannot go online before its first download, ' +
            'so it has no session to borrow. dry_run defaults to true: it resolves the target, checks the gates and ' +
            'sends nothing. A real download needs confirm=true, and a device reached through a physical interface ' +
            '(kind "physical", i.e. a real PLC) additionally needs confirm_real_device=true — two separate "I mean it" ' +
            'answers. options picks software (default), hardware or both. The two TIA Portal callbacks are answered by ' +
            'a fixed safe policy (stop modules, consistent download, passwords from password / block_binding_password, ' +
            'never lower protection, never reset modules) and every configuration TIA asked about is returned in ' +
            'data.configurations. V17 cannot download to an F-activated PLC at all — the controller refuses with ' +
            'download_unavailable. For an F-CPU (fail-safe) project, download from the TIA Portal UI instead, and note ' +
            'that the PLCSIM Advanced instance must be created as an F-CPU or an unspecified CPU (a standard family ' +
            'instance is rejected as "virtual PLC model does not match the project PLC model"; PLCSIM Advanced V7 ' +
            'manual §7.4). Maps to the Download operation. Fails with download_target_required, ' +
            'download_target_mismatch, online_session_device_mismatch, download_unavailable, confirmation_required, ' +
            'real_device_confirmation_required, download_failed.',
        parameters: {
            device_name: { type: 'string', description: 'PLC device to download to (required).' },
            dry_run: { type: 'boolean', description: 'True (the default) resolves the target and the gates without calling Download.' },
            confirm: { type: 'boolean', description: 'Must be true for a real download; false is the safe default.' },
            confirm_real_device: { type: 'boolean', description: 'Must additionally be true when the target is a physical PLC (kind "physical").' },
            options: {
                type: 'string',
                enum: ['software', 'hardware', 'both'],
                description: "What to download: 'software' (the default), 'hardware' or 'both'.",
            },
            mode: { type: 'string', description: "Connection mode used when resolving a direct target; defaults to 'PN/IE'." },
            pc_interface: { type: 'string', description: 'PC interface for a direct download target, e.g. "PLCSIM" for a running Softbus instance. Omit to use the online session.' },
            pc_interface_number: { type: 'integer', description: 'PC interface number for a direct target (default 1).' },
            target_interface: { type: 'string', description: 'Target slot for a direct target, e.g. "1 X1".' },
            address: { type: 'string', description: 'PC-side subnet address for a direct target; an alternative to target_interface.' },
            target_address: { type: 'string', description: 'Specific PLC IP address for the V17 DownloadProvider overload; useful when the instance is reachable at the project IP but not on a Windows subnet.' },
            password: { type: 'string', description: 'Password for a protected module (module read/write access and the generic download password).' },
            block_binding_password: { type: 'string', description: 'Password for block binding; falls back to password when omitted.' },
            max_messages: { type: 'integer', description: 'Cap on the returned result messages (default 200).' },
            with_window: { type: 'boolean', description: 'True (the default) downloads through a visible TIA Portal instance; false uses the headless one.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                device_name: args.device_name,
                dry_run: args.dry_run ?? true,
                confirm: args.confirm ?? false,
                confirm_real_device: args.confirm_real_device ?? false,
                options: args.options ?? 'software',
                max_messages: args.max_messages ?? 200,
                with_window: args.with_window ?? true,
            };
            if (args.password !== undefined)
                params['password'] = args.password;
            if (args.block_binding_password !== undefined)
                params['block_binding_password'] = args.block_binding_password;
            if (args.mode !== undefined)
                params['mode'] = args.mode;
            if (args.pc_interface !== undefined)
                params['pc_interface'] = args.pc_interface;
            if (args.pc_interface_number !== undefined)
                params['pc_interface_number'] = args.pc_interface_number;
            if (args.target_interface !== undefined)
                params['target_interface'] = args.target_interface;
            if (args.address !== undefined)
                params['address'] = args.address;
            if (args.target_address !== undefined)
                params['target_address'] = args.target_address;
            return asJsonOutcome(await runOperation(dependencies, 'Download', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'export_hardware_config',
        description: "Export the open project's hardware configuration as one AutomationML (CAx/AML) file — the document " +
            "TIA's 'Devices & networks' export produces, at project level. The file lands in the workspace: " +
            '`<workspace>/hardware/globalHardware.aml` by default, with the TIA log next to it as `globalHardware.log`. ' +
            'Read-only for the project: it never modifies or saves the project, and runs inside exclusive access so an ' +
            'operator cannot change the configuration while it is being read. ' +
            'The AML is a CAEX 2.15 document, and every export is read back: the file must be non-empty, start as XML and ' +
            'carry the `CAEXFile` root element, otherwise the call fails with verification_failed. ' +
            'Check `data.allObjectsExported`: TIA returns false when it had to skip an object, and still writes a usable ' +
            'file — measured on a real project, one HMI device was skipped ("TypeIdentifier is invalid or missing") while ' +
            'the complete 1.4 MB AML was written. A false therefore means "file written, some objects left out", not ' +
            '"nothing exported": the call still succeeds and `data.logProblems` lists each skipped object with its reason, ' +
            'while `data.logSummary{errors,warnings}` carries the counts TIA printed. ' +
            'IMPORTANT — do not treat the AML as a complete inventory. The manual lists objects it cannot export: HMI ' +
            'devices other than push-button and key panels, multi-CPU stations, port-to-port connections, connections to ' +
            'or between extension racks, the output mode/range of analog channels, packed addresses, and (per the manual) ' +
            'drives. Measured on a real 18-device project, only the HMI was actually skipped — 17 devices came through, ' +
            'including GSDML-based drives and third-party devices, so the manual list is not a reliable predictor either ' +
            'way. Read `data.logProblems` for what TIA really dropped instead of assuming a whole category is absent. ' +
            'Every dropped device is also described in `data.notInAml[]` — name, kind, the reason, and each configured ' +
            "node's address, subnet mask, PROFINET device name and subnet, read from the project model rather than from " +
            'the file (an HMI has no CAx class model, so this list is the only place its IP sits next to the export). ' +
            '`data.deviceCount` is the project total, so "deviceCount minus notInAml" is the AML coverage. ' +
            'This tool only produces the file; it does not parse the AML into devices, modules, slots or addresses. ' +
            'Where derived work goes: the export directory holds that pair and NOTHING else. Put any ad-hoc parsing ' +
            'script or intermediate dump in `<workspace>/temp/` (disposable, gitignored), and put a deliverable report in ' +
            'the workspace root or wherever the user asked — never inside the export directory. If the question is a ' +
            'recurring one (device list, station/slot table, network topology), ask for it as a tool instead of writing ' +
            'yet another script. ' +
            'Requires an open project (open_project first). Fails with project_not_open, output_exists, invalid_params, ' +
            'cax_unavailable, cax_export_failed (TIA threw, or produced no file at all) or verification_failed (a file ' +
            'exists but is empty or not CAEX).',
        parameters: {
            output_dir: {
                type: 'string',
                description: 'Directory the AML file is written to. Defaults to `<workspace>/hardware`, where the workspace is this ' +
                    "session's working directory. A relative path is resolved against the workspace root, not against the " +
                    'controller process directory. The directory is created when missing.',
            },
            file_name: {
                type: 'string',
                description: "File name inside output_dir; defaults to 'globalHardware.aml'. Must end with .aml and must not contain a " +
                    'directory part. TIA writes the log as the same name with a .log extension.',
            },
            overwrite: {
                type: 'boolean',
                description: 'True (the default) to replace an existing file, which is what repeated exports of the same project want. ' +
                    'False fails with output_exists instead of replacing it.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const outputDir = hardwareDirectory(args.output_dir, exec);
            if (outputDir === null) {
                return asJsonOutcome(localFailure('ExportHardwareConfig', 'scope_unavailable', 'The hardware export needs a workspace to write into, but this session supplied no working directory. ' +
                    'Pass an absolute `output_dir` instead.'));
            }
            const params = {
                output_dir: outputDir,
                file_name: args.file_name ?? 'globalHardware.aml',
                overwrite: args.overwrite ?? true,
            };
            return asJsonOutcome(await runOperation(dependencies, 'ExportHardwareConfig', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hardware_inventory',
        description: 'Read the hardware configuration that was exported to AML and report what the ordered hardware IS: every ' +
            'device with its user group, and inside each device its rack and, per slot, the module — TypeIdentifier, ' +
            'order number (MLFB), type name, firmware version, built-in flag, role class, and the channel counts ' +
            '(DI/DO/AI/AO). This is the answer to "which components are in this project, how many, and what models". ' +
            'It reads the FILE, not the project: no open project, no TIA session, no Openness — so it also works after ' +
            'close_project and can be repeated cheaply. ' +
            'It deliberately contains no addresses, no IP and no network data: those are configured values and live in ' +
            'hardware_configuration. ' +
            'Defaults to `<workspace>/hardware/globalHardware.aml` (the export location). Fails with ' +
            'hardware_aml_not_found (run export_hardware_config first), invalid_aml (not a CAEX file) or ' +
            'device_not_found (the name is not in the export; details.available lists what is). ' +
            'Derived work goes elsewhere: ad-hoc scripts and intermediate dumps belong in the workspace temp/ folder ' +
            '(disposable, gitignored), and a deliverable report goes to the workspace root — never into the export ' +
            'directory. ',
        parameters: {
            aml_path: {
                type: 'string',
                description: 'Absolute path of the AML file. Omit to use `<workspace>/hardware/globalHardware.aml`.',
            },
            device: {
                type: 'string',
                description: 'Only report this device (exact name from a previous call). Omit for every device.',
            },
            include_comments: {
                type: 'boolean',
                description: 'True (default) to include the multilingual comment of devices and modules.',
            },
            include_counts: {
                type: 'boolean',
                description: 'True (default) to include per-module channel counts and the overall totals.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const amlPath = args.aml_path ?? defaultAmlPath(exec);
            if (amlPath === null) {
                return asJsonOutcome(localFailure('HardwareInventory', 'scope_unavailable', 'The hardware reader needs a workspace to find the export, but this session supplied no working ' +
                    'directory. Pass an absolute `aml_path` instead.'));
            }
            const params = {
                aml_path: amlPath,
                include_comments: args.include_comments ?? true,
                include_counts: args.include_counts ?? true,
            };
            if (args.device !== undefined)
                params['device'] = args.device;
            return asJsonOutcome(await runOperation(dependencies, 'HardwareInventory', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hardware_configuration',
        description: 'Read the values engineering ASSIGNED in the exported hardware configuration: I/O addresses and channel ' +
            'widths, PLC tags with their logical addresses, the network plan (subnets, node IP / subnet mask / ' +
            'PROFINET device name / IP protocol, IO systems), the cabling and memberships, and the F addresses. ' +
            'Sections: addresses, channels, tags, network (subnets + nodes + ioSystems), links (port-to-port cabling, ' +
            'node-to-subnet, interface-to-IO-system), signals (channel-to-PLC-tag I/O mapping), f. ' +
            'These are the values a user changes, so they are separate from hardware_inventory, which reports the ' +
            'ordered identity (models, order numbers, slots). Where someone needs both, call both — the rows here ' +
            'carry `device`/`rack`/`slot` so the two results join by name. ' +
            'Reads the FILE only: no project, no TIA session. Note what the AML does NOT carry: module parameters ' +
            '(measuring range, filtering, diagnostics) and GSD parameter blocks are not exported at all, so a question ' +
            'about parameter values cannot be answered from here. ' +
            'Defaults to `<workspace>/hardware/globalHardware.aml`. Fails with hardware_aml_not_found, invalid_aml or ' +
            'device_not_found. ' +
            'Derived work goes elsewhere: ad-hoc scripts and intermediate dumps belong in the workspace temp/ folder ' +
            '(disposable, gitignored), and a deliverable report goes to the workspace root — never into the export ' +
            'directory. ',
        parameters: {
            aml_path: {
                type: 'string',
                description: 'Absolute path of the AML file. Omit to use `<workspace>/hardware/globalHardware.aml`.',
            },
            device: { type: 'string', description: 'Only report this device. Omit for every device.' },
            sections: {
                type: 'array',
                items: {
                    type: 'string',
                    enum: ['addresses', 'channels', 'tags', 'network', 'links', 'signals', 'f'],
                },
                description: 'Which sections to return; all of them by default. Use this to keep the payload small — the full set ' +
                    'on a 500-tag project is roughly 250 KB.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const amlPath = args.aml_path ?? defaultAmlPath(exec);
            if (amlPath === null) {
                return asJsonOutcome(localFailure('HardwareConfiguration', 'scope_unavailable', 'The hardware reader needs a workspace to find the export, but this session supplied no working ' +
                    'directory. Pass an absolute `aml_path` instead.'));
            }
            const params = { aml_path: amlPath };
            if (args.device !== undefined)
                params['device'] = args.device;
            if (args.sections !== undefined)
                params['sections'] = args.sections;
            return asJsonOutcome(await runOperation(dependencies, 'HardwareConfiguration', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hardware_parameters',
        description: 'Read PARAMETER values of the open project through the Openness object model — the things a CAx/AML ' +
            'export never carries: an analog module measuring type and range, diagnostics/wire-break settings, F-module ' +
            'options, GSD device identity. ' +
            'There is NO parameter whitelist: attribute names differ per module type and Openness publishes only the ' +
            'runtime list from GetAttributeInfos() (name + access mode). So mode=list (default) answers "which ' +
            'parameters does this object publish", and mode=values reads them. Keep values scoped with item/device: a ' +
            'whole device can publish thousands of attributes. ' +
            'Requires an open project (open_project) — unlike hardware_inventory/hardware_configuration, which read the ' +
            'AML file and need none. Read-only: it never writes an attribute. ' +
            'Measured on a real project: F modules publish their whole F-parameter set (57 attributes such as ' +
            'FMonitoringtime, FPassivation, ShortCircuitTest_*), F channels publish theirs (17, e.g. DiscrepancyTime, ' +
            'InputDelay), and a CPU publishes about 78 settings (cycle, webserver, time sync, protection). STANDARD I/O ' +
            'modules DEPEND ON THE TYPE — do not generalise from one: an analog RTD/TC input publishes only identity ' +
            'data (18 attributes; its channels only ChannelAddress/ChannelWidth/Type/IoType/Number), while an analog ' +
            '2xU/I input DOES publish OperatingType, OperatingRange, InterferenceFrequencySuppression, Smoothing and ' +
            'per-channel diagnostics. Those are numeric ENUM INDICES, not engineering values (measured: ' +
            'InterferenceFrequencySuppression = 19, which cannot be a frequency), so never translate one into a range ' +
            'or a unit — say it is an index and that the mapping lives in TIA. ' +
            'A rack and its modules are SIBLINGS in the object model (unlike the AML), so item "200MOD5" resolves through ' +
            'the name fallback; channels live on the same-named child item ("200MOD5/200MOD5"), whose rows carry ' +
            '`address` (ChannelAddress — the AML has no per-channel address). ' +
            'P1b still owes GSD parameter blocks (GetPrmData), structured vendor data and port/cabling details. ' +
            'Derived work goes elsewhere: ad-hoc scripts and intermediate dumps belong in the workspace temp/ folder ' +
            '(disposable, gitignored), and a deliverable report goes to the workspace root — never into the export ' +
            'directory. ' +
            'Fails with project_not_open, device_not_found, item_not_found, item_ambiguous, attribute_not_found or ' +
            'invalid_params.',
        parameters: {
            device: { type: 'string', required: true, description: 'Device name (as reported by hardware_inventory).' },
            item: {
                type: 'string',
                description: 'Device item path, segments separated by "/", e.g. "Châssis_0/3" or "Châssis_0/200MOD5". A segment ' +
                    'matches by name, or by slot with a leading "#" (e.g. "#3"). Omit to walk the whole device.',
            },
            channel: { type: 'integer', description: 'Only this channel number (of every selected device item).' },
            attribute: {
                type: 'string',
                description: 'Only this attribute. An unknown name fails with attribute_not_found and lists what the object publishes.',
            },
            mode: {
                type: 'string',
                enum: ['list', 'values'],
                description: "'list' (default) returns names and access modes; 'values' also reads every published value — slow on a " +
                    'whole device, so scope it with item.',
            },
            include: {
                type: 'array',
                items: { type: 'string', enum: ['attributes', 'channels', 'gsd'] },
                description: "What to return: 'attributes' and 'channels' (both default), and 'gsd' for GSD identity.",
            },
            max_items: {
                type: 'integer',
                description: 'Cap on device items per call (default 200); the result reports truncated/nextOffset.',
            },
            offset: { type: 'integer', description: 'Pagination cursor (default 0), use nextOffset from a previous call.' },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                device: args.device,
                mode: args.mode ?? 'list',
                max_items: args.max_items ?? 200,
            };
            if (args.item !== undefined)
                params['item'] = args.item;
            if (args.channel !== undefined)
                params['channel'] = args.channel;
            if (args.attribute !== undefined)
                params['attribute'] = args.attribute;
            if (args.include !== undefined)
                params['include'] = args.include;
            if (args.offset !== undefined)
                params['offset'] = args.offset;
            return asJsonOutcome(await runOperation(dependencies, 'HardwareParameters', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hardware_view',
        description: 'Build the merged hardware model that the Hardware sidebar panel renders and write it to ' +
            '`<workspace>/.dsh/hardware-view.json`. One call, one file: devices with role and identity, their slots ' +
            'with order numbers and address windows, subnet membership, cabling and signal counts, and the export ' +
            'metadata. It is the join of hardware_inventory and hardware_configuration, parsed once so the two halves ' +
            'cannot disagree — and it is what makes the panel cheap: the browser reads one JSON file and never touches ' +
            'XML. ' +
            'Read-only for the project and needs no open project (it parses the export file). Call it after ' +
            'export_hardware_config, or whenever the project changes and the panel should follow. ' +
            'The file is a snapshot of the export, not live state, and it carries no parameter values — those need an ' +
            'open project, see hardware_parameters. ' +
            'Fails with scope_unavailable (no workspace to write into), hardware_aml_not_found, invalid_aml or ' +
            'view_write_failed.',
        parameters: {
            aml_path: {
                type: 'string',
                description: 'Absolute path of the AML export. Omit to use `<workspace>/hardware/globalHardware.aml`.',
            },
            output_path: {
                type: 'string',
                description: 'Where to write the view. Defaults to `<workspace>/.dsh/hardware-view.json`.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const workspace = sessionCwd(exec);
            if (workspace === undefined && args.output_path === undefined) {
                return asJsonOutcome(localFailure('HardwareView', 'scope_unavailable', 'The hardware view is written into the workspace, but this session supplied no working directory. ' +
                    'Pass an absolute `output_path`.'));
            }
            const amlPath = args.aml_path ?? (workspace === undefined ? null : join(workspace, HARDWARE_DIR_NAME, HARDWARE_AML_NAME));
            if (amlPath === null) {
                return asJsonOutcome(localFailure('HardwareView', 'scope_unavailable', 'No AML path: this session has no working directory.'));
            }
            const outputPath = args.output_path ?? join(workspace, '.dsh', 'hardware-view.json');
            const outcome = await runOperation(dependencies, 'HardwareView', { aml_path: amlPath }, exec.signal);
            if (!outcome.ok || outcome.data === null)
                return asJsonOutcome(outcome);
            try {
                await mkdir(dirname(outputPath), { recursive: true });
                const body = `${JSON.stringify(outcome.data)}\n`;
                await writeFile(outputPath, body, 'utf8');
                return asJsonOutcome({
                    ...outcome,
                    data: { ...outcome.data, view: outputPath, viewBytes: Buffer.byteLength(body) },
                    summary: `${outcome.summary} Wrote ${outputPath} (${(Buffer.byteLength(body) / 1024).toFixed(0)} KB).`,
                });
            }
            catch (error) {
                return asJsonOutcome(localFailure('HardwareView', 'view_write_failed', `The view could not be written to ${outputPath}: ${String(error)}`, {
                    outputPath,
                }));
            }
        },
    }));
    register(defineTool({
        name: 'project_library',
        description: 'Read and change the PROJECT library of the open project: the versioned Types tree and the unversioned ' +
            'Master copies tree. One call does one action: ' +
            "browse (folders, types, versions, master copies, content descriptions), " +
            "read (export one type version or master copy to Simatic ML XML), " +
            "export (write the whole library as a controlled tree + _manifest.json, one file per version/master copy), " +
            "write (publish edited XML back as a master copy: mode new/replace/new_version), " +
            "publish (new master copy from a project object or from edited XML), " +
            "organize (create_folder/rename/delete/copy_master_copy/set_default_version) and " +
            "use (instantiate/update_project/instances/dependencies/update_check). " +
            'V17 Openness has NO Import/CreateVersion/Release API for library type versions: a type version can be ' +
            'exported and read, but publishing it is a TIA Portal UI action. The supported round trip is: export the ' +
            'type version, edit the XML, then publish it as a master copy (allow_master_copy_fallback=true); a master ' +
            'copy is unversioned, so put the version in name/version_label. Master copies of PLC blocks, PLC types and ' +
            'PLC tag tables can be exported and instantiated; HMI and hardware master copies are reported as ' +
            'unsupported. Every write runs in an exclusive-access transaction; dry_run defaults to true for write, ' +
            'publish, organize and the two use writes. Fails with project_not_open, library_type_not_found, ' +
            'library_type_ambiguous, library_version_not_found, library_version_in_work, library_master_copy_not_found, ' +
            'library_master_copy_exists, library_master_copy_inconsistent, library_type_version_publish_unsupported, ' +
            'confirmation_required or invalid_params. Requires an open project.',
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: ['browse', 'read', 'write', 'publish', 'organize', 'use', 'export'],
                description: "The library action: 'browse' reads the tree, 'read' exports one object as XML, 'export' writes the whole " +
                    "library (all selected type versions + master copies) with a manifest, 'write' publishes edited XML as a " +
                    "master copy, 'publish' creates a master copy from a project object or XML, 'organize' handles " +
                    "folders/rename/delete/copy/default version, 'use' instantiates or updates project instances.",
            },
            kind: {
                type: 'string',
                enum: ['all', 'types', 'master_copies', 'type_version', 'master_copy', 'type', 'type_folder', 'master_copy_folder'],
                description: "Object family. browse: all|types|master_copies (default all). read/write/publish/use: type_version|master_copy. " +
                    'organize: type|type_version|master_copy|type_folder|master_copy_folder. update_project: all|type|type_version.',
            },
            operation: {
                type: 'string',
                enum: [
                    'create_folder',
                    'rename',
                    'delete',
                    'copy_master_copy',
                    'set_default_version',
                    'instantiate',
                    'update_project',
                    'instances',
                    'dependencies',
                    'update_check',
                ],
                description: 'The sub-operation for action=organize (first five) or action=use (last five). Required for those actions.',
            },
            folder: {
                type: 'string',
                description: "Library folder path, relative to the Types or Master copies root, e.g. '999_Bibliotheque/UDT'. " +
                    'Empty/omitted means the root.',
            },
            name: { type: 'string', description: 'Type name or master-copy name. For organize folder operations this is the folder path.' },
            guid: { type: 'string', description: 'Library type or type-version GUID; preferred over name when names are ambiguous.' },
            version: {
                type: 'string',
                description: "Type version: 'default' (the default version), 'latest', 'committed', '1.0.0' or a version GUID.",
            },
            new_name: { type: 'string', description: 'New name for organize operation=rename or the created project object for action=use.' },
            output_file: {
                type: 'string',
                description: 'action=read: XML file to write. Defaults to `<workspace>/library/types/<name>@<version>.xml` or ' +
                    '`<workspace>/library/master-copies/<name>.xml`.',
            },
            output_dir: {
                type: 'string',
                description: 'action=export: directory to write the controlled library tree and `_manifest.json` into. Defaults to ' +
                    '`<workspace>/library`. A relative path resolves against the workspace.',
            },
            include: {
                type: 'string',
                enum: ['all', 'types', 'master_copies'],
                description: "action=export: what to export (default 'all').",
            },
            versions: {
                type: 'string',
                enum: ['all', 'committed', 'default'],
                description: "action=export: which type versions to export (default 'all'; 'committed' = released only, " +
                    "'default' = the default version only).",
            },
            file: {
                type: 'string',
                description: 'action=write/publish source=file: the edited Simatic ML XML to import. May be a type-version export (the wrapper is unwrapped automatically).',
            },
            overwrite: { type: 'boolean', description: 'action=read: replace output_file when it exists (default false).' },
            export_options: {
                type: 'string',
                enum: ['none', 'with_defaults', 'with_read_only'],
                description: "Export options (default 'with_read_only', which keeps GUIDs and library metadata).",
            },
            mode: {
                type: 'string',
                enum: ['new', 'replace', 'new_version'],
                description: "Publishing mode: 'new' creates the name, 'replace' replaces it (keep_previous keeps the old one), " +
                    "'new_version' appends '_v<version_label>' (or a timestamp when no label is given). Default 'new' for XML, " +
                    "'new_version' for a project object.",
            },
            source: {
                type: 'string',
                enum: ['project_object', 'file'],
                description: "action=publish: 'project_object' (default) copies a block/type/tag table from the project, 'file' imports edited XML.",
            },
            category: {
                type: 'string',
                enum: ['blocks', 'types', 'tag_tables'],
                description: "action=publish source=project_object: the project object family (default 'blocks').",
            },
            object_name: { type: 'string', description: 'action=publish source=project_object: the project object name.' },
            object_group: { type: 'string', description: 'action=publish source=project_object: optional PLC group path of the object.' },
            version_label: {
                type: 'string',
                description: "mode=new_version: the label appended as '_v<label>'. A timestamp is used when omitted.",
            },
            keep_previous: {
                type: 'boolean',
                description: 'mode=replace: true (the default) renames the old master copy to <name>__previous_<timestamp> instead of deleting it.',
            },
            target_folder: { type: 'string', description: 'action=organize operation=copy_master_copy: destination master-copy folder.' },
            target_group: { type: 'string', description: 'action=use operation=instantiate: target PLC group path (created when missing).' },
            device_name: { type: 'string', description: 'PLC device name. Omit to use the first PLC software of the project.' },
            software_name: { type: 'string', description: 'PLC software name. Omit to use the first PLC software of the device.' },
            recursive: { type: 'boolean', description: 'action=browse: include subfolders (default true).' },
            include_versions: { type: 'boolean', description: 'action=browse: include the version list of every type (default true).' },
            include_content: { type: 'boolean', description: 'action=browse: include master-copy content descriptions (default true).' },
            include_dependencies: {
                type: 'boolean',
                description: 'action=browse: include dependency/dependent lists of every version (default false; in-work versions may refuse).',
            },
            name_filter: { type: 'string', description: 'action=browse: case-insensitive substring filter on the object name.' },
            max_items: { type: 'integer', description: 'action=browse: maximum types and maximum master copies to list (default 500).' },
            max_files: {
                type: 'integer',
                description: 'action=export: maximum file entries echoed in the result payload (default 200; the full list is always ' +
                    'in `_manifest.json`).',
            },
            confirm: { type: 'boolean', description: 'action=organize operation=delete: must be true, together with dry_run=false, to delete.' },
            dry_run: {
                type: 'boolean',
                description: 'Preview without writing. Defaults to true for write, publish, organize and use instantiate/update_project; ' +
                    'pass false to execute. Browse/read and the read-only use operations ignore it.',
            },
            allow_master_copy_fallback: {
                type: 'boolean',
                description: 'action=publish/write kind=type_version: true publishes the edited type-version XML as an unversioned master copy ' +
                    'instead of failing with library_type_version_publish_unsupported.',
            },
            check_mode: {
                type: 'string',
                enum: ['out_of_date_only', 'all'],
                description: "action=use operation=update_check: report only out-of-date instances (default) or all instances.",
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            const action = args.action;
            const params = { action };
            const set = (key, value) => {
                if (value !== undefined)
                    params[key] = value;
            };
            if (action === 'browse') {
                set('kind', args.kind ?? 'all');
                set('folder', args.folder);
                set('recursive', args.recursive ?? true);
                set('include_versions', args.include_versions ?? true);
                set('include_content', args.include_content ?? true);
                set('include_dependencies', args.include_dependencies ?? false);
                set('name_filter', args.name_filter);
                set('max_items', args.max_items ?? 500);
            }
            else if (action === 'read') {
                const output = libraryOutputPath(args, exec);
                if (output === null) {
                    return asJsonOutcome(localFailure('ProjectLibrary', 'scope_unavailable', 'The library export is written into the workspace, but this session supplied no working directory. ' +
                        'Pass an absolute `output_file`.'));
                }
                set('kind', args.kind);
                set('name', args.name);
                set('guid', args.guid);
                set('folder', args.folder);
                set('version', args.version ?? 'default');
                set('output_file', output);
                set('overwrite', args.overwrite ?? false);
                set('export_options', args.export_options ?? 'with_read_only');
                set('device_name', args.device_name);
                set('software_name', args.software_name);
            }
            else if (action === 'export') {
                const workspace = sessionCwd(exec);
                const explicit = typeof args.output_dir === 'string' ? args.output_dir.trim() : '';
                let outputDir;
                if (explicit.length > 0) {
                    outputDir = isAbsolute(explicit) ? explicit : workspace === undefined ? null : join(workspace, explicit);
                }
                else {
                    outputDir = workspace === undefined ? null : join(workspace, LIBRARY_DIR_NAME);
                }
                if (outputDir === null) {
                    return asJsonOutcome(localFailure('ProjectLibrary', 'scope_unavailable', 'The library export is written into the workspace, but this session supplied no working directory. ' +
                        'Pass an absolute `output_dir`.'));
                }
                set('output_dir', outputDir);
                set('include', args.include ?? 'all');
                set('versions', args.versions ?? 'all');
                set('overwrite', args.overwrite ?? false);
                set('max_files', args.max_files ?? 200);
                set('device_name', args.device_name);
                set('software_name', args.software_name);
            }
            else if (action === 'write') {
                set('kind', args.kind);
                set('file', args.file);
                set('mode', args.mode ?? 'new');
                set('name', args.name);
                set('version_label', args.version_label);
                set('folder', args.folder);
                set('keep_previous', args.keep_previous ?? true);
                set('dry_run', args.dry_run ?? true);
                set('allow_master_copy_fallback', args.allow_master_copy_fallback ?? false);
                set('device_name', args.device_name);
                set('software_name', args.software_name);
            }
            else if (action === 'publish') {
                set('kind', args.kind);
                set('source', args.source ?? 'project_object');
                set('category', args.category ?? 'blocks');
                set('object_name', args.object_name);
                set('object_group', args.object_group);
                set('file', args.file);
                set('mode', args.mode);
                set('name', args.name);
                set('version_label', args.version_label);
                set('folder', args.folder);
                set('keep_previous', args.keep_previous ?? true);
                set('dry_run', args.dry_run ?? true);
                set('allow_master_copy_fallback', args.allow_master_copy_fallback ?? false);
                set('device_name', args.device_name);
                set('software_name', args.software_name);
            }
            else if (action === 'organize') {
                set('operation', args.operation);
                const defaultKind = args.operation === 'copy_master_copy'
                    ? 'master_copy'
                    : args.operation === 'set_default_version'
                        ? 'type_version'
                        : undefined;
                set('kind', args.kind ?? defaultKind);
                set('folder', args.folder);
                set('name', args.name);
                set('guid', args.guid);
                set('version', args.version);
                set('new_name', args.new_name);
                set('target_folder', args.target_folder);
                set('confirm', args.confirm ?? false);
                set('dry_run', args.dry_run ?? true);
            }
            else if (action === 'use') {
                set('operation', args.operation);
                if (args.operation === 'update_project')
                    set('kind', args.kind ?? 'all');
                else if (args.operation === 'update_check')
                    set('kind', args.kind);
                else
                    set('kind', args.kind ?? 'type_version');
                set('folder', args.folder);
                set('name', args.name);
                set('guid', args.guid);
                set('version', args.version ?? 'default');
                set('target_group', args.target_group);
                set('new_name', args.new_name);
                set('device_name', args.device_name);
                set('software_name', args.software_name);
                if (args.operation === 'update_check')
                    set('mode', args.check_mode ?? 'out_of_date_only');
                if (args.operation === 'instantiate' || args.operation === 'update_project')
                    set('dry_run', args.dry_run ?? true);
            }
            return asJsonOutcome(await runOperation(dependencies, 'ProjectLibrary', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'network_comments',
        description: 'Read or clear the `[dsh …]` annotations that belong to a network comment in exported block XML. ' +
            'WRITING AN ANNOTATION IS YOUR JOB, NOT THIS TOOL\'S: after you change a network, add one line to that ' +
            "network's Comment (see the package's docs/NETWORK-COMMENT-CONVENTION.md) giving the time and **why** the " +
            'network changed, then import the block. A tool can only restate the edit; the reason lives with you. ' +
            "`action=list` reports every annotation with its block, network, culture and text, plus how many user " +
            'comment lines sit alongside them. `action=remove` deletes only lines that start with "[dsh " — lines the ' +
            'user wrote are never touched on any path — and leaves the `<Text>` element in place (empty) so the XML ' +
            'keeps its shape. Removal follows the same accumulation rule the annotations do: a network edited three ' +
            'times has three lines, and all of them are removed together. ' +
            'Works on files on disk: export the block with export_blocks first, then pass its `file`, or a `block` name ' +
            'plus the exported tree to search. Nothing here talks to TIA Portal, and `dry_run` defaults to true. ' +
            'Fails with scope_unavailable, no_files_found or write_failed.',
        parameters: {
            action: {
                type: 'string',
                required: true,
                enum: ['list', 'remove'],
                description: "'list' to report annotations, 'remove' to delete them.",
            },
            file: {
                type: 'string',
                description: 'One exported block XML file. Relative paths resolve against the workspace.',
            },
            block: {
                type: 'string',
                description: 'Block name to look for instead of a file, e.g. FB_Motor or Motors/FB_Motor. Requires source_dir to be ' +
                    'useful; the `.xml` suffix is added when missing.',
            },
            source_dir: {
                type: 'string',
                description: "Exported source tree to search. Defaults to the workspace's `source/` directory; relative paths resolve " +
                    'against the workspace.',
            },
            all_blocks: {
                type: 'boolean',
                description: 'True to walk source_dir recursively for every block XML instead of resolving one block name.',
            },
            network: {
                type: 'number',
                description: 'Restrict the report or the removal to one 1-based network ordinal inside each file.',
            },
            dry_run: {
                type: 'boolean',
                description: 'For action=remove: true (the default) reports what would go without writing. Pass false to write.',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args, exec) {
            return asJsonOutcome(await networkCommentsOutcome(dependencies, args, exec));
        },
    }));
    register(defineTool({
        name: 'instruction_search',
        description: 'Find the Siemens instruction that does a job, before writing any XML. This is the instruction pane: it ' +
            'searches a shipped copy of the TIA Portal V17 instruction help by name, by XML element name and by ' +
            'one-line purpose, and returns titles with scope only — never the manual text, so one call cannot flood the ' +
            'context. ' +
            '**Search by the XML name you would write.** The help titles the two namespaces differently: `Eq` is ' +
            'published as "CMP ==", `Move` as "MOVE", `Normalize` as "NORM_X". `instructions/aliases.json` bridges the ' +
            'pairs that have been verified, and each hit reports the `xmlNames` that reach it. Near-miss names are NOT ' +
            'the same instruction: `Move` (value) vs `S_Move` (string), `Contact` (normally open; a normally closed ' +
            'contact is `Contact` plus `<Negated>`) vs `NContact` (negative edge), `Runtime` vs `RTM`. ' +
            'Filter with `language` (LAD/FBD/SCL/STL) and `cpu` (e.g. S7-1500) when the target PLC is known. ' +
            'Follow up with instruction_doc for the parameter table and the XML usage notes.',
        parameters: {
            query: {
                type: 'string',
                required: true,
                description: "What to look for: an instruction name ('TON'), an XML element name ('Eq', 'S_Move'), or a phrase from " +
                    "the purpose ('on-delay', 'character string'). Case-insensitive.",
            },
            language: {
                type: 'string',
                description: 'Only instructions offered by this editor: LAD, FBD, SCL or STL.',
            },
            cpu: {
                type: 'string',
                description: "Only instructions the help scope lists for this CPU, e.g. 'S7-1500' or 'S7-1200'.",
            },
            limit: {
                type: 'number',
                description: `Maximum hits to return, default 20, hard cap ${HARD_LIMIT}.`,
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args) {
            return asJsonOutcome(instructionSearchOutcome(args));
        },
    }));
    register(defineTool({
        name: 'instruction_doc',
        description: 'Open one instruction: its parameter table, whether the manual has an example, and **our own XML usage ' +
            'notes** — the part the manual never says, namely how the instruction is spelled in SIMATIC ML, which pins ' +
            'are required, and which Part Version it carries. ' +
            'Accepts either name: the help title ("CMP ==") or the XML element name ("Eq"). When several pages share a ' +
            'title (the LAD and FBD builds, or the S7-300/400 variant) the `language` argument picks one and the rest ' +
            'are reported. ' +
            'The example text is deliberately NOT included: Siemens manual prose is not shipped with this package ' +
            '(decisions D40), so the result tells you whether the page has an example and nothing more. ' +
            'The XML notes carry a `verified` marker — `compiled` means it was imported into TIA and compiled clean, ' +
            '`export-only` means it was only analysed from an export and has never been round-tripped. **When no note ' +
            'exists, the result says so and you must copy the shape from a block that already uses the instruction ' +
            'rather than invent it.**',
        parameters: {
            name: {
                type: 'string',
                required: true,
                description: "Instruction to open: help title ('CMP =='), XML element name ('Eq'), or an index id.",
            },
            language: {
                type: 'string',
                description: 'Preferred editor build when several pages share the title: LAD, FBD, SCL or STL.',
            },
            include: {
                type: 'array',
                items: {
                    type: 'string',
                    enum: ['parameters', 'example', 'enhance'],
                },
                description: 'Sections to include. Defaults to all three; narrow it when only the parameter table is needed.',
            },
            max_chars: {
                type: 'number',
                description: `Maximum characters of rendered text, default 8000, hard cap ${HARD_MAX_CHARS}. Cuts are reported, never silent.`,
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args) {
            return asJsonOutcome(instructionDocOutcome(args));
        },
    }));
    register(defineTool({
        name: 'controller_status',
        description: 'Report the state of the C# Openness controller subprocess: whether it is running, its process id, the ' +
            'resolved executable path, whether the Openness installation was found, whether the current Windows user is in ' +
            'the "Siemens TIA Openness" local group, how many requests it served, and the last error. ' +
            'Call this first when another TIA tool fails unexpectedly or appears to hang. It never starts a controller, ' +
            'never talks to TIA Portal and never writes anything.',
        parameters: {
            include_controller_output: {
                type: 'boolean',
                description: 'True to include the captured controller stdout/stderr tails in the result (default false).',
            },
        },
        output: {
            schema: OUTCOME_SCHEMA,
            render: (_args, value) => [{ type: 'text', text: renderValue(value, verbose) }],
        },
        async execute(args) {
            return asJsonOutcome(controllerStatusOutcome(dependencies, args.include_controller_output === true));
        },
    }));
    return registered;
}
/**
 * The registry validates the canonical value against the declared schema and
 * rejects anything that is not lossless JSON, so the envelope is converted once
 * here instead of at every return site.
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
/** Re-exported for the tests, which drive the tool bodies directly. */
export { runOperation };
