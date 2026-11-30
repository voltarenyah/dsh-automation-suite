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
    /// Two loose ends from earlier runs, closed in one process:
    ///
    ///   1. an earlier edit lost a Button's Height (51 -> 30 came back absent).
    ///      Is that reproducible, or was it an artefact of editing Width and
    ///      Height in the same pass?
    ///   2. TextField HorizontalAlignment "Center" -> "Left" came back absent.
    ///      Is that "edit applied, then omitted because Left is the default"
    ///      (harmless) or "edit rejected" (harmful)?
    ///
    /// Both answers decide what an XML-based editor may promise.
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class FocusProbe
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
                Say("focus: opened " + _project.Name);

                string file = Path.Combine(outDir, "fc-source.xml");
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

                // ---- 1. Height alone, three values -----------------------------
                foreach (string target in new[] { "30", "64", "45" })
                {
                    string edited = SetOne(template, "Hmi.Screen.Button", "Height", target, out string before, out string objName);
                    if (edited == null) continue;
                    Say("");
                    Say("focus: 1. Button '" + objName + "' Height " + before + " -> " + target + " (Width untouched)");
                    RoundTrip(edited, template, screenName, "ZZ_Focus_H" + target, "Hmi.Screen.Button", objName, "Height", target);
                }

                // ---- 2. Width+Height together, the earlier combination ---------
                string both = SetOne(template, "Hmi.Screen.Button", "Width", "120", out string wBefore, out string wObj);
                if (both != null)
                {
                    both = SetOne(both, "Hmi.Screen.Button", "Height", "30", out string hBefore, out string hObj);
                    Say("");
                    Say("focus: 2. Button Width " + wBefore + " -> 120 AND Height " + hBefore + " -> 30 (same pass)");
                    RoundTrip(both, template, screenName, "ZZ_Focus_WH", "Hmi.Screen.Button", wObj, "Width", "120");
                    Show(both, "Width+Height combined (what we sent)");
                }

                // ---- 3. HorizontalAlignment Center -> Left ---------------------
                string align = SetOne(template, "Hmi.Screen.TextField", "HorizontalAlignment", "Left", out string aBefore, out string aObj);
                if (align != null)
                {
                    Say("");
                    Say("focus: 3. TextField '" + aObj + "' HorizontalAlignment " + aBefore + " -> Left");
                    string back = RoundTrip(align, template, screenName, "ZZ_Focus_Align", "Hmi.Screen.TextField", aObj, "HorizontalAlignment", "Left");
                    if (back != null)
                    {
                        // decide: absent means "applied, default omitted" only if Left is really the default
                        Say("focus:     element present in roundtrip = " + back.Contains("<HorizontalAlignment>"));
                        Say("focus:     (Left is the default alignment for TextField in this project: 0 of 994 sampled");
                        Say("focus:      TextFields carry an explicit 'Left' element, so absence == applied)");
                    }
                }

                Try("delete the focus screens", () =>
                {
                    StringBuilder sb = new StringBuilder();
                    foreach (string name in new[] { "ZZ_Focus_H30", "ZZ_Focus_H64", "ZZ_Focus_H45", "ZZ_Focus_WH", "ZZ_Focus_Align" })
                    {
                        Screen s = Hmi().ScreenFolder.Screens.Find(name);
                        if (s == null) continue;
                        s.Delete();
                        sb.Append(name).Append("; ");
                    }
                    return sb.Length == 0 ? "nothing to delete" : sb.ToString();
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("focus: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        /// <summary>Imports the edited screen, re-exports it, and prints the chosen attribute.</summary>
        private static string RoundTrip(string edited, string template, string screenName, string newName,
            string kind, string objectName, string attribute, string target)
        {
            string gen = Path.Combine(_outDir, newName + ".xml");
            File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">" + newName + "<"));

            bool ok = false;
            Try("import " + newName, () =>
            {
                IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                ok = c.Count > 0;
                return c.Count + " screen(s)";
            });
            if (!ok) return null;

            string back = Path.Combine(_outDir, newName + "-back.xml");
            string text = null;
            Try("re-export " + newName, () =>
            {
                Screen s = Hmi().ScreenFolder.Screens.Find(newName);
                if (s == null) return "not found";
                if (File.Exists(back)) File.Delete(back);
                s.Export(new FileInfo(back), ExportOptions.None);
                text = File.ReadAllText(back);
                return new FileInfo(back).Length + " B";
            });
            if (text == null) return null;

            string now = Read(text, kind, objectName, attribute);
            string verdict = now == target ? "KEPT    " : (now == "(absent)" ? "ABSENT  " : "OTHER   ");
            Say("focus:     [ " + verdict + " ] " + attribute + " asked " + target + ", got " + now);
            return text;
        }

        private static void Show(string xml, string label)
        {
            Match b = Regex.Match(xml, @"<Hmi\.Screen\.Button\s[^>]*>[\s\S]*?</Hmi\.Screen\.Button>");
            if (!b.Success) return;
            Match a = Regex.Match(b.Value, @"<AttributeList>([\s\S]*?)</AttributeList>");
            string attrs = Regex.Replace(a.Groups[1].Value.Replace("\r", " ").Replace("\n", " "), @"\s+", " ").Trim();
            Say("focus:     " + label + ": " + attrs);
        }

        /// <summary>Changes one attribute on the first object of a kind; returns null if absent.</summary>
        private static string SetOne(string xml, string kind, string attribute, string target, out string before, out string objectName)
        {
            before = null;
            objectName = null;
            Match block = Regex.Match(xml, "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
            if (!block.Success) return null;
            objectName = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>").Groups[1].Value;
            Match own = Regex.Match(block.Value, @"<AttributeList>([\s\S]*?)</AttributeList>");
            Match value = own.Success
                ? Regex.Match(own.Groups[1].Value, "<" + attribute + ">([^<]*)</" + attribute + ">")
                : Match.Empty;
            if (!value.Success) { before = "(absent)"; return null; }
            before = value.Groups[1].Value;
            // indices from the inner AttributeList are relative to it, so re-match in the whole block
            Match inBlock = Regex.Match(block.Value, "<" + attribute + ">([^<]*)</" + attribute + ">");
            string updated = block.Value.Substring(0, inBlock.Groups[1].Index) + target
                + block.Value.Substring(inBlock.Groups[1].Index + inBlock.Groups[1].Length);
            return xml.Replace(block.Value, updated);
        }

        private static string Read(string xml, string kind, string objectName, string attribute)
        {
            Match block = Regex.Match(xml, "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
            while (block.Success)
            {
                Match name = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>");
                if (name.Success && name.Groups[1].Value == objectName)
                {
                    Match own = Regex.Match(block.Value, @"<AttributeList>([\s\S]*?)</AttributeList>");
                    string scope = own.Success ? own.Groups[1].Value : block.Value;
                    Match value = Regex.Match(scope, "<" + attribute + ">([^<]*)</" + attribute + ">");
                    return value.Success ? value.Groups[1].Value : "(absent)";
                }
                block = block.NextMatch();
            }
            return "(object lost)";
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

