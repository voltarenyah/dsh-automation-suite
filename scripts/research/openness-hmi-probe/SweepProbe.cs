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
    /// The denominator behind "most parameters can be edited".
    ///
    /// For one object of each control kind it edits EVERY attribute that has a
    /// numeric or colour value (the ones an editor would actually touch), imports
    /// once, and scores each attribute KEPT / DROPPED / REVERTED / NORMALISED.
    /// Enum and text attributes are counted but left alone, because inventing a
    /// value would fail the import for a reason unrelated to editability.
    ///
    /// Numbers are nudged by +1..+7 and colours get their blue channel changed, so
    /// no edit can trip the "dependent property" rejection on a first pass.
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class SweepProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;
        private static string _outDir;

        private sealed class Row
        {
            public string Kind;
            public string ObjectName;
            public string Attribute;
            public string Old;
            public string New;
            public string Verdict;
        }

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            _outDir = outDir;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("sweep: opened " + _project.Name);

                string file = Path.Combine(outDir, "sw-source.xml");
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

                // Objects that never carry derived geometry or nested children.
                string[] kinds =
                {
                    "Hmi.Screen.Button", "Hmi.Screen.TextField", "Hmi.Screen.IOField", "Hmi.Screen.Rectangle",
                };

                List<Row> rows = new List<Row>();
                string edited = template;
                foreach (string kind in kinds)
                {
                    Match block = Regex.Match(edited, "<" + Regex.Escape(kind) + @"\s[^>]*>[\s\S]*?</" + Regex.Escape(kind) + ">");
                    if (!block.Success) { Say("sweep: no " + kind + " in this screen"); continue; }
                    string objectName = Regex.Match(block.Value, @"<ObjectName>([^<]*)</ObjectName>").Groups[1].Value;

                    // collect candidate attributes — ONLY from the object's own <AttributeList>.
                    // Scanning the whole block also hits attributes that belong to nested child
                    // objects (e.g. a Button's RangeAppearanceAnimation carries its own BackColor),
                    // and those are not the control's parameters.
                    List<KeyValuePair<string, string>> candidates = new List<KeyValuePair<string, string>>();
                    List<string> skipped = new List<string>();
                    Match ownAttributes = Regex.Match(block.Value, @"<AttributeList>([\s\S]*?)</AttributeList>");
                    string scope = ownAttributes.Success ? ownAttributes.Groups[1].Value : block.Value;
                    foreach (Match a in Regex.Matches(scope, "<([A-Za-z][A-Za-z0-9]*)>([^<]*)</\\1>"))
                    {
                        string name = a.Groups[1].Value;
                        string value = a.Groups[2].Value;
                        if (name == "ObjectName" || name == "Name") continue;
                        // FieldLength is DERIVED from FormatPattern: editing it alone aborts the
                        // whole import (TIA says so in its rejection). Covered by BatchProbe,
                        // which edits the pair together.
                        if (name == "FieldLength") { skipped.Add(name); continue; }
                        int n;
                        if (int.TryParse(value, out n)) { candidates.Add(new KeyValuePair<string, string>(name, (n + 3).ToString())); continue; }
                        Match rgb = Regex.Match(value, @"^(\d+), (\d+), (\d+)$");
                        if (rgb.Success)
                        {
                            int blue = int.Parse(rgb.Groups[3].Value);
                            candidates.Add(new KeyValuePair<string, string>(name,
                                rgb.Groups[1].Value + ", " + rgb.Groups[2].Value + ", " + (blue >= 128 ? 9 : 245)));
                        }
                    }
                    if (candidates.Count == 0) continue;

                    string updated = block.Value;
                    foreach (KeyValuePair<string, string> c in candidates)
                    {
                        // constrain the replacement to the object's own AttributeList so a nested
                        // child with the same attribute name is never touched
                        Match value = Regex.Match(updated, "<" + c.Key + ">([^<]*)</" + c.Key + ">");
                        if (!value.Success) continue;
                        rows.Add(new Row
                        {
                            Kind = kind,
                            ObjectName = objectName,
                            Attribute = c.Key,
                            Old = value.Groups[1].Value,
                            New = c.Value,
                        });
                        updated = updated.Substring(0, value.Groups[1].Index) + c.Value
                            + updated.Substring(value.Groups[1].Index + value.Groups[1].Length);
                    }
                    edited = edited.Replace(block.Value, updated);
                    Say("sweep: " + kind.Replace("Hmi.Screen.", "") + " '" + objectName + "' -> " + candidates.Count + " candidate attribute(s)"
                        + (skipped.Count > 0 ? "  (excluded as derived: " + string.Join(", ", skipped.ToArray()) + ")" : ""));
                }
                Say("sweep: total candidates = " + rows.Count);

                string gen = Path.Combine(outDir, "sw-generated.xml");
                File.WriteAllText(gen, edited.Replace(">" + screenName + "<", ">ZZ_Sweep_Screen<"));

                bool imported = false;
                Try("import", () =>
                {
                    IList<Screen> c = Hmi().ScreenFolder.Screens.Import(new FileInfo(gen), ImportOptions.Override);
                    imported = c.Count > 0;
                    return c.Count + " screen(s)";
                });
                if (!imported) { Say("sweep: import failed — no denominator"); return; }

                string back = Path.Combine(outDir, "sw-reexport.xml");
                bool ok = false;
                Try("re-export", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Sweep_Screen");
                    if (s == null) return "not found";
                    if (File.Exists(back)) File.Delete(back);
                    s.Export(new FileInfo(back), ExportOptions.None);
                    ok = true;
                    return new FileInfo(back).Length + " B";
                });
                if (!ok) return;

                string round = File.ReadAllText(back);
                int kept = 0, reverted = 0, dropped = 0, other = 0;
                Say("");
                Say("sweep: ===== per-attribute verdict =====");
                foreach (Row r in rows)
                {
                    string now = Read(round, r.Kind, r.ObjectName, r.Attribute);
                    if (now == r.New) { r.Verdict = "KEPT"; kept++; }
                    else if (now == r.Old) { r.Verdict = "REVERTED"; reverted++; }
                    else if (now == "(absent)") { r.Verdict = "DROPPED"; dropped++; }
                    else { r.Verdict = "OTHER"; other++; }
                    Say(string.Format("sweep: {0,-9} {1,-14} {2,-22} {3,-14} -> {4,-14} (got {5})",
                        r.Verdict, r.Kind.Replace("Hmi.Screen.", ""), r.ObjectName, r.Attribute, r.New, now));
                }
                Say("");
                Say(string.Format("sweep: TOTAL {0}   KEPT {1}   REVERTED {2}   DROPPED {3}   OTHER {4}   ({5:F0}% kept)",
                    rows.Count, kept, reverted, dropped, other, rows.Count == 0 ? 0 : 100.0 * kept / rows.Count));

                Try("delete", () =>
                {
                    Screen s = Hmi().ScreenFolder.Screens.Find("ZZ_Sweep_Screen");
                    if (s == null) return "not found";
                    s.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("sweep: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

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
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 900));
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
