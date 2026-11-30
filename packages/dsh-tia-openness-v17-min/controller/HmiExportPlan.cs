using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Globalization;
using System.IO;
using System.Security.Cryptography;
using System.Text;
using System.Xml.Linq;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>
    /// The testable half of <c>hmi_export</c> (issue #29): the plan, the write loop, the read-back,
    /// the unchanged-detection, the manifest and <c>faceplate_types.json</c>.
    ///
    /// <para><b>Why this is a separate, self-contained file.</b> Everything here is a pure function
    /// over BCL types — no Openness type, no <c>JsonObject</c>, no <c>ControllerException</c>. The
    /// Openness export arrives as a <c>Func&lt;int,string,bool,string&gt;</c> ("write plan item
    /// <em>i</em> to this path, optionally with defaults; return null or the refusal message"), and
    /// every structured failure leaves as a code plus a message instead of an exception. That lets
    /// <c>test/23-hmi-export.test.mjs</c> compile <em>this very file</em> with <c>csc.exe</c> into a
    /// probe assembly and assert the contract directly — no reflection, no controller binary, no
    /// TIA Portal. The price is a handful of small duplicated BCL helpers (hashing, file-name
    /// sanitising, JSON writing); each one is marked where it is duplicated, and the alternative
    /// (asserting a copy of the logic instead of the logic) is how a manifest contract silently
    /// rots.</para>
    ///
    /// <para><b>The manifest is the contract the rest of L1 reads.</b> It is the PLC side's
    /// <c>schemaVersion 1</c> skeleton (<c>docs/OUTPUT-CONTRACT.md</c> §3) with <c>blocks</c>
    /// renamed to <c>targets</c>, plus three HMI-only fields whose reasons are spelled out in
    /// <see cref="TargetRow"/>.</para>
    ///
    /// <para><b>Four behaviours that are easy to get wrong</b> (all measured on the reference
    /// project, 2026-11-30):</para>
    /// <list type="number">
    ///   <item>Openness <c>Export</c> refuses an existing path, so a write is delete-then-export —
    ///   but never on the target itself: the fresh export goes to a temporary file, and the target
    ///   is replaced only when the content actually changed. Otherwise a re-run rewrites all 385
    ///   files, <c>skipped</c> is always 0, and the tree churns in git for nothing.</item>
    ///   <item>"Unchanged" is decided by <see cref="ContentSignature"/>, which drops
    ///   <c>&lt;DocumentInfo&gt;</c>: TIA stamps a per-export <c>&lt;Created&gt;</c> timestamp
    ///   there, so a byte comparison of two exports of the same unchanged project would never
    ///   match. The manifest still records each file's own SHA-256, so the hash stays independently
    ///   checkable. This is the same rule as "the manifest holds no timestamp".</item>
    ///   <item><c>dry_run</c> creates nothing at all — not the directory, not the manifest, not
    ///   <c>faceplate_types.json</c>. <see cref="ResolveOutputDirectory"/> takes the flag for
    ///   exactly this reason.</item>
    ///   <item>A screen's <c>&lt;Number&gt;</c> is absent from an <c>ExportOptions.None</c> export
    ///   and the object model does not expose it, so it is read from the XML and — when the caller
    ///   asked for <c>none</c> — probed once per screen into one reused temporary file with
    ///   <c>WithDefaults</c> (<see cref="ProbeScreenNumber"/>).</item>
    /// </list>
    /// </summary>
    internal static class HmiExportPlan
    {
        // ------------------------------------------------------------------ the vocabulary

        public const string ManifestFileName = "_manifest.json";
        public const string FaceplateTypesFileName = "faceplate_types.json";

        public const string ExportOptionNone = "none";

        /// <summary>
        /// Every family <c>hmi_export</c> can write, in tree order. The order is the plan order,
        /// so a caller that passes the categories in another order still gets a stable manifest.
        ///
        /// <para>This list mirrors <c>HmiCategoryNames</c> in <c>OperationsHmi.cs</c>. It is
        /// repeated here because this file must compile on its own (the test probe compiles only
        /// this file); the two must be changed together.</para>
        /// </summary>
        public static readonly string[] CategoryNames =
        {
            "screens", "popups", "slideins", "templates", "tag_tables", "text_lists", "graphic_lists", "cycles", "scripts",
        };

        /// <summary>The four screen families, in tree order. Mirrors <c>HmiScreenKindNames</c>.</summary>
        public static readonly string[] ScreenKindNames = { "screens", "popups", "slideins", "templates" };

        public const string CategoryScreens = "screens";
        public const string CategoryPopups = "popups";
        public const string CategorySlideins = "slideins";
        public const string CategoryTemplates = "templates";

        /// <summary>Matches <c>HmiDefaultMaxItems</c> in <c>OperationsHmi.cs</c>.</summary>
        public const int DefaultMaxItems = 1000;

        // ------------------------------------------------------------------ DTOs

        /// <summary>One planned export target. Plain fields: no Openness object, no export delegate.</summary>
        internal sealed class PlanTarget
        {
            /// <summary>One of <see cref="CategoryNames"/>.</summary>
            public string Category;

            /// <summary>Object name exactly as TIA reports it.</summary>
            public string Name;

            /// <summary>User-folder path with a trailing slash ("A/B/") or "".</summary>
            public string GroupPath;

            /// <summary>Absolute path below the export root.</summary>
            public string File;

            /// <summary>Path relative to the export root, forward slashes ("screens/A/B.xml").</summary>
            public string RelativeFile;

            /// <summary>True for screens / popups / slideins / templates.</summary>
            public bool IsScreenFamily;

            /// <summary>
            /// The object element the file must declare, or null when the component name has not
            /// been measured (VB scripts). A null value disables only the root-name comparison; the
            /// remaining read-back checks still run.
            /// </summary>
            public string ExpectedRootObject;
        }

        /// <summary>What a read-back actually found in one file.</summary>
        internal sealed class FileFacts
        {
            public bool Verified;
            public long Bytes;
            public string Sha256;
            public string DocumentRoot;
            public string RootObject;
            public string DeclaredName;
            public int? ScreenNumber;
            public int FaceplateInstanceCount;
            public readonly List<string> FaceplateTypes = new List<string>();
            public string Problem;
        }

        /// <summary>One target's outcome, in plan order.</summary>
        internal sealed class TargetResult
        {
            public PlanTarget Target;
            public bool Verified;
            public bool Skipped;
            /// <summary>True when a file for this target exists on disk after this operation.</summary>
            public bool Present;
            /// <summary>True when no usable file was produced at all (a refusal, or a dead export).</summary>
            public bool Failed;
            public long Bytes;
            public string Sha256;
            public string RootObject;
            public string DeclaredName;
            public int? ScreenNumber;
            public int FaceplateInstanceCount;
            public readonly List<string> FaceplateTypes = new List<string>();
            public string Problem;
        }

        /// <summary>One recorded refusal, in manifest shape.</summary>
        internal sealed class PlanFailure
        {
            public string Category;
            public string Name;
            public string Group;
            public string File;
            public string Code;
            public string Message;
        }

        /// <summary>Everything one write pass produced.</summary>
        internal sealed class PlanRun
        {
            public int Exported;
            public int Skipped;
            public long WrittenBytes;
            public long TotalBytes;
            public int FaceplateInstances;
            public readonly List<TargetResult> Results = new List<TargetResult>();
            public readonly List<PlanFailure> Failures = new List<PlanFailure>();
            public readonly List<string> VerificationFailures = new List<string>();
        }

        /// <summary>
        /// One <c>hmi_export</c> write pass, as the operation hands it over. Everything the helpers
        /// need is here; nothing here is an Openness type.
        /// </summary>
        internal sealed class PlanRequest
        {
            public string Device;
            public string Software;
            public string OutputDir;
            public string ExportOptionName;
            public IList<string> Categories;
            public IList<string> ScreenKinds;
            public IList<string> ScreenNames;
            public IList<string> ScreenNamesNotFound = new List<string>();
            public bool WriteManifest = true;
            public int MaxItems = DefaultMaxItems;
            public IList<PlanTarget> Plan;
            /// <summary>Write plan item <c>i</c> to a path; <c>true</c> asks for WithDefaults.</summary>
            public Func<int, string, bool, string> Write;
            public IHmiExportLog Log;
            /// <summary>
            /// Elapsed milliseconds, evaluated when the payload is built — i.e. <em>after</em> the
            /// write pass, so the reported duration is the export's, not the planning's. The
            /// reference project takes ~52 s for 385 files; a number captured before the loop would
            /// report ~0 and make the one figure the acceptance criterion asks for useless.
            /// </summary>
            public Func<long> ElapsedMs;
            /// <summary>A fixed duration, used when there is no clock (the unit-test probe).</summary>
            public long DurationMs;
        }

        /// <summary>The duration to report, or 0 when the caller supplies neither clock nor value.</summary>
        private static long DurationOf(PlanRequest request)
        {
            if (request.ElapsedMs != null) return request.ElapsedMs();
            return request.DurationMs;
        }

        /// <summary>The response body plus, when the pass failed, the structured failure.</summary>
        internal sealed class PlanOutcome
        {
            public OrderedDictionary Data;
            public string ErrorCode;
            public string ErrorMessage;
            public OrderedDictionary ErrorDetails;
        }

        /// <summary>
        /// The logging seams this file needs. The controller adapts its
        /// <c>DiagnosticLog</c>/<c>ChangeLog</c>/<c>IProgressSink</c>; a test passes a recorder.
        /// </summary>
        internal interface IHmiExportLog
        {
            void Info(string message);
            void Warning(string message);
            void Progress(string phase, string message);
            void Change(string kind, string target, string action, string detail);
        }

        /// <summary>A log that discards everything, so a helper can be called with a null sink gone.</summary>
        internal sealed class NullLog : IHmiExportLog
        {
            public static readonly NullLog Instance = new NullLog();
            public void Info(string message) { }
            public void Warning(string message) { }
            public void Progress(string phase, string message) { }
            public void Change(string kind, string target, string action, string detail) { }
        }

        // ================================================================== paths

        /// <summary>
        /// Resolves the export root. A real run creates the directory (every HMI write goes through
        /// here so a relative path means "relative to the controller"); a dry run only resolves it,
        /// because <b>a dry run must leave the file system exactly as it found it</b> — that is
        /// verified by looking for the directory afterwards.
        /// </summary>
        public static string ResolveOutputDirectory(string value, bool create, out string problem)
        {
            problem = null;
            if (string.IsNullOrWhiteSpace(value))
            {
                problem = "'output_dir' is required.";
                return null;
            }
            string full;
            try
            {
                full = Path.GetFullPath(value.Trim().Trim('"'));
            }
            catch (Exception ex)
            {
                problem = "'output_dir' is not a usable path: " + ex.Message;
                return null;
            }
            if (!create) return full;
            try
            {
                Directory.CreateDirectory(full);
            }
            catch (Exception ex)
            {
                problem = "The export directory " + Quote(full) + " cannot be created: " + ex.Message;
                return null;
            }
            return full;
        }

        /// <summary>
        /// <c>&lt;category&gt;/&lt;sanitized user group path&gt;/&lt;sanitized name&gt;.xml</c>,
        /// made unique by a <c>~2</c> suffix instead of silently overwriting — the same rule the PLC
        /// export applies. The suffix touches only the file name, so the tree still mirrors the
        /// project's folders.
        /// </summary>
        public static PlanTarget PlanItem(string category, string name, string groupPath, string outputDir,
            ICollection<string> used, out string collisionWarning)
        {
            collisionWarning = null;
            PlanTarget item = new PlanTarget();
            item.Category = category;
            item.Name = name;
            item.GroupPath = groupPath ?? string.Empty;
            item.IsScreenFamily = IsScreenKind(category);
            item.ExpectedRootObject = ExpectedRootObject(category);

            // One directory per family (CategoryFolderName), so the four screen families never
            // collide with each other or with the non-screen ones — a screen and a tag table may
            // legally share a name.
            string prefix = CategoryFolderName(category).Replace('\\', '/') + "/"
                + SafeGroupPath(item.GroupPath).Replace('\\', '/');
            string stem = prefix + SafeFileName(name);
            string relative = stem + ".xml";
            if (!used.Contains(relative))
            {
                used.Add(relative);
            }
            else
            {
                int suffix = 2;
                string candidate = stem + "~" + suffix.ToString(CultureInfo.InvariantCulture) + ".xml";
                while (used.Contains(candidate) && suffix < 1000)
                {
                    suffix++;
                    candidate = stem + "~" + suffix.ToString(CultureInfo.InvariantCulture) + ".xml";
                }
                relative = candidate;
                used.Add(relative);
                collisionWarning = "Two HMI objects map to the same file name; " + Quote(name)
                    + " is written as " + Path.GetFileName(relative) + ".";
            }
            item.RelativeFile = relative;
            item.File = Path.Combine(outputDir, relative.Replace('/', Path.DirectorySeparatorChar));
            return item;
        }

        /// <summary>
        /// The one filter rule, as a predicate so it can be asserted without a project.
        ///
        /// <para>A screen-family object must be in the requested family (<c>screen_kinds</c>) and,
        /// when <c>screen_names</c> is given, match one of the names. A non-screen object is never
        /// filtered by either: <c>screen_names</c> means "these screens", not "nothing else".</para>
        /// </summary>
        public static bool PlanWants(string category, bool isScreenFamily, string name,
            IList<string> categories, IList<string> screenKinds, ICollection<string> wantedScreenNames)
        {
            if (!Contains(categories, category)) return false;
            if (!isScreenFamily) return true;
            if (!Contains(screenKinds, category)) return false;
            if (wantedScreenNames == null || wantedScreenNames.Count == 0) return true;
            return wantedScreenNames.Contains(name);
        }

        public static bool IsScreenKind(string category)
        {
            return Contains(ScreenKindNames, category);
        }

        /// <summary>
        /// The object element an exported file must declare, per family. Measured on the reference
        /// project (2026-11-30) for every family except VB scripts, whose component name was not
        /// recorded: for those the comparison is skipped rather than guessed.
        /// </summary>
        public static string ExpectedRootObject(string category)
        {
            if (string.Equals(category, CategoryScreens, StringComparison.Ordinal)) return "Hmi.Screen.Screen";
            if (string.Equals(category, CategoryPopups, StringComparison.Ordinal)) return "Hmi.Screen.ScreenPopup";
            if (string.Equals(category, CategorySlideins, StringComparison.Ordinal)) return "Hmi.Screen.ScreenSlidein";
            if (string.Equals(category, CategoryTemplates, StringComparison.Ordinal)) return "Hmi.Screen.ScreenTemplate";
            if (string.Equals(category, "tag_tables", StringComparison.Ordinal)) return "Hmi.Tag.TagTable";
            if (string.Equals(category, "text_lists", StringComparison.Ordinal)) return "Hmi.TextGraphicList.TextList";
            if (string.Equals(category, "graphic_lists", StringComparison.Ordinal)) return "Hmi.TextGraphicList.GraphicList";
            if (string.Equals(category, "cycles", StringComparison.Ordinal)) return "Hmi.Cycle.Cycle";
            return null;
        }

        /// <summary>The directory a family lives in. One folder per family, so the four screen families never collide.</summary>
        public static string CategoryFolderName(string category)
        {
            return category;
        }

        // ================================================================== the write pass

        /// <summary>
        /// Writes a plan and reports it: the half that needs no TIA Portal. The XML comes from
        /// <see cref="PlanRequest.Write"/>, which is either the Openness export (the real run) or a
        /// fixture copy (the test).
        ///
        /// <para><b>Why the export goes to a temporary file.</b> Openness refuses to export onto an
        /// existing path, and a re-run must not rewrite unchanged files. Exporting next to the
        /// target and comparing content gives both: when the fresh XML equals what is already there,
        /// the target is never touched and the row counts as <c>skipped</c>; only a real change
        /// replaces it (<c>File.Replace</c>, atomically). A failing read-back of the fresh XML also
        /// leaves the previous file in place — a broken export must not destroy a good file.</para>
        ///
        /// <para><b>The comparison happens before the replace, never after.</b> "Export over the
        /// target, then compare" would make <c>skipped</c> permanently 0 and every re-run would
        /// rewrite the whole tree.</para>
        /// </summary>
        public static PlanOutcome ExecutePlan(PlanRequest request)
        {
            IHmiExportLog log = request.Log ?? NullLog.Instance;
            IList<PlanTarget> plan = request.Plan ?? new List<PlanTarget>();
            int maxItems = BoundedMaxItems(request.MaxItems);
            PlanRun run = new PlanRun();

            string problem;
            string directory = ResolveOutputDirectory(request.OutputDir, true, out problem);
            if (problem != null)
            {
                PlanOutcome failed = new PlanOutcome();
                failed.ErrorCode = "invalid_params";
                failed.ErrorMessage = problem;
                failed.Data = new OrderedDictionary();
                return failed;
            }

            // One reused temporary file outside the export tree: a crash must not leave a stray XML
            // that a later scan would read as a screen.
            string probeFile = Path.Combine(Path.GetTempPath(),
                "tia-hmi-screen-number-" + Guid.NewGuid().ToString("N") + ".xml");
            try
            {
                for (int position = 0; position < plan.Count; position++)
                {
                    PlanTarget item = plan[position];
                    log.Progress("export", "Exporting HMI " + item.Category + " " + item.Name
                        + " (" + (position + 1).ToString(CultureInfo.InvariantCulture) + "/"
                        + plan.Count.ToString(CultureInfo.InvariantCulture) + ") to " + item.RelativeFile);

                    TargetResult result;
                    try
                    {
                        result = WriteOneTarget(item, position, request, probeFile, log);
                    }
                    catch (Exception ex)
                    {
                        // Never let a raw file-system exception escape: one unreadable or locked
                        // target must cost that object, not the batch (and the caller needs a
                        // stable code, not a stack trace). A non-file-system exception is a defect
                        // and is re-thrown.
                        if (!IsFileSystemFailure(ex)) throw;
                        result = new TargetResult();
                        result.Target = item;
                        result.Present = File.Exists(item.File);
                        result.Failed = false;
                        result.Verified = false;
                        result.Problem = "the export target could not be written or read back: " + ex.Message;
                    }
                    run.Results.Add(result);
                    if (result.Present) run.TotalBytes += result.Bytes;

                    if (result.Failed)
                    {
                        // Recorded per object instead of aborting: one object Openness refuses must
                        // not cost the other 384 files.
                        PlanFailure failure = new PlanFailure();
                        failure.Category = item.Category;
                        failure.Name = item.Name;
                        failure.Group = item.GroupPath ?? string.Empty;
                        failure.File = item.RelativeFile;
                        failure.Code = "export_failed";
                        failure.Message = result.Problem;
                        run.Failures.Add(failure);
                        log.Change(item.Category, item.Name, "export_failed", result.Problem);
                        log.Warning("Openness could not export HMI " + Quote(item.Name) + ": " + result.Problem);
                        continue;
                    }
                    if (!result.Verified)
                    {
                        run.VerificationFailures.Add(item.Name + ": " + (result.Problem ?? "the read-back failed"));
                        log.Warning("The read-back of " + Quote(item.Name) + " failed: "
                            + (result.Problem ?? "unknown problem") + ".");
                        continue;
                    }
                    if (result.Skipped)
                    {
                        run.Skipped++;
                        log.Change("file", item.File, "skipped", "The exported XML is identical to the existing file.");
                        continue;
                    }
                    run.Exported++;
                    run.WrittenBytes += result.Bytes;
                    log.Change("file", item.File, "created", item.Name);
                }
            }
            finally
            {
                DeleteQuietly(probeFile);
            }

            foreach (TargetResult result in run.Results)
            {
                if (result.Failed || result.Target == null || !result.Target.IsScreenFamily) continue;
                run.FaceplateInstances += result.FaceplateInstanceCount;
            }

            return BuildOutcome(request, run, directory, maxItems, log);
        }

        private static PlanOutcome BuildOutcome(PlanRequest request, PlanRun run, string directory, int maxItems,
            IHmiExportLog log)
        {
            OrderedDictionary summary = new OrderedDictionary();
            summary["exported"] = run.Exported;
            summary["skipped"] = run.Skipped;
            summary["failed"] = run.Failures.Count;
            summary["verificationFailed"] = run.VerificationFailures.Count;
            summary["targetCount"] = request.Plan.Count;
            summary["bytes"] = run.TotalBytes;
            summary["megabytes"] = Megabytes(run.TotalBytes);
            summary["writtenBytes"] = run.WrittenBytes;
            summary["writtenMegabytes"] = Megabytes(run.WrittenBytes);
            summary["durationMs"] = DurationOf(request);

            OrderedDictionary data = new OrderedDictionary();
            data["device"] = request.Device;
            data["software"] = request.Software;
            data["outputDir"] = directory;
            data["exportOptions"] = request.ExportOptionName;
            data["categories"] = Copy(request.Categories);
            data["screenKinds"] = Copy(request.ScreenKinds);
            if (request.ScreenNames != null && request.ScreenNames.Count > 0) data["screenNames"] = Copy(request.ScreenNames);
            if (request.ScreenNamesNotFound != null && request.ScreenNamesNotFound.Count > 0)
                data["screenNamesNotFound"] = Copy(request.ScreenNamesNotFound);
            data["dryRun"] = false;
            data["counts"] = CountByCategory(request.Plan);
            data["targetCount"] = request.Plan.Count;
            data["summary"] = summary;

            // The faceplate total is the "the export did not drop faceplates" assertion, so it is a
            // first-class number here rather than something the caller has to sum itself. Both
            // numbers are given because the 336 baseline of the reference project counts the
            // *screens* family only (research report §3.9: "142 of 147 screens carry faceplate
            // instances, 336 in total"); nothing was measured for pop-ups, slide-ins or templates,
            // so folding them into one number would make the baseline unverifiable.
            data["faceplateInstanceTotal"] = run.FaceplateInstances;
            data["faceplateInstances"] = FaceplateBreakdown(run, request.Plan);
            data["screenNumbers"] = ScreenNumberStats(run, request.Plan, request.ExportOptionName);

            // Lists are bounded with the real totals published beside them (BRIEF §3.4): a tool that
            // can emit 385 rows must never do it silently.
            List<object> files = new List<object>();
            List<object> targets = new List<object>();
            foreach (TargetResult result in run.Results)
            {
                if (result.Target == null || result.Failed || !result.Present) continue;
                targets.Add(TargetRow(result.Target, result));
                if (!result.Skipped) files.Add(FileRow(result.Target, result));
            }

            bool filesTruncated;
            data["files"] = Truncate(files, maxItems, out filesTruncated);
            data["filesTotal"] = files.Count;
            data["filesTruncated"] = filesTruncated;

            bool targetsTruncated;
            data["targets"] = Truncate(targets, maxItems, out targetsTruncated);
            data["targetsTotal"] = targets.Count;
            data["targetsTruncated"] = targetsTruncated;

            List<object> failureRows = new List<object>();
            foreach (PlanFailure failure in run.Failures) failureRows.Add(FailureRow(failure));
            bool failuresTruncated;
            data["failures"] = Truncate(failureRows, maxItems, out failuresTruncated);
            data["failuresTotal"] = failureRows.Count;
            data["failuresTruncated"] = failuresTruncated;

            data["faceplateTypes"] = WriteFaceplateTypes(directory, run, request.ScreenKinds, request.ScreenNames,
                maxItems, log);

            if (request.WriteManifest)
            {
                string manifestPath = Path.Combine(directory, ManifestFileName);
                string manifestProblem = WriteManifest(manifestPath, request, run);
                bool written = manifestProblem == null;
                if (!written) log.Warning("The HMI export manifest could not be written to " + Quote(manifestPath)
                    + ": " + manifestProblem);
                data["manifest"] = manifestPath;
                data["manifestWritten"] = written;
                log.Change("file", manifestPath, written ? "written" : "failed", "HMI export manifest");
            }
            else
            {
                data["manifestWritten"] = false;
            }

            PlanOutcome outcome = new PlanOutcome();
            outcome.Data = data;

            // Failure precedence, copied from the PLC export: nothing produced at all >
            // written files that could not be read back > partial success (reported, not fatal).
            if (run.Exported == 0 && run.Skipped == 0 && request.Plan.Count > 0)
            {
                outcome.ErrorCode = "export_failed";
                outcome.ErrorMessage = "No HMI object could be exported: Openness refused all "
                    + request.Plan.Count + " object(s).";
                outcome.ErrorDetails = new OrderedDictionary();
                outcome.ErrorDetails["failures"] = FailureRows(run.Failures);
                outcome.ErrorDetails["verificationFailures"] = run.VerificationFailures;
                return outcome;
            }
            if (run.VerificationFailures.Count > 0)
            {
                outcome.ErrorCode = "verification_failed";
                outcome.ErrorMessage = "The HMI export ran, but reading the files back failed for "
                    + run.VerificationFailures.Count + " file(s): " + string.Join(" | ", run.VerificationFailures.ToArray());
                outcome.ErrorDetails = new OrderedDictionary();
                outcome.ErrorDetails["failureCount"] = run.VerificationFailures.Count;
                outcome.ErrorDetails["failures"] = run.VerificationFailures;
                return outcome;
            }

            log.Info("Exported " + run.Exported + " HMI object(s) (" + Megabytes(run.WrittenBytes) + " MB written, "
                + run.Skipped + " unchanged file(s) skipped, " + run.Failures.Count + " refused, "
                + run.FaceplateInstances + " faceplate instance(s)) in " + DurationOf(request) + " ms.");
            if (run.Failures.Count > 0)
            {
                log.Warning(run.Failures.Count + " HMI object(s) could not be exported and were reported per object "
                    + "instead of aborting the export.");
            }
            return outcome;
        }

        /// <summary>
        /// The file-system failure classes a per-object write can hit (a locked file, a path that
        /// vanished, a disk that says no). They are turned into a verification failure for that one
        /// object; anything else is a defect and is allowed to surface.
        /// </summary>
        private static bool IsFileSystemFailure(Exception ex)
        {
            return ex is IOException
                || ex is UnauthorizedAccessException
                || ex is System.Security.SecurityException
                || ex is NotSupportedException
                || ex is ArgumentException
                || ex is System.Xml.XmlException;
        }

        /// <summary>Writes (or skips) one target and reads the result back.</summary>
        private static TargetResult WriteOneTarget(PlanTarget item, int planIndex, PlanRequest request,
            string probeFile, IHmiExportLog log)
        {
            TargetResult result = new TargetResult();
            result.Target = item;

            string directory = Path.GetDirectoryName(item.File);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);

            bool existed = File.Exists(item.File);
            // A deterministic sibling name rather than a GUID, and a sibling rather than a file in
            // %TEMP%: File.Replace requires the same volume, and a crashed run then leaves at most
            // one stale file per in-flight target, which the next attempt for that target deletes
            // first (DeleteQuietly below). A GUID name would accumulate one orphan per crash with no
            // way to recognise it later.
            string temporaryPath = item.File + ".pending.xml";
            string exportPath = existed ? temporaryPath : item.File;

            DeleteQuietly(temporaryPath);
            string refusal = request.Write(planIndex, exportPath, false);
            if (!string.IsNullOrEmpty(refusal))
            {
                DeleteQuietly(temporaryPath);
                result.Failed = true;
                result.Problem = refusal;
                return result;
            }

            FileFacts fresh = InspectFile(exportPath, item);
            if (!fresh.Verified)
            {
                DeleteQuietly(temporaryPath);
                // A fresh export that is not usable must not stay in the tree: for a new target the
                // broken file IS the target, so it is removed; for an existing target only the
                // temporary copy is removed and the good file stays untouched. Either way this is a
                // verification failure (the file could not be trusted), not an Openness refusal.
                if (!existed) DeleteQuietly(item.File);
                result.Present = File.Exists(item.File);
                result.Failed = false;
                result.Verified = false;
                result.Problem = fresh.Problem;
                if (result.Present)
                {
                    // The file on disk is the previous version. Its own hash and size are still
                    // real facts, so the manifest row stays checkable — it just is not this call's
                    // output, which is why verified stays false.
                    CopyFacts(result, InspectFile(item.File, item));
                    result.Verified = false;
                    result.Problem = fresh.Problem;
                }
                return result;
            }

            // A screen's number is absent from an ExportOptions.None export (measured) and the
            // object model does not expose it at all. Probe it once with WithDefaults so the
            // manifest can carry it — L2 needs the number to allocate a free one.
            if (!fresh.ScreenNumber.HasValue && ScreenNumberIsMeaningful(item.Category)
                && string.Equals(request.ExportOptionName, ExportOptionNone, StringComparison.Ordinal))
            {
                fresh.ScreenNumber = ProbeScreenNumber(item, planIndex, request.Write, probeFile, log);
            }

            if (existed)
            {
                // Compare first, then decide: this is what makes a re-run "skipped" rather than
                // "rewritten", and it is why the manifest records the hash of the file on disk.
                bool unchanged = string.Equals(ContentSignature(exportPath), ContentSignature(item.File),
                    StringComparison.Ordinal);
                if (unchanged)
                {
                    DeleteQuietly(temporaryPath);
                    FileFacts existing = InspectFile(item.File, item);
                    CopyFacts(result, existing);
                    result.Skipped = true;
                    result.Present = true;
                    result.Failed = false;
                    // The file on disk may predate the probe, so the probed number is kept.
                    if (fresh.ScreenNumber.HasValue) result.ScreenNumber = fresh.ScreenNumber;
                    if (!existing.Verified)
                    {
                        result.Verified = false;
                        result.Problem = existing.Problem;
                    }
                    return result;
                }

                try
                {
                    File.Replace(temporaryPath, item.File, null);
                }
                catch (Exception ex)
                {
                    DeleteQuietly(temporaryPath);
                    result.Present = true;
                    result.Verified = false;
                    result.Problem = "TIA exported " + Quote(item.Name)
                        + " but the existing file could not be replaced: " + ex.Message;
                    return result;
                }
            }

            // Re-read the file that is now authoritative.
            FileFacts final = InspectFile(item.File, item);
            CopyFacts(result, final);
            result.Present = File.Exists(item.File);
            result.Failed = !result.Present;
            if (!final.Verified) result.Problem = final.Problem;
            if (fresh.ScreenNumber.HasValue && !final.ScreenNumber.HasValue) result.ScreenNumber = fresh.ScreenNumber;
            return result;
        }

        private static void CopyFacts(TargetResult result, FileFacts facts)
        {
            result.Verified = facts.Verified;
            result.Bytes = facts.Bytes;
            result.Sha256 = facts.Sha256;
            result.RootObject = facts.RootObject;
            result.DeclaredName = facts.DeclaredName;
            result.ScreenNumber = facts.ScreenNumber;
            result.FaceplateInstanceCount = facts.FaceplateInstanceCount;
            result.FaceplateTypes.Clear();
            result.FaceplateTypes.AddRange(facts.FaceplateTypes);
        }

        // ================================================================== read-back

        /// <summary>
        /// Reads one written XML file back and validates the facts the manifest promises:
        /// non-empty, parses, declares the expected object element, declares the expected name, and
        /// — for the screen families — carries the faceplate count, the screen number and the
        /// faceplate type names.
        ///
        /// <para>Nothing here trusts "Openness did not throw": <c>verified</c> means this method
        /// parsed the file.</para>
        /// </summary>
        public static FileFacts InspectFile(string file, PlanTarget target)
        {
            FileFacts facts = new FileFacts();
            FileInfo info = new FileInfo(file);
            if (!info.Exists)
            {
                facts.Problem = "the file was not written";
                return facts;
            }
            facts.Bytes = info.Length;
            if (facts.Bytes == 0)
            {
                facts.Problem = "the file is empty";
                return facts;
            }
            try
            {
                facts.Sha256 = Sha256OfFile(file);
            }
            catch (Exception ex)
            {
                facts.Problem = "the file could not be hashed: " + ex.Message;
                return facts;
            }

            XDocument document;
            try
            {
                document = XDocument.Load(file, LoadOptions.None);
            }
            catch (Exception ex)
            {
                facts.Problem = "the file is not valid XML: " + ex.Message;
                return facts;
            }

            XElement root = document.Root;
            if (root == null)
            {
                facts.Problem = "the file has no XML root element";
                return facts;
            }
            facts.DocumentRoot = root.Name.LocalName;

            XElement element = ObjectElement(document);
            if (element == null)
            {
                facts.Problem = "the file declares no exported object element";
                return facts;
            }
            facts.RootObject = element.Name.LocalName;

            if (target != null && !string.IsNullOrEmpty(target.ExpectedRootObject)
                && !string.Equals(facts.RootObject, target.ExpectedRootObject, StringComparison.Ordinal))
            {
                facts.Problem = "the file declares the root object <" + facts.RootObject + "> but <"
                    + target.ExpectedRootObject + "> was expected";
                return facts;
            }

            XElement attributes = OwnAttributeList(element);
            if (attributes != null)
            {
                facts.DeclaredName = AttributeValue(attributes, "Name");
                string number = AttributeValue(attributes, "Number");
                int parsed;
                if (!string.IsNullOrEmpty(number)
                    && int.TryParse(number, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                {
                    facts.ScreenNumber = parsed;
                }
            }

            if (target != null && target.IsScreenFamily)
            {
                facts.FaceplateInstanceCount = CountFaceplateInstances(document);
                foreach (XElement descendant in document.Descendants())
                {
                    if (!string.Equals(descendant.Name.LocalName, "FaceplateTypeName", StringComparison.Ordinal)) continue;
                    string typeName = descendant.Value;
                    if (string.IsNullOrWhiteSpace(typeName)) continue;
                    typeName = typeName.Trim();
                    if (!facts.FaceplateTypes.Contains(typeName)) facts.FaceplateTypes.Add(typeName);
                }
            }

            // The name is compared only when the document declares one: an export option that omits
            // identity attributes must not turn every file into a verification failure. Measured
            // exports do declare it, which is why the row also records declaredName.
            if (target != null && !string.IsNullOrEmpty(target.Name) && !string.IsNullOrEmpty(facts.DeclaredName)
                && !string.Equals(facts.DeclaredName, target.Name, StringComparison.Ordinal))
            {
                facts.Problem = "the file declares the object name " + Quote(facts.DeclaredName)
                    + " instead of " + Quote(target.Name);
                return facts;
            }

            facts.Verified = true;
            return facts;
        }

        /// <summary>
        /// The exported object element: the first child of <c>&lt;Document&gt;</c> that is neither
        /// <c>&lt;Engineering&gt;</c> nor <c>&lt;DocumentInfo&gt;</c> (measured: a real export is
        /// <c>Engineering | DocumentInfo | Hmi.Screen.Screen</c>).
        /// </summary>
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
        /// "Own" matters: the same attribute name appears repeatedly deeper inside a screen (a
        /// Button's BackColor also occurs in its <c>RangeAppearanceAnimation</c>), so a descendant
        /// search would read somebody else's value.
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

        public static string AttributeValue(XElement attributeList, string name)
        {
            if (attributeList == null) return null;
            foreach (XElement child in attributeList.Elements())
            {
                if (string.Equals(child.Name.LocalName, name, StringComparison.Ordinal)) return child.Value;
            }
            return null;
        }

        /// <summary>Counts <c>Hmi.Screen.FaceplateInstance</c> elements in a screen document.</summary>
        public static int CountFaceplateInstances(XDocument document)
        {
            int count = 0;
            foreach (XElement element in document.Descendants())
            {
                if (string.Equals(element.Name.LocalName, "Hmi.Screen.FaceplateInstance", StringComparison.Ordinal)) count++;
            }
            return count;
        }

        /// <summary>
        /// A content signature that ignores <c>&lt;DocumentInfo&gt;</c>.
        ///
        /// TIA writes a per-export creation timestamp into that element, so two exports of the same
        /// unchanged project do not necessarily produce byte-identical files. Comparing the document
        /// without it is what makes "a re-run into the same directory skips everything" true; the
        /// manifest still records the SHA-256 of the file itself, so the hash stays independently
        /// checkable.
        /// </summary>
        public static string ContentSignature(string file)
        {
            XDocument document = XDocument.Load(file, LoadOptions.None);
            XElement root = document.Root;
            if (root != null)
            {
                XElement documentInfo = null;
                foreach (XElement child in root.Elements())
                {
                    if (!string.Equals(child.Name.LocalName, "DocumentInfo", StringComparison.Ordinal)) continue;
                    documentInfo = child;
                    break;
                }
                if (documentInfo != null) documentInfo.Remove();
            }
            return Sha256OfText(document.ToString(SaveOptions.DisableFormatting));
        }

        /// <summary>
        /// Reads a screen's number from a throw-away <c>ExportOptions.WithDefaults</c> export.
        ///
        /// <para>Measured on the reference project: <c>Screen</c> has no <c>Number</c> attribute
        /// (the getter throws <c>EngineeringNotSupportedException</c>) and an
        /// <c>ExportOptions.None</c> export has no <c>&lt;Number&gt;</c> element, while
        /// <c>WithDefaults</c> writes it into the screen's own <c>&lt;AttributeList&gt;</c>. One
        /// reused temporary file serves every screen; it is deleted immediately and lives outside
        /// the export tree so it can never be mistaken for a screen.</para>
        ///
        /// <para>A failed probe is a warning, not an error: the manifest then records
        /// <c>screenNumber: null</c> and <c>data.screenNumbers.unresolved</c> counts it.</para>
        /// </summary>
        private static int? ProbeScreenNumber(PlanTarget item, int planIndex, Func<int, string, bool, string> write,
            string probeFile, IHmiExportLog log)
        {
            if (string.IsNullOrEmpty(probeFile)) return null;
            try
            {
                DeleteQuietly(probeFile);
                string refusal = write(planIndex, probeFile, true);
                if (!string.IsNullOrEmpty(refusal))
                {
                    log.Warning("The screen number of " + Quote(item.Name) + " could not be probed: " + refusal
                        + " (the manifest records screenNumber: null).");
                    return null;
                }
                XDocument document = XDocument.Load(probeFile, LoadOptions.None);
                XElement element = ObjectElement(document);
                XElement attributes = OwnAttributeList(element);
                string number = AttributeValue(attributes, "Number");
                int parsed;
                if (!string.IsNullOrEmpty(number)
                    && int.TryParse(number, NumberStyles.Integer, CultureInfo.InvariantCulture, out parsed))
                {
                    return parsed;
                }
                log.Warning("The WithDefaults probe of " + Quote(item.Name)
                    + " carried no <Number> element; the manifest records screenNumber: null.");
                return null;
            }
            catch (Exception ex)
            {
                log.Warning("The screen number of " + Quote(item.Name)
                    + " could not be probed: " + ex.Message + " (the manifest records screenNumber: null).");
                return null;
            }
            finally
            {
                DeleteQuietly(probeFile);
            }
        }

        /// <summary>
        /// Only <b>screens</b> carry a <c>&lt;Number&gt;</c>; a pop-up, a template and a slide-in do not, so
        /// probing them would cost one extra export per object for a value that cannot exist.
        /// </summary>
        /// <remarks>
        /// Measured 2026-11-30 on the reference project, which is why pop-ups were removed from this
        /// list: 147 screens export <c>&lt;Number&gt;</c> under <c>WithDefaults</c> (and 122 of 268
        /// screen-family files carry none under <c>None</c>), while a <c>WithDefaults</c> export of all
        /// 114 pop-ups contains no <c>&lt;Number&gt;</c> element at all — the only "Number" substrings
        /// in a pop-up are <c>BitNumber</c> of a control. Probing them produced 114 warnings and 114
        /// throw-away exports per run.
        /// </remarks>
        public static bool ScreenNumberIsMeaningful(string category)
        {
            return string.Equals(category, CategoryScreens, StringComparison.Ordinal);
        }

        // ================================================================== dry run

        /// <summary>
        /// The dry-run answer: the plan, the per-family counts and a bounded sample of the target
        /// paths — and nothing on disk. The caller has already resolved <paramref name="request"/>
        /// with <c>create: false</c>, so <c>output_dir</c> does not exist unless it did before.
        ///
        /// <para><c>faceplateInstanceTotal</c> is <c>null</c> on purpose: faceplate instances only
        /// exist inside the screen XML, so the number cannot be known before the export.</para>
        /// </summary>
        public static OrderedDictionary BuildDryRunData(PlanRequest request, string resolvedOutputDir)
        {
            int maxItems = BoundedMaxItems(request.MaxItems);
            IList<PlanTarget> plan = request.Plan ?? new List<PlanTarget>();
            int existing = 0;
            List<object> sample = new List<object>();
            foreach (PlanTarget item in plan)
            {
                bool exists = File.Exists(item.File);
                if (exists) existing++;
                if (sample.Count >= maxItems) continue;
                OrderedDictionary row = new OrderedDictionary();
                row["category"] = item.Category;
                row["name"] = item.Name;
                row["group"] = item.GroupPath;
                row["file"] = item.RelativeFile;
                row["exists"] = exists;
                // "skip_if_unchanged" is not a promise that nothing will be written: the decision
                // needs the fresh XML, which only exists after exporting. It says the planner found
                // an existing file, so the run will compare content instead of blindly replacing.
                row["action"] = exists ? "skip_if_unchanged" : "create";
                sample.Add(row);
            }

            OrderedDictionary summary = new OrderedDictionary();
            summary["planned"] = plan.Count;
            summary["create"] = plan.Count - existing;
            summary["existing"] = existing;
            summary["durationMs"] = DurationOf(request);

            OrderedDictionary data = new OrderedDictionary();
            data["device"] = request.Device;
            data["software"] = request.Software;
            data["outputDir"] = resolvedOutputDir;
            data["exportOptions"] = request.ExportOptionName;
            data["categories"] = Copy(request.Categories);
            data["screenKinds"] = Copy(request.ScreenKinds);
            if (request.ScreenNames != null && request.ScreenNames.Count > 0) data["screenNames"] = Copy(request.ScreenNames);
            if (request.ScreenNamesNotFound != null && request.ScreenNamesNotFound.Count > 0)
                data["screenNamesNotFound"] = Copy(request.ScreenNamesNotFound);
            data["dryRun"] = true;
            data["counts"] = CountByCategory(plan);
            data["targetCount"] = plan.Count;
            data["summary"] = summary;
            data["faceplateInstanceTotal"] = null;
            data["note"] = "Plan only: faceplate instances and screen numbers exist only inside the exported "
                + "XML, so the real run reports them. Nothing on disk was created, modified or deleted.";
            data["targets"] = sample;
            data["targetsTotal"] = plan.Count;
            data["targetsTruncated"] = plan.Count > sample.Count;
            data["files"] = new List<object>();
            data["filesTotal"] = 0;
            data["filesTruncated"] = false;
            data["failures"] = new List<object>();
            data["failuresTotal"] = 0;
            data["failuresTruncated"] = false;
            data["manifestWritten"] = false;
            data["outputDirExists"] = Directory.Exists(resolvedOutputDir);
            return data;
        }

        // ================================================================== manifest

        /// <summary>
        /// Writes <c>_manifest.json</c> and returns null, or the reason it could not be written.
        ///
        /// <para>The document is the PLC export's <c>schemaVersion 1</c> skeleton with
        /// <c>targets</c> instead of <c>blocks</c>. Fields beyond the skeleton, each of which a
        /// reader would otherwise have to guess: <c>skippedCount</c> (how much of the tree this call
        /// actually rewrote), <c>screenKinds</c> (which of the four screen families the tree
        /// covers), <c>screenNames</c> (only when a name filter was applied — without it a filtered
        /// manifest would claim to describe the whole HMI) and <c>note</c> (see below). All of them
        /// are stable values: no clock, no directory, no absolute path.</para>
        /// </summary>
        public static string WriteManifest(string manifestPath, PlanRequest request, PlanRun run)
        {
            OrderedDictionary manifest = ManifestObject(request, run);
            try
            {
                File.WriteAllText(manifestPath, Serialize(manifest), new UTF8Encoding(false));
                return null;
            }
            catch (Exception ex)
            {
                return ex.Message;
            }
        }

        /// <summary>
        /// The manifest document. A separate builder (plain parameters) so the test asserts the
        /// exact object that lands on disk.
        /// </summary>
        public static OrderedDictionary ManifestObject(PlanRequest request, PlanRun run)
        {
            List<object> targets = new List<object>();
            foreach (TargetResult result in run.Results)
            {
                if (result.Target == null || result.Failed || !result.Present) continue;
                targets.Add(TargetRow(result.Target, result));
            }

            OrderedDictionary manifest = new OrderedDictionary();
            manifest["schemaVersion"] = 1;
            manifest["protocol"] = 1;
            manifest["generatedBy"] = "TiaOpennessV17Min.Controller";
            manifest["device"] = request.Device;
            manifest["software"] = request.Software;
            manifest["exportOptions"] = request.ExportOptionName;
            manifest["categories"] = Copy(request.Categories);
            manifest["screenKinds"] = Copy(request.ScreenKinds);
            if (request.ScreenNames != null && request.ScreenNames.Count > 0)
                manifest["screenNames"] = Copy(request.ScreenNames);
            manifest["failureCount"] = run.Failures.Count;
            manifest["skippedCount"] = run.Skipped;
            manifest["targets"] = targets;
            List<object> failures = FailureRows(run.Failures);
            manifest["failures"] = failures;
            // The same rule the PLC manifest follows, stated where a reader of the JSON will see it:
            // no timestamp and no absolute path, so exporting the same project into another
            // directory (or on another machine) produces no diff. Unchanged detection works the same
            // way — it compares the document without <DocumentInfo>, whose <Created> changes on every
            // export.
            manifest["note"] = "No timestamp and no absolute path is recorded, so exporting the same project into "
                + "another directory (or on another machine) produces no diff. `file` is relative to this directory. "
                + "Re-runs treat a file as unchanged when its content matches with <DocumentInfo> excluded, because "
                + "TIA writes a new <Created> timestamp on every export; `sha256` is always the hash of the file "
                + "on disk, so it stays independently checkable.";
            return manifest;
        }

        /// <summary>
        /// One manifest row. The three HMI-only fields and why they exist:
        ///
        /// <list type="bullet">
        ///   <item><c>screenNumber</c> — L2 derives a screen by copying an existing one, and TIA
        ///   rejects a copy that keeps its number ("screen number … is not unique for this
        ///   device"). The manifest is the only place that records which numbers are taken, so L2
        ///   can allocate a free one. <c>null</c> means "not in the exported options and the probe
        ///   failed"; it is never defaulted to 0, because "number 0" and "no number" are different
        ///   facts. Templates and slide-ins have no number, so they carry <c>null</c> too.</item>
        ///   <item><c>faceplateInstanceCount</c> — faceplate instances have no type in the object
        ///   model; they exist only inside the screen XML, and they are the part of an export that
        ///   would silently go missing. The reference project has 336 over 142 screens, so the sum
        ///   of this field is the one assertable "nothing was dropped" number.</item>
        ///   <item><c>group</c> — the user-folder path. The families are only complete when the
        ///   walk recurses through <c>Folders</c>, and the folder is part of the HMI structure (it
        ///   is also the directory path in the tree), so it is recorded verbatim.</item>
        /// </list>
        /// </summary>
        public static OrderedDictionary TargetRow(PlanTarget item, TargetResult result)
        {
            OrderedDictionary row = new OrderedDictionary();
            row["category"] = item.Category;
            row["name"] = item.Name;
            row["group"] = item.GroupPath ?? string.Empty;
            // Relative, forward slashes: the manifest is committed and must not carry a checkout
            // directory (OUTPUT-CONTRACT §3).
            row["file"] = item.RelativeFile;
            row["bytes"] = result.Bytes;
            if (!string.IsNullOrEmpty(result.Sha256)) row["sha256"] = result.Sha256;
            row["verified"] = result.Verified;
            if (item.IsScreenFamily)
            {
                row["screenNumber"] = result.ScreenNumber.HasValue ? (object)result.ScreenNumber.Value : null;
                row["faceplateInstanceCount"] = result.FaceplateInstanceCount;
            }
            if (result.Skipped) row["skipped"] = true;
            return row;
        }

        /// <summary>
        /// The same row for the tool response, with the absolute path (the caller has to be able to
        /// open the file) and the read-back facts that make <c>verified</c> auditable.
        /// </summary>
        public static OrderedDictionary FileRow(PlanTarget item, TargetResult result)
        {
            OrderedDictionary row = new OrderedDictionary();
            row["category"] = item.Category;
            row["name"] = item.Name;
            row["group"] = item.GroupPath ?? string.Empty;
            row["file"] = item.File;
            row["relativeFile"] = item.RelativeFile;
            row["bytes"] = result.Bytes;
            if (!string.IsNullOrEmpty(result.Sha256)) row["sha256"] = result.Sha256;
            row["verified"] = result.Verified;
            if (!string.IsNullOrEmpty(result.RootObject)) row["rootObject"] = result.RootObject;
            if (!string.IsNullOrEmpty(result.DeclaredName)) row["declaredName"] = result.DeclaredName;
            if (item.IsScreenFamily)
            {
                row["screenNumber"] = result.ScreenNumber.HasValue ? (object)result.ScreenNumber.Value : null;
                row["faceplateInstanceCount"] = result.FaceplateInstanceCount;
            }
            return row;
        }

        public static OrderedDictionary FailureRow(PlanFailure failure)
        {
            OrderedDictionary row = new OrderedDictionary();
            row["category"] = failure.Category;
            row["name"] = failure.Name;
            row["group"] = failure.Group;
            row["file"] = failure.File;
            row["code"] = failure.Code;
            row["message"] = failure.Message;
            return row;
        }

        private static List<object> FailureRows(IList<PlanFailure> failures)
        {
            List<object> rows = new List<object>();
            foreach (PlanFailure failure in failures) rows.Add(FailureRow(failure));
            return rows;
        }

        // ================================================================== faceplate_types.json

        /// <summary>
        /// Writes <c>faceplate_types.json</c> (<c>{ "schemaVersion": 1, "types": [...] }</c>) for
        /// <c>hmi_validate</c>'s <c>faceplate_types</c> check, which has to run offline and
        /// therefore cannot ask TIA which faceplate types exist.
        ///
        /// <para><b>Only a complete screen scan writes it.</b> The types are collected from this
        /// call's screen-family targets, so a <c>screen_names</c> filter or a partial
        /// <c>screen_kinds</c> list would produce a truncated list — and a truncated list makes
        /// <c>hmi_validate</c> report a healthy export as "unknown faceplate type", which is worse
        /// than the check being skipped (it says so when the file is absent). The list is sorted so
        /// two runs of an unchanged project produce the same bytes.</para>
        /// </summary>
        public static OrderedDictionary WriteFaceplateTypes(string outputDir, PlanRun run, IList<string> screenKinds,
            IList<string> screenNames, int maxItems, IHmiExportLog log)
        {
            OrderedDictionary summary = new OrderedDictionary();
            if ((screenNames != null && screenNames.Count > 0) || !AllScreenKinds(screenKinds))
            {
                summary["written"] = false;
                summary["count"] = 0;
                summary["reason"] = "This call exported only part of the screen families "
                    + "(screen_names and/or screen_kinds is set), so a faceplate-type list built from it would be "
                    + "incomplete; hmi_validate would then report a healthy export as unknown faceplate types. "
                    + "Run the export without those filters to write it.";
                return summary;
            }

            // Collected from the read-back of every screen-family file, then deduplicated and
            // sorted: the file is committed, so two runs of an unchanged project must produce
            // identical bytes.
            List<string> collected = new List<string>();
            foreach (TargetResult result in run.Results)
            {
                if (result.Target == null || result.Failed || !result.Target.IsScreenFamily) continue;
                foreach (string type in result.FaceplateTypes) collected.Add(type);
            }
            List<string> types = DistinctSorted(collected);

            string path = Path.Combine(outputDir, FaceplateTypesFileName);
            OrderedDictionary document = new OrderedDictionary();
            document["schemaVersion"] = 1;
            document["types"] = types;
            bool written = false;
            string problem = null;
            try
            {
                File.WriteAllText(path, Serialize(document), new UTF8Encoding(false));
                written = true;
            }
            catch (Exception ex)
            {
                problem = ex.Message;
                log.Warning("The faceplate type list could not be written to " + Quote(path) + ": " + ex.Message);
            }
            log.Change("file", path, written ? "written" : "failed", "HMI faceplate type list for hmi_validate");

            bool truncated;
            List<object> listed = Truncate(new List<object>(types), BoundedMaxItems(maxItems), out truncated);
            summary["written"] = written;
            summary["file"] = path;
            summary["count"] = types.Count;
            summary["types"] = listed;
            summary["truncated"] = truncated;
            summary["scope"] = "screen-family files of this call";
            if (problem != null) summary["problem"] = problem;
            return summary;
        }

        /// <summary>Case-sensitive, ordinal, deduplicated and sorted — the file is committed.</summary>
        public static List<string> DistinctSorted(IList<string> values)
        {
            SortedSet<string> unique = new SortedSet<string>(StringComparer.Ordinal);
            foreach (string value in values)
            {
                if (!string.IsNullOrWhiteSpace(value)) unique.Add(value.Trim());
            }
            return new List<string>(unique);
        }

        public static bool AllScreenKinds(IList<string> screenKinds)
        {
            if (screenKinds == null) return false;
            for (int i = 0; i < ScreenKindNames.Length; i++)
            {
                if (!Contains(screenKinds, ScreenKindNames[i])) return false;
            }
            return true;
        }

        // ================================================================== numbers and shapes

        /// <summary>
        /// Per-family faceplate breakdown. The 336 baseline counts the <c>screens</c> family; the
        /// other three are reported separately so a pop-up or template carrying instances can be
        /// told apart from a screen that lost one, and so the baseline stays verifiable.
        /// </summary>
        public static OrderedDictionary FaceplateBreakdown(PlanRun run, IList<PlanTarget> plan)
        {
            int screensTotal = 0;
            int popupsTotal = 0;
            int slideinsTotal = 0;
            int templatesTotal = 0;
            int screensWithFaceplates = 0;
            int maxOnOneFile = 0;
            foreach (TargetResult result in run.Results)
            {
                if (result.Target == null || result.Failed || !result.Target.IsScreenFamily) continue;
                int count = result.FaceplateInstanceCount;
                if (count > maxOnOneFile) maxOnOneFile = count;
                string category = result.Target.Category;
                if (string.Equals(category, CategoryScreens, StringComparison.Ordinal))
                {
                    screensTotal += count;
                    if (count > 0) screensWithFaceplates++;
                }
                else if (string.Equals(category, CategoryPopups, StringComparison.Ordinal)) popupsTotal += count;
                else if (string.Equals(category, CategorySlideins, StringComparison.Ordinal)) slideinsTotal += count;
                else if (string.Equals(category, CategoryTemplates, StringComparison.Ordinal)) templatesTotal += count;
            }

            OrderedDictionary breakdown = new OrderedDictionary();
            breakdown["total"] = screensTotal + popupsTotal + slideinsTotal + templatesTotal;
            breakdown["screens"] = screensTotal;
            breakdown["popups"] = popupsTotal;
            breakdown["slideins"] = slideinsTotal;
            breakdown["templates"] = templatesTotal;
            breakdown["screensWithFaceplates"] = screensWithFaceplates;
            breakdown["maxOnOneFile"] = maxOnOneFile;
            breakdown["screensPlanned"] = CountCategory(plan, CategoryScreens);
            breakdown["note"] = "The 336-instance baseline of the reference project counts the screens family "
                + "(142 of 147 screens carry instances); no measurement exists for pop-ups, slide-ins or templates, "
                + "so those are reported separately instead of being folded into the baseline.";
            return breakdown;
        }

        public static OrderedDictionary ScreenNumberStats(PlanRun run, IList<PlanTarget> plan, string exportOptionName)
        {
            int resolved = 0;
            int unresolved = 0;
            foreach (TargetResult result in run.Results)
            {
                if (result.Target == null || result.Failed || !result.Target.IsScreenFamily) continue;
                if (result.ScreenNumber.HasValue) resolved++;
                else unresolved++;
            }
            OrderedDictionary stats = new OrderedDictionary();
            stats["resolved"] = resolved;
            stats["unresolved"] = unresolved;
            stats["numberedTargets"] = CountCategory(plan, CategoryScreens);
            stats["source"] = string.Equals(exportOptionName, ExportOptionNone, StringComparison.Ordinal)
                ? "exported <Number> element, else a throw-away WithDefaults probe"
                : "exported <Number> element";
            stats["note"] = "Screen numbers are read from the exported <Number> element; ExportOptions.None omits it "
                + "and the object model does not expose it (Screen.GetAttribute(\"Number\") throws), so under None the "
                + "number comes from a throw-away WithDefaults export of the same screen. Only screens carry a number: "
                + "pop-ups, templates and slide-ins have none (measured 2026-11-30 — a WithDefaults export of all 114 "
                + "pop-ups contains no <Number>).";
            return stats;
        }

        public static OrderedDictionary CountByCategory(IList<PlanTarget> plan)
        {
            OrderedDictionary counts = new OrderedDictionary();
            for (int i = 0; i < CategoryNames.Length; i++)
            {
                int count = CountCategory(plan, CategoryNames[i]);
                if (count > 0) counts[CategoryNames[i]] = count;
            }
            return counts;
        }

        public static int CountCategory(IList<PlanTarget> plan, string category)
        {
            int count = 0;
            if (plan == null) return 0;
            foreach (PlanTarget item in plan)
            {
                if (string.Equals(item.Category, category, StringComparison.Ordinal)) count++;
            }
            return count;
        }

        public static double Megabytes(long bytes)
        {
            return Math.Round(bytes / (1024d * 1024d), 2);
        }

        public static int BoundedMaxItems(int value)
        {
            return value <= 0 ? 1 : value;
        }

        public static List<object> Truncate(IList<object> items, int maxItems, out bool truncated)
        {
            truncated = items.Count > maxItems;
            List<object> result = new List<object>();
            int count = truncated ? maxItems : items.Count;
            for (int i = 0; i < count; i++) result.Add(items[i]);
            return result;
        }

        // ================================================================== small BCL helpers

        /// <summary>
        /// Two user-folder segments made safe for a directory tree; empty for the root group.
        ///
        /// <para>This mirrors <c>SanitizeFileName</c>/<c>SanitizeGroupPath</c> in
        /// <c>Operations.cs</c>, which this file cannot use because it must compile on its own.
        /// Both must sanitise identically or an export and a later import would disagree about
        /// where a file lives.</para>
        /// </summary>
        public static string SafeGroupPath(string groupPath)
        {
            if (string.IsNullOrEmpty(groupPath)) return string.Empty;
            string[] segments = groupPath.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            StringBuilder builder = new StringBuilder();
            foreach (string segment in segments)
            {
                builder.Append(SafeFileName(segment)).Append(Path.DirectorySeparatorChar);
            }
            return builder.ToString();
        }

        /// <summary>Replaces the characters Windows forbids in a file name; "unnamed" when nothing is left.</summary>
        public static string SafeFileName(string name)
        {
            if (string.IsNullOrEmpty(name)) return "unnamed";
            char[] invalid = Path.GetInvalidFileNameChars();
            StringBuilder builder = new StringBuilder(name.Length);
            foreach (char c in name)
            {
                bool bad = false;
                for (int i = 0; i < invalid.Length; i++)
                {
                    if (invalid[i] == c) { bad = true; break; }
                }
                builder.Append(bad ? '_' : c);
            }
            string sanitized = builder.ToString().Trim();
            return sanitized.Length == 0 ? "unnamed" : sanitized;
        }

        public static string Sha256OfFile(string path)
        {
            using (SHA256 sha = SHA256.Create())
            {
                using (FileStream stream = File.Open(path, FileMode.Open, FileAccess.Read, FileShare.Read))
                {
                    return Hex(sha.ComputeHash(stream));
                }
            }
        }

        public static string Sha256OfText(string text)
        {
            using (SHA256 sha = SHA256.Create())
            {
                return Hex(sha.ComputeHash(new UTF8Encoding(false).GetBytes(text ?? string.Empty)));
            }
        }

        private static string Hex(byte[] hash)
        {
            StringBuilder builder = new StringBuilder(hash.Length * 2);
            foreach (byte b in hash) builder.Append(b.ToString("x2", CultureInfo.InvariantCulture));
            return builder.ToString();
        }

        public static string Quote(string value)
        {
            return value == null ? "null" : "'" + value + "'";
        }

        private static bool Contains(IList<string> values, string value)
        {
            if (values == null) return false;
            for (int i = 0; i < values.Count; i++)
            {
                if (string.Equals(values[i], value, StringComparison.Ordinal)) return true;
            }
            return false;
        }

        private static List<string> Copy(IList<string> values)
        {
            List<string> copy = new List<string>();
            if (values == null) return copy;
            for (int i = 0; i < values.Count; i++) copy.Add(values[i]);
            return copy;
        }

        public static void DeleteQuietly(string path)
        {
            if (string.IsNullOrEmpty(path)) return;
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch (Exception)
            {
                // A leftover temporary file is harmless; the real failure is reported by the caller.
            }
        }

        // ================================================================== JSON

        /// <summary>
        /// Serialises an <see cref="OrderedDictionary"/>/<see cref="IList"/>/scalar tree.
        ///
        /// <para>This is the writer for the two HMI artifacts only (<c>_manifest.json</c>,
        /// <c>faceplate_types.json</c>), and it lives here rather than next to the frame writer
        /// because the artifacts are this file's contract: the test compiles this file alone and
        /// must be able to produce the same bytes. Key order is the insertion order of the
        /// dictionaries, so the files are deterministic.</para>
        /// </summary>
        public static string Serialize(object value)
        {
            StringBuilder builder = new StringBuilder(1024);
            WriteValue(builder, value, 0);
            return builder.ToString();
        }

        private static void WriteValue(StringBuilder builder, object value, int depth)
        {
            if (value == null) { builder.Append("null"); return; }
            string text = value as string;
            if (text != null) { WriteString(builder, text); return; }
            if (value is bool) { builder.Append((bool)value ? "true" : "false"); return; }
            if (value is int || value is long || value is short || value is byte
                || value is uint || value is ulong || value is ushort || value is sbyte)
            {
                builder.Append(Convert.ToString(value, CultureInfo.InvariantCulture));
                return;
            }
            if (value is double)
            {
                double number = (double)value;
                if (double.IsNaN(number) || double.IsInfinity(number)) { builder.Append("null"); return; }
                builder.Append(number.ToString("R", CultureInfo.InvariantCulture));
                return;
            }
            if (value is decimal)
            {
                builder.Append(((decimal)value).ToString(CultureInfo.InvariantCulture));
                return;
            }
            IDictionary dictionary = value as IDictionary;
            if (dictionary != null) { WriteDictionary(builder, dictionary, depth); return; }
            IEnumerable items = value as IEnumerable;
            if (items != null) { WriteArray(builder, items, depth); return; }
            WriteString(builder, Convert.ToString(value, CultureInfo.InvariantCulture));
        }

        private static void WriteDictionary(StringBuilder builder, IDictionary value, int depth)
        {
            builder.Append('{');
            bool first = true;
            foreach (DictionaryEntry entry in value)
            {
                if (!first) builder.Append(',');
                first = false;
                NewLine(builder, depth + 1);
                WriteString(builder, Convert.ToString(entry.Key, CultureInfo.InvariantCulture));
                builder.Append(": ");
                WriteValue(builder, entry.Value, depth + 1);
            }
            if (!first) NewLine(builder, depth);
            builder.Append('}');
        }

        private static void WriteArray(StringBuilder builder, IEnumerable value, int depth)
        {
            builder.Append('[');
            bool first = true;
            foreach (object item in value)
            {
                if (!first) builder.Append(',');
                first = false;
                NewLine(builder, depth + 1);
                WriteValue(builder, item, depth + 1);
            }
            if (!first) NewLine(builder, depth);
            builder.Append(']');
        }

        private static void NewLine(StringBuilder builder, int depth)
        {
            builder.Append('\n');
            builder.Append(' ', depth * 2);
        }

        private static void WriteString(StringBuilder builder, string value)
        {
            if (value == null) { builder.Append("null"); return; }
            builder.Append('"');
            foreach (char c in value)
            {
                switch (c)
                {
                    case '"': builder.Append("\\\""); break;
                    case '\\': builder.Append("\\\\"); break;
                    case '\b': builder.Append("\\b"); break;
                    case '\f': builder.Append("\\f"); break;
                    case '\n': builder.Append("\\n"); break;
                    case '\r': builder.Append("\\r"); break;
                    case '\t': builder.Append("\\t"); break;
                    default:
                        if (c < ' ' || c == '\u007f' || c == '\u2028' || c == '\u2029')
                        {
                            builder.Append("\\u");
                            builder.Append(((int)c).ToString("x4", CultureInfo.InvariantCulture));
                        }
                        else
                        {
                            builder.Append(c);
                        }
                        break;
                }
            }
            builder.Append('"');
        }
    }
}
