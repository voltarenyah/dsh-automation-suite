using System;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.IO;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.Hmi.Cycle;
using Siemens.Engineering.Hmi.RuntimeScripting;
using Siemens.Engineering.Hmi.Screen;
using Siemens.Engineering.Hmi.Tag;
using Siemens.Engineering.Hmi.TextGraphicList;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>
    /// L2-a import, Openness half: re-resolve the target, hand the plan to Openness, and report
    /// per-file outcomes.
    ///
    /// <para><b>What it imports.</b> One object family per call, decided by the XML root object —
    /// the same six compositions the export side writes: screens, pop-ups, slide-ins, templates,
    /// tag tables, text lists, graphic lists, cycles and VB scripts. Permanent areas
    /// (<c>ScreenGlobalElements</c>) and connections are <b>not</b> importable through this tool
    /// and the planner refuses them by name.</para>
    ///
    /// <para><b>The one rule that shapes this file.</b> A failed <c>Import</c> poisons the whole
    /// handle chain (measured, research report §3.4): afterwards every call on the same objects
    /// throws <c>EngineeringObjectDisposedException</c>. So each file's outcome is captured
    /// separately, the target is re-resolved for the next file, and the first failure does not
    /// abort the batch — but it does mark the remaining files as suspect, because a poisoned
    /// handle makes their failures meaningless.</para>
    /// </summary>
    internal sealed partial class OpennessOperations
    {
        private static readonly string[] HmiImportOptionNames = { HmiImportPlan.ImportOptionNone, HmiImportPlan.ImportOptionOverride };
        private static readonly string[] HmiNumberStrategyNames = { HmiImportPlan.NumberKeep, HmiImportPlan.NumberNextFree };

        /// <summary>
        /// <c>hmi_import</c>: plans through <see cref="HmiImportPlan"/>, then feeds the staged copies
        /// to the composition that owns each root object.
        /// </summary>
        private JsonObject HmiImport(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            Stopwatch clock = Stopwatch.StartNew();

            List<string> sources = p.StringList("import_paths");
            if (sources.Count == 0)
            {
                throw new ControllerException("invalid_params",
                    "'import_paths' is required and must list at least one XML file or directory.");
            }

            bool dryRun = p.Bool("dry_run", true);
            string importOptionName = p.Enum("import_options", HmiImportOptionNames, HmiImportPlan.ImportOptionNone);
            string numberStrategy = p.Enum("screen_number", HmiNumberStrategyNames, HmiImportPlan.NumberKeep);
            string nameSuffix = p.String("name_suffix", string.Empty) ?? string.Empty;
            int? preferredNumber = p.Has("preferred_number") ? (int?)p.Int("preferred_number", 0) : null;
            string stagingDir = p.String("staging_dir", null);
            if (!string.IsNullOrWhiteSpace(stagingDir)) stagingDir = EnsureOutputDirectory(stagingDir, "staging_dir");
            else stagingDir = Path.Combine(Path.GetTempPath(), "tia-hmi-import");

            HmiTargetRef target = _host.ReparseHmiTarget(p.String("device_name", null), p.String("software_name", null));

            HmiImportPlan.PlanRequest request = new HmiImportPlan.PlanRequest();
            request.Sources = sources;
            request.ImportOptionName = importOptionName;
            request.NumberStrategy = numberStrategy;
            request.NameSuffix = nameSuffix;
            request.StagingDir = stagingDir;
            request.PreferredNumber = preferredNumber;
            request.Existing = SnapshotHmiNames(target);
            request.NumbersInUse = SnapshotScreenNumbers(target, log);

            progress.Report("plan", "Reading " + sources.Count + " import source(s) for " + target.DisplayName + ".");
            List<string> notes;
            List<HmiImportPlan.FileFacts> plan = HmiImportPlan.PlanImport(request, out notes);
            foreach (string note in notes) log.Warning(note);

            if (plan.Count == 0)
            {
                throw new ControllerException("invalid_params",
                    "None of the given paths holds a readable classic-HMI XML file.",
                    JsonObject.Of("importPaths", sources));
            }

            JsonObject data = HmiJsonOf(HmiImportPlan.BuildData(request, plan, dryRun, clock.ElapsedMilliseconds));
            data.Add("device", target.DeviceName);
            data.Add("software", target.SoftwareName);

            int importable = 0, refused = 0;
            foreach (HmiImportPlan.FileFacts facts in plan)
            {
                if (facts.Problem != null) refused++;
                else importable++;
            }
            if (importable == 0)
            {
                // Every file was refused by the static rules: say why instead of importing nothing quietly.
                JsonObject details = new JsonObject();
                details.Add("device", target.DeviceName);
                details.Add("software", target.SoftwareName);
                details.Add("refused", refused);
                throw new ControllerException("hmi_import_rejected",
                    "All " + refused + " file(s) were refused before touching TIA; nothing was imported. "
                        + "See `failures` for the reason per file.",
                    details, data);
            }

            if (dryRun)
            {
                progress.Report("plan", importable + " file(s) are importable; nothing was imported (dry run).");
                log.Info("Planned " + importable + " HMI object import(s) into " + target.DisplayName + " (dry run).");
                return data;
            }

            log.Info("Importing " + importable + " HMI object(s) into " + target.DisplayName + ".");
            List<JsonObject> imported = new List<JsonObject>();
            List<JsonObject> failed = new List<JsonObject>();
            string poisoned = null;

            foreach (HmiImportPlan.FileFacts facts in plan)
            {
                if (facts.Problem != null) continue;

                JsonObject row = new JsonObject();
                row.Add("file", facts.Source);
                row.Add("category", facts.Category);
                row.Add("name", facts.Name);
                row.AddIfPresent("declaredName", facts.DeclaredName);
                if (facts.NewNumber.HasValue) row.Add("screenNumber", facts.NewNumber.Value);
                row.Add("action", facts.Action);

                if (poisoned != null)
                {
                    row.Add("ok", false);
                    row.Add("error", "not attempted: an earlier import failed and poisoned the handle chain ("
                        + poisoned + "). Re-run this call after reopening the project.");
                    failed.Add(row);
                    continue;
                }

                try
                {
                    ImportOptions options = string.Equals(facts.Action, HmiImportPlan.ImportOptionOverride, StringComparison.Ordinal)
                        ? ImportOptions.Override
                        : ImportOptions.None;

                    // Re-resolve per file: the object handles of the previous import do not survive a failure.
                    HmiTargetRef current = _host.ReparseHmiTarget(target.DeviceName, target.SoftwareName);
                    List<string> created = ImportHmiObject(current, facts, options);
                    row.Add("ok", true);
                    row.Add("created", created);
                    imported.Add(row);
                    changes.Add("hmi", facts.Category + "/" + facts.Name, "import", facts.Source);
                }
                catch (ControllerException ex)
                {
                    row.Add("ok", false);
                    row.Add("error", ex.Message);
                    failed.Add(row);
                    poisoned = facts.Name;
                    log.Warning("Import of '" + facts.Name + "' failed: " + ex.Message);
                }
                catch (Exception ex)
                {
                    row.Add("ok", false);
                    row.Add("error", ex.GetType().Name + ": " + ex.Message);
                    failed.Add(row);
                    poisoned = facts.Name;
                    log.Warning("Import of '" + facts.Name + "' failed: " + ex.Message);
                }
            }

            data.Add("imported", imported);
            data.Add("importedTotal", imported.Count);
            data.Add("failed", failed);
            data.Add("failedTotal", failed.Count);
            data.Add("durationMs", clock.ElapsedMilliseconds);

            if (failed.Count > 0)
            {
                JsonObject details = new JsonObject();
                details.Add("device", target.DeviceName);
                details.Add("software", target.SoftwareName);
                details.Add("imported", imported.Count);
                details.Add("failed", failed.Count);
                throw new ControllerException("hmi_import_failed",
                    imported.Count + " object(s) were imported and " + failed.Count + " were not. "
                        + "The first failure was: " + JsonObject.ReadString(failed[0], "error", "(no message)"),
                    details, data);
            }

            progress.Report("import", imported.Count + " HMI object(s) imported.");
            return data;
        }

        // ---------------------------------------------------------------- the Openness call

        /// <summary>
        /// Hands one staged file to the composition that owns its root object, and returns the names
        /// TIA reports for the created objects.
        ///
        /// The composition is chosen by <see cref="HmiImportPlan.FileFacts.Category"/>, which the
        /// planner derived from the root element — the same mapping the export side uses in reverse.
        /// </summary>
        private List<string> ImportHmiObject(HmiTargetRef target, HmiImportPlan.FileFacts facts, ImportOptions options)
        {
            HmiTarget hmi = target.Target;
            FileInfo file = new FileInfo(facts.Staged);
            List<string> names = new List<string>();

            try
            {
                switch (facts.Category)
                {
                    case HmiKindScreens:
                        foreach (Screen item in hmi.ScreenFolder.Screens.Import(file, options)) names.Add(item.Name);
                        break;
                    case HmiKindPopups:
                        foreach (ScreenPopup item in hmi.ScreenPopupFolder.ScreenPopups.Import(file, options)) names.Add(item.Name);
                        break;
                    case HmiKindSlideins:
                        foreach (ScreenSlidein item in hmi.ScreenSlideinFolder.ScreenSlideins.Import(file, options)) names.Add(HmiObjectName(item));
                        break;
                    case HmiKindTemplates:
                        foreach (ScreenTemplate item in hmi.ScreenTemplateFolder.ScreenTemplates.Import(file, options)) names.Add(item.Name);
                        break;
                    case "tag_tables":
                        foreach (TagTable item in hmi.TagFolder.TagTables.Import(file, options)) names.Add(item.Name);
                        break;
                    case "text_lists":
                        foreach (TextList item in hmi.TextLists.Import(file, options)) names.Add(item.Name);
                        break;
                    case "graphic_lists":
                        foreach (GraphicList item in hmi.GraphicLists.Import(file, options)) names.Add(item.Name);
                        break;
                    case "cycles":
                        foreach (Cycle item in hmi.Cycles.Import(file, options)) names.Add(item.Name);
                        break;
                    case "scripts":
                        foreach (VBScript item in hmi.VBScriptFolder.VBScripts.Import(file, options)) names.Add(item.Name);
                        break;
                    default:
                        throw new ControllerException("hmi_import_unsupported",
                            "No import composition for category '" + facts.Category + "'.");
                }
            }
            catch (ControllerException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw OpennessHost.OpennessFailure("hmi_import_failed",
                    "Importing '" + facts.Name + "' (" + facts.RootObject + ") failed: " + RootCause(ex), ex);
            }

            if (names.Count == 0)
            {
                throw new ControllerException("hmi_import_empty",
                    "TIA accepted '" + facts.Name + "' but reported no created object; nothing was added.");
            }
            return names;
        }

        /// <summary>
        /// The innermost message. TIA wraps the one actionable sentence ("The dependent property
        /// ... has an invalid value") two or three levels deep, and the outer wrapper only says
        /// "Error when calling method 'Import'".
        /// </summary>
        private static string RootCause(Exception ex)
        {
            Exception current = ex;
            string message = ex.Message;
            while (current.InnerException != null)
            {
                current = current.InnerException;
                if (!string.IsNullOrWhiteSpace(current.Message)) message = current.Message;
            }
            return message;
        }

        // ---------------------------------------------------------------- snapshots

        /// <summary>Names already present per category, so a collision is caught before TIA sees it.</summary>
        private Dictionary<string, HashSet<string>> SnapshotHmiNames(HmiTargetRef target)
        {
            Dictionary<string, HashSet<string>> map = new Dictionary<string, HashSet<string>>(StringComparer.Ordinal);
            foreach (string category in HmiImportPlan.Categories)
                map[category] = new HashSet<string>(StringComparer.OrdinalIgnoreCase);

            foreach (HmiScreenRef reference in CollectHmiScreens(target, true))
            {
                HashSet<string> set;
                if (map.TryGetValue(reference.Kind, out set) && reference.Name != null) set.Add(reference.Name);
            }
            foreach (string category in HmiNonScreenCategoryNames)
            {
                HashSet<string> set;
                if (!map.TryGetValue(category, out set)) continue;
                foreach (HmiNamedRef reference in CollectHmiNamed(target, category))
                {
                    if (reference.Name != null) set.Add(reference.Name);
                }
            }
            return map;
        }

        /// <summary>
        /// Every screen number in use across the <c>screens</c> family, ascending.
        ///
        /// <para><b>Why this exports each screen instead of reading an attribute.</b>
        /// <c>Screen.GetAttribute("Number")</c> throws <c>EngineeringNotSupportedException</c> and an
        /// <c>ExportOptions.None</c> export carries no <c>&lt;Number&gt;</c> element at all — only a
        /// <c>WithDefaults</c> export writes it (measured; the same fact <c>HmiExportPlan</c>
        /// documents). Without this probe the number set comes back empty, <c>next_free</c> answers 1,
        /// and the import collides with the very screen it was copied from. One reused temporary file
        /// keeps the cost to one export per screen.</para>
        /// </summary>
        private List<int> SnapshotScreenNumbers(HmiTargetRef target, DiagnosticLog log)
        {
            List<int> numbers = new List<int>();
            string probe = Path.Combine(Path.GetTempPath(), "tia-hmi-import-numbers",
                "probe-" + Guid.NewGuid().ToString("N") + ".xml");
            try
            {
                Directory.CreateDirectory(Path.GetDirectoryName(probe));
                foreach (HmiScreenRef reference in CollectHmiScreens(target, true))
                {
                    if (!string.Equals(reference.Kind, HmiKindScreens, StringComparison.Ordinal)) continue;
                    try
                    {
                        if (File.Exists(probe)) File.Delete(probe);
                        reference.Export(new FileInfo(probe), ExportOptions.WithDefaults);
                        string text = File.ReadAllText(probe);
                        System.Text.RegularExpressions.Match match =
                            System.Text.RegularExpressions.Regex.Match(text, "<Number>([0-9]+)</Number>");
                        if (!match.Success) continue;
                        int value;
                        if (int.TryParse(match.Groups[1].Value, System.Globalization.NumberStyles.Integer,
                            System.Globalization.CultureInfo.InvariantCulture, out value)) numbers.Add(value);
                    }
                    catch (Exception)
                    {
                        // A screen whose number cannot be probed simply does not contribute one; the
                        // allocator then behaves as if that number were free, which is why a failed
                        // probe is surfaced as a warning rather than swallowed silently.
                        log.Warning("The screen number of " + Text.Quote(reference.Name)
                            + " could not be probed; the import allocator does not know it is in use.");
                    }
                }
            }
            finally
            {
                try { if (File.Exists(probe)) File.Delete(probe); } catch (Exception) { }
            }
            numbers.Sort();
            return numbers;
        }
    }
}


