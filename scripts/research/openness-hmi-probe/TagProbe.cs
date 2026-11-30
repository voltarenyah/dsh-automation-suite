using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.HW;
using Siemens.Engineering.Hmi.Tag;

namespace HmiProbe
{
    /// <summary>
    /// The tag-generation experiment done properly: the exported TagTable XML is
    /// the template; its tag list is replaced with three cloned tags carrying new
    /// names, and the result is imported as a new table.
    /// </summary>
    internal static class TagProbe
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
                Say("tags: opened " + _project.Name);

                string tableXml = Path.Combine(outDir, "tg-source-table.xml");
                Try("export the tag table as the generation template", () =>
                {
                    foreach (TagTable candidate in Hmi().TagFolder.TagTables)
                    {
                        if (candidate.Tags.Count == 0) continue;
                        if (File.Exists(tableXml)) File.Delete(tableXml);
                        candidate.Export(new FileInfo(tableXml), ExportOptions.None);
                        return "'" + candidate.Name + "' (" + candidate.Tags.Count + " tags) -> " + new FileInfo(tableXml).Length + " B";
                    }
                    return "no populated table";
                });

                string generated = Path.Combine(outDir, "tg-generated-table.xml");
                Try("build a 3-tag table (new name, cloned tag bodies) and import it", () =>
                {
                    if (!File.Exists(tableXml)) return "no template";
                    string xml = File.ReadAllText(tableXml);
                    int objectList = xml.IndexOf("<ObjectList>", xml.IndexOf("<Hmi.Tag.TagTable "));
                    int objectListEnd = xml.LastIndexOf("</ObjectList>");
                    if (objectList < 0 || objectListEnd < 0) return "unexpected XML shape";

                    int firstTag = xml.IndexOf("<Hmi.Tag.Tag ", objectList);
                    int firstTagEnd = xml.IndexOf("</Hmi.Tag.Tag>", firstTag) + "</Hmi.Tag.Tag>".Length;
                    string body = xml.Substring(firstTag, firstTagEnd - firstTag);
                    // The tag's own name is the first <Name> inside its AttributeList.
                    int nameStart = body.IndexOf("<Name>");
                    int nameEnd = body.IndexOf("</Name>", nameStart);
                    string originalName = body.Substring(nameStart + 6, nameEnd - nameStart - 6);

                    StringBuilder tags = new StringBuilder();
                    for (int n = 1; n <= 3; n++)
                    {
                        string clone = body.Substring(0, nameStart + 6)
                            + "ZZ_Gen_" + n
                            + body.Substring(nameEnd);
                        // Clone IDs must be unique inside the document.
                        clone = Renumber(clone, 0x5000 + n * 0x200);
                        tags.Append(clone).Append(Environment.NewLine);
                    }
                    string head = xml.Substring(0, objectList + "<ObjectList>".Length);
                    head = head.Replace("<Name>" + TableNameOf(xml) + "</Name>", "<Name>ZZ_Probe_Tags</Name>");
                    string tail = xml.Substring(objectListEnd);
                    File.WriteAllText(generated, head + Environment.NewLine + tags + tail);

                    IList<TagTable> created = Hmi().TagFolder.TagTables.Import(new FileInfo(generated), ImportOptions.Override);
                    return created.Count + " table(s) imported"
                        + (created.Count > 0 ? " -> '" + created[0].Name + "' with " + created[0].Tags.Count + " tags: " + TagNames(created[0]) : "");
                });

                Try("delete the generated table", () =>
                {
                    foreach (TagTable table in Hmi().TagFolder.TagTables)
                    {
                        if (table.Name != "ZZ_Probe_Tags") continue;
                        table.Delete();
                        return "deleted";
                    }
                    return "not found";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("tags: TIA Portal disposed");
            }
        }

        /// <summary>Rewrites every ID="xx" in a cloned block to a unique value.</summary>
        private static string Renumber(string block, int baseValue)
        {
            Dictionary<string, int> map = new Dictionary<string, int>(StringComparer.Ordinal);
            return System.Text.RegularExpressions.Regex.Replace(block, "ID=\"([0-9A-Fa-f]+)\"", delegate(System.Text.RegularExpressions.Match m)
            {
                string old = m.Groups[1].Value;
                int next;
                if (!map.TryGetValue(old, out next)) { next = baseValue + map.Count; map[old] = next; }
                return "ID=\"" + next.ToString("X") + "\"";
            });
        }
        private static string TableNameOf(string xml)
        {
            int table = xml.IndexOf("<Hmi.Tag.TagTable ");
            int nameStart = xml.IndexOf("<Name>", table);
            int nameEnd = xml.IndexOf("</Name>", nameStart);
            return xml.Substring(nameStart + 6, nameEnd - nameStart - 6);
        }

        private static string TagNames(TagTable table)
        {
            StringBuilder sb = new StringBuilder();
            foreach (Tag tag in table.Tags) sb.Append(sb.Length == 0 ? "" : ", ").Append(tag.Name);
            return sb.ToString();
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

