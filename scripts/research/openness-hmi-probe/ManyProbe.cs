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
    /// "Does EVERY control survive the round trip, or only the ones I happened to try?"
    ///
    /// The batch probe (24 edits on 24 attributes) said 23 KEPT / 1 dropped, and one
    /// earlier run lost a Button.Height. Both are single samples. So this probe edits
    /// the SAME attribute on EVERY object of a kind and counts the outcomes:
    ///
    ///   all 23 Buttons      Height += 13
    ///   all 51 TextFields   Width  += 7
    ///   all 50 Rectangles   Left   += 5
    ///
    /// A per-object tally is the only honest denominator for "most parameters can be
    /// edited". Throwaway copy; never saves.
    /// </summary>
    internal static class ManyProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;
        private static string _outDir;

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            _outDir = outDir;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("many: opened " + _project.Name);

                string file = Path.Combine(outDir, "mn-source.xml");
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
                        return "'" + s.Name + "'";
                    }
                    return "no screen";
                });
                if (template == null) return;

                // ---- edit every object of three kinds -------------------------
                string edited = template;
                edited = ShiftAll(edited, "Hmi.Screen.Button", "Height", 13, "Button.Height");
                edited = ShiftAll(edited, "Hmi.Screen.TextField", "Width", 7, "TextField.Width");
                edited = ShiftAll(edited, "Hmi.Screen.Rectangle", "Left", 5, "Rectangle.Left");

                string gen = Path.Combine(outDir, "mn-generated.xml");
                File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">ZZ_Many_Screen<"));

                Try("import", () =>
                {
                    IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                    return c.Count + " screen(s)";
                });

                string back = Path.Combine(outDir, "mn-reexport.xml");
                bool ok = false;
                Try("re-export", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Many_Screen");
                    if (s == null) return "not found";
                    if (File.Exists(back)) File.Delete(back);
                    s.Export(new FileInfo(back), ExportOptions.None);
                    ok = true;
                    return new FileInfo(back).Length + " B";
                });
                if (!ok) return;

                string round = File.ReadAllText(back);
                Say("");
                Tally(template, round, "Hmi.Screen.Button", "Height", 13);
                Tally(template, round, "Hmi.Screen.TextField", "Width", 7);
                Tally(template, round, "Hmi.Screen.Rectangle", "Left", 5);

                Try("compile", () =>
                {
                    Siemens.Engineering.Compiler.ICompilable c = Hmi().GetService<Siemens.Engineering.Compiler.ICompilable>();
                    DateTime t = DateTime.UtcNow;
                    Siemens.Engineering.Compiler.CompilerResult r = c.Compile();
                    return "state=" + r.State + " errors=" + r.ErrorCount + " warnings=" + r.WarningCount
                        + " in " + (DateTime.UtcNow - t).TotalSeconds.ToString("F1") + " s";
                });

                Try("delete", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Many_Screen");
                    if (s == null) return "not found";
                    s.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("many: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        /// <summary>Adds a delta to one attribute of every object of a kind.</summary>
        private static string ShiftAll(string xml, string kind, string attribute, int delta, string label)
        {
            string pattern = "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">";
            MatchCollection blocks = Regex.Matches(xml, pattern);
            // work back-to-front so earlier replacements keep later offsets valid
            List<Match> list = new List<Match>();
            foreach (Match m in blocks) list.Add(m);
            int changed = 0;
            for (int i = list.Count - 1; i >= 0; i--)
            {
                string block = list[i].Value;
                Match value = Regex.Match(block, "<" + attribute + ">([^<]*)</" + attribute + ">");
                if (!value.Success) continue;
                int current;
                if (!int.TryParse(value.Groups[1].Value, out current)) continue;
                string updated = block.Substring(0, value.Groups[1].Index) + (current + delta)
                    + block.Substring(value.Groups[1].Index + value.Groups[1].Length);
                xml = xml.Substring(0, list[i].Index) + updated + xml.Substring(list[i].Index + list[i].Length);
                changed++;
            }
            Say("many: " + label + " += " + delta + " applied to " + changed + " object(s)");
            return xml;
        }

        /// <summary>Per-object comparison of one attribute across the whole screen.</summary>
        private static void Tally(string before, string after, string kind, string attribute, int delta)
        {
            List<string> names = new List<string>();
            Dictionary<string, string> oldValues = ReadAll(before, kind, attribute, names);
            Dictionary<string, string> newValues = ReadAll(after, kind, attribute, null);

            int kept = 0, reverted = 0, absent = 0, missing = 0, other = 0;
            List<string> notes = new List<string>();
            foreach (string name in names)
            {
                string o = oldValues[name];
                string n;
                if (!newValues.TryGetValue(name, out n)) { missing++; notes.Add(name + ": object lost"); continue; }
                int ov;
                if (!int.TryParse(o, out ov)) { other++; continue; }
                string expected = (ov + delta).ToString();
                if (n == expected) kept++;
                else if (n == o) { reverted++; notes.Add(name + ": stayed " + n); }
                else if (n == "(absent)") { absent++; notes.Add(name + ": attribute absent"); }
                else { other++; notes.Add(name + ": " + o + " -> " + n + " (wanted " + expected + ")"); }
            }
            Say(string.Format("many: {0,-22} {1,-10} objects={2,-4} kept={3,-4} reverted={4,-3} absent={5,-3} missing={6,-3} other={7,-3}",
                kind.Replace("Hmi.Screen.", ""), attribute, names.Count, kept, reverted, absent, missing, other));
            for (int i = 0; i < notes.Count && i < 8; i++) Say("many:      ! " + notes[i]);
        }

        private static Dictionary<string, string> ReadAll(string xml, string kind, string attribute, List<string> names)
        {
            Dictionary<string, string> map = new Dictionary<string, string>(StringComparer.Ordinal);
            string pattern = "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">";
            foreach (Match m in Regex.Matches(xml, pattern))
            {
                Match name = Regex.Match(m.Value, @"<ObjectName>([^<]*)</ObjectName>");
                if (!name.Success) continue;
                string key = name.Groups[1].Value;
                if (map.ContainsKey(key)) continue;   // first wins; duplicates get their own test later
                Match value = Regex.Match(m.Value, "<" + attribute + ">([^<]*)</" + attribute + ">");
                map[key] = value.Success ? value.Groups[1].Value : "(absent)";
                if (names != null) names.Add(key);
            }
            return map;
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
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 600));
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
