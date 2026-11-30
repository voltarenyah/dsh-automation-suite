using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.HW;
using Siemens.Engineering.Hmi.Screen;

namespace HmiProbe
{
    /// <summary>
    /// Decisive round-trip: export one screen, rewrite (a) the screen name and
    /// (b) every occurrence of a caption string inside the multilingual text,
    /// import it as a NEW screen, export it again and prove the edit survived.
    /// Runs on the throwaway copy; never saves.
    /// </summary>
    internal static class RoundTripProbe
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
                Say("roundtrip: opened " + _project.Name);

                string source = Path.Combine(outDir, "rt-source.xml");
                string sourceName = null;
                int captionHits = 0;
                Try("export one screen as the generation template", () =>
                {
                    foreach (Screen screen in Hmi().ScreenFolder.Screens)
                    {
                        screen.Export(new FileInfo(source), ExportOptions.None);
                        sourceName = screen.Name;
                        string xml = File.ReadAllText(source);
                        captionHits = Count(xml, "<p>L1</p>");
                        return "'" + screen.Name + "' -> " + new FileInfo(source).Length + " B; '<p>L1</p>' occurrences = " + captionHits;
                    }
                    return "no screen";
                });

                string modified = Path.Combine(outDir, "rt-generated.xml");
                Try("rewrite screen name + every '<p>L1</p>' caption inside the XML", () =>
                {
                    if (sourceName == null) return "no template";
                    string xml = File.ReadAllText(source);
                    string renamed = xml.Replace(">" + sourceName + "<", ">ZZ_RT_Screen<");
                    // Replace the caption in its <p> body, which is how multilingual
                    // texts are stored; the plain <Text> form is only used for empty text.
                    string edited = renamed.Replace("<p>L1</p>", "<p>GENERATED_CAPTION_42</p>");
                    File.WriteAllText(modified, edited);
                    return "name rewritten; " + (captionHits) + " caption(s) rewritten; file " + new FileInfo(modified).Length + " B";
                });

                Try("import the generated XML as a new screen", () =>
                {
                    IList<Screen> created = Hmi().ScreenFolder.Screens.Import(new FileInfo(modified), ImportOptions.Override);
                    return created.Count + " screen(s): " + (created.Count > 0 ? created[0].Name : "-");
                });

                Try("re-export the imported screen and verify the caption survived", () =>
                {
                    Screen screen = Hmi().ScreenFolder.Screens.Find("ZZ_RT_Screen");
                    if (screen == null) return "imported screen not found";
                    string again = Path.Combine(outDir, "rt-reexport.xml");
                    screen.Export(new FileInfo(again), ExportOptions.None);
                    string xml = File.ReadAllText(again);
                    return "re-export " + new FileInfo(again).Length + " B; GENERATED_CAPTION_42 x"
                        + Count(xml, "GENERATED_CAPTION_42") + ", original L1 x" + Count(xml, "<p>L1</p>");
                });

                Try("delete the generated screen", () =>
                {
                    Screen screen = Hmi().ScreenFolder.Screens.Find("ZZ_RT_Screen");
                    if (screen == null) return "not found";
                    screen.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("roundtrip: TIA Portal disposed");
            }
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
