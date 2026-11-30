using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.IO;
using Siemens.Engineering;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>
    /// L1 batch export (issue #29), Openness half: parameter parsing, re-resolving the HMI target,
    /// walking the four screen compositions plus the five non-screen families, and calling
    /// Openness <c>Export</c>.
    ///
    /// <para><b>The other half is <c>HmiExportPlan.cs</c></b>, and it is where the contract lives:
    /// the plan, the write loop, the read-back, the unchanged detection, <c>_manifest.json</c> and
    /// <c>faceplate_types.json</c>. This file only answers "which objects exist and how do I ask
    /// TIA for one" and then hands a <see cref="HmiExportPlan.PlanRequest"/> over.</para>
    ///
    /// <para><b>Why the split.</b> Openness types only resolve on a machine with TIA Portal, so
    /// nothing that touches them can be unit-tested. Keeping the testable parts in a file that
    /// references no Openness type lets <c>test/23-hmi-export.test.mjs</c> compile that file
    /// directly with <c>csc.exe</c> and assert the manifest contract, the skip rule, the dry-run
    /// promise and the faceplate totals — on a bare checkout, with no controller binary and no
    /// TIA. What remains here is exactly the part the functional test covers on a real project.</para>
    /// </summary>
    internal sealed partial class OpennessOperations
    {
        /// <summary>
        /// <c>hmi_export</c>: plans through Openness, then runs the plan through
        /// <see cref="HmiExportPlan"/>.
        /// </summary>
        private JsonObject HmiExport(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            Stopwatch clock = Stopwatch.StartNew();

            bool dryRun = p.Bool("dry_run", true);
            bool writeManifest = p.Bool("write_manifest", true);
            int maxItems = HmiExportPlan.BoundedMaxItems(p.Int("max_items", HmiExportPlan.DefaultMaxItems));
            string exportOptionName = p.Enum("export_options", HmiExportOptionNames, "none");
            ExportOptions exportOptions = ParseHmiExportOptions(exportOptionName);

            List<string> categories = p.EnumList("categories", HmiCategoryNames);
            if (categories.Count == 0) categories.AddRange(HmiCategoryNames);
            List<string> screenKinds = p.EnumList("screen_kinds", HmiScreenKindNames);
            if (screenKinds.Count == 0) screenKinds.AddRange(HmiScreenKindNames);
            List<string> screenNames = p.StringList("screen_names");

            // A dry run must not create the directory: "dry_run writes nothing" is verified by
            // looking at the file system afterwards, so the path is only resolved here.
            string problem;
            string outputDir = HmiExportPlan.ResolveOutputDirectory(p.RequiredString("output_dir"), !dryRun, out problem);
            if (problem != null)
            {
                throw new ControllerException("invalid_params", problem,
                    JsonObject.Of("output_dir", p.String("output_dir", null)));
            }

            // Every HMI operation re-resolves its target: a failed import poisons the whole handle
            // chain, so a cached HmiTarget would keep failing long after the caller moved on.
            HmiTargetRef target = _host.ReparseHmiTarget(p.String("device_name", null), null);
            progress.Report("plan", "Planning the HMI export of " + target.DisplayName + " into " + outputDir + ".");

            HmiExportPlan.PlanRequest request = new HmiExportPlan.PlanRequest();
            request.Device = target.DeviceName;
            request.Software = target.SoftwareName;
            request.OutputDir = outputDir;
            request.ExportOptionName = exportOptionName;
            request.Categories = categories;
            request.ScreenKinds = screenKinds;
            request.ScreenNames = screenNames;
            request.WriteManifest = writeManifest;
            request.MaxItems = maxItems;

            List<Action<FileInfo, ExportOptions>> writers = new List<Action<FileInfo, ExportOptions>>();
            List<string> effectiveCategories = new List<string>();
            List<string> effectiveScreenKinds = new List<string>();
            List<string> screenNamesNotFound = new List<string>();
            request.Plan = BuildHmiExportPlan(target, categories, screenKinds, screenNames, outputDir,
                writers, log, effectiveCategories, effectiveScreenKinds, screenNamesNotFound);
            request.Categories = effectiveCategories;
            request.ScreenKinds = effectiveScreenKinds;
            request.ScreenNamesNotFound = screenNamesNotFound;

            if (request.Plan.Count == 0)
            {
                JsonObject details = JsonObject.Of(
                    "device", target.DeviceName,
                    "software", target.SoftwareName,
                    "categories", effectiveCategories,
                    "screenKinds", effectiveScreenKinds);
                if (screenNames.Count > 0) details.Add("screenNames", screenNames);
                if (screenNamesNotFound.Count > 0) details.Add("screenNamesNotFound", screenNamesNotFound);
                throw new ControllerException("object_not_found",
                    "The HMI contains no object of the requested categor(y/ies) ("
                        + string.Join(", ", effectiveCategories.ToArray()) + ") to export"
                        + (screenNames.Count > 0 ? " for the requested screen name(s)" : string.Empty) + ".",
                    details);
            }
            if (screenNamesNotFound.Count > 0)
            {
                log.Warning(screenNamesNotFound.Count + " requested screen name(s) matched nothing in the exported "
                    + "screen families: " + string.Join(", ", screenNamesNotFound.ToArray()) + ".");
            }

            request.Log = new HmiExportLogAdapter(log, changes, progress);

            if (dryRun)
            {
                // A dry run has no write pass, so the planning time IS the duration.
                request.DurationMs = clock.ElapsedMilliseconds;
                OrderedDictionary dryData = HmiExportPlan.BuildDryRunData(request, outputDir);
                progress.Report("plan", request.Plan.Count + " HMI object(s) would be exported; nothing was written (dry run).");
                log.Info("Planned " + request.Plan.Count + " HMI object(s) for " + outputDir
                    + " (dry run, nothing was written).");
                return HmiJsonOf(dryData);
            }

            log.Info("Exporting " + request.Plan.Count + " HMI object(s) of " + target.DisplayName
                + " to " + outputDir + ".");

            // The one Openness-typed piece: turn "write plan item i to path p (optionally with
            // defaults)" into a call on the object model. A refusal becomes a message rather than an
            // exception, because one refused object must not cost the other 384 files.
            request.Write = delegate(int index, string path, bool withDefaults)
            {
                try
                {
                    writers[index](new FileInfo(path), withDefaults ? ExportOptions.WithDefaults : exportOptions);
                    return null;
                }
                catch (ControllerException ex)
                {
                    return ex.Message;
                }
                catch (Exception ex)
                {
                    return ex.GetType().Name + ": " + ex.Message;
                }
            };

            // Read after the write pass, not before: the summary's durationMs is meant to be the
            // export's own cost (~52 s on the reference project), not the planning's ~0 ms.
            request.ElapsedMs = delegate { return clock.ElapsedMilliseconds; };

            HmiExportPlan.PlanOutcome outcome = HmiExportPlan.ExecutePlan(request);
            JsonObject data = HmiJsonOf(outcome.Data);
            if (outcome.ErrorCode == null) return data;

            JsonObject errorDetails = outcome.ErrorDetails == null ? null : HmiJsonOf(outcome.ErrorDetails);
            throw new ControllerException(outcome.ErrorCode, outcome.ErrorMessage, errorDetails, data);
        }

        // ---------------------------------------------------------------- planning through Openness

        /// <summary>
        /// Turns the requested families into the concrete file plan. The writer list is
        /// index-aligned with the plan (the K-th entry is written by the K-th writer).
        ///
        /// <para>The filtering rule is <see cref="HmiExportPlan.PlanWants"/>, not a copy of it: the
        /// one predicate is what the unit test asserts, so "screen_names does not shrink the other
        /// families" is proven once.</para>
        /// </summary>
        private List<HmiExportPlan.PlanTarget> BuildHmiExportPlan(HmiTargetRef target, List<string> categories,
            List<string> screenKinds, List<string> screenNames, string outputDir,
            List<Action<FileInfo, ExportOptions>> writers, DiagnosticLog log,
            List<string> effectiveCategories, List<string> effectiveScreenKinds, List<string> screenNamesNotFound)
        {
            List<HmiExportPlan.PlanTarget> plan = new List<HmiExportPlan.PlanTarget>();
            HashSet<string> used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            HashSet<string> wanted = new HashSet<string>(screenNames, StringComparer.OrdinalIgnoreCase);
            HashSet<string> matched = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
            List<HmiScreenRef> screens = null;

            // HmiCategoryNames is the tree order, so the plan (and the manifest) is stable even
            // though the caller may pass the categories in any order.
            foreach (string category in HmiCategoryNames)
            {
                if (!categories.Contains(category)) continue;
                bool isScreenFamily = HmiExportPlan.IsScreenKind(category);
                if (isScreenFamily && !screenKinds.Contains(category)) continue;

                if (isScreenFamily)
                {
                    // One walk covers all four families; the filter is applied per reference.
                    if (screens == null) screens = CollectHmiScreens(target, true);
                    foreach (HmiScreenRef reference in screens)
                    {
                        if (!string.Equals(reference.Kind, category, StringComparison.Ordinal)) continue;
                        if (!HmiExportPlan.PlanWants(category, true, reference.Name, categories, screenKinds, wanted)) continue;
                        if (wanted.Count > 0) matched.Add(reference.Name);
                        plan.Add(HmiAddPlanItem(category, reference.Name, reference.GroupPath, outputDir, used, log));
                        writers.Add(reference.Export);
                    }
                }
                else
                {
                    List<HmiNamedRef> named = CollectHmiNamed(target, category);
                    foreach (HmiNamedRef reference in named)
                    {
                        if (!HmiExportPlan.PlanWants(category, false, reference.Name, categories, screenKinds, wanted)) continue;
                        plan.Add(HmiAddPlanItem(reference.Category, reference.Name, reference.GroupPath, outputDir, used, log));
                        writers.Add(reference.Export);
                    }
                }

                effectiveCategories.Add(category);
                if (isScreenFamily) effectiveScreenKinds.Add(category);
            }

            foreach (string name in screenNames)
            {
                if (!matched.Contains(name)) screenNamesNotFound.Add(name);
            }
            return plan;
        }

        private static HmiExportPlan.PlanTarget HmiAddPlanItem(string category, string name, string groupPath,
            string outputDir, HashSet<string> used, DiagnosticLog log)
        {
            string warning;
            HmiExportPlan.PlanTarget item = HmiExportPlan.PlanItem(category, name, groupPath, outputDir, used,
                out warning);
            if (!string.IsNullOrEmpty(warning)) log.Warning(warning);
            return item;
        }

        // ---------------------------------------------------------------- adapters

        /// <summary>
        /// Adapts the controller's three log seams to the one interface
        /// <c>HmiExportPlan</c> declares, so the plan file stays free of controller types.
        /// </summary>
        private sealed class HmiExportLogAdapter : HmiExportPlan.IHmiExportLog
        {
            private readonly DiagnosticLog _log;
            private readonly ChangeLog _changes;
            private readonly IProgressSink _progress;

            public HmiExportLogAdapter(DiagnosticLog log, ChangeLog changes, IProgressSink progress)
            {
                _log = log;
                _changes = changes;
                _progress = progress;
            }

            public void Info(string message)
            {
                if (_log != null) _log.Info(message);
            }

            public void Warning(string message)
            {
                if (_log != null) _log.Warning(message);
            }

            public void Progress(string phase, string message)
            {
                if (_progress != null) _progress.Report(phase, message);
            }

            public void Change(string kind, string target, string action, string detail)
            {
                if (_changes != null) _changes.Add(kind, target, action, detail);
            }
        }

        /// <summary>
        /// Converts the plan file's <see cref="OrderedDictionary"/>/<see cref="IList"/> tree into the
        /// controller's <see cref="JsonObject"/>, preserving key order. The plan file writes its own
        /// JSON for the two artifacts, but the response body must go through the frame writer so it
        /// serialises exactly like every other operation.
        /// </summary>
        internal static JsonObject HmiJsonOf(OrderedDictionary source)
        {
            JsonObject result = new JsonObject();
            if (source == null) return result;
            foreach (DictionaryEntry entry in source)
            {
                result.Add(Convert.ToString(entry.Key, System.Globalization.CultureInfo.InvariantCulture),
                    HmiJsonValueOf(entry.Value));
            }
            return result;
        }

        private static object HmiJsonValueOf(object value)
        {
            if (value == null) return null;
            OrderedDictionary dictionary = value as OrderedDictionary;
            if (dictionary != null) return HmiJsonOf(dictionary);
            JsonObject already = value as JsonObject;
            if (already != null) return already;
            string text = value as string;
            if (text != null) return text;
            if (value is bool || value is int || value is long || value is double || value is decimal) return value;
            IEnumerable items = value as IEnumerable;
            if (items != null)
            {
                List<object> list = new List<object>();
                foreach (object item in items) list.Add(HmiJsonValueOf(item));
                return list;
            }
            return Convert.ToString(value, System.Globalization.CultureInfo.InvariantCulture);
        }
    }
}
