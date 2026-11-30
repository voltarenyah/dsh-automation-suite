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
    /// Write-path probe against a THROWAWAY COPY of the project.
    ///
    /// Every step re-resolves the HMI target on purpose: a failed Import poisons
    /// the engineering object handle (TIA disposes it), and the only recovery is
    /// to walk the project again. Steps therefore never share a handle.
    /// Nothing is saved.
    /// </summary>
    internal static class WriteProbe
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
                Say("write-probe: opened " + _project.Name + " (copy)");

                // ---------------------------------------------------------- screens
                string screenTemplate = null;
                Try("export a screen as the import template", () =>
                {
                    foreach (Screen screen in Hmi().ScreenFolder.Screens)
                    {
                        string file = Path.Combine(outDir, "wr-screen.xml");
                        screen.Export(new FileInfo(file), ExportOptions.None);
                        // Rename inside the XML so the import creates a NEW screen
                        // instead of colliding with the existing name.
                        File.WriteAllText(file, File.ReadAllText(file).Replace(">" + screen.Name + "<", ">ZZ_Probe_Screen<"));
                        screenTemplate = file;
                        return "'" + screen.Name + "' -> " + new FileInfo(file).Length + " B (name rewritten to ZZ_Probe_Screen)";
                    }
                    return "no screen";
                });

                Try("create a user screen folder", () =>
                {
                    ScreenUserFolder folder = Hmi().ScreenFolder.Folders.Create("ZZ_Probe");
                    return "created '" + folder.Name + "'";
                });

                Try("import the rewritten screen XML into that folder", () =>
                {
                    if (screenTemplate == null) return "no template";
                    HmiTarget hmi = Hmi();
                    ScreenUserFolder folder = hmi.ScreenFolder.Folders.Find("ZZ_Probe")
                        ?? hmi.ScreenFolder.Folders.Create("ZZ_Probe");
                    IList<Screen> created = folder.Screens.Import(new FileInfo(screenTemplate), ImportOptions.Override);
                    return created.Count + " screen(s) imported"
                        + (created.Count > 0 ? ": '" + created[0].Name + "'" : "");
                });

                Try("edit an attribute of the imported screen (SetAttribute Name)", () =>
                {
                    Screen screen = FindScreen("ZZ_Probe", "ZZ_Probe_Screen");
                    if (screen == null) return "imported screen not found";
                    screen.SetAttribute("Name", "ZZ_Probe_Screen2");
                    return "renamed; readback Name = " + screen.GetAttribute("Name");
                });
                Try("edit a layout attribute (BackColor) of the imported screen", () =>
                {
                    Screen screen = FindScreen("ZZ_Probe", "ZZ_Probe_Screen2");
                    if (screen == null) return "imported screen not found";
                    screen.SetAttribute("BackColor", "10, 20, 30");
                    return "set; readback BackColor = " + screen.GetAttribute("BackColor");
                });
                Try("read the imported screen back (re-export) and compare sizes", () =>
                {
                    Screen screen = FindScreen("ZZ_Probe", "ZZ_Probe_Screen2");
                    if (screen == null) return "imported screen not found";
                    string file = Path.Combine(outDir, "wr-reexport.xml");
                    screen.Export(new FileInfo(file), ExportOptions.None);
                    return "re-exported " + new FileInfo(file).Length + " B";
                });

                // ------------------------------------------------------------- tags
                Try("import a tag table (rename inside the XML) as a new table", () =>
                {
                    HmiTarget hmi = Hmi();
                    TagTable source = null;
                    foreach (TagTable candidate in hmi.TagFolder.TagTables) { if (candidate.Tags.Count > 0) { source = candidate; break; } }
                    if (source == null) return "no populated tag table";
                    string original = source.Name;
                    string file = Path.Combine(outDir, "wr-table.xml");
                    source.Export(new FileInfo(file), ExportOptions.None);
                    File.WriteAllText(file, File.ReadAllText(file).Replace(">" + original + "<", ">ZZ_Probe_Tags<"));
                    IList<TagTable> created = Hmi().TagFolder.TagTables.Import(new FileInfo(file), ImportOptions.Override);
                    return created.Count + " table(s) imported"
                        + (created.Count > 0 ? " -> '" + created[0].Name + "' with " + created[0].Tags.Count + " tags" : "");
                });

                Try("import a single tag into the imported table", () =>
                {
                    HmiTarget hmi = Hmi();
                    TagTable target = hmi.TagFolder.TagTables.Find("ZZ_Probe_Tags");
                    if (target == null) return "imported table not found";
                    FileInfo template = null;
                    foreach (TagTable candidate in hmi.TagFolder.TagTables)
                    {
                        if (candidate.Tags.Count == 0) continue;
                        foreach (Tag tag in candidate.Tags)
                        {
                            string file = Path.Combine(outDir, "wr-tag.xml");
                            tag.Export(new FileInfo(file), ExportOptions.None);
                            template = new FileInfo(file);
                            break;
                        }
                        if (template != null) break;
                    }
                    if (template == null) return "no tag to export";
                    IList<Tag> created = target.Tags.Import(template, ImportOptions.Override);
                    return created.Count + " tag(s) imported" + (created.Count > 0 ? ", first = '" + created[0].Name + "'" : "");
                });

                // ------------------------------------------------------- text lists
                Try("import a text list (rename inside the XML) as a new list", () =>
                {
                    HmiTarget hmi = Hmi();
                    foreach (TextList candidate in hmi.TextLists)
                    {
                        string original = candidate.Name;
                        string file = Path.Combine(outDir, "wr-text.xml");
                        candidate.Export(new FileInfo(file), ExportOptions.None);
                        File.WriteAllText(file, File.ReadAllText(file).Replace(">" + original + "<", ">ZZ_Probe_Texts<"));
                        IList<TextList> created = Hmi().TextLists.Import(new FileInfo(file), ImportOptions.Override);
                        return created.Count + " list(s) imported"
                            + (created.Count > 0 ? " -> '" + created[0].Name + "'" : "");
                    }
                    return "no text list to export";
                });

                // ---------------------------------------------------------- compile
                Try("compile the HMI target (ICompilable.Compile)", () =>
                {
                    HmiTarget hmi = Hmi();
                    Siemens.Engineering.Compiler.ICompilable compilable = hmi.GetService<Siemens.Engineering.Compiler.ICompilable>();
                    if (compilable == null) return "no compile service";
                    DateTime t = DateTime.UtcNow;
                    Siemens.Engineering.Compiler.CompilerResult result = compilable.Compile();
                    StringBuilder sb = new StringBuilder();
                    sb.Append("state=").Append(result.State)
                      .Append(" errors=").Append(result.ErrorCount)
                      .Append(" warnings=").Append(result.WarningCount)
                      .Append(" in ").Append((DateTime.UtcNow - t).TotalSeconds.ToString("F1")).Append(" s");
                    int shown = 0;
                    foreach (Siemens.Engineering.Compiler.CompilerResultMessage message in result.Messages)
                    {
                        if (shown++ >= 6) break;
                        sb.Append(" | ").Append(message.State).Append(": ").Append(Trim(message.Description, 150));
                    }
                    return sb.ToString();
                });

                // ----------------------------------------------------------- delete
                Try("delete the imported screen", () =>
                {
                    Screen screen = FindScreen("ZZ_Probe", "ZZ_Probe_Screen2");
                    if (screen == null) return "imported screen not found";
                    screen.Delete();
                    return "deleted";
                });
                Try("delete the imported tag table and text list", () =>
                {
                    StringBuilder sb = new StringBuilder();
                    HmiTarget hmi = Hmi();
                    TagTable table = hmi.TagFolder.TagTables.Find("ZZ_Probe_Tags");
                    if (table != null) { table.Delete(); sb.Append("tags; "); }
                    TextList list = Hmi().TextLists.Find("ZZ_Probe_Texts");
                    if (list != null) { list.Delete(); sb.Append("texts; "); }
                    return sb.Length == 0 ? "nothing to delete" : sb.ToString();
                });
                Try("delete the user screen folder", () =>
                {
                    ScreenUserFolder folder = Hmi().ScreenFolder.Folders.Find("ZZ_Probe");
                    if (folder == null) return "folder not found";
                    folder.Delete();
                    return "deleted";
                });
                Try("report project.IsModified (no save happens)", () => "IsModified = " + _project.IsModified);
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("write-probe: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        /// <summary>A fresh HMI target handle; a failed Import disposes the previous one.</summary>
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
            throw new InvalidOperationException("no HMI target in this project");
        }

        private static Screen FindScreen(string folderName, string screenName)
        {
            HmiTarget hmi = Hmi();
            ScreenUserFolder folder = hmi.ScreenFolder.Folders.Find(folderName);
            if (folder != null) return folder.Screens.Find(screenName);
            return hmi.ScreenFolder.Screens.Find(screenName);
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
