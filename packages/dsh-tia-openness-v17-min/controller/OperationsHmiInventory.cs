using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.Xml.Linq;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.Hmi.Tag;

namespace TiaOpennessV17Min.Controller
{
    internal sealed partial class OpennessOperations
    {
        // --------------------------------------------------------------- inventory constants

        /// <summary>
        /// The <c>include</c> values <c>hmi_inventory</c> accepts, in documentation order.
        ///
        /// <para>The names are the tool's parameter vocabulary, not the response keys: the
        /// parameter says <c>tags</c> / <c>graphics</c> / <c>text_lists</c> (what a caller thinks
        /// in) while the response keeps the HMI-PLAN §3.2 key names (<c>tagTables</c> /
        /// <c>graphicLists</c> / <c>textLists</c>). One translation table
        /// (<see cref="HmiInventoryFamilyKey"/>) is the only place the two meet.</para>
        ///
        /// <para><c>faceplates</c> is the tenth value: faceplate instances have no object-model
        /// type at all, so counting them means exporting every screen once to a reused temporary
        /// file. It is on by default because the faceplate total (336 over 142 screens on the
        /// reference project) is the one number that proves an inventory saw the real HMI, and
        /// dropping the value is how a caller asks for a pure-metadata answer instead.</para>
        /// </summary>
        private static readonly string[] HmiInventoryIncludeNames =
        {
            "screens", "popups", "slideins", "templates", "tags", "text_lists", "graphics", "cycles", "scripts",
            "faceplates",
        };

        /// <summary>The response key of one <c>include</c> value (HMI-PLAN §3.2 spells them).</summary>
        private static string HmiInventoryFamilyKey(string include)
        {
            if (string.Equals(include, "tags", StringComparison.Ordinal)) return "tagTables";
            if (string.Equals(include, "text_lists", StringComparison.Ordinal)) return "textLists";
            if (string.Equals(include, "graphics", StringComparison.Ordinal)) return "graphicLists";
            return include;
        }

        /// <summary>
        /// The sentence that stops <c>connections</c> from being read as a failure.
        ///
        /// <c>hmi.Connections</c> is empty on a project whose 1891 HMI tags all point at
        /// <c>HMI_Liaison_1</c> (research report §1.1): the API composition does not carry
        /// integrated connections at all. The count is therefore a fact about the API, and the
        /// names have to be derived from exported tag XML (the L1 cross-check does that).
        /// </summary>
        private const string HmiConnectionsNote =
            "Integrated connections are not enumerable through the Openness API. 0 means 'the API composition is empty', "
                + "not 'the HMI has no connection': the reference project's 1891 tags all point at HMI_Liaison_1 in the "
                + "tag XML. Derive connection names and HMI-tag -> PLC-tag bindings from the exported tag XML "
                + "(<Connection> / <ControllerTag>) instead, for example with hmi_cross_check.";

        /// <summary>Name of the one reused scratch file of a faceplate scan.</summary>
        private const string HmiFaceplateScanFileName = "_faceplate_scan.xml";

        // --------------------------------------------------------------- HmiInventory

        /// <summary>
        /// L0 read-only inventory (issue #28): the metadata of every HMI device without writing a
        /// single file into the project.
        ///
        /// <para>This operation exists because "how big is this HMI" must never cost a 59 MB
        /// export: a full export of the reference project takes 52 s and writes 385 files, while
        /// every count but the faceplate total comes from the object model in seconds.</para>
        ///
        /// <para>The one exception is the faceplate total, and it is opt-out: instances exist only
        /// inside screen XML (the object model has no such type), so <c>faceplates</c> in
        /// <c>include</c> exports each screen of the <c>screens</c> family to one reused temporary
        /// file and counts the elements. The baseline (336 instances over 142 screens) is defined
        /// over that family, so the other three families are counted but deliberately not scanned —
        /// scanning them would move the number away from the figure it is checked against.</para>
        /// </summary>
        private JsonObject HmiInventory(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            List<string> include = p.EnumList("include", HmiInventoryIncludeNames);
            if (include.Count == 0)
            {
                foreach (string name in HmiInventoryIncludeNames) include.Add(name);
            }
            bool recursive = p.Bool("recursive", true);
            int maxItems = p.Int("max_items", HmiDefaultMaxItems);
            if (maxItems <= 0) maxItems = HmiDefaultMaxItems;
            string requestedDevice = p.String("device_name", null);
            bool wantFaceplates = include.Contains("faceplates");

            // Every Openness call can throw EngineeringObjectDisposedException, so the device tree
            // is re-read for this request instead of reusing a cached handle. When the caller named
            // one device, ReparseHmiTarget is that re-read and it also produces the ambiguity error;
            // without a name, ListHmiTargets *is* the fresh walk.
            List<HmiTargetRef> targets = new List<HmiTargetRef>();
            if (string.IsNullOrWhiteSpace(requestedDevice))
            {
                targets = _host.ListHmiTargets();
            }
            else
            {
                List<HmiTargetRef> all = _host.ListHmiTargets();
                if (all.Count > 0) targets.Add(_host.ReparseHmiTarget(requestedDevice, null));
                else targets = all;
            }

            JsonObject data = new JsonObject();
            data.Add("include", include);
            data.Add("recursive", recursive);
            data.Add("maxItems", maxItems);

            if (targets.Count == 0)
            {
                // A PLC-only project is a legitimate input to a read-only inventory. This is the
                // one place where "no HMI" must not be an error, so it is answered with an empty
                // device list plus the sentence that says why.
                data.Add("devices", new List<JsonObject>());
                data.Add("count", 0);
                data.Add("totals", JsonObject.Of(
                    "devices", 0,
                    "screens", 0, "popups", 0, "slideins", 0, "templates", 0,
                    "tagTables", 0, "tags", 0,
                    "textLists", 0, "graphicLists", 0, "cycles", 0, "scripts", 0,
                    "faceplateInstances", wantFaceplates ? (object)0 : null,
                    "faceplateScreens", wantFaceplates ? (object)0 : null));
                data.Add("explanation",
                    "The open project contains no classic WinCC HMI software: no device exposes an HmiTarget"
                        + (string.IsNullOrWhiteSpace(requestedDevice)
                            ? string.Empty
                            : " (requested device " + Text.Quote(requestedDevice) + ")")
                        + ". A PLC-only project is a normal input to hmi_inventory, so this is an empty result and not a "
                        + "failure. Open a project that contains an HMI device to get a non-empty inventory.");
                log.Info("The open project contains no HMI software; hmi_inventory returned an empty device list.");
                return data;
            }

            List<JsonObject> devices = new List<JsonObject>();
            int totalScreens = 0, totalPopups = 0, totalSlideins = 0, totalTemplates = 0;
            int totalTagTables = 0, totalTags = 0, totalTextLists = 0, totalGraphicLists = 0;
            int totalCycles = 0, totalScripts = 0;
            int? totalFaceplates = wantFaceplates ? (int?)0 : null;
            int? totalFaceplateScreens = wantFaceplates ? (int?)0 : null;

            foreach (HmiTargetRef target in targets)
            {
                JsonObject device = new JsonObject();
                device.Add("device", target.DeviceName);
                device.Add("software", target.SoftwareName);

                // The panel type is copied from DeviceItem.TypeIdentifier, never guessed: an empty
                // string plus a diagnostic is the honest answer when TIA reports none.
                string typeIdentifier = target.DeviceTypeIdentifier;
                if (string.IsNullOrEmpty(typeIdentifier))
                {
                    device.Add("typeIdentifier", string.Empty);
                    log.Warning("TIA reported no DeviceItem.TypeIdentifier for " + Text.Quote(target.DisplayName)
                        + "; the typeIdentifier field is empty rather than inferred.");
                }
                else
                {
                    device.Add("typeIdentifier", typeIdentifier);
                }

                // One tree walk per device, partitioned afterwards: the four screen families and
                // the faceplate scan all read the same 268-object tree, and re-walking it five
                // times per device would be five enumerations of Openness objects for one answer.
                bool needScreens = include.Contains("screens") || include.Contains("popups")
                    || include.Contains("slideins") || include.Contains("templates") || wantFaceplates;
                List<HmiScreenRef> screensOfDevice = needScreens
                    ? CollectHmiScreens(target, recursive)
                    : new List<HmiScreenRef>();

                if (include.Contains("screens"))
                {
                    JsonObject family = BuildHmiScreenFamily(screensOfDevice, HmiKindScreens, maxItems);
                    device.Add("screens", family);
                    totalScreens += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("popups"))
                {
                    JsonObject family = BuildHmiScreenFamily(screensOfDevice, HmiKindPopups, maxItems);
                    device.Add("popups", family);
                    totalPopups += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("slideins"))
                {
                    JsonObject family = BuildHmiScreenFamily(screensOfDevice, HmiKindSlideins, maxItems);
                    device.Add("slideins", family);
                    totalSlideins += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("templates"))
                {
                    JsonObject family = BuildHmiScreenFamily(screensOfDevice, HmiKindTemplates, maxItems);
                    device.Add("templates", family);
                    totalTemplates += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("tags"))
                {
                    JsonObject family = BuildHmiTagTableFamily(target, recursive, maxItems);
                    device.Add("tagTables", family);
                    totalTagTables += JsonObject.ReadInt(family, "total", 0);
                    totalTags += JsonObject.ReadInt(family, "tags", 0);
                }
                if (include.Contains("text_lists"))
                {
                    JsonObject family = BuildHmiNamedFamily(target, "text_lists", recursive, maxItems, HmiInventoryFamilyKey("text_lists"));
                    device.Add("textLists", family);
                    totalTextLists += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("graphics"))
                {
                    JsonObject family = BuildHmiNamedFamily(target, "graphic_lists", recursive, maxItems, HmiInventoryFamilyKey("graphics"));
                    device.Add("graphicLists", family);
                    totalGraphicLists += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("cycles"))
                {
                    JsonObject family = BuildHmiNamedFamily(target, "cycles", recursive, maxItems, HmiInventoryFamilyKey("cycles"));
                    device.Add("cycles", family);
                    totalCycles += JsonObject.ReadInt(family, "total", 0);
                }
                if (include.Contains("scripts"))
                {
                    JsonObject family = BuildHmiNamedFamily(target, "scripts", recursive, maxItems, HmiInventoryFamilyKey("scripts"));
                    device.Add("scripts", family);
                    totalScripts += JsonObject.ReadInt(family, "total", 0);
                }

                if (wantFaceplates)
                {
                    JsonObject scan = ScanHmiFaceplates(screensOfDevice, log, progress);
                    device.Add("faceplateScan", scan);
                    int instances = JsonObject.ReadInt(scan, "instances", 0);
                    int screensWith = JsonObject.ReadInt(scan, "screensWithFaceplates", 0);
                    if (totalFaceplates.HasValue) totalFaceplates = totalFaceplates.Value + instances;
                    if (totalFaceplateScreens.HasValue) totalFaceplateScreens = totalFaceplateScreens.Value + screensWith;
                }
                else
                {
                    device.Add("faceplateScan", JsonObject.Of(
                        "skipped", true,
                        "reason", "'faceplates' is not in include, so no screen XML was read. Faceplate instances exist "
                            + "only inside screen XML (the object model has no such type), which is why counting them is the "
                            + "one part of an inventory that has to export. Pass \"faceplates\" in include to get the total."));
                }

                JsonObject connections = new JsonObject();
                connections.Add("total", 0);
                connections.Add("enumerable", false);
                connections.Add("note", HmiConnectionsNote);
                device.Add("connections", connections);

                devices.Add(device);
            }

            data.Add("devices", devices);
            data.Add("count", devices.Count);
            data.Add("totals", JsonObject.Of(
                "devices", devices.Count,
                "screens", totalScreens, "popups", totalPopups, "slideins", totalSlideins, "templates", totalTemplates,
                "tagTables", totalTagTables, "tags", totalTags,
                "textLists", totalTextLists, "graphicLists", totalGraphicLists,
                "cycles", totalCycles, "scripts", totalScripts,
                "faceplateInstances", totalFaceplates,
                "faceplateScreens", totalFaceplateScreens));

            log.Info("Inventoried " + devices.Count + " HMI device(s): " + totalScreens + " screen(s), " + totalPopups
                + " pop-up(s), " + totalSlideins + " slide-in(s), " + totalTemplates + " template(s), " + totalTagTables
                + " tag table(s) with " + totalTags + " tag(s), " + totalTextLists + " text list(s), " + totalGraphicLists
                + " graphic list(s), " + totalCycles + " cycle(s), " + totalScripts + " script(s)"
                + (wantFaceplates
                    ? ", " + (totalFaceplates ?? 0) + " faceplate instance(s) over " + (totalFaceplateScreens ?? 0) + " screen(s)"
                    : ", faceplate scan skipped")
                + ".");
            return data;
        }

        // --------------------------------------------------------------- inventory families

        /// <summary>One screen family (screens / popups / slideins / templates) of one device.</summary>
        private static JsonObject BuildHmiScreenFamily(IList<HmiScreenRef> all, string kind, int maxItems)
        {
            List<JsonObject> items = new List<JsonObject>();
            List<string> folders = new List<string>();
            int total = 0;

            foreach (HmiScreenRef reference in all)
            {
                if (!string.Equals(reference.Kind, kind, StringComparison.Ordinal)) continue;
                total++;
                if (!string.IsNullOrEmpty(reference.GroupPath) && !folders.Contains(reference.GroupPath))
                {
                    folders.Add(reference.GroupPath);
                }
                if (items.Count >= maxItems) continue;
                items.Add(DescribeHmiScreenItem(reference));
            }

            JsonObject family = new JsonObject();
            family.Add("total", total);
            family.Add("folders", folders.Count);
            family.Add("items", items);
            // The real total is reported above; this flag says whether items was cut, which is the
            // only thing max_items is allowed to do (no offset, the same contract as list_plc_objects).
            family.Add("truncated", total > items.Count);
            return family;
        }

        private static JsonObject DescribeHmiScreenItem(HmiScreenRef reference)
        {
            JsonObject item = new JsonObject();
            item.Add("name", reference.Name);
            item.AddIfPresent("folder", reference.GroupPath);
            if (reference.Number.HasValue) item.Add("number", reference.Number.Value);
            item.Add("kind", reference.Kind);
            return item;
        }

        /// <summary>
        /// The tag-table family, with the per-table tag count the screen families do not need.
        ///
        /// <para>It walks the tag folder tree itself instead of going through
        /// <see cref="CollectHmiNamed"/>: that helper keeps only an export delegate, and the tag
        /// count is what makes this family useful. Exporting 13 tables to count 1960 tags would
        /// cost the 12.1 s / 24.9 MB the whole operation exists to avoid.</para>
        /// </summary>
        private JsonObject BuildHmiTagTableFamily(HmiTargetRef target, bool recursive, int maxItems)
        {
            List<HmiTagTableRef> all = new List<HmiTagTableRef>();
            HmiTarget hmi = target.Target;

            foreach (TagTable table in hmi.TagFolder.TagTables) all.Add(DescribeHmiTagTable(table, string.Empty));
            if (recursive)
            {
                foreach (TagUserFolder folder in hmi.TagFolder.Folders) CollectHmiTagTables(folder, string.Empty, all);
            }

            List<JsonObject> items = new List<JsonObject>();
            int tags = 0;
            foreach (HmiTagTableRef reference in all)
            {
                tags += reference.TagCount;
                if (items.Count >= maxItems) continue;
                items.Add(reference.Json);
            }

            JsonObject family = new JsonObject();
            family.Add("total", all.Count);
            // The tag total is a real count even when items was cut: it is the sum over every table.
            family.Add("tags", tags);
            family.Add("items", items);
            family.Add("truncated", all.Count > items.Count);
            return family;
        }

        private void CollectHmiTagTables(TagUserFolder folder, string path, List<HmiTagTableRef> found)
        {
            string here = path + folder.Name + "/";
            foreach (TagTable table in folder.TagTables) found.Add(DescribeHmiTagTable(table, here));
            foreach (TagUserFolder child in folder.Folders) CollectHmiTagTables(child, here, found);
        }

        private static HmiTagTableRef DescribeHmiTagTable(TagTable table, string group)
        {
            HmiTagTableRef reference = new HmiTagTableRef();
            reference.Name = SafeHmiString(delegate { return table.Name; });
            reference.GroupPath = group;
            reference.TagCount = SafeHmiInt(delegate { return table.Tags.Count; });

            JsonObject item = new JsonObject();
            item.AddIfPresent("name", reference.Name);
            item.AddIfPresent("folder", group);
            item.Add("tagCount", reference.TagCount);
            reference.Json = item;
            return reference;
        }

        /// <summary>One tag table plus the tag count read from the object model.</summary>
        private sealed class HmiTagTableRef
        {
            public string Name;
            public string GroupPath;
            public int TagCount;
            public JsonObject Json;
        }

        /// <summary>
        /// A non-screen family (text lists, graphic lists, cycles, scripts) as a bounded listing.
        ///
        /// <paramref name="category"/> is the <see cref="CollectHmiNamed"/> vocabulary; the
        /// response key is spelled separately because the tool parameter and the payload key
        /// deliberately differ (see <see cref="HmiInventoryFamilyKey"/>).
        /// </summary>
        private JsonObject BuildHmiNamedFamily(HmiTargetRef target, string category, bool recursive, int maxItems, string responseKey)
        {
            List<HmiNamedRef> all = CollectHmiNamed(target, category);
            List<JsonObject> items = new List<JsonObject>();
            int total = 0;

            foreach (HmiNamedRef reference in all)
            {
                // CollectHmiNamed always walks the user-folder tree (its other callers need the
                // whole set), so recursive=false is applied here by keeping only the root level.
                if (!recursive && !string.IsNullOrEmpty(reference.GroupPath)) continue;
                total++;
                if (items.Count >= maxItems) continue;
                JsonObject item = new JsonObject();
                item.AddIfPresent("name", reference.Name);
                item.AddIfPresent("folder", reference.GroupPath);
                item.Add("kind", responseKey);
                items.Add(item);
            }

            JsonObject family = new JsonObject();
            family.Add("total", total);
            family.Add("items", items);
            family.Add("truncated", total > items.Count);
            return family;
        }

        // --------------------------------------------------------------- faceplate scan

        /// <summary>
        /// Counts faceplate instances by exporting every screen of the <c>screens</c> family to one
        /// reused scratch file.
        ///
        /// <para>Why it has to export at all: <c>Siemens.Engineering.Hmi.*</c> has no faceplate
        /// instance type (research report §3.9), so the only source is the screen XML. The scratch
        /// file lives in a per-process temporary directory, is deleted after every screen, and the
        /// directory is removed at the end — a failed delete is reported instead of swallowed
        /// (<c>temporaryFileRemoved</c> / <c>temporaryDirectoryRemoved</c>).</para>
        ///
        /// <para>A single screen that refuses to export does not fail the inventory: it is listed
        /// in <c>failures</c> and the scan reports <c>partial: true</c>, because a total that hides
        /// which screens it could not read is worse than a total that says so.</para>
        /// </summary>
        private JsonObject ScanHmiFaceplates(IList<HmiScreenRef> all, DiagnosticLog log, IProgressSink progress)
        {
            Stopwatch watch = Stopwatch.StartNew();
            string directory = HmiFaceplateScanDirectory();
            string file = Path.Combine(directory, HmiFaceplateScanFileName);

            List<JsonObject> failures = new List<JsonObject>();
            int scanned = 0;
            int instances = 0;
            int screensWith = 0;
            int templates = 0;
            bool fileRemoved = true;
            bool directoryRemoved = true;

            try
            {
                Directory.CreateDirectory(directory);

                foreach (HmiScreenRef reference in all)
                {
                    if (string.Equals(reference.Kind, HmiKindTemplates, StringComparison.Ordinal))
                    {
                        // Templates are counted but not scanned: the 336/142 baseline is defined
                        // over the screens family, and folding templates in would move the number
                        // away from the figure it is checked against.
                        templates++;
                        continue;
                    }
                    if (!string.Equals(reference.Kind, HmiKindScreens, StringComparison.Ordinal)) continue;

                    scanned++;
                    // Every 25 screens: a 147-screen scan is ~20 s, and a silent tool reads as a hung one.
                    if (scanned % 25 == 0)
                    {
                        progress.Report("faceplates", "Scanned " + scanned + " screen(s) for faceplate instances.");
                    }
                    try
                    {
                        JsonObject written = ExportAndVerify(reference.Export, file, ExportOptions.None);
                        if (!JsonObject.ReadBool(written, "verified", false))
                        {
                            failures.Add(JsonObject.Of(
                                "screen", reference.Name,
                                "folder", reference.GroupPath,
                                "problem", JsonObject.ReadString(written, "problem", "the export could not be verified")));
                            continue;
                        }
                        int count = HmiCountFaceplateInstances(XDocument.Load(file, LoadOptions.None));
                        instances += count;
                        if (count > 0) screensWith++;
                    }
                    catch (ControllerException ex)
                    {
                        failures.Add(JsonObject.Of("screen", reference.Name, "folder", reference.GroupPath,
                            "code", ex.Code, "problem", ex.Message));
                    }
                    catch (Exception ex)
                    {
                        failures.Add(JsonObject.Of("screen", reference.Name, "folder", reference.GroupPath,
                            "problem", ex.GetType().Name + ": " + ex.Message));
                    }
                }

            }
            catch (ControllerException ex)
            {
                failures.Add(JsonObject.Of("screen", string.Empty, "problem", ex.Code + ": " + ex.Message));
            }
            catch (Exception ex)
            {
                failures.Add(JsonObject.Of("screen", string.Empty, "problem", ex.GetType().Name + ": " + ex.Message));
            }
            finally
            {
                fileRemoved = DeleteHmiScanFile(file);
                if (!fileRemoved)
                {
                    log.Warning("The faceplate scan file " + Text.Quote(file) + " could not be deleted; it holds one "
                        + "screen's XML and is safe to remove by hand.");
                }
                directoryRemoved = DeleteHmiScanDirectory(directory);
            }

            watch.Stop();

            JsonObject result = new JsonObject();
            // Only the screens family is scanned, so the scope is part of the answer: a caller that
            // wants pop-up/slide-in faceplates has to ask for those screens explicitly.
            result.Add("scope", HmiKindScreens);
            result.Add("scanned", scanned);
            result.Add("templates", templates);
            result.Add("instances", instances);
            result.Add("screensWithFaceplates", screensWith);
            result.Add("durationMs", (long)watch.Elapsed.TotalMilliseconds);
            result.Add("temporaryFile", file);
            result.Add("temporaryDirectory", directory);
            result.Add("temporaryFileRemoved", fileRemoved);
            result.Add("temporaryDirectoryRemoved", directoryRemoved);
            result.Add("partial", failures.Count > 0);
            result.Add("failures", failures);
            result.Add("note",
                "Faceplate instances exist only inside screen XML (the object model has no such type), so each screen of "
                    + "the " + HmiKindScreens + " family was exported to one reused temporary file and deleted again. "
                    + templates + " template(s) exist but are not scanned on purpose: the 336-instance / 142-screen "
                    + "baseline is defined over the " + HmiKindScreens + " family, and folding templates in would move the "
                    + "number away from the figure it is checked against.");
            return result;
        }

        /// <summary>
        /// The per-process scratch directory of a faceplate scan.
        ///
        /// <para>The process id is part of the name on purpose: two DSH sessions can run two
        /// controllers, and a fixed name would let one scan delete the file another one is
        /// reading.</para>
        /// </summary>
        private static string HmiFaceplateScanDirectory()
        {
            int pid = 0;
            try
            {
                pid = Process.GetCurrentProcess().Id;
            }
            catch (Exception)
            {
                pid = 0;
            }
            return Path.Combine(Path.GetTempPath(), "TiaOpennessV17Min.HmiInventory." + pid.ToString());
        }

        private static bool DeleteHmiScanFile(string file)
        {
            try
            {
                if (File.Exists(file))
                {
                    File.SetAttributes(file, FileAttributes.Normal);
                    File.Delete(file);
                }
                return !File.Exists(file);
            }
            catch (Exception)
            {
                return false;
            }
        }

        private static bool DeleteHmiScanDirectory(string directory)
        {
            try
            {
                if (Directory.Exists(directory)) Directory.Delete(directory, false);
                return !Directory.Exists(directory);
            }
            catch (Exception)
            {
                return false;
            }
        }

        // --------------------------------------------------------------- HmiScreenDetail

        /// <summary>
        /// L0 one-screen view (issue #28): exports the named screens into the caller's directory and
        /// reports what each file verified as.
        ///
        /// <para>The XML stays on disk and is never returned inline: a single screen is 0.1–1.2 MB,
        /// which is three orders of magnitude past what a tool result can carry. The structural
        /// reading (control counts, faceplate bindings, referenced tags) happens in
        /// <c>src/hmi/screen-detail.ts</c>, so it is unit-testable against fixture XML without TIA;
        /// this half owns the part that needs Openness: finding the screens, delete-then-export and
        /// the read-back verification.</para>
        /// </summary>
        private JsonObject HmiScreenDetail(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            string deviceName = p.String("device_name", null);
            List<string> requested = p.StringList("screen_names");
            if (requested.Count == 0)
            {
                throw new ControllerException(
                    "invalid_params",
                    "'screen_names' is required and must name at least one screen or pop-up.",
                    JsonObject.Of("hint", "hmi_inventory lists the names; pass one or more of its items[].name values."));
            }
            // The path is validated before anything touches Openness, but the directory is only
            // created once the target resolves: a call against a closed project must not leave an
            // empty folder behind in the workspace.
            string requestedDir = p.RequiredString("output_dir");
            bool includeBindings = p.Bool("include_faceplate_bindings", true);
            int maxScreens = p.Int("max_screens", HmiDefaultMaxScreens);
            if (maxScreens <= 0) maxScreens = HmiDefaultMaxScreens;
            // Documented hard cap: one call never exports more than 20 screens, whatever it asks for.
            if (maxScreens > HmiDefaultMaxScreens) maxScreens = HmiDefaultMaxScreens;

            HmiTargetRef target = _host.ReparseHmiTarget(deviceName, null);
            string outputDir = EnsureOutputDirectory(requestedDir, "output_dir");

            // Deduplicate while keeping the caller's order, so requestedCount means "distinct names asked for".
            List<string> distinct = new List<string>();
            foreach (string name in requested)
            {
                if (!distinct.Contains(name)) distinct.Add(name);
            }

            bool truncated = distinct.Count > maxScreens;
            List<string> selected = distinct;
            if (truncated)
            {
                selected = new List<string>();
                for (int i = 0; i < maxScreens; i++) selected.Add(distinct[i]);
                log.Warning("hmi_screen_detail was asked for " + distinct.Count + " screen(s) but exports at most "
                    + maxScreens + " per call; " + (distinct.Count - maxScreens)
                    + " name(s) were not exported. Call it again for the rest.");
            }

            List<HmiScreenRef> all = CollectHmiScreens(target, true);
            List<JsonObject> screens = new List<JsonObject>();
            List<string> missing = new List<string>();

            foreach (string name in selected)
            {
                HmiScreenRef match = null;
                List<string> kinds = new List<string>();
                foreach (HmiScreenRef candidate in all)
                {
                    if (!string.Equals(candidate.Name, name, StringComparison.OrdinalIgnoreCase)) continue;
                    // A screen, a pop-up and a template may share a name; the first family in the
                    // export order wins, but the collision is reported rather than hidden.
                    if (!kinds.Contains(candidate.Kind)) kinds.Add(candidate.Kind);
                    if (match == null) match = candidate;
                }
                if (match != null && kinds.Count > 1)
                {
                    log.Warning("The name " + Text.Quote(name) + " exists in more than one family ("
                        + string.Join(", ", kinds.ToArray()) + "); the " + match.Kind
                        + " one was exported. Pass a unique name, or run hmi_inventory to see the families.");
                }
                if (match == null)
                {
                    // Silently skipping a name would let a caller believe a screen was inspected when
                    // it does not exist, so the miss is part of the answer.
                    missing.Add(name);
                    continue;
                }

                string file = Path.Combine(outputDir, SanitizeFileName(match.Name) + ".xml");
                // ExportOptions.WithDefaults: the screen number is only written when defaults are
                // included (measured 2026-11-30 — ExportOptions.None has no <Number> element at all,
                // and the object model has no Number property on Screen).
                JsonObject written = ExportAndVerify(match.Export, file, ExportOptions.WithDefaults);

                JsonObject entry = new JsonObject();
                entry.Add("name", match.Name);
                entry.Add("kind", match.Kind);
                entry.AddIfPresent("group", match.GroupPath);
                foreach (KeyValuePair<string, object> pair in written) entry.Add(pair.Key, pair.Value);
                if (JsonObject.ReadBool(written, "verified", false))
                {
                    int? number = HmiScreenNumberFromXml(file);
                    if (number.HasValue) entry.Add("screenNumber", number.Value);
                    changes.Add("hmi_screen", match.Kind + "/" + match.Name, "exported", file);
                }
                screens.Add(entry);
            }

            JsonObject data = new JsonObject();
            data.Add("device", target.DeviceName);
            data.Add("software", target.SoftwareName);
            data.Add("outputDir", outputDir);
            data.Add("includeFaceplateBindings", includeBindings);
            data.Add("requested", distinct);
            data.Add("requestedCount", distinct.Count);
            data.Add("maxScreens", maxScreens);
            data.Add("truncated", truncated);
            data.Add("exportedCount", screens.Count);
            data.Add("missingCount", missing.Count);
            data.Add("screens", screens);
            // Always present, even when empty: "no missing names" is a fact the caller can assert,
            // and an absent key would leave it guessing.
            data.Add("missing", missing);

            if (missing.Count > 0)
            {
                log.Warning("hmi_screen_detail could not find " + missing.Count + " screen(s): "
                    + string.Join(", ", missing.ToArray()) + ". They were not exported and are listed in 'missing'.");
            }
            log.Info("Exported " + screens.Count + " of " + distinct.Count + " requested screen(s) of "
                + target.DisplayName + " into " + Text.Quote(outputDir) + ".");
            return data;
        }

        /// <summary>
        /// The screen number of an already-exported screen document.
        ///
        /// The number lives in the screen object's own first <c>&lt;AttributeList&gt;</c>, next to
        /// <c>&lt;Name&gt;</c>, <c>&lt;Width&gt;</c> and <c>&lt;Visible&gt;</c> (measured on a real
        /// <c>ExportOptions.WithDefaults</c> export, 2026-11-30). Nested objects carry their own
        /// <c>AttributeList</c> with a <c>&lt;Number&gt;</c> of their own, so the search is scoped to
        /// the first attribute list of the exported object instead of using <c>Descendants</c>.
        /// </summary>
        private static int? HmiScreenNumberFromXml(string file)
        {
            try
            {
                XDocument document = XDocument.Load(file, LoadOptions.None);
                XElement root = document.Root;
                if (root == null) return null;

                XElement exported = null;
                foreach (XElement child in root.Elements())
                {
                    string name = child.Name.LocalName;
                    if (string.Equals(name, "Engineering", StringComparison.Ordinal)) continue;
                    if (string.Equals(name, "DocumentInfo", StringComparison.Ordinal)) continue;
                    exported = child;
                    break;
                }
                if (exported == null) return null;

                XElement attributes = null;
                foreach (XElement child in exported.Elements())
                {
                    if (!string.Equals(child.Name.LocalName, "AttributeList", StringComparison.Ordinal)) continue;
                    attributes = child;
                    break;
                }
                if (attributes == null) return null;

                foreach (XElement child in attributes.Elements())
                {
                    if (!string.Equals(child.Name.LocalName, "Number", StringComparison.Ordinal)) continue;
                    int parsed;
                    if (int.TryParse(child.Value.Trim(), System.Globalization.NumberStyles.Integer,
                        System.Globalization.CultureInfo.InvariantCulture, out parsed))
                    {
                        return parsed;
                    }
                    return null;
                }
                return null;
            }
            catch (Exception)
            {
                // A file that cannot be read is reported by ExportAndVerify, not here.
                return null;
            }
        }

        // --------------------------------------------------------------- safety helpers

        /// <summary>Reads an HMI string property without letting a disposed handle escape as a raw exception.</summary>
        private static string SafeHmiString(Func<string> read)
        {
            try
            {
                return read();
            }
            catch (Exception)
            {
                return null;
            }
        }

        /// <summary>Reads an HMI integer property; a failure reads as 0 rather than a negative sentinel the caller would sum.</summary>
        private static int SafeHmiInt(Func<int> read)
        {
            try
            {
                return read();
            }
            catch (Exception)
            {
                return 0;
            }
        }
    }
}


