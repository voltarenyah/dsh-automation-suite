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
    /// Faceplate experiments on the throwaway copy. Deliberately keeps ONE HMI
    /// handle and ONE screen list: re-walking the project for every step made the
    /// process die outright (exit -1) on a 147-screen project.
    /// Never saves.
    /// </summary>
    internal static class FaceplateProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            string scratch = Path.Combine(outDir, "fp-scan.xml");
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("faceplate: opened " + _project.Name);
                HmiTarget hmi = Hmi();

                // ---- 1. inventory: one walk, one export per screen ---------------
                List<Screen> screens = new List<Screen>(Program.AllScreens(hmi));
                Say("faceplate: " + screens.Count + " screen(s) to scan");

                int screensWith = 0, total = 0;
                Screen richest = null;
                int richestCount = -1;
                foreach (Screen screen in screens)
                {
                    string name;
                    int n;
                    try
                    {
                        if (File.Exists(scratch)) File.Delete(scratch);
                        screen.Export(new FileInfo(scratch), ExportOptions.None);
                        name = screen.Name;
                        n = Count(File.ReadAllText(scratch), "<Hmi.Screen.FaceplateInstance ");
                    }
                    catch (Exception ex)
                    {
                        Say("    [skip] '" + screen.Name + "' export failed: " + Short(ex));
                        continue;
                    }
                    if (n == 0) continue;
                    screensWith++;
                    total += n;
                    if (n > richestCount) { richestCount = n; richest = screen; }
                }
                Say("    [OK]   " + screensWith + " of " + screens.Count + " screen(s) carry faceplates, "
                    + total + " instance(s); richest = '" + (richest == null ? "-" : richest.Name) + "' (" + richestCount + ")");

                if (richest == null) { Say("faceplate: nothing to rebind"); return; }

                // ---- 2. template ------------------------------------------------
                string source = Path.Combine(outDir, "fp-source.xml");
                if (File.Exists(source)) File.Delete(source);
                richest.Export(new FileInfo(source), ExportOptions.None);
                string xml = File.ReadAllText(source);
                Say("    [OK]   template '" + richest.Name + "' -> " + new FileInfo(source).Length + " B");

                // ---- 3. which interface properties does a faceplate expose? -----
                List<string> boundTags = new List<string>();
                List<string> typeNames = new List<string>();
                foreach (Match m in Regex.Matches(xml, @"<FaceplateTypeName>([^<]+)</FaceplateTypeName>"))
                    if (!typeNames.Contains(m.Groups[1].Value)) typeNames.Add(m.Groups[1].Value);
                foreach (Match m in Regex.Matches(xml,
                    @"<Hmi\.Screen\.InterfacePropertySimple [^>]*>\s*<AttributeList>\s*<Name>([^<]+)</Name>[\s\S]{0,900}?<Tag TargetID=""@OpenLink"">\s*<Name>([^<]+)</Name>"))
                {
                    string line = m.Groups[1].Value + " <- " + m.Groups[2].Value;
                    if (!boundTags.Contains(line)) boundTags.Add(line);
                }
                Say("    [OK]   distinct faceplate types on this screen: " + string.Join(" | ", typeNames.ToArray()));
                Say("    [OK]   " + boundTags.Count + " distinct (interface property <- HMI tag) binding(s); first 5: "
                    + string.Join(" | ", boundTags.GetRange(0, Math.Min(5, boundTags.Count)).ToArray()));

                // ---- 4. rebind the first interface-property tag ------------------
                string generated = Path.Combine(outDir, "fp-generated.xml");
                int inst = xml.IndexOf("<Hmi.Screen.FaceplateInstance ");
                int instEnd = xml.IndexOf("</Hmi.Screen.FaceplateInstance>", inst);
                string block = xml.Substring(inst, instEnd - inst);
                Match tag = Regex.Match(block, @"<Tag TargetID=""@OpenLink"">\s*<Name>([^<]+)</Name>\s*</Tag>");
                if (!tag.Success)
                {
                    Say("    [SKIP] this faceplate exposes no tag-bound interface property");
                    return;
                }
                string before = tag.Groups[1].Value;
                string after = PickOtherTag(hmi, before);
                string reboundBlock = block.Replace("<Name>" + before + "</Name>", "<Name>" + after + "</Name>");
                string renamed = xml.Substring(0, inst) + reboundBlock + xml.Substring(instEnd);
                renamed = renamed.Replace(">" + richest.Name + "<", ">ZZ_FP_Screen<");
                renamed = Renumber(renamed, 19991);
                File.WriteAllText(generated, renamed);
                Say("    [OK]   rebind interface tag '" + before + "' -> '" + after + "'; screen renamed to ZZ_FP_Screen");

                // ---- 4b. control: rename ONLY (no rebind) -----------------------
                string renameOnly = Path.Combine(outDir, "fp-rename-only.xml");
                File.WriteAllText(renameOnly, Renumber(xml.Replace(">" + richest.Name + "<", ">ZZ_FP_Copy<"), 19992));
                try
                {
                    IList<Screen> control = hmi.ScreenFolder.Screens.Import(new FileInfo(renameOnly), ImportOptions.Override);
                    Say("    [OK]   CONTROL (rename only): imported " + control.Count + " screen(s), faceplates = "
                        + (control.Count > 0 ? control[0].Name : "-"));
                }
                catch (Exception ex)
                {
                    Say("    [FAIL] CONTROL (rename only) -> " + Full(ex));
                }

                // ---- 5. import + re-export + verify ------------------------------
                try
                {
                    IList<Screen> created = hmi.ScreenFolder.Screens.Import(new FileInfo(generated), ImportOptions.Override);
                    Say("    [OK]   imported " + created.Count + " screen(s)"
                        + (created.Count > 0 ? ": '" + created[0].Name + "'" : ""));
                    if (created.Count > 0)
                    {
                        string again = Path.Combine(outDir, "fp-reexport.xml");
                        if (File.Exists(again)) File.Delete(again);
                        created[0].Export(new FileInfo(again), ExportOptions.None);
                        string re = File.ReadAllText(again);
                        Say("    [OK]   re-export: " + new FileInfo(again).Length + " B, faceplate instance(s) = "
                            + Count(re, "<Hmi.Screen.FaceplateInstance ")
                            + ", new binding '" + after + "' present = " + (re.IndexOf("<Name>" + after + "</Name>", StringComparison.Ordinal) >= 0)
                            + ", old binding '" + before + "' present = " + (re.IndexOf("<Name>" + before + "</Name>", StringComparison.Ordinal) >= 0));
                    }
                }
                catch (Exception ex)
                {
                    Say("    [FAIL] import (rebind) -> " + Full(ex));
                }

                // ---- 7. cleanup ------------------------------------------------
                foreach (string screenName in new[] { "ZZ_FP_Screen", "ZZ_FP_Broken" })
                {
                    try
                    {
                        Screen screen = hmi.ScreenFolder.Screens.Find(screenName);
                        if (screen == null) continue;
                        screen.Delete();
                        Say("    [OK]   deleted '" + screenName + "'");
        
                // ---- 6. unknown faceplate type ---------------------------------
                try
                {
                    string broken = File.ReadAllText(generated);
                    broken = Regex.Replace(broken, @"<FaceplateTypeName>[^<]+</FaceplateTypeName>",
                        "<FaceplateTypeName>ZZ_NoSuchFaceplate V 9.9.9</FaceplateTypeName>");
                    broken = broken.Replace(">ZZ_FP_Screen<", ">ZZ_FP_Broken<");
                    string brokenPath = Path.Combine(outDir, "fp-broken.xml");
                    File.WriteAllText(brokenPath, Renumber(broken, 19993));
                    try
                    {
                        IList<Screen> created = Hmi().ScreenFolder.Screens.Import(new FileInfo(brokenPath), ImportOptions.Override);
                        Say("    [OK]   unknown faceplate type: IMPORT ACCEPTED (" + created.Count + ")");
                    }
                    catch (Exception ex)
                    {
                        Say("    [OK]   unknown faceplate type: IMPORT REFUSED -> " + Full(ex));
                    }
                }
                catch (Exception ex)
                {
                    Say("    [FAIL] unknown-type step -> " + Short(ex));
                }

            }
                    catch (Exception ex)
                    {
                        Say("    [FAIL] delete '" + screenName + "' -> " + Short(ex));
                    }
                }
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("faceplate: TIA Portal disposed");
            }
        }

        private static string PickOtherTag(HmiTarget hmi, string current)
        {
            foreach (TagTable table in Program.AllTagTables(hmi))
            {
                foreach (Tag tag in table.Tags)
                {
                    if (string.Equals(tag.Name, current, StringComparison.Ordinal)) continue;
                    if (tag.Name.IndexOf("_Name", StringComparison.Ordinal) >= 0) return tag.Name;
                }
            }
            return current;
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

        private static void Say(string line) { _say(line); }
        private static string Short(Exception ex)
        {
            Exception e = ex;
            while (e.InnerException != null) e = e.InnerException;
            string m = (e.Message ?? "").Replace("\r", " ").Replace("\n", " ");
            return e.GetType().Name + ": " + (m.Length > 300 ? m.Substring(0, 300) : m);
        }

        /// <summary>
        /// Gives the screen a new, unused screen number. A copy keeps the original
        /// <Number>, and TIA refuses the import with "screen number ... is not unique".
        /// </summary>
        private static string Renumber(string xml, int number)
        {
            Match m = Regex.Match(xml, @"<Hmi\.Screen\.Screen [^>]*>\s*<AttributeList>[\s\S]*?<Number>\d+</Number>");
            if (!m.Success) return xml;
            int start = xml.IndexOf("<Number>", m.Index);
            int end = xml.IndexOf("</Number>", start) + "</Number>".Length;
            return xml.Substring(0, start) + "<Number>" + number + "</Number>" + xml.Substring(end);
        }

        /// <summary>Every message in the exception chain, so the real cause is visible.</summary>
        private static string Full(Exception ex)
        {
            StringBuilder sb = new StringBuilder();
            for (Exception e = ex; e != null; e = e.InnerException)
            {
                string m = (e.Message ?? "").Replace("\r", " ").Replace("\n", " ");
                m = Regex.Replace(m, @"\s{2,}", " ");
                sb.Append(sb.Length == 0 ? "" : " << ").Append(e.GetType().Name).Append(": ").Append(m);
            }
            string s = sb.ToString();
            return s.Length > 700 ? s.Substring(0, 700) + "…" : s;
        }
    }
}





