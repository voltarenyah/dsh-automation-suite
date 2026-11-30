using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.HW;
using Siemens.Engineering.Hmi.Screen;
using Siemens.Engineering.Hmi.Tag;
using Siemens.Engineering.Hmi.TextGraphicList;

namespace HmiProbe
{
    /// <summary>
    /// Bulk export benchmark: every screen, pop-up, slide-in, template, tag table,
    /// text list and VB script of the HMI target, with wall-clock timings. This is
    /// the number an "export the whole HMI" feature has to live with.
    /// </summary>
    internal static class BulkProbe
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
                Say("bulk: opened " + _project.Name);

                HmiTarget hmi = Hmi();
                string root = Path.Combine(outDir, "bulk");
                Directory.CreateDirectory(root);

                DateTime total = DateTime.UtcNow;

                int screens = ExportAll("screens", root, delegate(string tick) { }, hmi);
                Say("bulk: " + screens + " screen(s) in " + Elapsed(total));

                DateTime t = DateTime.UtcNow;
                int tables = 0, tags = 0;
                StringBuilder failures = new StringBuilder();
                foreach (TagTable table in Program.AllTagTables(hmi))
                {
                    string file = Path.Combine(root, "table-" + Program.SafeFileName(table.Name) + ".xml");
                    try { table.Export(new FileInfo(file), ExportOptions.None); tables++; tags += table.Tags.Count; }
                    catch (Exception ex) { failures.Append(" [").Append(table.Name).Append(": ").Append(Short(ex)).Append("]"); }
                }
                Say("bulk: " + tables + " tag table(s) / " + tags + " tag(s) in " + Elapsed(t) + failures);

                t = DateTime.UtcNow;
                int lists = 0;
                foreach (TextList list in hmi.TextLists)
                {
                    string file = Path.Combine(root, "text-" + Program.SafeFileName(list.Name) + ".xml");
                    try { list.Export(new FileInfo(file), ExportOptions.None); lists++; }
                    catch (Exception ex) { failures.Append(" [").Append(list.Name).Append(": ").Append(Short(ex)).Append("]"); }
                }
                Say("bulk: " + lists + " text list(s) in " + Elapsed(t));

                t = DateTime.UtcNow;
                int scripts = 0;
                foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScript script in AllScripts(hmi))
                {
                    string file = Path.Combine(root, "script-" + Program.SafeFileName(script.Name) + ".xml");
                    try { script.Export(new FileInfo(file), ExportOptions.None); scripts++; }
                    catch (Exception ex) { failures.Append(" [").Append(script.Name).Append(": ").Append(Short(ex)).Append("]"); }
                }
                Say("bulk: " + scripts + " VB script(s) in " + Elapsed(t));

                long bytes = 0;
                int files = 0;
                foreach (FileInfo file in new DirectoryInfo(root).GetFiles()) { bytes += file.Length; files++; }
                Say("bulk: total " + files + " file(s), " + (bytes / 1048576.0).ToString("F1") + " MB, wall clock " + Elapsed(total));
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("bulk: TIA Portal disposed");
            }
        }

        private static int ExportAll(string label, string root, Action<string> progress, HmiTarget hmi)
        {
            DateTime t = DateTime.UtcNow;
            int n = 0;
            StringBuilder failures = new StringBuilder();
            // Screens and pop-ups live in a folder tree, so walk it instead of
            // reading only the root composition.
            foreach (Screen screen in Program.AllScreens(hmi))
            {
                string file = Path.Combine(root, "screen-" + Program.SafeFileName(screen.Name) + ".xml");
                try { screen.Export(new FileInfo(file), ExportOptions.None); n++; }
                catch (Exception ex) { failures.Append(" [").Append(screen.Name).Append(": ").Append(Short(ex)).Append("]"); }
            }
            foreach (ScreenPopup popup in Program.AllPopups(hmi))
            {
                string file = Path.Combine(root, "popup-" + Program.SafeFileName(popup.Name) + ".xml");
                try { popup.Export(new FileInfo(file), ExportOptions.None); n++; }
                catch (Exception ex) { failures.Append(" [").Append(popup.Name).Append(": ").Append(Short(ex)).Append("]"); }
            }
            int slideinIndex = 0;
            foreach (ScreenSlidein slidein in hmi.ScreenSlideinFolder.ScreenSlideins)
            {
                slideinIndex++;
                string file = Path.Combine(root, "slidein-" + slideinIndex + ".xml");
                try { slidein.Export(new FileInfo(file), ExportOptions.None); n++; }
                catch (Exception ex) { failures.Append(" [slidein ").Append(slideinIndex).Append(": ").Append(Short(ex)).Append("]"); }
            }
            foreach (ScreenTemplate template in Program.AllTemplates(hmi))
            {
                string file = Path.Combine(root, "template-" + Program.SafeFileName(template.Name) + ".xml");
                try { template.Export(new FileInfo(file), ExportOptions.None); n++; }
                catch (Exception ex) { failures.Append(" [").Append(template.Name).Append(": ").Append(Short(ex)).Append("]"); }
            }
            Say("bulk: " + label + " / popups / slideins / templates -> " + n + " object(s) in " + Elapsed(t)
                + (failures.Length > 0 ? " failures:" + failures : ""));
            return n;
        }

        private static IEnumerable<Siemens.Engineering.Hmi.RuntimeScripting.VBScript> AllScripts(HmiTarget hmi)
        {
            List<Siemens.Engineering.Hmi.RuntimeScripting.VBScript> all = new List<Siemens.Engineering.Hmi.RuntimeScripting.VBScript>();
            Collect(hmi.VBScriptFolder, all);
            return all;
        }

        private static void Collect(Siemens.Engineering.Hmi.RuntimeScripting.VBScriptUserFolder folder, List<Siemens.Engineering.Hmi.RuntimeScripting.VBScript> into)
        {
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScript s in folder.VBScripts) into.Add(s);
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScriptUserFolder f in folder.Folders) Collect(f, into);
        }

        private static void Collect(Siemens.Engineering.Hmi.RuntimeScripting.VBScriptSystemFolder folder, List<Siemens.Engineering.Hmi.RuntimeScripting.VBScript> into)
        {
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScript s in folder.VBScripts) into.Add(s);
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScriptUserFolder f in folder.Folders) Collect(f, into);
        }

        private static string Elapsed(DateTime since) { return (DateTime.UtcNow - since).TotalSeconds.ToString("F1") + " s"; }

        private static string Short(Exception ex)
        {
            Exception e = ex;
            while (e.InnerException != null) e = e.InnerException;
            string m = (e.Message ?? "").Replace("\r", " ").Replace("\n", " ");
            return m.Length > 120 ? m.Substring(0, 120) : m;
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
    }
}



