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
    /// Two questions the faceplate design depends on, each answered in its own
    /// fresh TIA session (a failed Import disposes the handles, so they cannot
    /// share one process):
    ///
    ///   mode=faceplate-badtype  does an unknown FaceplateTypeName abort the import?
    ///   mode=faceplate-nonum    does a numbered screen always collide on copy?
    ///
    /// Both take fp-source.xml from the output dir as the template.
    /// </summary>
    internal static class FaceplateEdgeProbe
    {
        private static Action<string> _say = delegate { };

        public static void Run(string projectPath, string outDir, Action<string> say, string mode)
        {
            _say = say;
            string source = Path.Combine(outDir, "fp-source.xml");
            if (!File.Exists(source)) { Say("no template at " + source); return; }

            string xml = File.ReadAllText(source);
            string screenName = Extract(xml, "<Hmi.Screen.Screen [^>]*>\\s*<AttributeList>[\\s\\S]*?<Name>([^<]+)</Name>");
            int number = int.Parse(Extract(xml, "<Hmi.Screen.Screen [^>]*>\\s*<AttributeList>[\\s\\S]*?<Number>(\\d+)</Number>") ?? "0");
            Say("template: '" + screenName + "' number=" + number);

            string mutated = xml.Replace(">" + screenName + "<", ">ZZ_EDGE<");
            mutated = Renumber(mutated, 20001);

            if (mode == "faceplate-badtype")
            {
                int n = Regex.Matches(mutated, "<FaceplateTypeName>").Count;
                mutated = Regex.Replace(mutated, @"<FaceplateTypeName>[^<]+</FaceplateTypeName>",
                    "<FaceplateTypeName>ZZ_NoSuchFaceplate V 9.9.9</FaceplateTypeName>");
                Say("rewrote " + n + " FaceplateTypeName element(s) to a non-existent type");
            }
            else if (mode == "faceplate-nonum")
            {
                // Keep the original number: this is exactly what a naive copy does.
                mutated = xml.Replace(">" + screenName + "<", ">ZZ_EDGE<");
                Say("kept the original screen number " + number + " (naive copy)");
            }

            string file = Path.Combine(outDir, mode + ".xml");
            File.WriteAllText(file, mutated);

            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            Project project = null;
            try
            {
                project = portal.Projects.Open(new FileInfo(projectPath));
                Say("opened " + project.Name);
                HmiTarget hmi = Hmi(project);
                try
                {
                    IList<Screen> created = hmi.ScreenFolder.Screens.Import(new FileInfo(file), ImportOptions.Override);
                    Say("    RESULT: IMPORT ACCEPTED (" + created.Count + " screen(s)"
                        + (created.Count > 0 ? ": " + created[0].Name : "") + ")");
                }
                catch (Exception ex)
                {
                    Say("    RESULT: IMPORT REFUSED -> " + Full(ex));
                }
            }
            finally
            {
                try { if (project != null) project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("disposed");
            }
        }

        private static string Extract(string text, string pattern)
        {
            Match m = Regex.Match(text, pattern);
            return m.Success ? m.Groups[1].Value : null;
        }

        private static string Renumber(string xml, int number)
        {
            Match m = Regex.Match(xml, @"<Hmi\.Screen\.Screen [^>]*>\s*<AttributeList>[\s\S]*?<Number>\d+</Number>");
            if (!m.Success) return xml;   // unnumbered screens get one assigned by TIA
            int start = xml.IndexOf("<Number>", m.Index);
            int end = xml.IndexOf("</Number>", start) + "</Number>".Length;
            return xml.Substring(0, start) + "<Number>" + number + "</Number>" + xml.Substring(end);
        }

        private static HmiTarget Hmi(Project project)
        {
            foreach (Device device in Program.AllDevices(project))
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

        private static string Full(Exception ex)
        {
            StringBuilder sb = new StringBuilder();
            for (Exception e = ex; e != null; e = e.InnerException)
            {
                string m = Regex.Replace((e.Message ?? "").Replace("\r", " ").Replace("\n", " "), @"\s{2,}", " ");
                sb.Append(sb.Length == 0 ? "" : " << ").Append(e.GetType().Name).Append(": ").Append(m);
            }
            string s = sb.ToString();
            return s.Length > 900 ? s.Substring(0, 900) + "…" : s;
        }

        private static void Say(string line) { _say(line); }
    }
}
