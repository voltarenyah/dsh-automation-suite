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
    /// Beyond editing: can the XML be used to CREATE structure?
    ///
    ///   A. clone one Button twice into the same screen (new IDs, new names)
    ///   B. delete one control from the screen
    ///   C. rebind one control's PLC tag to another existing tag
    ///
    /// A and C are what a "generate the screen from a template" feature needs;
    /// B is what an editor needs. Every step is verified by re-export + compile.
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class StructureProbe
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
                Say("struct: opened " + _project.Name);

                string file = Path.Combine(outDir, "st-source.xml");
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

                // ---- A. clone a Button ---------------------------------------
                string edited = template;
                Match button = Regex.Match(edited, @"<Hmi\.Screen\.Button\s[^>]*>[\s\S]*?</Hmi\.Screen\.Button>");
                int maxId = MaxId(template);
                string clone1 = null, clone2 = null;
                if (button.Success)
                {
                    string block = button.Value;
                    string objectName = Regex.Match(block, @"<ObjectName>([^<]*)</ObjectName>").Groups[1].Value;
                    clone1 = Rename(Clone(block, maxId + 1), objectName + "_Clone1");
                    clone2 = Rename(Clone(block, maxId + 1000), objectName + "_Clone2");
                    // place them somewhere empty
                    clone1 = SetValue(clone1, "Left", "40");
                    clone1 = SetValue(clone1, "Top", "400");
                    clone2 = SetValue(clone2, "Left", "200");
                    clone2 = SetValue(clone2, "Top", "400");
                    edited = edited.Replace(block, block + Environment.NewLine + clone1 + Environment.NewLine + clone2);
                    Say("struct: A. cloning '" + objectName + "' x2 (ids 0x" + (maxId + 1).ToString("X") + ", 0x" + (maxId + 1000).ToString("X") + ")");
                }

                // ---- B. delete one Rectangle ---------------------------------
                Match rect = Regex.Match(edited, @"<Hmi\.Screen\.Rectangle\s[^>]*>[\s\S]*?</Hmi\.Screen\.Rectangle>");
                string deletedName = null;
                if (rect.Success)
                {
                    deletedName = Regex.Match(rect.Value, @"<ObjectName>([^<]*)</ObjectName>").Groups[1].Value;
                    edited = edited.Replace(rect.Value, string.Empty);
                    Say("struct: B. deleting Rectangle '" + deletedName + "'");
                }

                // ---- C. rebind a PLC tag -------------------------------------
                Match controllerTag = Regex.Match(edited, @"<ControllerTag TargetID=""@OpenLink"">\s*<Name>([^<]+)</Name>");
                string oldTag = null, newTag = null;
                if (controllerTag.Success)
                {
                    oldTag = controllerTag.Groups[1].Value;
                    newTag = PickAnotherPlcTag(oldTag);
                    if (newTag != null)
                    {
                        edited = edited.Substring(0, controllerTag.Groups[1].Index) + newTag
                            + edited.Substring(controllerTag.Groups[1].Index + controllerTag.Groups[1].Length);
                        Say("struct: C. rebinding PLC tag '" + oldTag + "' -> '" + newTag + "'");
                    }
                    else Say("struct: C. no second PLC tag found to rebind to");
                }
                else Say("struct: C. this screen has no linked HMI tag");

                string gen = Path.Combine(outDir, "st-generated.xml");
                File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">ZZ_Struct_Screen<"));

                Try("import", () =>
                {
                    IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                    return c.Count + " screen(s)";
                });

                string back = Path.Combine(outDir, "st-reexport.xml");
                bool ok = false;
                Try("re-export", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Struct_Screen");
                    if (s == null) return "not found";
                    if (File.Exists(back)) File.Delete(back);
                    s.Export(new FileInfo(back), ExportOptions.None);
                    ok = true;
                    return new FileInfo(back).Length + " B";
                });
                if (!ok) return;

                string round = File.ReadAllText(back);
                Say("");
                Say("struct: ===== verdict =====");
                Say("struct: [A] Buttons: template=" + Count(template, "<Hmi.Screen.Button ")
                    + " -> roundtrip=" + Count(round, "<Hmi.Screen.Button ")
                    + "  (clones present: " + round.Contains("Clone1") + " / " + round.Contains("Clone2") + ")");
                Say("struct: [B] Rectangles: template=" + Count(template, "<Hmi.Screen.Rectangle ")
                    + " -> roundtrip=" + Count(round, "<Hmi.Screen.Rectangle ")
                    + "  ('" + deletedName + "' still present: " + round.Contains(">" + deletedName + "<") + ")");
                if (oldTag != null && newTag != null)
                    Say("struct: [C] ControllerTag '" + oldTag + "' -> '" + newTag + "' present: " + round.Contains(">" + newTag + "<")
                        + "   (old still present: " + round.Contains(">" + oldTag + "<") + ")");

                Try("compile the HMI after these structural changes", () =>
                {
                    Siemens.Engineering.Compiler.ICompilable compilable = Hmi().GetService<Siemens.Engineering.Compiler.ICompilable>();
                    if (compilable == null) return "no compile service";
                    DateTime t = DateTime.UtcNow;
                    Siemens.Engineering.Compiler.CompilerResult r = compilable.Compile();
                    return "state=" + r.State + " errors=" + r.ErrorCount + " warnings=" + r.WarningCount
                        + " in " + (DateTime.UtcNow - t).TotalSeconds.ToString("F1") + " s";
                });

                Try("delete the generated screen", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Struct_Screen");
                    if (s == null) return "not found";
                    s.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("struct: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        private static string PickAnotherPlcTag(string current)
        {
            try
            {
                foreach (Device device in Program.AllDevices(_project))
                {
                    foreach (DeviceItem item in device.DeviceItems)
                    {
                        Siemens.Engineering.HW.Features.SoftwareContainer container = null;
                        try { container = item.GetService<Siemens.Engineering.HW.Features.SoftwareContainer>(); }
                        catch (Exception) { }
                        Siemens.Engineering.SW.PlcSoftware plc = container == null ? null : container.Software as Siemens.Engineering.SW.PlcSoftware;
                        if (plc == null) continue;
                        foreach (Siemens.Engineering.SW.Tags.PlcTagTable table in plc.TagTableGroup.TagTables)
                        {
                            foreach (Siemens.Engineering.SW.Tags.PlcTag tag in table.Tags)
                            {
                                if (tag.Name != current && !string.IsNullOrEmpty(tag.Name)) return tag.Name;
                            }
                        }
                    }
                }
            }
            catch (Exception ex) { Say("struct: tag lookup failed: " + ex.Message); }
            return null;
        }

        /// <summary>Copies a block and gives every ID a fresh value.</summary>
        private static string Clone(string block, int seed)
        {
            Dictionary<string, int> map = new Dictionary<string, int>(StringComparer.Ordinal);
            return Regex.Replace(block, "ID=\"([0-9A-Fa-f]+)\"", delegate(Match m)
            {
                string old = m.Groups[1].Value.ToUpperInvariant();
                int next;
                if (!map.TryGetValue(old, out next)) { next = seed + map.Count * 7; map[old] = next; }
                return "ID=\"" + next.ToString("X") + "\"";
            });
        }

        private static string Rename(string block, string name)
        {
            Match m = Regex.Match(block, "<ObjectName>([^<]*)</ObjectName>");
            if (!m.Success) return block;
            return block.Substring(0, m.Groups[1].Index) + name + block.Substring(m.Groups[1].Index + m.Groups[1].Length);
        }

        private static string SetValue(string block, string attribute, string value)
        {
            Match m = Regex.Match(block, "<" + attribute + ">([^<]*)</" + attribute + ">");
            if (!m.Success) return block;
            return block.Substring(0, m.Groups[1].Index) + value + block.Substring(m.Groups[1].Index + m.Groups[1].Length);
        }

        private static int MaxId(string xml)
        {
            int max = 0;
            foreach (Match m in Regex.Matches(xml, "ID=\"([0-9A-Fa-f]+)\""))
            {
                int value;
                if (int.TryParse(m.Groups[1].Value, System.Globalization.NumberStyles.HexNumber, null, out value) && value > max)
                    max = value;
            }
            return max;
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

