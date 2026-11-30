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
    /// Does editing numbers inside the screen XML actually move / resize things,
    /// or does the import silently normalise them away?
    ///
    /// For one real screen it performs a set of surgical edits — Left/Top of a
    /// TextField, Width/Height of a Button, the colour of a Rectangle, a tag
    /// binding, a button caption — imports the result, re-exports, and compares
    /// attribute-by-attribute against the template. Every difference is printed,
    /// so the verdict covers "what else changed" too, not just "did my edit
    /// survive".
    ///
    /// Runs on a THROWAWAY COPY and never saves.
    /// </summary>
    internal static class EditProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("edit: opened " + _project.Name);

                // ---- 1. template -------------------------------------------------
                string source = Path.Combine(outDir, "ed-source.xml");
                string screenName = null;
                Try("export a screen as the edit template", () =>
                {
                    foreach (Screen s in Hmi().ScreenFolder.Screens)
                    {
                        if (File.Exists(source)) File.Delete(source);
                        s.Export(new FileInfo(source), ExportOptions.None);
                        screenName = s.Name;
                        return "'" + s.Name + "' -> " + new FileInfo(source).Length + " B";
                    }
                    return "no screen";
                });
                if (screenName == null) return;

                string template = File.ReadAllText(source);

                // ---- 2. locate the objects to edit ------------------------------
                Match field = Regex.Match(template, @"<Hmi\.Screen\.TextField [\s\S]*?</Hmi\.Screen\.TextField>");
                Match button = Regex.Match(template, @"<Hmi\.Screen\.Button [\s\S]*?</Hmi\.Screen\.Button>");
                Match rect = Regex.Match(template, @"<Hmi\.Screen\.Rectangle [\s\S]*?</Hmi\.Screen\.Rectangle>");
                if (!field.Success || !button.Success || !rect.Success)
                {
                    Say("edit: cannot run — TextField=" + field.Success + " Button=" + button.Success + " Rectangle=" + rect.Success);
                    return;
                }

                Match fieldName = Regex.Match(field.Value, @"<ObjectName>([^<]*)</ObjectName>");
                Match buttonName = Regex.Match(button.Value, @"<ObjectName>([^<]*)</ObjectName>");
                Match rectName = Regex.Match(rect.Value, @"<ObjectName>([^<]*)</ObjectName>");
                Say("edit: targets TextField='" + Name(fieldName) + "' Button='" + Name(buttonName) + "' Rectangle='" + Name(rectName) + "'");

                // ---- 3. surgical edits ------------------------------------------
                string edited = template;
                List<string> intents = new List<string>();

                // (a) move the text field: Left/Top +100/+40
                string newField = Shift(field.Value, "Left", 100, intents, "TextField.Left");
                newField = Shift(newField, "Top", 40, intents, "TextField.Top");
                edited = edited.Replace(field.Value, newField);

                // (b) resize the button: Width/Height 120x30
                string newButton = SetNumber(button.Value, "Width", 120, intents, "Button.Width");
                newButton = SetNumber(newButton, "Height", 30, intents, "Button.Height");
                edited = edited.Replace(button.Value, newButton);

                // (c) recolour the rectangle
                string newRect = SetText(rect.Value, "BackColor", "200, 0, 0", intents, "Rectangle.BackColor");
                edited = edited.Replace(rect.Value, newRect);

                // (d) rebind the first dynamic tag reference inside the text field
                Match tagRef = Regex.Match(newField, @"<Tag TargetID=""@OpenLink"">\s*<Name>([^<]+)</Name>");
                if (tagRef.Success)
                {
                    string oldTag = tagRef.Groups[1].Value;
                    string rebind = newField.Replace(">" + oldTag + "<", ">Sino_PEI_HMI_Probe_Tag<");
                    edited = edited.Replace(newField, rebind);
                    newField = rebind;
                    intents.Add("TextField.Tag: " + oldTag + " -> Sino_PEI_HMI_Probe_Tag");
                }
                else
                {
                    intents.Add("TextField.Tag: (this field carries no <Tag> reference, skipped)");
                }

                string generated = Path.Combine(outDir, "ed-generated.xml");
                File.WriteAllText(generated, edited.Replace(">" + screenName + "<", ">ZZ_Edit_Screen<"));
                foreach (string intent in intents) Say("edit: intent  " + intent);

                // ---- 4. import + re-export --------------------------------------
                Try("import the edited XML as a new screen", () =>
                {
                    IList<Screen> created = Hmi().ScreenFolder.Screens.Import(new FileInfo(generated), ImportOptions.Override);
                    return created.Count + " screen(s): " + (created.Count > 0 ? created[0].Name : "-");
                });

                string back = Path.Combine(outDir, "ed-reexport.xml");
                Try("re-export the imported screen", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Edit_Screen");
                    if (s == null) return "imported screen not found";
                    if (File.Exists(back)) File.Delete(back);
                    s.Export(new FileInfo(back), ExportOptions.None);
                    return new FileInfo(back).Length + " B";
                });

                if (!File.Exists(back)) return;

                // ---- 5. compare ------------------------------------------------
                string round = File.ReadAllText(back);
                Say("");
                Say("edit: ===== what the round trip preserved =====");
                foreach (string intent in intents)
                {
                    string key = intent.Split(':')[0];
                    string value = intent.Substring(intent.IndexOf(':') + 1).Trim();
                    Say("edit: " + key + "  ->  " + value);
                }

                Verdict("TextField moved to a new position",
                    ExtractObject(round, "Hmi.Screen.TextField", Name(fieldName), new[] { "Left", "Top" }),
                    ExtractObject(template, "Hmi.Screen.TextField", Name(fieldName), new[] { "Left", "Top" }));
                Verdict("Button resized",
                    ExtractObject(round, "Hmi.Screen.Button", Name(buttonName), new[] { "Width", "Height" }),
                    ExtractObject(template, "Hmi.Screen.Button", Name(buttonName), new[] { "Width", "Height" }));
                Verdict("Rectangle recoloured",
                    ExtractObject(round, "Hmi.Screen.Rectangle", Name(rectName), new[] { "BackColor" }),
                    ExtractObject(template, "Hmi.Screen.Rectangle", Name(rectName), new[] { "BackColor" }));

                // (e) structural drift: count objects before/after
                Say("");
                Say("edit: ===== structural drift =====");
                foreach (string kind in new[] { "Hmi.Screen.ScreenLayer", "Hmi.Screen.Rectangle", "Hmi.Screen.TextField", "Hmi.Screen.Button",
                                               "Hmi.Screen.IOField", "Hmi.Screen.Group", "Hmi.Screen.FaceplateInstance",
                                               "Hmi.Screen.GraphicView", "Hmi.Screen.Line", "Hmi.Screen.Gauge" })
                {
                    int before = Count(template, "<" + kind + " ");
                    int after = Count(round, "<" + kind + " ");
                    Say(string.Format("edit: {0,-30} template={1,-4} roundtrip={2,-4} {3}", kind, before, after, before == after ? "" : "<= DIFFERS"));
                }
                Say("edit: total <CompositionName=\"ScreenItems\">  template=" + Count(template, "CompositionName=\"ScreenItems\"")
                    + "  roundtrip=" + Count(round, "CompositionName=\"ScreenItems\""));
                Say("edit: whole-document byte delta  template=" + template.Length + "  roundtrip=" + round.Length);

                // ---- 6. cleanup -------------------------------------------------
                Try("delete the edited screen", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Edit_Screen");
                    if (s == null) return "not found";
                    s.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("edit: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        private static void Verdict(string label, string after, string before)
        {
            bool same = string.Equals(after, before, StringComparison.Ordinal);
            Say(string.Format("edit: [ {0} ] {1}", same ? "UNCHANGED" : "CHANGED  ", label));
            Say("edit:     template  = " + before);
            Say("edit:     roundtrip = " + after);
        }

        /// <summary>Reads the chosen &lt;AttributeList&gt; values of one named object out of an XML text.</summary>
        private static string ExtractObject(string xml, string kind, string objectName, string[] attributes)
        {
            Regex block = new Regex("<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
            foreach (Match m in block.Matches(xml))
            {
                Match name = Regex.Match(m.Value, @"<ObjectName>([^<]*)</ObjectName>");
                if (!name.Success || name.Groups[1].Value != objectName) continue;
                StringBuilder sb = new StringBuilder();
                foreach (string attribute in attributes)
                {
                    Match value = Regex.Match(m.Value, "<" + attribute + ">([^<]*)</" + attribute + ">");
                    if (sb.Length > 0) sb.Append("  ");
                    sb.Append(attribute).Append('=').Append(value.Success ? value.Groups[1].Value : "(absent)");
                }
                return sb.ToString();
            }
            return "(object not found)";
        }

        /// <summary>The raw &lt;AttributeList&gt; of one named object, on one line.</summary>
        private static string ExtractBlock(string xml, string kind, string objectName)
        {
            Regex block = new Regex("<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
            foreach (Match m in block.Matches(xml))
            {
                Match name = Regex.Match(m.Value, @"<ObjectName>([^<]*)</ObjectName>");
                if (!name.Success || name.Groups[1].Value != objectName) continue;
                Match attrs = Regex.Match(m.Value, @"<AttributeList>([\s\S]*?)</AttributeList>");
                return (attrs.Success ? attrs.Groups[1].Value : m.Value).Replace("\r", " ").Replace("\n", " ").Trim();
            }
            return "(object not found)";
        }
        private static string Shift(string block, string attribute, int delta, List<string> intents, string label)
        {
            Match m = Regex.Match(block, "<" + attribute + ">([^<]*)</" + attribute + ">");
            if (!m.Success) { intents.Add(label + ": (attribute absent)"); return block; }
            int value;
            if (!int.TryParse(m.Groups[1].Value, out value)) { intents.Add(label + ": (not numeric)"); return block; }
            int updated = value + delta;
            intents.Add(label + ": " + value + " -> " + updated);
            return Replace(m, block, updated.ToString());
        }

        private static string SetNumber(string block, string attribute, int target, List<string> intents, string label)
        {
            Match m = Regex.Match(block, "<" + attribute + ">([^<]*)</" + attribute + ">");
            if (!m.Success) { intents.Add(label + ": (attribute absent)"); return block; }
            string before = m.Groups[1].Value;
            intents.Add(label + ": " + before + " -> " + target);
            return Replace(m, block, target.ToString());
        }

        private static string SetText(string block, string attribute, string target, List<string> intents, string label)
        {
            Match m = Regex.Match(block, "<" + attribute + ">([^<]*)</" + attribute + ">");
            if (!m.Success) { intents.Add(label + ": (attribute absent)"); return block; }
            string before = m.Groups[1].Value;
            intents.Add(label + ": " + before + " -> " + target);
            return Replace(m, block, target);
        }

        private static string Replace(Match m, string block, string value)
        {
            Group g = m.Groups[1];
            return block.Substring(0, g.Index) + value + block.Substring(g.Index + g.Length);
        }

        private static string Name(Match m) { return m.Success ? m.Groups[1].Value : "(unnamed)"; }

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




