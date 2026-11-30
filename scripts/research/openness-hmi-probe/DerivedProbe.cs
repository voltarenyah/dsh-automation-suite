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
    /// Follow-up to the "dependent property" discovery.
    ///
    /// Test 1 proved that editing only a derived field makes TIA reject the whole
    /// screen and quote the value it wants. This probe closes the loop:
    ///
    ///   mode 2  read the "recommended value" out of the previous rejection and
    ///           apply it together with the main-property edit — does it import,
    ///           and does the geometry actually match?
    ///   mode 3  move a child inside a Group — does the group box follow?
    ///
    /// A failed import disposes the whole Project handle, so every mode must run
    /// in its own process (the caller does that).
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class DerivedProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;
        private static string _outDir;

        public static void Run(string projectPath, string outDir, int mode, Action<string> say)
        {
            _say = say;
            _outDir = outDir;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("derived: opened " + _project.Name + "  (mode " + mode + ")");
                if (mode == 2) AutoFix();
                else if (mode == 3) GroupMove();
                else EndpointOnly();
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("derived: TIA Portal disposed");
            }
        }

        // ----------------------------------------------------------- mode 1
        /// <summary>Main-property edit without touching the dependent field.</summary>
        private static void EndpointOnly()
        {
            string template = ExportTemplate(Path.Combine(_outDir, "d1-source.xml"));
            if (template == null) return;
            Match line = Regex.Match(template, @"<Hmi\.Screen\.Line\s[^>]*>[\s\S]*?</Hmi\.Screen\.Line>");
            Say("d1: before = " + Attrs(line.Value));
            string edited = Edit(line, template, "EndTop", "380", "d1");
            Try("d1: import (EndTop only)", () =>
            {
                IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(Write(edited, "ZZ_D1")), ImportOptions.Override);
                return c.Count + " screen(s)";
            });
        }

        // ----------------------------------------------------------- mode 2
        /// <summary>Apply the dependent value TIA asked for, together with the main edit.</summary>
        private static void AutoFix()
        {
            string template = ExportTemplate(Path.Combine(_outDir, "d2-source.xml"));
            if (template == null) return;
            Match line = Regex.Match(template, @"<Hmi\.Screen\.Line\s[^>]*>[\s\S]*?</Hmi\.Screen\.Line>");
            Say("d2: before = " + Attrs(line.Value));

            // TIA told us in mode 1 that EndTop=380 requires Height=126.
            string edited = Edit(line, template, "EndTop", "380", "d2.EndTop");
            // The block changed, so re-match before the second edit.
            Match lineAgain = Regex.Match(edited, @"<Hmi\.Screen\.Line\s[^>]*>[\s\S]*?</Hmi\.Screen\.Line>");
            edited = Edit(lineAgain, edited, "Height", "126", "d2.Height");
            Match after = Regex.Match(edited, @"<Hmi\.Screen\.Line\s[^>]*>[\s\S]*?</Hmi\.Screen\.Line>");
            Say("d2: sending = " + Attrs(after.Value));

            string back = ImportAndReexport(edited, "ZZ_D2");
            if (back == null) return;
            Match lineAfter = Regex.Match(back, @"<Hmi\.Screen\.Line\s[^>]*>[\s\S]*?</Hmi\.Screen\.Line>");
            Say("d2: after  = " + Attrs(lineAfter.Value));
            Say("d2: VERDICT geometry=" + Val(lineAfter.Value, "StartLeft") + "," + Val(lineAfter.Value, "StartTop")
                + " -> " + Val(lineAfter.Value, "EndLeft") + "," + Val(lineAfter.Value, "EndTop")
                + "   W x H = " + Val(lineAfter.Value, "Width") + " x " + Val(lineAfter.Value, "Height")
                + "   (asked EndTop=380 Height=126)");
        }

        // ----------------------------------------------------------- mode 3
        /// <summary>Move a child of a Group; does the Group's own box follow?</summary>
        private static void GroupMove()
        {
            string template = ExportTemplate(Path.Combine(_outDir, "d3-source.xml"));
            if (template == null) return;
            Match group = Regex.Match(template, @"<Hmi\.Screen\.Group\s[^>]*>[\s\S]*?</Hmi\.Screen\.Group>");
            if (!group.Success) { Say("d3: no Group in this screen"); return; }
            Match child = Regex.Match(group.Value, @"<(Hmi\.Screen\.(?:Button|Rectangle|TextField|IOField))\s[^>]*>[\s\S]*?</\1>");
            if (!child.Success) { Say("d3: group has no editable child"); return; }
            string childName = Val(child.Value, "ObjectName");
            Say("d3: moving child '" + childName + "' inside the group; before Left=" + Val(child.Value, "Left") + " Top=" + Val(child.Value, "Top"));
            string edited = Edit(child, template, "Left", "420", "d3.child.Left");

            string back = ImportAndReexport(edited, "ZZ_D3");
            if (back == null) return;
            Match childAfter = Regex.Match(back, @"<(Hmi\.Screen\.(?:Button|Rectangle|TextField|IOField))\s[^>]*>[\s\S]*?</\1>");
            while (childAfter.Success && Val(childAfter.Value, "ObjectName") != childName)
                childAfter = childAfter.NextMatch();
            Say("d3: child after Left=" + (childAfter.Success ? Val(childAfter.Value, "Left") : "?"));
            Say("d3: whole screen is re-flowed; compare the child's absolute position before/after in the two XMLs.");
        }

        // ---------------------------------------------------------- helpers

        private static string ExportTemplate(string file)
        {
            string result = null;
            Try("export template " + Path.GetFileName(file), () =>
            {
                foreach (Screen s in Hmi().ScreenFolder.Screens)
                {
                    if (File.Exists(file)) File.Delete(file);
                    s.Export(new FileInfo(file), ExportOptions.None);
                    result = File.ReadAllText(file);
                    return "'" + s.Name + "'";
                }
                return "no screen";
            });
            return result;
        }

        /// <summary>Renames the screen inside the XML and writes it to the output directory.</summary>
        private static string Write(string xml, string newName)
        {
            string original = Regex.Match(xml, @"<Hmi\.Screen\.Screen\s[^>]*>\s*<AttributeList>[\s\S]*?<Name>([^<]+)</Name>").Groups[1].Value;
            string file = Path.Combine(_outDir, newName + ".xml");
            File.WriteAllText(file, xml.Replace(">" + original + "<", ">" + newName + "<"));
            return file;
        }

        private static string ImportAndReexport(string edited, string newName)
        {
            string file = Write(edited, newName);
            bool ok = false;
            Try("import " + newName, () =>
            {
                IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(file), ImportOptions.Override);
                ok = c.Count > 0;
                return c.Count + " screen(s)";
            });
            if (!ok) return null;

            string result = null;
            string back = Path.Combine(_outDir, newName + "-back.xml");
            Try("re-export " + newName, () =>
            {
                Screen s = Hmi().ScreenFolder.Screens.Find(newName);
                if (s == null) return "not found";
                if (File.Exists(back)) File.Delete(back);
                s.Export(new FileInfo(back), ExportOptions.None);
                result = File.ReadAllText(back);
                return new FileInfo(back).Length + " B";
            });
            return result;
        }

        private static string Edit(Match block, string template, string attribute, string value, string label)
        {
            Match m = Regex.Match(block.Value, "<" + attribute + ">([^<]*)</" + attribute + ">");
            if (!m.Success) { Say(label + ": attribute absent"); return template; }
            Say(label + ": " + m.Groups[1].Value + " -> " + value);
            string updated = block.Value.Substring(0, m.Groups[1].Index) + value
                + block.Value.Substring(m.Groups[1].Index + m.Groups[1].Length);
            return template.Replace(block.Value, updated);
        }

        private static string Val(string block, string attribute)
        {
            Match m = Regex.Match(block, "<" + attribute + ">([^<]*)</" + attribute + ">");
            return m.Success ? m.Groups[1].Value : "(absent)";
        }

        private static string Attrs(string block)
        {
            Match a = Regex.Match(block, @"<AttributeList>([\s\S]*?)</AttributeList>");
            string text = (a.Success ? a.Groups[1].Value : block).Replace("\r", " ").Replace("\n", " ");
            return Regex.Replace(text, @"\s+", " ").Trim();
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


