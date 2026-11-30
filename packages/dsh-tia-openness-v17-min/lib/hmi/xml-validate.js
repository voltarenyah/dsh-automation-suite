/**
 * Pre-import validation of classic-HMI Simatic ML exports (TIA Portal V17 WinCC
 * Comfort / RT Advanced). The HMI counterpart of `lad-validate.ts`, and written
 * to the same rule: **zero reports on the healthy corpus is worth more than one
 * extra rule**.
 *
 * Why it exists: a failed `Import` does not just fail, it poisons the handle
 * chain — every later call on the same objects throws
 * `EngineeringObjectDisposedException` (research report §3.4). Import is also
 * atomic per screen: one bad derived property rejects the whole screen. So the
 * only affordable place to catch these five mistakes is before the file is
 * handed to TIA at all:
 *
 * | Rule | What it catches | TIA's own words |
 * |---|---|---|
 * | `root_object` | a single-tag XML handed to a tag-table import | `out of context for the Simatic ML file containing 'Siemens.Engineering.Hmi.Tag.Tag' root object` |
 * | `unique_ids` | a cloned object that kept its `ID` | `Duplicate Simatic ML ID '1' found at line number 209` |
 * | `screen_number` | a copied screen that kept its `<Number>` | `The screen number '13200' for screen '…' is not unique for this device` |
 * | `faceplate_types` | a `FaceplateTypeName` the project does not have | `Cannot create the 'Hmi.Screen.FaceplateInstance' object with Simatic ML ID '21'` |
 * | `dependent_properties` | a derived property that contradicts its main property | `The dependent property "Height" … The recommended value is "126"` |
 *
 * Everything here is pure text analysis: no filesystem, no TIA Portal, no
 * controller. The tool body does the reading; this module does the judging, so
 * the same code is usable from a unit test, from `hmi_validate`, and from the L2
 * operators later.
 *
 * <b>Public surface for the sibling issues.</b> `src/hmi/xml-validate.ts` is
 * also the place where the shared "how to read an HMI export" helpers live, so
 * `hmi_screen_detail` (#28) and `hmi_cross_check` (#31) do not each re-invent
 * them:
 *
 * * {@link scanXmlTags} — one tokenizer pass with line/column and attributes;
 * * {@link documentObjectTag} — the exported object element (skips
 *   `<Engineering/>` and `<DocumentInfo>`);
 * * {@link readOwnAttributes} / {@link listOwnObjects} — an object's **own**
 *   first `<AttributeList>` only, never a nested one;
 * * {@link readHmiFile} — the whole scan of one file in one call.
 *
 * They are exported on purpose; #31's cross check and #28's screen detail are
 * expected to build on them rather than parse the XML again.
 */
/** The five rules in the order the tool documents them. */
export const HMI_RULES = [
    'root_object',
    'unique_ids',
    'screen_number',
    'faceplate_types',
    'dependent_properties',
];
// ---------------------------------------------------------------- primitives
/** Element names that sit beside the exported object, not inside it. */
const DOCUMENT_LEVEL_NAMES = new Set(['Engineering', 'DocumentInfo']);
/** The root object of a screen-family export, by family. */
const SCREEN_FAMILY_ROOTS = new Map([
    ['Hmi.Screen.Screen', 'screen'],
    ['Hmi.Screen.ScreenPopup', 'pop-up'],
    ['Hmi.Screen.ScreenTemplate', 'screen template'],
    ['Hmi.Screen.ScreenSlidein', 'slide-in'],
]);
/** Roots that are ordinary HMI/PLC exports and never a `root_object` problem. */
const KNOWN_ROOT_PREFIXES = ['Hmi.', 'SW.'];
const MAX_PROBLEMS_DEFAULT = 200;
/** Matches comments, CDATA, processing instructions and elements. */
const TAG_PATTERN = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<(\/?)([A-Za-z_][\w.:-]*)((?:"[^"]*"|'[^']*'|[^>"'])*?)(\/?)>/g;
const ATTRIBUTE_PATTERN = /([A-Za-z_][\w.:-]*)\s*=\s*"([^"]*)"/g;
/** A self-closing simple child, or a `<Name>value</Name>` pair. */
const SIMPLE_CHILD_PATTERN = /<([A-Za-z_][\w.:-]*)(?:"[^"]*"|[^>"'])*?\/>|<([A-Za-z_][\w.:-]*)\s*>([^<]*)<\/\2>/g;
/** A value that is unambiguously a decimal integer (no `1e3`, no `12,5`). */
const INTEGER_PATTERN = /^-?[0-9]+$/;
/** Offsets of every line start in `text`. */
export function lineStartsOf(text) {
    const starts = [0];
    for (let index = 0; index < text.length; index += 1) {
        if (text.charCodeAt(index) === 10)
            starts.push(index + 1);
    }
    return starts;
}
/** 1-based line and column of one offset. */
export function positionAt(starts, offset) {
    let low = 0;
    let high = starts.length - 1;
    while (low < high) {
        const middle = (low + high + 1) >> 1;
        const start = starts[middle];
        if (start === undefined || start > offset)
            high = middle - 1;
        else
            low = middle;
    }
    const start = starts[low] ?? 0;
    return { line: low + 1, column: offset - start + 1 };
}
/** Decodes the five predefined XML entities plus numeric references. */
export function decodeXmlText(value) {
    if (!value.includes('&'))
        return value;
    return value.replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z]+);/g, (whole, entity) => {
        switch (entity) {
            case 'amp':
                return '&';
            case 'lt':
                return '<';
            case 'gt':
                return '>';
            case 'quot':
                return '"';
            case 'apos':
                return "'";
            default:
                break;
        }
        if (entity.startsWith('#x') || entity.startsWith('#X')) {
            const code = Number.parseInt(entity.slice(2), 16);
            return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
        }
        if (entity.startsWith('#')) {
            const code = Number.parseInt(entity.slice(1), 10);
            return Number.isFinite(code) ? String.fromCodePoint(code) : whole;
        }
        return whole;
    });
}
/** Parses the attribute list of one raw tag body. */
export function attributesOf(raw) {
    const attributes = {};
    ATTRIBUTE_PATTERN.lastIndex = 0;
    let match = ATTRIBUTE_PATTERN.exec(raw);
    while (match !== null) {
        const key = match[1];
        const value = match[2];
        if (key !== undefined && value !== undefined)
            attributes[key] = value;
        match = ATTRIBUTE_PATTERN.exec(raw);
    }
    return attributes;
}
/**
 * One tokenizer pass over a document.
 *
 * Comments, processing instructions and CDATA sections are skipped; every
 * element start tag and end tag is returned with its attributes and its
 * 1-based position, so a caller can both walk the tree and point at a line.
 */
export function scanXmlTags(text, starts) {
    const lineStarts = starts ?? lineStartsOf(text);
    const tags = [];
    TAG_PATTERN.lastIndex = 0;
    let match = TAG_PATTERN.exec(text);
    while (match !== null) {
        const name = match[2];
        if (name === undefined) {
            // A comment / PI / CDATA block: nothing to yield.
            match = TAG_PATTERN.exec(text);
            continue;
        }
        const position = positionAt(lineStarts, match.index);
        tags.push({
            name,
            closing: match[1] === '/',
            selfClosing: match[4] === '/',
            attributes: attributesOf(match[3] ?? ''),
            start: match.index,
            end: TAG_PATTERN.lastIndex,
            line: position.line,
            column: position.column,
        });
        match = TAG_PATTERN.exec(text);
    }
    return tags;
}
/**
 * The exported object element: the first child of `<Document>` that is neither
 * `<Engineering/>` nor `<DocumentInfo>`.
 *
 * A TIA XML export is `<Document><Engineering/><DocumentInfo/><the object/>`.
 * Measured on a real export 2026-11-30 (the same rule as the controller's
 * `HmiRootObjectOf`, kept in both places because one side must work without the
 * other).
 *
 * @returns the object's opening tag, or `null` when `<Document>` holds none.
 */
export function documentObjectTag(tags) {
    const stack = [];
    for (const tag of tags) {
        if (tag.closing) {
            stack.pop();
            continue;
        }
        if (stack.length === 1 && stack[0] === 'Document' && !DOCUMENT_LEVEL_NAMES.has(tag.name)) {
            return tag;
        }
        if (!tag.selfClosing)
            stack.push(tag.name);
    }
    return null;
}
/** Parses the simple children of one `<AttributeList>` body. */
function readAttributeBlock(text, blockStart, blockEnd, starts) {
    const attributes = {};
    const body = text.slice(blockStart, blockEnd);
    SIMPLE_CHILD_PATTERN.lastIndex = 0;
    let match = SIMPLE_CHILD_PATTERN.exec(body);
    while (match !== null) {
        const selfClosingName = match[1];
        const pairedName = match[2];
        const name = selfClosingName ?? pairedName;
        const value = selfClosingName === undefined ? decodeXmlText(match[3] ?? '') : '';
        if (name !== undefined && attributes[name] === undefined) {
            const position = positionAt(starts, blockStart + match.index);
            attributes[name] = { value, line: position.line, column: position.column };
        }
        match = SIMPLE_CHILD_PATTERN.exec(body);
    }
    return attributes;
}
/**
 * The own attributes of the object whose opening tag is `tag`.
 *
 * <b>Only the object's first `<AttributeList>` child.</b> A Button's `BackColor`
 * appears three times in a screen: once on the button itself and again inside
 * `RangeAppearanceAnimation/Range` (research report §3.10-D). Matching the
 * enclosing block would silently read the nested one, so this helper walks past
 * the object's own block only and stops at its first `</AttributeList>`.
 */
export function readOwnAttributes(text, tag, tags, starts) {
    // Find the first `<AttributeList>` that is a direct child of `tag`, i.e. the
    // first one met at depth 1 while walking forward from the object.
    let depth = 0;
    let sawObject = false;
    for (const candidate of tags) {
        if (candidate.start < tag.start)
            continue;
        if (!sawObject) {
            sawObject = true; // the object tag itself
            if (candidate.selfClosing)
                return {};
            continue;
        }
        if (candidate.closing) {
            depth -= 1;
            if (depth < 0)
                return {};
            continue;
        }
        if (depth === 0 && candidate.name === 'AttributeList') {
            const close = text.indexOf('</AttributeList>', candidate.end);
            const blockEnd = close === -1 ? candidate.end : close;
            return readAttributeBlock(text, candidate.end, blockEnd, starts);
        }
        if (!candidate.selfClosing)
            depth += 1;
    }
    return {};
}
/**
 * Every object that carries an own `<AttributeList>`, in document order.
 *
 * A single pass: an object is registered the moment its own block opens, so
 * nested objects are never confused with their parents and a 1.2 MB screen is
 * parsed once, not once per control.
 */
export function listOwnObjects(text, tags, starts) {
    const objects = [];
    const stack = [];
    for (const tag of tags) {
        if (tag.closing) {
            stack.pop();
            continue;
        }
        if (tag.name === 'AttributeList') {
            const parent = stack[stack.length - 1];
            if (parent !== undefined && !parent.ownSeen) {
                parent.ownSeen = true;
                const close = text.indexOf('</AttributeList>', tag.end);
                const blockEnd = close === -1 ? tag.end : close;
                const ref = {
                    element: parent.tag.name,
                    id: parent.tag.attributes['ID'],
                    start: parent.tag.start,
                    line: parent.tag.line,
                    column: parent.tag.column,
                    attributes: readAttributeBlock(text, tag.end, blockEnd, starts),
                };
                objects.push(ref);
            }
        }
        if (!tag.selfClosing)
            stack.push({ tag, ownSeen: false });
    }
    return objects;
}
/** Reads and scans one file. */
export function readHmiFile(path, text) {
    const lineStarts = lineStartsOf(text);
    const tags = scanXmlTags(text, lineStarts);
    const objectTag = documentObjectTag(tags);
    const objects = listOwnObjects(text, tags, lineStarts);
    const rootAttributes = objectTag === null ? {} : readOwnAttributes(text, objectTag, tags, lineStarts);
    return {
        path,
        text,
        lineStarts,
        tags,
        objectTag,
        rootObject: objectTag === null ? null : objectTag.name,
        rootAttributes,
        objects,
    };
}
/** The integer an attribute holds, or `null` when it is not a plain integer. */
function integerOf(attributes, name) {
    const attribute = attributes[name];
    if (attribute === undefined)
        return null;
    if (!INTEGER_PATTERN.test(attribute.value.trim()))
        return null;
    return Number.parseInt(attribute.value.trim(), 10);
}
/** `ObjectName` as a label for a message, falling back to the id. */
function objectLabel(ref) {
    const name = ref.attributes['ObjectName']?.value;
    if (name !== undefined && name.length > 0)
        return name;
    return ref.id === undefined ? ref.element : `${ref.element} ${ref.id}`;
}
// -------------------------------------------------------------------- checks
/** `root_object`: the file cannot be imported as the object the caller wants. */
function checkRootObject(file, scan, push) {
    const tag = scan.objectTag;
    if (tag === null) {
        const document = scan.tags.find((candidate) => !candidate.closing && candidate.name === 'Document');
        push({
            file,
            rule: 'root_object',
            line: document?.line ?? 1,
            column: document?.column ?? 1,
            message: '<Document> holds no Simatic ML object element — no `Hmi.*` or `SW.*` child after ' +
                '<Engineering/> and <DocumentInfo/>.',
            suggestion: 'This is not a TIA XML export (or the object element was cut out). Re-export the object from ' +
                'hmi_export and validate that file instead.',
        });
        return;
    }
    if (tag.name === 'Hmi.Tag.Tag') {
        const name = scan.rootAttributes['Name']?.value;
        push({
            file,
            rule: 'root_object',
            line: tag.line,
            column: tag.column,
            message: `The root object is Hmi.Tag.Tag${name === undefined ? '' : ` ("${name}")`}, a single HMI variable. ` +
                "TagTables.Import rejects it with \"Import action was invoked on navigator 'TagTables' which is out of " +
                "context for the Simatic ML file containing 'Siemens.Engineering.Hmi.Tag.Tag' root object\".",
            suggestion: 'This file can only be imported as one variable, never as a table. Export the whole tag table instead ' +
                "(hmi_export with categories: ['tag_tables']) and edit that file: its root object is Hmi.Tag.TagTable, " +
                'and TagTables.Import accepts it.',
        });
        return;
    }
    const known = KNOWN_ROOT_PREFIXES.some((prefix) => tag.name.startsWith(prefix));
    if (!known) {
        push({
            file,
            rule: 'root_object',
            line: tag.line,
            column: tag.column,
            message: `The root object is "${tag.name}", which is not an HMI or Simatic ML object element.`,
            suggestion: 'A TIA XML export names its object element after the Openness type (Hmi.Screen.Screen, Hmi.Tag.TagTable, ' +
                'SW.Blocks.FB, …). Check that this file is the export itself and not a wrapper around it.',
        });
    }
}
/** `unique_ids`: two elements in one file share a Simatic ML `ID`. */
function checkUniqueIds(file, scan, push) {
    const firstSeen = new Map();
    const reported = new Set();
    for (const tag of scan.tags) {
        if (tag.closing)
            continue;
        const id = tag.attributes['ID'];
        if (id === undefined || id.length === 0)
            continue;
        const first = firstSeen.get(id);
        if (first === undefined) {
            firstSeen.set(id, tag);
            continue;
        }
        if (reported.has(id))
            continue;
        reported.add(id);
        push({
            file,
            rule: 'unique_ids',
            line: tag.line,
            column: tag.column,
            message: `Duplicate Simatic ML ID '${id}': <${tag.name}> here repeats the ID first used by ` +
                `<${first.name}> at line ${first.line}. TIA rejects the import with ` +
                `"Duplicate Simatic ML ID '${id}'".`,
            suggestion: `This is what cloning an object without renumbering looks like. Give <${tag.name}> at line ${tag.line} ` +
                'an ID that appears nowhere else in the file (the highest existing ID + 1 is safe; IDs are decimal ' +
                'integers) and check every object you copied, not just this one.',
        });
    }
}
/** `dependent_properties`: a derived property contradicts its main property. */
function checkDependentProperties(file, scan, counters, push) {
    // The rules measured so far. The table is deliberately not exhaustive (see
    // docs/HMI-DEPENDENT-PROPERTIES.md): an unmeasured pair is never guessed.
    for (const ref of scan.objects) {
        if (ref.element === 'Hmi.Screen.Line') {
            counters.lines += 1;
            const height = integerOf(ref.attributes, 'Height');
            const width = integerOf(ref.attributes, 'Width');
            const startTop = integerOf(ref.attributes, 'StartTop');
            const endTop = integerOf(ref.attributes, 'EndTop');
            const startLeft = integerOf(ref.attributes, 'StartLeft');
            const endLeft = integerOf(ref.attributes, 'EndLeft');
            // "Missing = default value", never zero: an omitted attribute means TIA's
            // default was in force when the file was written (§3.10-C), so a derived
            // property that is absent is not a contradiction — it is simply not
            // asserted here. Only "both sides present and different" is a report.
            if (height !== null && startTop !== null && endTop !== null) {
                const recommended = Math.abs(endTop - startTop);
                if (height !== recommended) {
                    push({
                        file,
                        rule: 'dependent_properties',
                        line: ref.line,
                        column: ref.column,
                        message: `The dependent property "Height" of "${objectLabel(ref)}" is ${height} but ` +
                            `abs(EndTop - StartTop) = abs(${endTop} - ${startTop}) = ${recommended}. TIA rejects the whole ` +
                            'screen: \'The dependent property "Height" … has an invalid value. The recommended value is ' +
                            `"${recommended}" because the main property "EndTop" has the value "${endTop}".\'`,
                        suggestion: `Write <Height>${recommended}</Height> on this Line (a Line's height is derived from its two ` +
                            'endpoints; it is not an independent value).',
                    });
                }
            }
            if (width !== null && startLeft !== null && endLeft !== null) {
                const recommended = Math.abs(endLeft - startLeft);
                if (width !== recommended) {
                    push({
                        file,
                        rule: 'dependent_properties',
                        line: ref.line,
                        column: ref.column,
                        message: `The dependent property "Width" of "${objectLabel(ref)}" is ${width} but ` +
                            `abs(EndLeft - StartLeft) = abs(${endLeft} - ${startLeft}) = ${recommended}.`,
                        suggestion: `Write <Width>${recommended}</Width> on this Line (derived from its two endpoints, like Height).`,
                    });
                }
            }
            continue;
        }
        if (ref.element === 'Hmi.Screen.IOField') {
            counters.ioFields += 1;
            const fieldLength = integerOf(ref.attributes, 'FieldLength');
            const pattern = ref.attributes['FormatPattern']?.value;
            // Only a pattern that spells its digits with `?` ties FieldLength to the
            // pattern: `????????` is 8 places. A numeric pattern such as `999.9`
            // carries no `?` and its FieldLength is 5 (measured on 44 such IOFields in
            // the reference project) — 0 `?` does NOT mean "FieldLength must be 0".
            // Anything the corpus does not settle is left to TIA on purpose.
            if (fieldLength !== null && pattern !== undefined && pattern.includes('?')) {
                const recommended = [...pattern].filter((character) => character === '?').length;
                if (fieldLength !== recommended) {
                    push({
                        file,
                        rule: 'dependent_properties',
                        line: ref.line,
                        column: ref.column,
                        message: `The dependent property "FieldLength" of "${objectLabel(ref)}" is ${fieldLength} but ` +
                            `FormatPattern "${pattern}" has ${recommended} '?' placeholder(s). TIA rejects the whole screen: ` +
                            `'The recommended value is "${recommended}" because the main property "FormatPattern" has the ` +
                            `value "${pattern}".'`,
                        suggestion: `Write <FieldLength>${recommended}</FieldLength>, or change <FormatPattern> to a pattern with ` +
                            `${fieldLength} '?' characters — the two must agree.`,
                    });
                }
            }
        }
    }
}
/**
 * Validates a batch of files.
 *
 * Two phases, because three of the five rules are cross-file or need context:
 * phase one scans and runs the per-file rules, phase two compares screen numbers
 * across the batch (and against the numbers an export manifest recorded).
 *
 * @param files - path/text pairs already read from disk.
 * @param options - which rules to run and what context is available.
 * @returns the combined report; `problems` is empty when everything passed.
 */
export function validateHmiFiles(files, options = {}) {
    const requested = options.checks === undefined ? HMI_RULES : options.checks;
    const maxProblems = options.maxProblems !== undefined && options.maxProblems > 0 ? options.maxProblems : MAX_PROBLEMS_DEFAULT;
    const report = {
        files: 0,
        unreadable: 0,
        problems: [],
        truncated: false,
        totalProblems: 0,
        checksRun: [],
        checksSkipped: [],
        problemsByRule: {},
        rootObjects: {},
        screenNumbers: { screens: 0, withNumber: 0, withoutNumber: 0, duplicates: 0, sources: [] },
        faceplateInstances: 0,
        dependentObjects: { lines: 0, ioFields: 0 },
        notes: [],
    };
    const wanted = new Set(requested.filter((rule) => HMI_RULES.includes(rule)));
    const all = [];
    const push = (problem) => {
        all.push(problem);
    };
    // `faceplate_types` cannot run without the project's type list; say so in the
    // report instead of letting a skipped check read as a passed one.
    const faceplateTypes = options.faceplateTypes;
    if (wanted.has('faceplate_types')) {
        if (faceplateTypes === undefined || faceplateTypes === null) {
            report.checksSkipped.push({
                rule: 'faceplate_types',
                reason: 'no faceplate_types_file was given, so "does this project have that faceplate type" cannot be ' +
                    'answered. This check was SKIPPED, not passed: the files were not checked for unknown faceplate ' +
                    'types. Pass the faceplate_types.json that hmi_export writes next to the export tree to enable it.',
            });
            wanted.delete('faceplate_types');
        }
        else if (faceplateTypes.length === 0) {
            report.checksSkipped.push({
                rule: 'faceplate_types',
                reason: 'the faceplate type list is empty, which would report every faceplate instance as unknown. ' +
                    'This check was SKIPPED, not passed — re-run hmi_export without screen filters to write a complete list.',
            });
            wanted.delete('faceplate_types');
        }
    }
    const typeSet = new Set((faceplateTypes ?? []).map((type) => type));
    const numbers = [];
    const knownNumbers = options.knownScreenNumbers ?? [];
    for (const known of knownNumbers) {
        if (!report.screenNumbers.sources.includes(known.source))
            report.screenNumbers.sources.push(known.source);
    }
    for (const file of files) {
        report.files += 1;
        let scan;
        try {
            scan = readHmiFile(file.path, file.text);
        }
        catch {
            report.unreadable += 1;
            continue;
        }
        const root = scan.rootObject ?? '(none)';
        report.rootObjects[root] = (report.rootObjects[root] ?? 0) + 1;
        if (wanted.has('root_object'))
            checkRootObject(file.path, scan, push);
        if (wanted.has('unique_ids'))
            checkUniqueIds(file.path, scan, push);
        if (wanted.has('dependent_properties')) {
            checkDependentProperties(file.path, scan, report.dependentObjects, push);
        }
        if (wanted.has('faceplate_types')) {
            const screenKind = scan.rootObject === null ? undefined : SCREEN_FAMILY_ROOTS.get(scan.rootObject);
            if (screenKind !== undefined) {
                for (const ref of scan.objects) {
                    if (ref.element !== 'Hmi.Screen.FaceplateInstance')
                        continue;
                    const type = ref.attributes['FaceplateTypeName']?.value;
                    if (type === undefined || type.length === 0)
                        continue;
                    report.faceplateInstances += 1;
                    if (typeSet.has(type))
                        continue;
                    push({
                        file: file.path,
                        rule: 'faceplate_types',
                        line: ref.line,
                        column: ref.column,
                        message: `'${objectLabel(ref)}' instance uses faceplate type "${type}", which is not in the type list from ` +
                            `${options.faceplateTypesSource ?? 'faceplate_types_file'}. TIA rejects the import with ` +
                            `"Cannot create the 'Hmi.Screen.FaceplateInstance' object with Simatic ML ID '${ref.id ?? '?'}'" ` +
                            'when the target project has no such faceplate.',
                        suggestion: 'Either target a project that has that faceplate (the type name carries the library, the folder path ' +
                            'and the version — all three must match), or derive the screen from a faceplate the target project ' +
                            'actually contains. Re-run hmi_export on the target project to refresh faceplate_types.json first.',
                    });
                }
            }
        }
        if (wanted.has('screen_number')) {
            const screenKind = scan.rootObject === null ? undefined : SCREEN_FAMILY_ROOTS.get(scan.rootObject);
            if (screenKind !== undefined) {
                report.screenNumbers.screens += 1;
                const numberAttribute = scan.rootAttributes['Number'];
                const number = integerOf(scan.rootAttributes, 'Number');
                if (numberAttribute === undefined || number === null) {
                    // `ExportOptions.None` writes no <Number> at all (measured 2026-11-30):
                    // the file is fine, it just cannot take part in the uniqueness check.
                    report.screenNumbers.withoutNumber += 1;
                    continue;
                }
                report.screenNumbers.withNumber += 1;
                numbers.push({
                    file: file.path,
                    name: scan.rootAttributes['Name']?.value,
                    number,
                    line: numberAttribute.line,
                    column: numberAttribute.column,
                });
            }
        }
    }
    // ---- phase two: screen numbers across the batch and against the manifest
    if (wanted.has('screen_number')) {
        const byNumber = new Map();
        for (const fact of numbers) {
            const bucket = byNumber.get(fact.number);
            if (bucket === undefined)
                byNumber.set(fact.number, [fact]);
            else
                bucket.push(fact);
        }
        for (const [number, bucket] of byNumber) {
            if (bucket.length < 2)
                continue;
            // The same screen exported twice (same declared <Name>) is the same object,
            // not a copied one: only a *different* screen claiming a taken number is a
            // conflict. This is what keeps a re-validated export tree free of reports.
            const firstByNumber = bucket[0];
            if (firstByNumber === undefined)
                continue;
            for (let index = 1; index < bucket.length; index += 1) {
                const other = bucket[index];
                if (other === undefined)
                    continue;
                if (other.name !== undefined && other.name === firstByNumber.name)
                    continue;
                report.screenNumbers.duplicates += 1;
                push({
                    file: other.file,
                    rule: 'screen_number',
                    line: other.line,
                    column: other.column,
                    message: `Screen "${other.name ?? '(unnamed)'}" declares <Number>${number}</Number>, which ` +
                        `"${firstByNumber.name ?? '(unnamed)'}" (${firstByNumber.file}) already uses. TIA rejects the ` +
                        `import: 'The screen number "${number}" for screen "${other.name ?? ''}" is not unique for this device.'`,
                    suggestion: 'Copying a screen copies its number too. Change <Number> to a value no other screen in the device ' +
                        'uses (the manifest of an hmi_export lists every taken number under `screenNumber`), and rename the ' +
                        'screen at the same time — changing only the name is the mistake that produces this error.',
                });
            }
        }
        for (const fact of numbers) {
            for (const known of knownNumbers) {
                if (known.number !== fact.number)
                    continue;
                if (known.name !== undefined && fact.name !== undefined && known.name === fact.name)
                    continue;
                report.screenNumbers.duplicates += 1;
                push({
                    file: fact.file,
                    rule: 'screen_number',
                    line: fact.line,
                    column: fact.column,
                    message: `Screen "${fact.name ?? '(unnamed)'}" declares <Number>${fact.number}</Number>, which is already ` +
                        `taken according to ${known.source}${known.name === undefined ? '' : ` (screen "${known.name}")`}.`,
                    suggestion: 'Pick a number that no screen of the target device uses yet; the export manifest lists them all.',
                });
            }
        }
        if (report.screenNumbers.withoutNumber > 0) {
            report.notes.push(`${report.screenNumbers.withoutNumber} of ${report.screenNumbers.screens} screen file(s) carry no ` +
                '<Number> element, so their screen number could not be checked: ExportOptions.None never writes one ' +
                '(only WithDefaults does). Export with export_options: with_defaults to make the number visible, or ' +
                'keep in mind that a copied screen without <Number> takes its number from judgment of TIA, not from ' +
                'this file.');
        }
    }
    report.checksRun = HMI_RULES.filter((rule) => wanted.has(rule) && !report.checksSkipped.some((skipped) => skipped.rule === rule));
    for (const problem of all) {
        report.problemsByRule[problem.rule] = (report.problemsByRule[problem.rule] ?? 0) + 1;
    }
    report.totalProblems = all.length;
    report.problems = all.slice(0, maxProblems);
    report.truncated = all.length > report.problems.length;
    return report;
}
/** Convenience wrapper for one file, used by tests and by single-file callers. */
export function validateHmiFile(file, text, options = {}) {
    return validateHmiFiles([{ path: file, text }], options);
}
/**
 * One line per distinct rule, for a summary a model can act on.
 *
 * @param problems - the reports of a {@link HmiValidateReport}.
 * @returns e.g. `unique_ids: 2, screen_number: 1`, or `none`.
 */
export function problemCounts(problems) {
    const counts = new Map();
    for (const problem of problems)
        counts.set(problem.rule, (counts.get(problem.rule) ?? 0) + 1);
    if (counts.size === 0)
        return 'none';
    return [...counts.entries()].map(([rule, count]) => `${rule}: ${count}`).join(', ');
}
