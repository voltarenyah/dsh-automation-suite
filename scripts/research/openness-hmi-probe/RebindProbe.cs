using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.HW;
using Siemens.Engineering.Hmi.Screen;
using Siemens.Engineering.Hmi.Tag;

namespace HmiProbe
{
    /// <summary>
    /// Rewiring: change which HMI tag a screen control is bound to, through the
    /// XML only. This is the test that decides whether "generate a screen from a
    /// template and point it at this machine's tags" is possible.
    ///
    /// It also prints how many bindings the screen has, so the answer carries a
    /// denominator instead of an anecdote.
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class RebindProbe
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
                Say("rebind: opened " + _project.Name);

                // Pick the screen with the most <Tag> references — the richest sample.
                string file = Path.Combine(outDir, "rb-source.xml");
                string template = null;
                string screenName = null;
                Try("find a screen with tag references", () =>
                {
                    Screen best = null;
                    int bestCount = 0;
                    foreach (Screen s in AllScreens(Hmi()))
                    {
                        string tmp = Path.Combine(outDir, "rb-scan.xml");
                        if (File.Exists(tmp)) File.Delete(tmp);
                        s.Export(new FileInfo(tmp), ExportOptions.None);
                        string text = File.ReadAllText(tmp);
                        int n = Count(text, "<Tag TargetID=\"@OpenLink\">");
                        if (n > bestCount) { bestCount = n; best = s; template = text; screenName = s.Name; }
                    }
                    if (best == null) return "no screen exported";
                    if (File.Exists(file)) File.Delete(file);
                    best.Export(new FileInfo(file), ExportOptions.None);
                    template = File.ReadAllText(file);
                    return "'" + screenName + "' with " + bestCount + " tag reference(s)";
                });
                if (template == null) return;

                // Every distinct tag name the screen references.
                List<string> referenced = new List<string>();
                foreach (Match m in Regex.Matches(template, "<Tag TargetID=\"@OpenLink\">\\s*<Name>([^<]+)</Name>"))
                    if (!referenced.Contains(m.Groups[1].Value)) referenced.Add(m.Groups[1].Value);
                Say("rebind: distinct HMI tags referenced = " + referenced.Count);
                for (int i = 0; i < referenced.Count && i < 6; i++) Say("rebind:   - " + referenced[i]);

                if (referenced.Count == 0) { Say("rebind: nothing to rewire"); return; }

                // Find an HMI tag that is NOT referenced by this screen.
                string oldTag = referenced[0];
                string newTag = null;
                foreach (TagTable table in AllTagTables(Hmi()))
                {
                    foreach (Tag t in table.Tags)
                    {
                        if (referenced.Contains(t.Name)) continue;
                        newTag = t.Name;
                        break;
                    }
                    if (newTag != null) break;
                }
                if (newTag == null) { Say("rebind: no unused HMI tag available"); return; }

                Say("rebind: rewiring '" + oldTag + "' -> '" + newTag + "'");
                string edited = template.Replace(">" + oldTag + "<", ">" + newTag + "<");
                string gen = Path.Combine(outDir, "rb-generated.xml");
                File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">ZZ_Rebind_Screen<"));

                Try("import", () =>
                {
                    IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                    return c.Count + " screen(s)";
                });

                string back = Path.Combine(outDir, "rb-reexport.xml");
                bool ok = false;
                Try("re-export", () =>
                {
                    Screen s = FindScreen(Hmi(), "ZZ_Rebind_Screen");
                    if (s == null) return "not found";
                    if (File.Exists(back)) File.Delete(back);
                    s.Export(new FileInfo(back), ExportOptions.None);
                    ok = true;
                    return new FileInfo(back).Length + " B";
                });
                if (!ok) return;

                string round = File.ReadAllText(back);
                int oldLeft = Count(round, ">" + oldTag + "<");
                int newThere = Count(round, ">" + newTag + "<");
                Say("rebind: [ " + (newThere > 0 && oldLeft == 0 ? "REWIRED" : (newThere > 0 ? "PARTIAL" : "KEPT OLD")) + " ]");
                Say("rebind:   old tag occurrences now = " + oldLeft + "   new tag occurrences = " + newThere);

                Try("compile after rewiring", () =>
                {
                    Siemens.Engineering.Compiler.ICompilable c = Hmi().GetService<Siemens.Engineering.Compiler.ICompilable>();
                    DateTime t = DateTime.UtcNow;
                    Siemens.Engineering.Compiler.CompilerResult r = c.Compile();
                    return "state=" + r.State + " errors=" + r.ErrorCount + " warnings=" + r.WarningCount
                        + " in " + (DateTime.UtcNow - t).TotalSeconds.ToString("F1") + " s";
                });

                Try("delete the generated screen", () =>
                {
                    Screen s = FindScreen(Hmi(), "ZZ_Rebind_Screen");
                    if (s == null) return "not found";
                    s.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("rebind: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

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

        private static Screen FindScreen(HmiTarget hmi, string name)
        {
            Screen direct = hmi.ScreenFolder.Screens.Find(name);
            if (direct != null) return direct;
            return null;
        }

        private static List<Screen> AllScreens(HmiTarget hmi)
        {
            List<Screen> all = new List<Screen>();
            foreach (Screen s in hmi.ScreenFolder.Screens) all.Add(s);
            return all;
        }

        private static List<TagTable> AllTagTables(HmiTarget hmi)
        {
            List<TagTable> all = new List<TagTable>();
            foreach (TagTable t in hmi.TagFolder.TagTables) all.Add(t);
            return all;
        }

        private static int Count(string haystack, string needle)
        {
            int n = 0, i = 0;
            while ((i = haystack.IndexOf(needle, i, StringComparison.Ordinal)) >= 0) { n++; i += needle.Length; }
            return n;
        }

        private static void Try(string label, Func<string> action)
        {
            try { Say("    [OK]   " + label + " -> " + action()); }
            catch (Exception ex)
            {
                Exception e = ex;
                while (e.InnerException != null) e = e.InnerException;
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 500));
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


