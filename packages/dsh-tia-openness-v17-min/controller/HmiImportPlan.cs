using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Globalization;
using System.IO;
using System.Text;
using System.Xml.Linq;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>
    /// L2-a import plan: everything <c>HmiImport</c> can decide **without** a TIA Portal.
    ///
    /// <para><b>Why this file has no Openness type.</b> Same reason as <see cref="HmiExportPlan"/>:
    /// a file that references <c>Siemens.Engineering.*</c> cannot be compiled on a bare checkout,
    /// so its contract can only ever be proven by a real import. Keeping the XML surgery here lets
    /// <c>test/30-hmi-import.test.mjs</c> compile this very file with <c>csc.exe</c> and assert the
    /// three rules that decide whether an import succeeds:</para>
    ///
    /// <list type="number">
    ///   <item><b>the root object picks the family</b> — a <c>Hmi.Tag.Tag</c> handed to a tag-table
    ///   import is refused by TIA ("out of context … root object"), so the plan refuses it first;</item>
    ///   <item><b>a copy must change two things</b> — the declared <c>&lt;Name&gt;</c> <i>and</i> the
    ///   screen <c>&lt;Number&gt;</c>; renaming alone dies with "screen number … is not unique"
    ///   (measured, research report §3.9);</item>
    ///   <item><b>only the object's own <c>&lt;AttributeList&gt;</c> is touched</b> — a Button's
    ///   <c>BackColor</c> also appears inside its <c>RangeAppearanceAnimation</c>, so a descendant
    ///   search would rewrite somebody else's property.</item>
    /// </list>
    ///
    /// <para><b>What it deliberately does not do.</b> It never edits a control's geometry or a tag
    /// binding: those are L2-a <i>operators</i>, which run on the caller's own XML before this
    /// planner sees it. This planner only answers "where does this file go, and what must its
    /// identity be so TIA accepts it".</para>
    /// </summary>
    internal static class HmiImportPlan
    {
        // ------------------------------------------------------------------ constants

        /// <summary>Hard ceiling on one import call. The reference project exports 406 files.</summary>
        public const int DefaultMaxFiles = 2000;

        public const string ImportOptionNone = "none";
        public const string ImportOptionOverride = "override";

        public const string NumberKeep = "keep";
        public const string NumberNextFree = "next_free";

        /// <summary>Categories in tree order, the same names <c>hmi_export</c> uses.</summary>
        public static readonly string[] Categories =
        {
            "screens", "popups", "slideins", "templates",
            "tag_tables", "text_lists", "graphic_lists", "cycles", "scripts",
        };

        /// <summary>Root element of each family, taken from measured exports.</summary>
        private static readonly Dictionary<string, string> RootByCategory = new Dictionary<string, string>(StringComparer.Ordinal)
        {
            { "screens", "Hmi.Screen.Screen" },
            { "popups", "Hmi.Screen.ScreenPopup" },
            { "slideins", "Hmi.Screen.ScreenSlidein" },
            { "templates", "Hmi.Screen.ScreenTemplate" },
            { "tag_tables", "Hmi.Tag.TagTable" },
            { "text_lists", "Hmi.TextGraphicList.TextList" },
            { "graphic_lists", "Hmi.TextGraphicList.GraphicList" },
            { "cycles", "Hmi.Cycle.Cycle" },
            { "scripts", "Hmi.RuntimeScripting.VBScript" },
        };

        /// <summary>
        /// Root objects TIA accepts as "one importable object" even though this planner has no
        /// family for them. They are listed so the refusal can name what it got instead of saying
        /// "unknown" — a single-tag export is the mistake that actually happens.
        /// </summary>
        private static readonly HashSet<string> KnownButUnsupportedRoots = new HashSet<string>(StringComparer.Ordinal)
        {
            "Hmi.Tag.Tag",
            "Hmi.Communication.Connection",
            "Hmi.Faceplate.FaceplateLibraryTypeVersion",
            "Hmi.Screen.ScreenGlobalElements",
            "Hmi.Screen.ScreenOverview",
            "Hmi.Screen.ScreenLayer",
        };

        // ------------------------------------------------------------------ facts

        /// <summary>One file the caller asked to import, with everything the plan learned about it.</summary>
        internal sealed class FileFacts
        {
            /// <summary>Absolute path of the caller's file. Never modified.</summary>
            public string Source;

            /// <summary>Absolute path of the rewritten copy that is actually handed to Openness.</summary>
            public string Staged;

            public string RootObject;
            public string Category;

            /// <summary>The declared name in the source XML; null when it carries none.</summary>
            public string DeclaredName;

            /// <summary>The name written into the staged copy.</summary>
            public string Name;

            /// <summary>Screen number in the source XML; null when the family has none.</summary>
            public int? Number;

            /// <summary>Screen number written into the staged copy.</summary>
            public int? NewNumber;

            /// <summary><c>create</c> or <c>override</c>.</summary>
            public string Action;

            /// <summary>Why this file was refused, or null when it is importable.</summary>
            public string Problem;
        }

        /// <summary>Everything one call needs to run.</summary>
        internal sealed class PlanRequest
        {
            public List<string> Sources = new List<string>();
            public string ImportOptionName = ImportOptionNone;
            public string NumberStrategy = NumberKeep;
            public string NameSuffix = string.Empty;
            public string StagingDir;

            /// <summary>Names already in the project, per category, so a collision is caught before TIA sees it.</summary>
            public Dictionary<string, HashSet<string>> Existing =
                new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);

            /// <summary>The number source for <see cref="NumberNextFree"/>; null uses <c>max + 1</c>.</summary>
            public int? PreferredNumber;

            /// <summary>Numbers the caller's project already uses across every screen family.</summary>
            public List<int> NumbersInUse = new List<int>();

            public int MaxFiles = DefaultMaxFiles;
        }

        // ------------------------------------------------------------------ entry point

        /// <summary>
        /// Expands directories, reads every file, and decides identity + action for each one.
        ///
        /// Returns the plan even when some files are refused: a refusal is a row in the result, not
        /// an exception, because one bad file must not hide the 400 good ones (the same rule
        /// <c>hmi_export</c> follows for one refused export).
        /// </summary>
        public static List<FileFacts> PlanImport(PlanRequest request, out List<string> notes)
        {
            notes = new List<string>();
            List<FileFacts> plan = new List<FileFacts>();
            List<string> files = ExpandSources(request.Sources, notes);
            if (files.Count > request.MaxFiles)
            {
                notes.Add("Refused the whole batch: " + files.Count + " files exceed the ceiling of "
                    + request.MaxFiles + ".");
                return plan;
            }

            HashSet<int> used = new HashSet<int>();
            foreach (int number in request.NumbersInUse) used.Add(number);
            int nextFree = request.PreferredNumber.HasValue
                ? request.PreferredNumber.Value
                : (used.Count == 0 ? 1 : Highest(used) + 1);
            bool overrideWanted = string.Equals(request.ImportOptionName, ImportOptionOverride, StringComparison.Ordinal);

            HashSet<string> claimedNames = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string source in files)
            {
                FileFacts facts = new FileFacts();
                facts.Source = source;
                try
                {
                    ReadInto(facts, source);
                }
                catch (Exception ex)
                {
                    facts.Problem = "Unreadable XML: " + ex.Message;
                    plan.Add(facts);
                    continue;
                }

                if (facts.Problem != null)
                {
                    plan.Add(facts);
                    continue;
                }

                // Identity: a copy gets a suffix, and a screen gets a number no other screen holds.
                string wantedName = string.IsNullOrEmpty(facts.DeclaredName)
                    ? null
                    : facts.DeclaredName + (request.NameSuffix ?? string.Empty);
                facts.Name = wantedName;

                HashSet<string> existing;
                if (!request.Existing.TryGetValue(facts.Category, out existing)) existing = null;
                bool nameTaken = wantedName != null && (
                    (existing != null && existing.Contains(wantedName)) || claimedNames.Contains(facts.Category + "/" + wantedName));
                facts.Action = nameTaken && overrideWanted ? ImportOptionOverride : "create";
                if (nameTaken && !overrideWanted)
                {
                    facts.Problem = "'" + wantedName + "' already exists in this project; pass import_options 'override' to replace it, "
                        + "or a name_suffix to import it as a copy.";
                    plan.Add(facts);
                    continue;
                }
                if (wantedName != null) claimedNames.Add(facts.Category + "/" + wantedName);

                if (IsScreenFamily(facts.Category) && IsScreenNumberCategory(facts.Category))
                {
                    bool renumber = string.Equals(request.NumberStrategy, NumberNextFree, StringComparison.Ordinal);
                    if (renumber)
                    {
                        // `next_free` must write a number EVEN WHEN the source carries none. A `none`
                        // export never contains `<Number>` (measured: 147 screens exported with
                        // ExportOptions.None, zero `<Number>` elements), so keying the allocation on
                        // "the file has a number" would silently skip the one case a copy needs it
                        // most — and TIA would then pick the number, or refuse the duplicate.
                        while (used.Contains(nextFree)) nextFree++;
                        facts.NewNumber = nextFree;
                        used.Add(nextFree);
                    }
                    else if (facts.Number.HasValue)
                    {
                        facts.NewNumber = facts.Number;
                        // "keep" is only honest when the number is actually free in this project.
                        if (used.Contains(facts.Number.Value) && facts.Action != ImportOptionOverride)
                        {
                            facts.Problem = "screen number " + facts.Number.Value + " is already used by this device; pass "
                                + "screen_number 'next_free' to import this file as a copy.";
                            plan.Add(facts);
                            continue;
                        }
                        used.Add(facts.Number.Value);
                    }
                    // else: `keep` on a file with no <Number> writes nothing and lets TIA assign one.
                }

                plan.Add(facts);
            }

            // Staging happens after every identity decision, so a refused file never writes anything.
            foreach (FileFacts facts in plan)
            {
                if (facts.Problem != null) continue;
                try
                {
                    facts.Staged = Stage(facts, request.StagingDir);
                }
                catch (Exception ex)
                {
                    facts.Problem = "Could not write the staged copy: " + ex.Message;
                }
            }
            return plan;
        }

        // ------------------------------------------------------------------ reading

        private static void ReadInto(FileFacts facts, string source)
        {
            XDocument document = XDocument.Load(source, LoadOptions.None);
            XElement objectElement = ObjectElement(document);
            if (objectElement == null)
            {
                facts.Problem = "No object element: the document has no child besides Engineering/DocumentInfo.";
                return;
            }

            facts.RootObject = objectElement.Name.LocalName;
            string category = CategoryOfRoot(facts.RootObject);
            if (category == null)
            {
                facts.Problem = KnownButUnsupportedRoots.Contains(facts.RootObject)
                    ? "Root object '" + facts.RootObject + "' is not importable through this tool: "
                        + "a single tag and a single connection come out of an export but cannot be handed back to an import. "
                        + "Export and import whole tables instead."
                    : "Root object '" + facts.RootObject + "' is not a classic-HMI object this tool imports.";
                return;
            }

            facts.Category = category;
            XElement attributes = OwnAttributeList(objectElement);
            facts.DeclaredName = AttributeValue(attributes, "Name");
            if (string.IsNullOrEmpty(facts.DeclaredName))
            {
                facts.Problem = "The object carries no <Name> in its own <AttributeList>; TIA cannot create it.";
                return;
            }

            if (IsScreenNumberCategory(category))
            {
                string raw = AttributeValue(attributes, "Number");
                int parsed;
                if (raw != null && int.TryParse(raw, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                {
                    facts.Number = parsed;
                }
                else
                {
                    // Pop-ups, slide-ins and templates really have no number (measured on 114 pop-ups:
                    // `<Number>` occurs 0 times even with WithDefaults). Only a missing number on a
                    // `screens` object is a defect, and that one TIA rejects on its own.
                    facts.Number = null;
                }
            }
        }

        // ------------------------------------------------------------------ staging

        /// <summary>
        /// Writes the copy Openness will import, with the identity changes applied to the object's
        /// own attributes only. The caller's file is opened read-only and never rewritten.
        /// </summary>
        private static string Stage(FileFacts facts, string stagingDir)
        {
            XDocument document = XDocument.Load(facts.Source, LoadOptions.None);
            XElement objectElement = ObjectElement(document);
            XElement attributes = OwnAttributeList(objectElement);
            if (attributes == null) throw new InvalidOperationException("the object has no <AttributeList>");

            SetAttribute(attributes, "Name", facts.Name);
            if (facts.NewNumber.HasValue && IsScreenNumberCategory(facts.Category))
            {
                SetAttribute(attributes, "Number", facts.NewNumber.Value.ToString(CultureInfo.InvariantCulture));
            }

            string directory = stagingDir;
            if (string.IsNullOrEmpty(directory))
                directory = Path.Combine(Path.GetTempPath(), "tia-hmi-import");
            Directory.CreateDirectory(directory);

            string fileName = SafeFileName(facts.Category + "__" + facts.Name) + ".xml";
            string path = Path.Combine(directory, fileName);
            // Never overwrite a staged file from a previous run with the same target: Openness reads
            // the file synchronously, but a stale copy with a different body is a silent wrong import.
            if (File.Exists(path)) File.Delete(path);
            document.Save(path, SaveOptions.None);
            return path;
        }

        // ------------------------------------------------------------------ helpers

        /// <summary>The object element: the first child of &lt;Document&gt; that is not metadata.</summary>
        public static XElement ObjectElement(XDocument document)
        {
            XElement root = document.Root;
            if (root == null) return null;
            foreach (XElement child in root.Elements())
            {
                string name = child.Name.LocalName;
                if (string.Equals(name, "Engineering", StringComparison.Ordinal)) continue;
                if (string.Equals(name, "DocumentInfo", StringComparison.Ordinal)) continue;
                return child;
            }
            return null;
        }

        /// <summary>
        /// The object's own first <c>&lt;AttributeList&gt;</c> child.
        ///
        /// "Own" is the point: the same attribute name appears repeatedly deeper inside a screen (a
        /// Button's BackColor also occurs in its <c>RangeAppearanceAnimation</c>), so a descendant
        /// search would read — and rewrite — somebody else's property.
        /// </summary>
        public static XElement OwnAttributeList(XElement element)
        {
            if (element == null) return null;
            foreach (XElement child in element.Elements())
            {
                if (string.Equals(child.Name.LocalName, "AttributeList", StringComparison.Ordinal)) return child;
            }
            return null;
        }

        /// <summary>The value of one direct child of an attribute list, or null.</summary>
        public static string AttributeValue(XElement attributeList, string name)
        {
            if (attributeList == null) return null;
            foreach (XElement child in attributeList.Elements())
            {
                if (string.Equals(child.Name.LocalName, name, StringComparison.Ordinal)) return child.Value;
            }
            return null;
        }

        /// <summary>Sets a direct child of an attribute list, creating it when absent.</summary>
        public static void SetAttribute(XElement attributeList, string name, string value)
        {
            if (attributeList == null) return;
            foreach (XElement child in attributeList.Elements())
            {
                if (!string.Equals(child.Name.LocalName, name, StringComparison.Ordinal)) continue;
                child.Value = value;
                return;
            }
            attributeList.Add(new XElement(XName.Get(name, attributeList.Name.NamespaceName), value));
        }

        /// <summary>Category that owns a root element, or null when this tool does not import it.</summary>
        public static string CategoryOfRoot(string rootObject)
        {
            if (rootObject == null) return null;
            foreach (KeyValuePair<string, string> pair in RootByCategory)
            {
                if (string.Equals(pair.Value, rootObject, StringComparison.Ordinal)) return pair.Key;
            }
            return null;
        }

        /// <summary>The root element a category must carry; used to phrase the refusal.</summary>
        public static string RootOfCategory(string category)
        {
            string root;
            return RootByCategory.TryGetValue(category, out root) ? root : null;
        }

        public static bool IsScreenFamily(string category)
        {
            return string.Equals(category, "screens", StringComparison.Ordinal)
                || string.Equals(category, "popups", StringComparison.Ordinal)
                || string.Equals(category, "slideins", StringComparison.Ordinal)
                || string.Equals(category, "templates", StringComparison.Ordinal);
        }

        /// <summary>
        /// Only the <c>screens</c> family carries a <c>&lt;Number&gt;</c>. A pop-up claiming a number
        /// is a defect, not a legitimate input (measured: 114 pop-ups, zero <c>&lt;Number&gt;</c>).
        /// </summary>
        public static bool IsScreenNumberCategory(string category)
        {
            return string.Equals(category, "screens", StringComparison.Ordinal);
        }

        /// <summary>Expands directories recursively into XML files, sorted so the plan is stable.</summary>
        public static List<string> ExpandSources(IList<string> sources, List<string> notes)
        {
            List<string> files = new List<string>();
            HashSet<string> seen = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            foreach (string raw in sources ?? new List<string>())
            {
                if (string.IsNullOrWhiteSpace(raw)) continue;
                string path = Path.GetFullPath(raw.Trim().Trim('"'));
                if (Directory.Exists(path))
                {
                    List<string> found = new List<string>(Directory.GetFiles(path, "*.xml", SearchOption.AllDirectories));
                    found.Sort(StringComparer.OrdinalIgnoreCase);
                    foreach (string file in found)
                    {
                        // The manifest and the faceplate roster of an export tree are data, not screens.
                        string leaf = Path.GetFileName(file);
                        if (string.Equals(leaf, "_manifest.json", StringComparison.OrdinalIgnoreCase)) continue;
                        if (seen.Add(file)) files.Add(file);
                    }
                    continue;
                }
                if (!File.Exists(path))
                {
                    if (notes != null) notes.Add("Skipped '" + raw + "': no such file or directory.");
                    continue;
                }
                if (seen.Add(path)) files.Add(path);
            }
            return files;
        }

        private static int Highest(IEnumerable<int> values)
        {
            int highest = int.MinValue;
            foreach (int value in values)
            {
                if (value > highest) highest = value;
            }
            return highest;
        }

        /// <summary>A name safe on Windows; the staged copy only needs to be unique and readable.</summary>
        public static string SafeFileName(string name)
        {
            if (string.IsNullOrEmpty(name)) return "object";
            char[] invalid = Path.GetInvalidFileNameChars();
            StringBuilder builder = new StringBuilder(name.Length);
            foreach (char c in name)
            {
                bool bad = false;
                foreach (char badChar in invalid)
                {
                    if (c == badChar) { bad = true; break; }
                }
                builder.Append(bad ? '_' : c);
            }
            string cleaned = builder.ToString().Trim();
            if (cleaned.Length == 0) return "object";
            if (cleaned.Length > 120) cleaned = cleaned.Substring(0, 120);
            return cleaned;
        }

        /// <summary>The response body, keyed exactly like the export tool's.</summary>
        public static OrderedDictionary BuildData(PlanRequest request, IList<FileFacts> plan, bool dryRun, long durationMs)
        {
            int importable = 0, refused = 0, overrides = 0;
            OrderedDictionary counts = new OrderedDictionary();
            List<object> rows = new List<object>();
            List<object> failures = new List<object>();
            foreach (FileFacts facts in plan)
            {
                if (facts.Problem != null)
                {
                    refused++;
                    OrderedDictionary failure = new OrderedDictionary();
                    failure["file"] = facts.Source;
                    failure["message"] = facts.Problem;
                    failures.Add(failure);
                    continue;
                }
                importable++;
                if (string.Equals(facts.Action, ImportOptionOverride, StringComparison.Ordinal)) overrides++;
                int current;
                object seen = counts[facts.Category];
                current = seen is int ? (int)seen : 0;
                counts[facts.Category] = current + 1;

                OrderedDictionary row = new OrderedDictionary();
                row["file"] = facts.Source;
                row["category"] = facts.Category;
                row["rootObject"] = facts.RootObject;
                row["declaredName"] = facts.DeclaredName;
                row["name"] = facts.Name;
                row["renamed"] = !string.Equals(facts.DeclaredName, facts.Name, StringComparison.Ordinal);
                row["screenNumber"] = facts.Number.HasValue ? (object)facts.Number.Value : null;
                row["newScreenNumber"] = facts.NewNumber.HasValue ? (object)facts.NewNumber.Value : null;
                row["renumbered"] = facts.Number.HasValue && facts.NewNumber.HasValue && facts.Number.Value != facts.NewNumber.Value;
                row["action"] = facts.Action;
                row["staged"] = facts.Staged;
                rows.Add(row);
            }

            OrderedDictionary summary = new OrderedDictionary();
            summary["planned"] = plan.Count;
            summary["importable"] = importable;
            summary["refused"] = refused;
            summary["override"] = overrides;
            summary["durationMs"] = durationMs;

            OrderedDictionary data = new OrderedDictionary();
            data["importOptions"] = request.ImportOptionName;
            data["screenNumberStrategy"] = request.NumberStrategy;
            data["nameSuffix"] = request.NameSuffix ?? string.Empty;
            data["dryRun"] = dryRun;
            data["counts"] = counts;
            data["summary"] = summary;
            data["files"] = rows;
            data["filesTotal"] = rows.Count;
            data["failures"] = failures;
            data["failuresTotal"] = failures.Count;
            data["note"] = dryRun
                ? "Plan only: the files were read and the identity changes decided, but nothing was imported. "
                    + "A staged copy of each importable file was written so the caller can inspect exactly what TIA would receive."
                : "Imported. The staged copies are what TIA received; the caller's files were never modified.";
            return data;
        }
    }
}
