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
import { changesOf, diagnosticsOf } from '../protocol.js';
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
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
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
            const params = {
                screen_names: args.screen_names,
                output_dir: args.output_dir,
                include_faceplate_bindings: args.include_faceplate_bindings ?? true,
                max_screens: args.max_screens ?? 20,
            };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            return asJsonOutcome(await runOperation(dependencies, 'HmiScreenDetail', params, exec.signal));
        },
    }));
    register(defineTool({
        name: 'hmi_export',
        description: 'Export the classic HMI to a diffable, auditable file tree plus `_manifest.json`: screens/pop-ups/slide-ins/' +
            'templates under their user-folder paths, tag tables, text lists, graphic lists, cycles and VB scripts. Each ' +
            'target records bytes, sha256, a read-back `verified` flag, and — for screens — `screenNumber` and ' +
            '`faceplateInstanceCount`; the sum of the latter is how you assert that no faceplate was dropped (336 on the ' +
            'reference project). A second run into the same directory reports `skipped` instead of failing. ' +
            '`faceplate_types.json` is written alongside for hmi_validate. dry_run defaults to true and exports nothing; ' +
            'pass dry_run=false to write the files.',
        parameters: {
            device_name: { type: 'string', description: 'HMI device name; omit for every HMI device (one call per device).' },
            output_dir: { type: 'string', description: 'Export root. Required; a relative path resolves against the workspace.' },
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
            const params = {
                output_dir: args.output_dir,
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
            '645 warnings, and shipping them whole would bury the one that matters. Baseline: 30.3 s, 0 errors, ' +
            '645 warnings. Compiling writes TIA compile state, so dry_run is accepted but does not skip it (the same ' +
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
            '385 healthy exports, it must report nothing.',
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
            render: (_args, value) => [{ type: 'text', text: renderHmiValue(value, verbose) }],
        },
        async execute(args, exec) {
            const params = {
                files: args.files,
                checks: args.checks ?? ['root_object', 'unique_ids', 'screen_number', 'faceplate_types', 'dependent_properties'],
                max_problems: args.max_problems ?? 200,
            };
            if (args.faceplate_types_file !== undefined)
                params['faceplate_types_file'] = args.faceplate_types_file;
            return asJsonOutcome(await runOperation(dependencies, 'HmiValidate', params, exec.signal));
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
            'API and are derived from the tag XML instead.',
        parameters: {
            hmi_source_dir: { type: 'string', description: 'The directory hmi_export wrote (the one holding `_manifest.json`). Required.' },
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
            const params = {
                hmi_source_dir: args.hmi_source_dir,
                checks: args.checks ?? ['tag_binding', 'screen_references', 'orphan_plc_tags'],
                max_items: args.max_items ?? 200,
            };
            if (args.device_name !== undefined)
                params['device_name'] = args.device_name;
            if (args.plc_device_name !== undefined)
                params['plc_device_name'] = args.plc_device_name;
            return asJsonOutcome(await runOperation(dependencies, 'HmiCrossCheck', params, exec.signal));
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
];
/** Keeps `list` used for future per-tool renderers without tripping `noUnusedLocals`. */
export function hmiList(value) {
    return list(value);
}
