/**
 * Judges a CPU's web-server settings against what the AWP workflow actually requires.
 *
 * Why this exists. Every fact below was learned the expensive way on a live PLC
 * (`docs/acceptance/2026-12-01-awp-real-machine.md`): a filled-in-looking dialog that could not
 * generate blocks, a fragment-DB number that collided with a process DB and produced an opaque
 * `0x8000c7200000001c` on download, a page that downloaded fine and then 404'd because the
 * application name was not what the URL said. None of those are reported by TIA — the dialog
 * accepts the values, the compiler accepts the blocks, and the failure only appears in a
 * browser. So the values are judged **before** anybody clicks Generate.
 *
 * The split this supports (see `docs/AWP-WORKFLOW.md`): Openness can *read* all twelve
 * `Webserver*` attributes, which is enough to check them, but writing them into the dialog and
 * setting up user management are not on the V17 API surface. Hence: the agent checks, the
 * person edits, the agent verifies again.
 *
 * Purely static. It takes a snapshot — attribute values plus, optionally, the page directory
 * listing and the DB numbers already in use — and returns findings. No TIA Portal, no controller,
 * no network, so it runs anywhere and tests without a PLC.
 *
 * @module @automation-suite/tia-openness-v17/web/config-check
 */
/** The number the manual fixes the Web control DB at. */
export const WEB_DB_NUMBER = 333;
/**
 * The lowest fragment start number treated as "safely out of the way".
 *
 * There is no manual rule; this is the observed lesson. On the reference project 334 belonged to
 * `Recipe_NextCycle_Management_Cav_A`, the generator silently moved to 528, and `WWW` then failed
 * to initialise because it looks for fragments from 334 upwards and found a process DB there.
 * Anything below 1000 is plausible real estate in a large project, so the warning threshold is
 * deliberately high rather than clever.
 */
export const SAFE_FRAGMENT_START = 1000;
/** Extensions the CPU treats as dynamic by default (manual §4.16.2 step 6). */
export const DEFAULT_DYNAMIC_EXTENSIONS = ['htm', 'html'];
/** Renders a value the way a report should show it, including the empty cases. */
function show(value) {
    if (value === null || value === undefined)
        return '(not set)';
    if (typeof value === 'string')
        return value.trim().length === 0 ? '(empty)' : value;
    return String(value);
}
/** True when a string holds nothing but whitespace. */
function blank(value) {
    return value === null || value === undefined || value.trim().length === 0;
}
/** Splits `'.htm;.html'` into `['htm', 'html']`, tolerating spaces and a missing dot. */
export function parseExtensions(value) {
    if (blank(value))
        return [];
    return value
        .split(/[;,\s]+/u)
        .map((part) => part.trim().replace(/^\./u, '').toLowerCase())
        .filter((part) => part.length > 0);
}
/**
 * Takes the file-name part of `Default HTML page`.
 *
 * The attribute may hold a full path (TIA stores what the browse button produced), so comparing
 * it against a directory listing has to reduce it to a bare name first. Both separators are
 * handled because a project can be configured on one platform and inspected on another.
 */
export function baseNameOf(value) {
    const parts = value.split(/[\\/]/u);
    return parts[parts.length - 1] ?? value;
}
/** The extension of a file name, lower-cased and without the dot; `''` when it has none. */
function extensionOf(name) {
    const dot = name.lastIndexOf('.');
    return dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
}
/**
 * Judges one CPU's web-server settings.
 *
 * Order matters: the findings are returned most-blocking first, because a reader stops at the
 * first one that explains the symptom. Every finding states what breaks, and — where a click in
 * TIA Portal is the remedy — exactly which dialog holds the field.
 *
 * @param snapshot - the twelve `Webserver*` attribute values, as Openness reports them.
 * @param context - optional reality to check the settings against; each one supplied adds checks.
 * @param options - `requireUiReady` treats an unset HTML directory as an error instead of a
 *   warning, for the caller who is about to ask a person to press `Generate blocks`.
 * @returns the findings and a verdict.
 */
export function checkWebServerConfig(snapshot, context = {}, options = {}) {
    const findings = [];
    const requireUiReady = options.requireUiReady ?? false;
    const add = (finding) => {
        findings.push(finding);
    };
    // ---------------------------------------------------------------- activation
    // Manual §3.2: "The Web server is deactivated in the default setting of a configured CPU."
    // Nothing downstream can work, and Openness refuses to generate blocks at all.
    if (snapshot.activate !== true) {
        add({
            rule: 'webserver_disabled',
            severity: 'error',
            field: 'WebserverActivate',
            current: show(snapshot.activate),
            expected: 'true',
            message: 'The web server is switched off, so no user page can be served and GenerateBlocks refuses to run.',
            fix: 'CPU properties > General > Web server > tick "Activate web server on this module", then download the hardware configuration.',
        });
    }
    // ------------------------------------------------------------ html directory
    const htmlDirectory = snapshot.htmlDirectory;
    if (blank(htmlDirectory)) {
        add({
            rule: 'html_directory_missing',
            severity: requireUiReady ? 'error' : 'warning',
            field: 'WebserverHTMLDirectory',
            current: show(htmlDirectory),
            message: 'No HTML directory is stored, so the TIA dialog\'s "Generate blocks" button refuses with an ' +
                '"information is incomplete" message that names no field. ' +
                'Generating through Openness still works, because its four-argument overload passes the directory explicitly and does not write it back.',
            fix: 'CPU properties > General > Web server > User-defined pages > "HTML directory": pick the folder that holds the HTML files.',
        });
    }
    // ------------------------------------------------------------ default page
    const defaultPage = snapshot.defaultHtmlPage;
    if (blank(defaultPage)) {
        add({
            rule: 'default_page_missing',
            severity: 'error',
            field: 'WebserverDefaultHTMLPage',
            current: show(defaultPage),
            message: 'No default HTML page is stored. This is the page the web server opens for the application, so without it the application has no entry point.',
            fix: 'CPU properties > General > Web server > User-defined pages > "Default HTML page": enter the file name, including its extension.',
        });
    }
    else {
        const pageName = baseNameOf(defaultPage);
        const pageExtension = extensionOf(pageName);
        // Manual §4.16.2 step 6: only the listed extensions are compiled for AWP commands. A page
        // outside the list downloads and shows its `:=` commands verbatim.
        const listed = parseExtensions(snapshot.dynamicContent);
        const effective = listed.length === 0 ? DEFAULT_DYNAMIC_EXTENSIONS : listed;
        if (pageExtension.length > 0 && !effective.includes(pageExtension)) {
            add({
                rule: 'default_page_wrong_extension',
                severity: 'error',
                field: 'WebserverFilesWithDynamicContent',
                current: show(snapshot.dynamicContent),
                expected: [...effective, pageExtension].join(';'),
                message: `The default page is "${pageName}" but ".${pageExtension}" is not among the extensions the CPU ` +
                    'compiles, so its AWP commands are delivered to the browser as literal text instead of values.',
                fix: `CPU properties > General > Web server > Advanced > "Files with dynamic content": add ".${pageExtension}".`,
            });
        }
        // The mismatch that produced the first real failure: `index.htm` typed against an `index.html`
        // on disk. The dialog's error message does not say which field is wrong.
        const files = context.directoryFiles;
        if (files !== undefined && files.length > 0) {
            const present = files.some((file) => file.toLowerCase() === pageName.toLowerCase());
            if (!present) {
                const sameStem = files.filter((file) => extensionOf(file) !== pageExtension && file.toLowerCase().startsWith(pageName.toLowerCase().replace(/\.[^.]*$/u, '')));
                add({
                    rule: 'default_page_not_in_directory',
                    severity: 'error',
                    field: 'WebserverDefaultHTMLPage',
                    current: pageName,
                    expected: sameStem.length > 0 ? sameStem[0] : undefined,
                    message: `"${pageName}" is not in the HTML directory. ` +
                        (sameStem.length > 0
                            ? `The closest real file is "${sameStem[0]}" — the extension differs. `
                            : '') +
                        'The dialog reports only "information is incomplete", so the wrong field is easy to miss.',
                    fix: 'CPU properties > General > Web server > User-defined pages > "Default HTML page": enter a file name that exists, exactly as the folder spells it.',
                });
            }
        }
    }
    // ------------------------------------------------------------ application name
    if (blank(snapshot.applicationName)) {
        add({
            rule: 'application_name_empty',
            severity: 'note',
            field: 'WebserverApplicationName',
            current: show(snapshot.applicationName),
            message: 'No application name is set, so the page is served at "<host>/<page>" instead of ' +
                '"<host>/awp/<application>/<page>". The /awp/ path only exists once a name is set, and a URL ' +
                'written for the wrong form returns 404.',
            fix: 'CPU properties > General > Web server > User-defined pages > "Application name": give it a short name such as "pei-alarm", then use https://<ip>/awp/<name>/<page>.',
        });
    }
    // ------------------------------------------------------------ dynamic content
    const awpExtensions = context.awpPageExtensions;
    if (awpExtensions !== undefined && awpExtensions.length > 0) {
        const listed = parseExtensions(snapshot.dynamicContent);
        const effective = listed.length === 0 ? DEFAULT_DYNAMIC_EXTENSIONS : listed;
        const missing = awpExtensions
            .map((extension) => extension.toLowerCase().replace(/^\./u, ''))
            .filter((extension) => !effective.includes(extension));
        if (missing.length > 0) {
            add({
                rule: 'dynamic_content_extension_missing',
                severity: 'error',
                field: 'WebserverFilesWithDynamicContent',
                current: show(snapshot.dynamicContent),
                expected: [...effective, ...missing].map((extension) => `.${extension}`).join(';'),
                message: `Page extension(s) ${missing.map((extension) => `.${extension}`).join(', ')} carry AWP commands but are not ` +
                    'in the compiled list, so their commands reach the browser as text.',
                fix: `CPU properties > General > Web server > Advanced > "Files with dynamic content": add ${missing.map((extension) => `".${extension}"`).join(', ')}.`,
            });
        }
    }
    // ------------------------------------------------------------ web DB number
    const webDb = snapshot.webDbNumber;
    if (webDb !== null && webDb !== undefined && webDb !== WEB_DB_NUMBER) {
        add({
            rule: 'web_db_number_changed',
            severity: 'warning',
            field: 'WebserverDBNumber',
            current: show(webDb),
            expected: String(WEB_DB_NUMBER),
            message: 'The Web control DB is not at 333. The manual warns that changing it makes the user pages ' +
                'unreachable after the next download (RET_VAL W#16#007F) until the CPU is power-cycled.',
            fix: 'CPU properties > General > Web server > Advanced > "Web DB number": set it back to 333.',
        });
    }
    // ------------------------------------------------------------ fragment DB number
    const fragmentStart = snapshot.fragmentDbStartNumber;
    if (fragmentStart !== null && fragmentStart !== undefined) {
        const used = new Set(context.usedDbNumbers ?? []);
        const startTaken = used.has(fragmentStart);
        if (startTaken) {
            // The only certain collision: the first fragment would land on an existing block. WWW reads
            // fragments from this number upwards, so the numbering no longer matches what it expects.
            add({
                rule: 'fragment_db_number_collides',
                severity: 'error',
                field: 'WebserverFragmentDBStartNumber',
                current: show(fragmentStart),
                message: `DB ${fragmentStart} already exists in the project, so the generator skips past it and the fragments ` +
                    'land somewhere other than where WWW looks for them. Observed as an opaque internal error on download.',
                fix: 'CPU properties > General > Web server > Advanced > "Fragment DB start number": choose a number no block uses, then press "Delete blocks" and "Generate blocks" again.',
            });
        }
        else if (fragmentStart < SAFE_FRAGMENT_START) {
            // Not certain — the fragments may fit in the gaps — but the numbering is fragile, and a
            // silent step-over is exactly the kind of thing that costs a day to diagnose later.
            const nearby = [...used]
                .filter((number) => number >= fragmentStart)
                .sort((a, b) => a - b)
                .slice(0, 5);
            add({
                rule: 'fragment_db_number_low',
                severity: 'warning',
                field: 'WebserverFragmentDBStartNumber',
                current: show(fragmentStart),
                message: `${fragmentStart} is below ${SAFE_FRAGMENT_START}, where large projects keep their process DBs.` +
                    (nearby.length > 0
                        ? ` DB ${nearby.join(', ')} sit at or above it, inside the range the fragments are allocated from, so generation may step over them.`
                        : ' No collision was found, but the range is busy enough that one may appear as the project grows.'),
                fix: 'CPU properties > General > Web server > Advanced > "Fragment DB start number": pick a number well clear of the project\'s own DBs.',
            });
        }
    }
    // ------------------------------------------------------------ transport
    if (snapshot.httpsOnly === false) {
        add({
            rule: 'https_only_off',
            severity: 'note',
            field: 'WebserverHttpsOnly',
            current: 'false',
            message: 'Plain HTTP is allowed. Pages work over http, but the JSON-RPC endpoint /api/jsonrpc answers only on ' +
                'https (measured: http returns 400 with an empty body), so a client that tries http there sees a ' +
                'bare failure rather than an auth error.',
        });
    }
    // ------------------------------------------------------------ update behaviour
    // Manual §4.16: user pages are not refreshed by the browser on their own, and the manual's
    // remedy is a <meta http-equiv="refresh">. The CPU's automatic update concerns the system
    // pages; it is checked here only so a report can explain why values look frozen.
    if (snapshot.automaticUpdate === false) {
        add({
            rule: 'automatic_update_off',
            severity: 'warning',
            field: 'WebserverAutomaticUpdate',
            current: 'false',
            message: 'Automatic update is off, so even the system pages stop refreshing. A user page that relies on ' +
                'the server re-reading its tags will show stale values.',
            fix: 'CPU properties > General > Web server > tick "Activate automatic update".',
        });
    }
    else {
        add({
            rule: 'update_interval',
            severity: 'note',
            field: 'WebserverUpdateInterval',
            current: blank(snapshot.updateInterval) ? '(not set)' : `${snapshot.updateInterval} s`,
            message: 'User pages are not reloaded by the browser on their own; the manual\'s remedy is a ' +
                '<meta http-equiv="refresh"> in the page head. Without it a page shows whatever it rendered when opened.',
        });
    }
    // ------------------------------------------------------------ entry page
    const entryPage = snapshot.entryPage;
    if (entryPage !== null && entryPage !== undefined && entryPage !== '0') {
        add({
            rule: 'entry_page_is_system',
            severity: 'note',
            field: 'WebserverEntryPage',
            current: entryPage,
            message: 'A non-default entry page is configured. Switching the start page to the user application (AWP1) also ' +
                'requires the "open user-defined web pages" authorization for the user, and the CPU to be in RUN.',
            fix: 'CPU properties > General > Web server > Entry page: choose "Start page" while testing, and only switch to AWP1 once the page is known to work.',
        });
    }
    // ------------------------------------------------------------ verdict
    const order = { error: 0, warning: 1, note: 2 };
    const sorted = [...findings].sort((left, right) => order[left.severity] - order[right.severity]);
    const errors = sorted.filter((finding) => finding.severity === 'error').length;
    const warnings = sorted.filter((finding) => finding.severity === 'warning').length;
    const worst = errors > 0 ? 'error' : warnings > 0 ? 'warning' : sorted.length > 0 ? 'note' : null;
    let summary;
    if (errors > 0) {
        summary = `${errors} setting(s) block the AWP workflow${warnings > 0 ? `, ${warnings} more will bite later` : ''}.`;
    }
    else if (warnings > 0) {
        summary = `No blocking setting; ${warnings} warning(s) will surface as a failure after download.`;
    }
    else if (sorted.length > 0) {
        summary = 'Every blocking setting is in place; the notes explain what to expect at run time.';
    }
    else {
        summary = 'Every blocking setting is in place.';
    }
    return { ok: errors === 0, worst, findings: sorted, summary };
}
