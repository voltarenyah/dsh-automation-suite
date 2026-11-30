// Probe host for the HMI export contract (issue #29).
//
// Compiled by `test/23-hmi-export.test.mjs` together with the real
// `controller/HmiExportPlan.cs`:
//
//     csc.exe /out:<tmp>/probe.exe HmiExportPlan.cs ProbeMain.cs
//
// There is no reflection and no dependency on the controller binary: the file under test is
// compiled into *this* assembly, so the probe calls exactly the code that ships. Nothing here
// touches TIA Portal — the Openness export is replaced by "copy this fixture into the target",
// which is the same seam the real operation uses.
//
// Usage: probe.exe <mode> [--name value | --name value1,value2 | --target c|n|g|fixture|defaults ...]
// Output: one JSON object on stdout (written with HmiExportPlan.Serialize, so the artifacts and
// the result use the same writer). Exit 0 on a scenario, 2 when the probe itself failed.

using System;
using System.Collections;
using System.Collections.Generic;
using System.Collections.Specialized;
using System.Diagnostics;
using System.IO;
using System.Text;

using TiaOpennessV17Min.Controller;

internal static class HmiExportProbe
{
    private static int Main(string[] args)
    {
        try
        {
            if (args.Length == 0)
            {
                Console.Error.WriteLine("usage: probe.exe <run|dry|wants|signature|planitem> [options]");
                return 2;
            }
            string mode = args[0];
            Options options = Options.Parse(args, 1);
            OrderedDictionary result;
            if (string.Equals(mode, "run", StringComparison.Ordinal)) result = Run(options);
            else if (string.Equals(mode, "dry", StringComparison.Ordinal)) result = Dry(options);
            else if (string.Equals(mode, "wants", StringComparison.Ordinal)) result = Wants(options);
            else if (string.Equals(mode, "signature", StringComparison.Ordinal)) result = Signature(options);
            else if (string.Equals(mode, "planitem", StringComparison.Ordinal)) result = PlanItem(options);
            else
            {
                Console.Error.WriteLine("unknown mode " + mode);
                return 2;
            }
            Console.Out.Write(HmiExportPlan.Serialize(result));
            Console.Out.Write('\n');
            return 0;
        }
        catch (Exception ex)
        {
            OrderedDictionary failure = new OrderedDictionary();
            failure["probeError"] = ex.GetType().FullName + ": " + ex.Message;
            failure["probeStackTrace"] = ex.StackTrace;
            Console.Out.Write(HmiExportPlan.Serialize(failure));
            Console.Out.Write('\n');
            return 2;
        }
    }

    // ------------------------------------------------------------------ scenarios

    private static OrderedDictionary Run(Options options)
    {
        Recorder recorder = new Recorder();
        List<string> notFound = new List<string>();
        HmiExportPlan.PlanRequest request = PlanRequestOf(options, recorder, notFound);
        int writes = 0;
        request.Write = delegate(int position, string path, bool withDefaults)
        {
            writes++;
            string name = request.Plan[position].Name;
            if (options.Refuse.Contains(name)) return "The export of '" + name + "' is not permitted.";
            string fixture = options.FixtureFor(name, withDefaults);
            if (fixture == null) return "the probe has no fixture for '" + name + "'";
            string directory = Path.GetDirectoryName(path);
            if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
            if (options.Garbage.Contains(name))
            {
                File.WriteAllText(path, "<Document><unclosed>", new UTF8Encoding(false));
                return null;
            }
            if (options.Truncate.Contains(name))
            {
                File.WriteAllText(path, string.Empty, new UTF8Encoding(false));
                return null;
            }
            File.Copy(fixture, path, true);
            return null;
        };
        request.DurationMs = 0;
        if (options.ElapsedMs >= 0)
        {
            // Stands in for the controller's stopwatch: the point is that the value is read after
            // the write pass, and that it lands in the response but never in the manifest.
            long elapsed = options.ElapsedMs;
            request.ElapsedMs = delegate { return elapsed; };
        }

        HmiExportPlan.PlanOutcome outcome = HmiExportPlan.ExecutePlan(request);
        OrderedDictionary result = new OrderedDictionary();
        result["ok"] = outcome.ErrorCode == null;
        result["code"] = outcome.ErrorCode;
        result["message"] = outcome.ErrorMessage;
        result["data"] = outcome.Data;
        result["details"] = outcome.ErrorDetails;
        result["changes"] = recorder.Changes();
        result["diagnostics"] = recorder.Diagnostics();
        result["writes"] = writes;
        return result;
    }

    private static OrderedDictionary Dry(Options options)
    {
        Recorder recorder = new Recorder();
        List<string> notFound = new List<string>();
        HmiExportPlan.PlanRequest request = PlanRequestOf(options, recorder, notFound);
        string problem;
        string resolved = HmiExportPlan.ResolveOutputDirectory(request.OutputDir, false, out problem);
        OrderedDictionary data = HmiExportPlan.BuildDryRunData(request, resolved);
        data["directoryProblem"] = problem;
        OrderedDictionary result = new OrderedDictionary();
        result["ok"] = true;
        result["data"] = data;
        result["diagnostics"] = recorder.Diagnostics();
        return result;
    }

    private static OrderedDictionary Wants(Options options)
    {
        List<object> rows = new List<object>();
        HashSet<string> wanted = new HashSet<string>(options.ScreenNames, StringComparer.OrdinalIgnoreCase);
        foreach (string candidate in options.Candidates)
        {
            string[] parts = candidate.Split('|');
            string category = parts.Length > 0 ? parts[0] : string.Empty;
            string name = parts.Length > 1 ? parts[1] : string.Empty;
            bool isScreen = parts.Length <= 2 || !string.Equals(parts[2], "family", StringComparison.Ordinal);
            OrderedDictionary row = new OrderedDictionary();
            row["category"] = category;
            row["name"] = name;
            row["kept"] = HmiExportPlan.PlanWants(category, isScreen, name, options.Categories,
                options.ScreenKinds, wanted);
            rows.Add(row);
        }
        OrderedDictionary result = new OrderedDictionary();
        result["ok"] = true;
        result["rows"] = rows;
        return result;
    }

    /// <summary>
    /// Two files that differ only inside <c>&lt;DocumentInfo&gt;</c> must hash the same, and a
    /// content change must hash differently. This is the rule that makes a re-run skip.
    /// </summary>
    private static OrderedDictionary Signature(Options options)
    {
        OrderedDictionary result = new OrderedDictionary();
        result["ok"] = true;
        List<object> rows = new List<object>();
        Dictionary<string, string> signatures = new Dictionary<string, string>(StringComparer.Ordinal);
        foreach (string file in options.Files)
        {
            OrderedDictionary row = new OrderedDictionary();
            string signature = HmiExportPlan.ContentSignature(file);
            string key = Path.GetFileName(file) + "|" + signature;
            row["file"] = Path.GetFileName(file);
            row["signature"] = signature;
            row["sha256"] = HmiExportPlan.Sha256OfFile(file);
            row["count"] = key.Length;
            signatures[Path.GetFileName(file)] = signature;
            rows.Add(row);
        }
        result["rows"] = rows;
        return result;
    }

    /// <summary>Path assignment: the relative path, the collision suffix, and the sanitising.</summary>
    private static OrderedDictionary PlanItem(Options options)
    {
        HashSet<string> used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        List<object> rows = new List<object>();
        foreach (string candidate in options.Candidates)
        {
            string[] parts = candidate.Split('|');
            string category = parts.Length > 0 ? parts[0] : "screens";
            string name = parts.Length > 1 ? parts[1] : string.Empty;
            string group = parts.Length > 2 ? parts[2] : string.Empty;
            string warning;
            HmiExportPlan.PlanTarget item = HmiExportPlan.PlanItem(category, name, group, options.OutputDir,
                used, out warning);
            OrderedDictionary row = new OrderedDictionary();
            row["name"] = item.Name;
            row["relativeFile"] = item.RelativeFile;
            row["file"] = item.File;
            row["isScreenFamily"] = item.IsScreenFamily;
            row["expectedRootObject"] = item.ExpectedRootObject;
            row["warning"] = warning;
            rows.Add(row);
        }
        OrderedDictionary result = new OrderedDictionary();
        result["ok"] = true;
        result["rows"] = rows;
        return result;
    }

    // ------------------------------------------------------------------ the request

    private static HmiExportPlan.PlanRequest PlanRequestOf(Options options, Recorder recorder, List<string> notFound)
    {
        HmiExportPlan.PlanRequest request = new HmiExportPlan.PlanRequest();
        request.Device = options.Device;
        request.Software = options.Software;
        request.OutputDir = options.OutputDir;
        request.ExportOptionName = options.ExportOptions;
        request.Categories = options.Categories;
        request.ScreenKinds = options.ScreenKinds;
        request.ScreenNames = options.ScreenNames;
        request.ScreenNamesNotFound = notFound;
        request.WriteManifest = options.WriteManifest;
        request.MaxItems = options.MaxItems;
        request.Log = recorder;

        HashSet<string> used = new HashSet<string>(StringComparer.OrdinalIgnoreCase);
        List<HmiExportPlan.PlanTarget> plan = new List<HmiExportPlan.PlanTarget>();
        foreach (string target in options.Targets)
        {
            string[] parts = target.Split('|');
            string category = parts.Length > 0 ? parts[0] : "screens";
            string name = parts.Length > 1 ? parts[1] : string.Empty;
            string group = parts.Length > 2 ? parts[2] : string.Empty;
            string warning;
            plan.Add(HmiExportPlan.PlanItem(category, name, group, options.OutputDir, used, out warning));
            if (!string.IsNullOrEmpty(warning)) recorder.Warning(warning);
        }
        request.Plan = plan;
        return request;
    }

    // ------------------------------------------------------------------ plumbing

    private sealed class Recorder : HmiExportPlan.IHmiExportLog
    {
        private readonly List<object> _changes = new List<object>();
        private readonly List<object> _diagnostics = new List<object>();

        public void Info(string message) { Add("info", message); }

        public void Warning(string message) { Add("warning", message); }

        public void Progress(string phase, string message) { Add("progress:" + phase, message); }

        public void Change(string kind, string target, string action, string detail)
        {
            OrderedDictionary change = new OrderedDictionary();
            change["kind"] = kind;
            change["target"] = target;
            change["action"] = action;
            change["detail"] = detail;
            _changes.Add(change);
        }

        public List<object> Changes() { return _changes; }

        public List<object> Diagnostics() { return _diagnostics; }

        private void Add(string level, string message)
        {
            OrderedDictionary item = new OrderedDictionary();
            item["level"] = level;
            item["message"] = message;
            _diagnostics.Add(item);
        }
    }

    private sealed class Options
    {
        public string Device = "HMI_1";
        public string Software = "HMI_RT_1";
        public string OutputDir;
        public string ExportOptions = "none";
        public List<string> Categories = new List<string>(HmiExportPlan.CategoryNames);
        public List<string> ScreenKinds = new List<string>(HmiExportPlan.ScreenKindNames);
        public List<string> ScreenNames = new List<string>();
        public bool WriteManifest = true;
        public int MaxItems = HmiExportPlan.DefaultMaxItems;
        public long ElapsedMs = -1;
        public readonly List<string> Targets = new List<string>();
        public readonly List<string> Candidates = new List<string>();
        public readonly List<string> Files = new List<string>();
        public readonly HashSet<string> Refuse = new HashSet<string>(StringComparer.Ordinal);
        public readonly HashSet<string> Garbage = new HashSet<string>(StringComparer.Ordinal);
        public readonly HashSet<string> Truncate = new HashSet<string>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _fixtures = new Dictionary<string, string>(StringComparer.Ordinal);
        private readonly Dictionary<string, string> _defaultsFixtures = new Dictionary<string, string>(StringComparer.Ordinal);

        public string FixtureFor(string name, bool withDefaults)
        {
            if (withDefaults)
            {
                string defaults;
                if (_defaultsFixtures.TryGetValue(name, out defaults)) return defaults;
            }
            string fixture;
            return _fixtures.TryGetValue(name, out fixture) ? fixture : null;
        }

        public static Options Parse(string[] args, int start)
        {
            Options options = new Options();
            for (int i = start; i < args.Length; i++)
            {
                string key = args[i];
                string value = i + 1 < args.Length ? args[++i] : string.Empty;
                if (string.Equals(key, "--device", StringComparison.Ordinal)) options.Device = value;
                else if (string.Equals(key, "--software", StringComparison.Ordinal)) options.Software = value;
                else if (string.Equals(key, "--out", StringComparison.Ordinal)) options.OutputDir = value;
                else if (string.Equals(key, "--exportOptions", StringComparison.Ordinal)) options.ExportOptions = value;
                else if (string.Equals(key, "--categories", StringComparison.Ordinal)) options.Categories = List(value);
                else if (string.Equals(key, "--screenKinds", StringComparison.Ordinal)) options.ScreenKinds = List(value);
                else if (string.Equals(key, "--screenNames", StringComparison.Ordinal)) options.ScreenNames = List(value);
                else if (string.Equals(key, "--writeManifest", StringComparison.Ordinal)) options.WriteManifest = !string.Equals(value, "false", StringComparison.OrdinalIgnoreCase);
                else if (string.Equals(key, "--maxItems", StringComparison.Ordinal)) options.MaxItems = int.Parse(value);
                else if (string.Equals(key, "--elapsedMs", StringComparison.Ordinal)) options.ElapsedMs = long.Parse(value);
                else if (string.Equals(key, "--target", StringComparison.Ordinal)) options.Targets.Add(value);
                else if (string.Equals(key, "--candidate", StringComparison.Ordinal)) options.Candidates.Add(value);
                else if (string.Equals(key, "--file", StringComparison.Ordinal)) options.Files.Add(value);
                else if (string.Equals(key, "--refuse", StringComparison.Ordinal)) options.Refuse.Add(value);
                else if (string.Equals(key, "--garbage", StringComparison.Ordinal)) options.Garbage.Add(value);
                else if (string.Equals(key, "--truncate", StringComparison.Ordinal)) options.Truncate.Add(value);
                else if (string.Equals(key, "--fixture", StringComparison.Ordinal))
                {
                    // name|path
                    int split = value.IndexOf('|');
                    if (split <= 0) throw new ArgumentException("--fixture expects name|path");
                    options._fixtures[value.Substring(0, split)] = value.Substring(split + 1);
                }
                else if (string.Equals(key, "--defaultsFixture", StringComparison.Ordinal))
                {
                    int split = value.IndexOf('|');
                    if (split <= 0) throw new ArgumentException("--defaultsFixture expects name|path");
                    options._defaultsFixtures[value.Substring(0, split)] = value.Substring(split + 1);
                }
                else throw new ArgumentException("unknown option " + key);
            }
            return options;
        }

        private static List<string> List(string value)
        {
            List<string> result = new List<string>();
            if (value == null) return result;
            foreach (string part in value.Split(','))
            {
                if (part.Length > 0) result.Add(part);
            }
            return result;
        }
    }
}
