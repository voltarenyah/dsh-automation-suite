/**
 * The model-facing text of an `hmi_inventory` result (issue #28).
 *
 * The generic renderer in `src/hmi/tools.ts` prints one line per top-level key and
 * truncates any nested object to 300 characters of JSON. That is fine for a frame whose
 * payload is a handful of scalars, and wrong for this one: the two facts the text must
 * carry are exactly the ones that get cut — `connections` (a 0 plus the sentence that
 * says it is not a failure) and every family's `truncated` flag (the difference between
 * "13 tag tables" and "the first 13 of 1960"). So inventory gets its own renderer, and
 * it renders the response shape it knows, per device and per family.
 *
 * It takes the canonical tool outcome, never the raw controller frame: rendering is a
 * presentation concern and knows nothing about the wire.
 */
/** The keys of one family object, in the order the plan prints them. */
const FAMILY_KEYS = [
    'screens',
    'popups',
    'slideins',
    'templates',
    'tagTables',
    'textLists',
    'graphicLists',
    'cycles',
    'scripts',
];
function record(value) {
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value : null;
}
function numberOf(value) {
    return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}
function text(value) {
    return typeof value === 'string' ? value : undefined;
}
function flag(value) {
    return value === true;
}
/** `total`, `truncated` and the optional extras of one family, on one line. */
function familyLine(key, family) {
    const total = numberOf(family['total']) ?? 0;
    const parts = [`total ${total}`];
    if (key === 'tagTables') {
        const tags = numberOf(family['tags']);
        if (tags !== undefined)
            parts.push(`${tags} tag(s) in total`);
    }
    if (key === 'screens' || key === 'popups' || key === 'slideins' || key === 'templates') {
        const folders = numberOf(family['folders']);
        if (folders !== undefined && folders > 0)
            parts.push(`${folders} folder(s)`);
    }
    const items = Array.isArray(family['items']) ? family['items'].length : 0;
    parts.push(`${items} listed`);
    // The boolean is always printed, never implied: `truncated: false` is a fact a caller
    // can assert, and the generic renderer would have dropped it.
    parts.push(`truncated: ${flag(family['truncated'])}`);
    return `    ${key}: ${parts.join(', ')}`;
}
/** One `name` (first N) line for a family that carries items. */
function itemNames(family, limit = 8) {
    const entry = record(family);
    if (entry === null)
        return null;
    const items = Array.isArray(entry['items']) ? entry['items'] : [];
    const names = [];
    for (const item of items.slice(0, limit)) {
        const fields = record(item);
        if (fields === null)
            continue;
        const name = text(fields['name']);
        if (name === undefined || name.length === 0)
            continue;
        const folder = text(fields['folder']);
        names.push(folder === undefined || folder.length === 0 ? name : `${folder}${name}`);
    }
    if (names.length === 0)
        return null;
    const more = items.length > names.length ? `, … (+${items.length - names.length})` : '';
    return `      e.g. ${names.join(', ')}${more}`;
}
/**
 * Renders one `hmi_inventory` outcome.
 *
 * @param outcome - the tool outcome the controller frame produced.
 * @param verbose - when true the complete payload is appended, as the other tools do.
 * @returns the text the model reads.
 */
export function renderHmiInventory(outcome, verbose) {
    const header = outcome.ok ? 'HmiInventory succeeded.' : 'HmiInventory FAILED.';
    const parts = [header, outcome.summary];
    const data = outcome.data;
    if (data === null)
        return parts.join('\n');
    const devices = Array.isArray(data['devices']) ? data['devices'] : [];
    const count = numberOf(data['count']) ?? devices.length;
    const include = Array.isArray(data['include']) ? data['include'].map((value) => String(value)) : [];
    if (include.length > 0)
        parts.push(`  include: ${include.join(', ')}`);
    if (count === 0) {
        // A PLC-only project: the explanation is the whole answer, so it is printed whole
        // instead of leaving the model to infer an empty result from an empty list.
        const explanation = text(data['explanation']);
        parts.push('  devices: none');
        parts.push(`  ${explanation ?? 'The open project contains no classic HMI device.'}`);
    }
    else {
        parts.push(`  devices: ${count}`);
        for (const entry of devices) {
            const device = record(entry);
            if (device === null)
                continue;
            const typeIdentifier = text(device['typeIdentifier']);
            const software = text(device['software']) ?? '';
            parts.push(`    ${text(device['device']) ?? '?'} / ${software}` +
                (typeIdentifier !== undefined && typeIdentifier.length > 0
                    ? ` [${typeIdentifier}]`
                    : ' [no typeIdentifier; TIA reported none]'));
            for (const key of FAMILY_KEYS) {
                const family = record(device[key]);
                if (family === null)
                    continue;
                parts.push(familyLine(key, family));
                const names = itemNames(family);
                if (names !== null)
                    parts.push(names);
            }
            const scan = record(device['faceplateScan']);
            if (scan !== null && flag(scan['skipped'])) {
                parts.push('    faceplates: skipped (faceplates is not in include)');
            }
            else if (scan !== null) {
                parts.push(`    faceplates: ${numberOf(scan['instances']) ?? 0} instance(s) over ` +
                    `${numberOf(scan['screensWithFaceplates']) ?? 0} of ${numberOf(scan['scanned']) ?? 0} screen(s)` +
                    ` — ${numberOf(scan['durationMs']) ?? 0} ms` +
                    (flag(scan['partial']) ? ' (PARTIAL: some screens could not be exported, see faceplateScan.failures)' : ''));
            }
            const connections = record(device['connections']);
            if (connections !== null) {
                // The note is printed in full: a bare `connections: 0` reads as a defect, and the
                // whole point of the field is that it is not one.
                parts.push(`    connections: ${numberOf(connections['total']) ?? 0}` +
                    (text(connections['note']) === undefined ? '' : ` — ${text(connections['note'])}`));
            }
        }
    }
    const totals = record(data['totals']);
    if (totals !== null) {
        const entries = [];
        for (const [key, value] of Object.entries(totals)) {
            entries.push(`${key}=${value === null ? 'null (not scanned)' : String(value)}`);
        }
        if (entries.length > 0)
            parts.push(`  totals: ${entries.join(', ')}`);
    }
    if (outcome.error !== null) {
        const code = text(outcome.error['code']) ?? 'unknown_failure';
        const message = text(outcome.error['message']) ?? '';
        parts.push(`  error: ${code} — ${message}`);
        const details = record(outcome.error['details']);
        if (details !== null) {
            for (const [key, value] of Object.entries(details)) {
                parts.push(`    ${key}: ${typeof value === 'object' ? JSON.stringify(value) : String(value)}`);
            }
        }
    }
    for (const entry of outcome.diagnostics.slice(0, 20)) {
        const level = text(entry['level']) ?? 'info';
        const message = text(entry['message']) ?? '';
        parts.push(`  [${level}] ${message}`);
    }
    if (outcome.durationMs > 0)
        parts.push(`(${outcome.durationMs} ms in the controller)`);
    if (verbose)
        parts.push(`  payload: ${JSON.stringify(data)}`);
    return parts.filter((part) => part.length > 0).join('\n');
}
