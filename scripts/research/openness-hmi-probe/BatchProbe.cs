using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.HW;
using Siemens.Engineering.Hmi.Screen;

namespace HmiProbe
{
    /// <summary>
    /// "How much of a screen can actually be edited from the XML?"
    ///
    /// One screen, one import, many independent edits — then everything is read
    /// back and each edit is scored KEPT / REVERTED / REJECTED / DROPPED. This is
    /// the number that decides whether an XML-based HMI editor is practical.
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class BatchProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;
        private static string _outDir;

        private sealed class Edit
        {
            public string Kind;         // Hmi.Screen.Button …
            public string ObjectName;
            public string Attribute;
            public string NewValue;
            public string OldValue;
        }

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            _outDir = outDir;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("batch: opened " + _project.Name);

                string file = Path.Combine(outDir, "bt-source.xml");
                string template = null;
                string screenName = null;
                Try("export template", () =>
                {
                    foreach (Screen s in Hmi().ScreenFolder.Screens)
                    {
                        if (File.Exists(file)) File.Delete(file);
                        s.Export(new FileInfo(file), ExportOptions.None);
                        screenName = s.Name;
                        template = File.ReadAllText(file);
                        return "'" + s.Name + "' -> " + new FileInfo(file).Length + " B";
                    }
                    return "no screen";
                });
                if (template == null) return;

                // ---- plan: a spread of the attributes a UI editor would touch ----
                List<Edit> plan = new List<Edit>();
                Plan(plan, template, "Hmi.Screen.Button", "Left", "+100");
                Plan(plan, template, "Hmi.Screen.Button", "Top", "+50");
                Plan(plan, template, "Hmi.Screen.Button", "Width", "180");
                Plan(plan, template, "Hmi.Screen.Button", "Height", "64");
                Plan(plan, template, "Hmi.Screen.Button", "BackColor", "12, 34, 56");
                Plan(plan, template, "Hmi.Screen.Button", "ForeColor", "250, 250, 0");
                Plan(plan, template, "Hmi.Screen.Button", "BorderWidth", "7");
                Plan(plan, template, "Hmi.Screen.Button", "CornerRadius", "9");
                Plan(plan, template, "Hmi.Screen.TextField", "Left", "+40");
                Plan(plan, template, "Hmi.Screen.TextField", "Width", "222");
                Plan(plan, template, "Hmi.Screen.TextField", "BackColor", "0, 128, 0");
                Plan(plan, template, "Hmi.Screen.TextField", "HorizontalAlignment", "Left");
                Plan(plan, template, "Hmi.Screen.Rectangle", "Left", "+30");
                Plan(plan, template, "Hmi.Screen.Rectangle", "Width", "333");
                Plan(plan, template, "Hmi.Screen.Rectangle", "BackColor", "200, 0, 0");
                Plan(plan, template, "Hmi.Screen.Rectangle", "RoundCornerWidth", "12");
                Plan(plan, template, "Hmi.Screen.IOField", "Left", "+25");
                Plan(plan, template, "Hmi.Screen.IOField", "Width", "144");
                // FieldLength is derived from FormatPattern: both must change together
                // (proved by the previous run's rejection message).
                Plan(plan, template, "Hmi.Screen.IOField", "FormatPattern", "????????????????");
                Plan(plan, template, "Hmi.Screen.IOField", "FieldLength", "16");
                Plan(plan, template, "Hmi.Screen.IOField", "ForeColor", "0, 0, 200");
                Plan(plan, template, "Hmi.Screen.Gauge", "Left", "+15");
                Plan(plan, template, "Hmi.Screen.Gauge", "MaximumValue", "777");
                Plan(plan, template, "Hmi.Screen.Gauge", "PointerColor", "255, 0, 255");

                Say("batch: planned " + plan.Count + " edits on one screen");

                // ---- apply them all ------------------------------------------
                string edited = template;
                foreach (Edit e in plan)
                {
                    edited = Apply(edited, e);
                }
                // a caption edit: the first multilingual <p> inside the screen
                Match caption = Regex.Match(edited, "<p>([^<]{1,40})</p>");
                string captionBefore = caption.Success ? caption.Groups[1].Value : null;
                if (caption.Success)
                {
                    edited = edited.Substring(0, caption.Groups[1].Index) + "BATCH_CAPTION"
                        + edited.Substring(caption.Groups[1].Index + caption.Groups[1].Length);
                }

                string gen = Path.Combine(outDir, "bt-generated.xml");
                File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">ZZ_Batch_Screen<"));

                Try("import the edited screen", () =>
                {
                    IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                    return c.Count + " screen(s)";
                });

                string back = Path.Combine(outDir, "bt-reexport.xml");
                bool ok = false;
                Try("re-export", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Batch_Screen");
                    if (s == null) return "not found";
                    if (File.Exists(back)) File.Delete(back);
                    s.Export(new FileInfo(back), ExportOptions.None);
                    ok = true;
                    return new FileInfo(back).Length + " B";
                });
                if (!ok) return;

                string round = File.ReadAllText(back);

                // ---- score ---------------------------------------------------
                Say("");
                Say("batch: ===== per-edit verdict =====");
                int kept = 0, reverted = 0, dropped = 0;
                foreach (Edit e in plan)
                {
                    string now = Read(round, e.Kind, e.ObjectName, e.Attribute);
                    string verdict;
                    if (now == e.NewValue) { verdict = "KEPT    "; kept++; }
                    else if (now == e.OldValue) { verdict = "REVERTED"; reverted++; }
                    else if (now == "(absent)") { verdict = "DROPPED "; dropped++; }
                    else { verdict = "OTHER   "; }
                    Say(string.Format("batch: {0} {1,-26} {2,-18} {3,-10} -> {4,-10} (got {5})",
                        verdict, e.Kind.Replace("Hmi.Screen.", ""), e.ObjectName + "." + e.Attribute, e.OldValue, e.NewValue, now));
                }
                Say("");
                Say("batch: kept=" + kept + "  reverted=" + reverted + "  dropped=" + dropped + "  of " + plan.Count);

                if (captionBefore != null)
                {
                    bool captionKept = round.Contains("BATCH_CAPTION");
                    Say("batch: caption '" + captionBefore + "' -> BATCH_CAPTION : " + (captionKept ? "KEPT" : "LOST"));
                }

                // whole-screen drift
                Say("");
                Say("batch: document bytes template=" + template.Length + " roundtrip=" + round.Length);
                foreach (string kind in new[] { "Hmi.Screen.Rectangle", "Hmi.Screen.TextField", "Hmi.Screen.Button", "Hmi.Screen.IOField", "Hmi.Screen.Gauge", "Hmi.Screen.ScreenLayer" })
                {
                    int a = Count(template, "<" + kind + " ");
                    int b = Count(round, "<" + kind + " ");
                    Say(string.Format("batch: {0,-28} {1,4} -> {2,4} {3}", kind, a, b, a == b ? "" : "<= DRIFT"));
                }

                Try("delete the batch screen", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Batch_Screen");
                    if (s == null) return "not found";
                    s.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("batch: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        /// <summary>Picks the first object of that kind that carries the attribute, and records an edit for it.</summary>
        private static void Plan(List<Edit> plan, string template, string kind, string attribute, string newValue)
        {
            Match block = Regex.Match(template, "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
            while (block.Success)
            {
                Match name = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>");
                Match value = Regex.Match(block.Value, "<" + attribute + ">([^<]*)</" + attribute + ">");
                if (name.Success && value.Success)
                {
                    string target = newValue;
                    if (newValue.StartsWith("+", StringComparison.Ordinal))
                    {
                        int delta = int.Parse(newValue.Substring(1));
                        int baseValue;
                        target = int.TryParse(value.Groups[1].Value, out baseValue) ? (baseValue + delta).ToString() : value.Groups[1].Value;
                    }
                    plan.Add(new Edit
                    {
                        Kind = kind,
                        ObjectName = name.Groups[1].Value,
                        Attribute = attribute,
                        OldValue = value.Groups[1].Value,
                        NewValue = target,
                    });
                    return;
                }
                block = block.NextMatch();
            }
            Say("batch: could not plan " + kind + "." + attribute + " (attribute absent on every object)");
        }

        private static string Apply(string xml, Edit e)
        {
            Match block = Regex.Match(xml, "<" + Regex.Escape(e.Kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(e.Kind) + ">");
            while (block.Success)
            {
                Match name = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>");
                if (name.Success && name.Groups[1].Value == e.ObjectName)
                {
                    Match value = Regex.Match(block.Value, "<" + e.Attribute + ">([^<]*)</" + e.Attribute + ">");
                    if (!value.Success) return xml;
                    string updated = block.Value.Substring(0, value.Groups[1].Index) + e.NewValue
                        + block.Value.Substring(value.Groups[1].Index + value.Groups[1].Length);
                    return xml.Replace(block.Value, updated);
                }
                block = block.NextMatch();
            }
            return xml;
        }

        private static string Read(string xml, string kind, string objectName, string attribute)
        {
            Match block = Regex.Match(xml, "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
            while (block.Success)
            {
                Match name = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>");
                if (name.Success && name.Groups[1].Value == objectName)
                {
                    Match value = Regex.Match(block.Value, "<" + attribute + ">([^<]*)</" + attribute + ">");
                    return value.Success ? value.Groups[1].Value : "(absent)";
                }
                block = block.NextMatch();
            }
            return "(object lost)";
        }

        private static int Count(string haystack, string needle)
        {
            int n = 0, i = 0;
            while ((i = haystack.IndexOf(needle, i, StringComparison.Ordinal)) >= 0) { n++; i += needle.Length; }
            return n;
        }

        private static HmiTarget Hmi()
        {
            foreach (Device device in Program.AllDevices(_project))
            {
                foreach (DeviceItem item in device.DeviceItems)
                {
                    Siemens.Engineering.HW.Features.SoftwareContainer container = null;
                    try { container = item.GetService<Siemens.Engineering.HW.Features.SoftwareContainer>(); }
                    catch (Exception) { }
                    if (container == null || container.Software == null) continue;
                    HmiTarget hmi = container.Software as HmiTarget;
                    if (hmi != null) return hmi;
                }
            }
            throw new InvalidOperationException("no HMI target");
        }

        private static void Try(string label, Func<string> action)
        {
            try { Say("    [OK]   " + label + " -> " + action()); }
            catch (Exception ex)
            {
                Exception e = ex;
                while (e.InnerException != null) e = e.InnerException;
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 700));
            }
        }

        private static void Say(string line) { _say(line); }

        private static string Trim(string s, int max)
        {
            if (s == null) return "";
            s = s.Replace("\r", " ").Replace("\n", " ");
            return s.Length <= max ? s : s.Substring(0, max) + "…";
        }
    }
}

