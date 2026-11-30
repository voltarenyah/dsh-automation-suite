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
    /// Closes the last ambiguity: when an edited value comes back as a MISSING
    /// element, does that mean "edit rejected" or "value equals the default, so
    /// the exporter omits it"?
    ///
    /// Screen.Export(..., ExportOptions.WithDefaults) writes default values out
    /// explicitly, so exporting the same screen both ways answers it: if the
    /// WithDefaults file shows the value we asked for, the edit was applied and
    /// only its serialisation changed.
    ///
    /// Tests three Heights on the same Button: 30 (came back absent), 51 (the
    /// original), 45 (came back explicit).
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class DefaultProbe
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
                Say("default: opened " + _project.Name);

                string file = Path.Combine(outDir, "df-source.xml");
                string template = null;
                string screenName = null;
                Try("export template (None)", () =>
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

                foreach (string target in new[] { "30", "51", "45", "31" })
                {
                    string edited = SetHeight(template, target, out string before, out string objectName);
                    if (edited == null) continue;
                    string name = "ZZ_Default_" + target;
                    Say("");
                    Say("default: Button '" + objectName + "' Height " + before + " -> " + target);

                    string gen = Path.Combine(_outDir, name + ".xml");
                    File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">" + name + "<"));

                    bool ok = false;
                    Try("import " + name, () =>
                    {
                        IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                        ok = c.Count > 0;
                        return c.Count + " screen(s)";
                    });
                    if (!ok) continue;

                    foreach (ExportOptions option in new[] { ExportOptions.None, ExportOptions.WithDefaults })
                    {
                        string back = Path.Combine(_outDir, name + "." + option + ".xml");
                        string text = null;
                        Try("  re-export " + option, () =>
                        {
                            Screen s = Hmi().ScreenFolder.Screens.Find(name);
                            if (s == null) return "not found";
                            if (File.Exists(back)) File.Delete(back);
                            s.Export(new FileInfo(back), option);
                            text = File.ReadAllText(back);
                            return new FileInfo(back).Length + " B";
                        });
                        if (text == null) continue;
                        Say("default:   [" + option + "] Height = " + ReadHeight(text, objectName)
                            + "   Width = " + ReadAttr(text, objectName, "Width"));
                    }
                }

                Try("delete the default screens", () =>
                {
                    StringBuilder sb = new StringBuilder();
                    foreach (string t in new[] { "30", "51", "45", "31" })
                    {
                        Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Default_" + t);
                        if (s == null) continue;
                        s.Delete();
                        sb.Append(s.Name).Append("; ");
                    }
                    return sb.Length == 0 ? "nothing" : sb.ToString();
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("default: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        private static string SetHeight(string xml, string target, out string before, out string objectName)
        {
            before = null;
            objectName = null;
            Match block = Regex.Match(xml, @"<Hmi\.Screen\.Button\s[^>]*>[\s\S]*?</Hmi\.Screen\.Button>");
            if (!block.Success) return null;
            objectName = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>").Groups[1].Value;
            Match own = Regex.Match(block.Value, @"<AttributeList>([\s\S]*?)</AttributeList>");
            Match value = own.Success
                ? Regex.Match(own.Groups[1].Value, "<Height>([^<]*)</Height>")
                : Match.Empty;
            before = value.Success ? value.Groups[1].Value : "(absent)";
            Match inBlock = Regex.Match(block.Value, "<Height>([^<]*)</Height>");
            if (!inBlock.Success) return null;
            string updated = block.Value.Substring(0, inBlock.Groups[1].Index) + target
                + block.Value.Substring(inBlock.Groups[1].Index + inBlock.Groups[1].Length);
            return xml.Replace(block.Value, updated);
        }

        private static string ReadHeight(string xml, string objectName)
        {
            return ReadAttr(xml, objectName, "Height");
        }

        private static string ReadAttr(string xml, string objectName, string attribute)
        {
            Match block = Regex.Match(xml, @"<Hmi\.Screen\.Button\s[^>]*>[\s\S]*?</Hmi\.Screen\.Button>");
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
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 400));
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
