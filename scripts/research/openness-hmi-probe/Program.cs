using System;
using System.Collections.Generic;
using System.IO;
using System.Reflection;
using System.Text;
using Siemens.Collaboration.Net;
using Siemens.Collaboration.Net.TiaPortal.Openness.Core;

using Siemens.Engineering;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.HW;
using Siemens.Engineering.HW.Features;
using Siemens.Engineering.Hmi.Cycle;
using Siemens.Engineering.Hmi.Communication;
using Siemens.Engineering.Hmi.RuntimeScripting;
using Siemens.Engineering.Hmi.Screen;
using Siemens.Engineering.Hmi.Tag;
using Siemens.Engineering.Hmi.TextGraphicList;

namespace HmiProbe
{
    /// <summary>
    /// Read-only probe: what can Openness V17 actually DO with an HMI target?
    ///
    /// It opens a project without a window, walks the device tree, finds HmiTarget
    /// software, and then *tries* the operations a plugin would need — enumerating
    /// screens/tags/connections, exporting them, reading attribute metadata, and
    /// asking for the compile and download services. Every attempt is recorded as
    /// OK / FAIL with the exception message, so the report cites measurements, not
    /// documentation.
    ///
    /// Nothing is written into the project and nothing is saved.
    /// </summary>
    internal static class Program
    {
        private static readonly List<string> Log = new List<string>();
        private static string _outDir;
        private static string _opennessDir;

        private static void Say(string line)
        {
            Console.WriteLine(line);
            Log.Add(line);
        }

        private static int Main(string[] args)
        {
            string projectPath = args.Length > 0 ? args[0] : null;
            _outDir = args.Length > 1 ? args[1] : Path.Combine(Path.GetTempPath(), "hmi-probe-out");
            _opennessDir = args.Length > 2 ? args[2] : @"C:\Program Files\Siemens\Automation\Portal V17\PublicAPI\V17";
            if (projectPath == null) { Console.Error.WriteLine("usage: probe.exe <project.ap17> [outDir] [opennessDir]"); return 2; }

            Directory.CreateDirectory(_outDir);
            AppDomain.CurrentDomain.AssemblyResolve += Resolve;

            Say("probe.exe — TIA Portal Openness V17 HMI capability probe");
            Say("project : " + projectPath);
            Say("output  : " + _outDir);
            Say("openness: " + _opennessDir);
            Say("");

            try
            {
                return Run(projectPath);
            }
            catch (Exception ex)
            {
                Say("FATAL " + ex.GetType().Name + ": " + ex.Message);
                Say(ex.StackTrace);
                return 1;
            }
            finally
            {
                File.WriteAllText(Path.Combine(_outDir, "probe-log.txt"), string.Join(Environment.NewLine, Log.ToArray()), Encoding.UTF8);
            }
        }

        private static int Run(string projectPath)
        {
            string root = RootOf(_opennessDir);
            Environment.SetEnvironmentVariable("TiaPortalLocation", root);
            Say("TiaPortalLocation = " + root);
            IDisposable<OpennessMarkerExtensions.OpennessResolverInfo> session = null;
            try
            {
                IOpennessMarker marker = Api.Global.Openness();
                session = marker.Initialize(tiaMajorVersion: 17);
                string resolved = session != null && session.Value != null && session.Value.SiemensEngineeringFileInfo != null
                    ? session.Value.SiemensEngineeringFileInfo.FullName : "(none)";
                Say("resolver initialized, Siemens.Engineering = " + resolved);
                Say("resolver object: " + (session == null ? "null" : session.GetType().FullName));
            }
            catch (Exception ex)
            {
                Say("WARN resolver init failed (" + ex.GetType().Name + ": " + ex.Message + "); using the local probe only");
            }
            Say("");

            // Mode selection: HMI_PROBE_MODE is the documented switch (it echoes below);
            // the HMI_PROBE_* booleans are the original switches and stay supported.
            string mode = (Environment.GetEnvironmentVariable("HMI_PROBE_MODE") ?? "").Trim().ToLowerInvariant();
            if (mode.Length > 0) Say("mode: " + mode);
            switch (mode)
            {
                case "attr": AttributeProbe.Run(projectPath, _outDir, Say); return 0;
                case "write": WriteProbe.Run(projectPath, _outDir, Say); return 0;
                case "roundtrip": RoundTripProbe.Run(projectPath, _outDir, Say); return 0;
                case "tag": TagProbe.Run(projectPath, _outDir, Say); return 0;
                case "bulk": BulkProbe.Run(projectPath, _outDir, Say); return 0;
                case "device": DeviceProbe.Run(projectPath, _outDir, Say); return 0;
                case "faceplate": FaceplateProbe.Run(projectPath, _outDir, Say); return 0;
                case "faceplate-badtype":
                case "faceplate-nonum": FaceplateEdgeProbe.Run(projectPath, _outDir, Say, mode); return 0;
                case "library": LibraryProbe.Run(projectPath, _outDir, Say); return 0;
                case "edit": EditProbe.Run(projectPath, _outDir, Say); return 0;
                case "default": DefaultProbe.Run(projectPath, _outDir, Say); return 0;
                case "focus": FocusProbe.Run(projectPath, _outDir, Say); return 0;
                case "sweep": SweepProbe.Run(projectPath, _outDir, Say); return 0;
                case "many": ManyProbe.Run(projectPath, _outDir, Say); return 0;
                case "rebind": RebindProbe.Run(projectPath, _outDir, Say); return 0;
                case "struct": StructureProbe.Run(projectPath, _outDir, Say); return 0;
                case "batch": BatchProbe.Run(projectPath, _outDir, Say); return 0;
                case "derived1": DerivedProbe.Run(projectPath, _outDir, 1, Say); return 0;
                case "derived2": DerivedProbe.Run(projectPath, _outDir, 2, Say); return 0;
                case "derived3": DerivedProbe.Run(projectPath, _outDir, 3, Say); return 0;
                case "l2-roundtrip": L2RoundTripProbe.Run(projectPath, _outDir, Say); return 0;
                case "diag": Diag.Run(projectPath); return 0;
                case "read":
                case "": break;                         // fall through to the read path below
                default:
                    Say("unknown HMI_PROBE_MODE '" + mode + "' — falling back to the read path");
                    break;
            }

            if (Environment.GetEnvironmentVariable("HMI_PROBE_DIAG") == "1") { Diag.Run(projectPath); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_WRITE") == "1") { WriteProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_ROUNDTRIP") == "1") { RoundTripProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_ATTR") == "1") { AttributeProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_TAG") == "1") { TagProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_DEVICE") == "1") { DeviceProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_BULK") == "1") { BulkProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_EDIT") == "1") { EditProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_DEFAULT") == "1") { DefaultProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_FOCUS") == "1") { FocusProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_SWEEP") == "1") { SweepProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_MANY") == "1") { ManyProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_REBIND") == "1") { RebindProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_STRUCT") == "1") { StructureProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_BATCH") == "1") { BatchProbe.Run(projectPath, _outDir, Say); return 0; }
            if (Environment.GetEnvironmentVariable("HMI_PROBE_DERIVED") != null) { DerivedProbe.Run(projectPath, _outDir, int.Parse(Environment.GetEnvironmentVariable("HMI_PROBE_DERIVED")), Say); return 0; }
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            Say("TIA Portal started headless: " + portal.GetType().Name);
            try
            {
                DateTime t0 = DateTime.UtcNow;
                Project project = portal.Projects.Open(new FileInfo(projectPath));
                Say("project opened in " + (DateTime.UtcNow - t0).TotalSeconds.ToString("F1") + " s: " + project.Name);
                Say("");

                int hmiCount = 0;
                int deviceCount = 0;
                foreach (Device device in AllDevices(project))
                {
                    deviceCount++;
                    Say("device: " + device.Name + "  [" + device.TypeIdentifier + "]");
                    foreach (DeviceItem item in device.DeviceItems)
                    {
                        SoftwareContainer container = null;
                        try { container = item.GetService<SoftwareContainer>(); }
                        catch (Exception) { }
                        if (container == null || container.Software == null) continue;

                        Software software = container.Software;
                        Say("  software: " + software.Name + "  (" + software.GetType().FullName + ")");
                        HmiTarget hmi = software as HmiTarget;
                        if (hmi == null)
                        {
                            Say("    -> not an HMI target");
                            continue;
                        }
                        hmiCount++;
                        ProbeHmi(hmi, item);
                    }
                }
                Say("");
                Say("devices walked: " + deviceCount + ", HMI targets: " + hmiCount);
                if (hmiCount == 0) Say("NO HMI TARGET FOUND in this project");

                DateTime t1 = DateTime.UtcNow;
                project.Close();
                Say("");
                Say("project closed without saving (" + (DateTime.UtcNow - t1).TotalSeconds.ToString("F1") + " s)");
            }
            finally
            {
                portal.Dispose();
                Say("TIA Portal disposed");
            }
            return 0;
        }

        private static void ProbeHmi(HmiTarget hmi, DeviceItem deviceItem)
        {
            Say("    HMI TARGET: " + hmi.Name);
            Say("    ------------------------------------------------------------");

            // ---- services a plugin would need ------------------------------
            Try("GetService<ICompilable>() on the HMI target", () =>
            {
                Siemens.Engineering.Compiler.ICompilable compilable = hmi.GetService<Siemens.Engineering.Compiler.ICompilable>();
                return compilable == null ? "null (no compile service)" : "OK -> " + compilable.GetType().FullName;
            });
            Try("GetService<DownloadProvider>() on the HMI target", () =>
            {
                Siemens.Engineering.Download.DownloadProvider provider = hmi.GetService<Siemens.Engineering.Download.DownloadProvider>();
                return provider == null ? "null (no download service)" : "OK -> " + provider.GetType().FullName;
            });

            // ---- collections ----------------------------------------------
            int screenCount = 0, templateCount = 0, popupCount = 0, slideinCount = 0, tagTableCount = 0, tagCount = 0, connCount = 0, textListCount = 0, graphicListCount = 0, cycleCount = 0, scriptCount = 0;

            Try("enumerate screens (ScreenFolder -> Screens, recursive)", () =>
            {
                List<Screen> screens = new List<Screen>();
                WalkScreens(hmi.ScreenFolder, screens);
                screenCount = screens.Count;
                StringBuilder sb = new StringBuilder();
                for (int i = 0; i < screens.Count && i < 12; i++) sb.Append(i == 0 ? "" : ", ").Append(screens[i].Name);
                return screens.Count + " screens" + (screens.Count > 0 ? " (first: " + sb + ")" : "");
            });
            Try("enumerate screen templates", () =>
            {
                List<ScreenTemplate> items = new List<ScreenTemplate>();
                WalkTemplates(hmi.ScreenTemplateFolder, items);
                templateCount = items.Count;
                return items.Count + " templates";
            });
            Try("enumerate pop-up screens", () =>
            {
                List<ScreenPopup> items = new List<ScreenPopup>();
                WalkPopups(hmi.ScreenPopupFolder, items);
                popupCount = items.Count;
                return items.Count + " pop-up screens";
            });
            Try("enumerate slide-in screens", () =>
            {
                int n = 0;
                foreach (ScreenSlidein s in hmi.ScreenSlideinFolder.ScreenSlideins) n++;
                slideinCount = n;
                return n + " slide-in screens";
            });
            Try("enumerate HMI tag tables", () =>
            {
                List<TagTable> tables = new List<TagTable>();
                WalkTagTables(hmi.TagFolder, tables);
                tagTableCount = tables.Count;
                foreach (TagTable t in tables) tagCount += t.Tags.Count;
                return tables.Count + " tag tables / " + tagCount + " tags";
            });
            Try("enumerate connections", () =>
            {
                int n = 0;
                foreach (Connection c in hmi.Connections)
                {
                    n++;
                    if (n <= 3) Say("      connection: " + c.Name);
                }
                connCount = n;
                return n + " connections";
            });
            Try("enumerate text lists", () =>
            {
                int n = 0;
                foreach (TextList t in hmi.TextLists) n++;
                textListCount = n;
                return n + " text lists";
            });
            Try("enumerate graphic lists", () =>
            {
                int n = 0;
                foreach (GraphicList g in hmi.GraphicLists) n++;
                graphicListCount = n;
                return n + " graphic lists";
            });
            Try("enumerate cycles", () =>
            {
                int n = 0;
                foreach (Cycle c in hmi.Cycles) n++;
                cycleCount = n;
                return n + " cycles";
            });
            Try("enumerate VBScripts", () =>
            {
                int n = 0;
                WalkScripts(hmi.VBScriptFolder, ref n);
                scriptCount = n;
                return n + " VB scripts";
            });

            // ---- attribute metadata ---------------------------------------
            Screen first = null;
            List<Screen> all = new List<Screen>();
            try { WalkScreens(hmi.ScreenFolder, all); if (all.Count > 0) first = all[0]; } catch (Exception) { }

            if (first != null)
            {
                Try("Screen.GetAttributeInfos() — readable/writable attribute names", () =>
                {
                    System.Collections.Generic.IList<EngineeringAttributeInfo> infos = first.GetAttributeInfos();
                    StringBuilder sb = new StringBuilder();
                    int n = 0;
                    foreach (EngineeringAttributeInfo info in infos)
                    {
                        n++;
                        if (n <= 40) sb.Append(n == 1 ? "" : ", ").Append(info.Name);
                    }
                    return n + " attributes: " + sb + (n > 40 ? ", …" : "");
                });
                Try("Screen attributes on '" + first.Name + "'", () =>
                {
                    string[] names = { "Name", "Width", "Height", "Number", "BackColor", "Layer", "GridEnabled" };
                    StringBuilder sb = new StringBuilder();
                    foreach (string name in names)
                    {
                        object v;
                        try { v = first.GetAttribute(name); sb.Append(" ").Append(name).Append("=").Append(v == null ? "null" : v.ToString()); }
                        catch (Exception ex) { sb.Append(" ").Append(name).Append("!<").Append(ex.GetType().Name).Append(">"); }
                    }
                    return sb.ToString().Trim();
                });
                Try("Screen.Export(xml) — whole screen", () =>
                {
                    string file = Path.Combine(_outDir, SafeFileName(first.Name) + ".xml");
                    first.Export(new FileInfo(file), ExportOptions.None);
                    return DescribeFile(file);
                });
                Try("Screen.Export with WithDefaults", () =>
                {
                    string file = Path.Combine(_outDir, SafeFileName(first.Name) + ".defaults.xml");
                    first.Export(new FileInfo(file), ExportOptions.WithDefaults);
                    return DescribeFile(file);
                });
            }

            Try("ScreenGlobalElements.Export(xml)", () =>
            {
                string file = Path.Combine(_outDir, "GlobalElements.xml");
                hmi.ScreenGlobalElements.Export(new FileInfo(file), ExportOptions.None);
                return DescribeFile(file);
            });
            Try("ScreenOverview.Export(xml)", () =>
            {
                string file = Path.Combine(_outDir, "ScreenOverview.xml");
                hmi.ScreenOverview.Export(new FileInfo(file), ExportOptions.None);
                return DescribeFile(file);
            });

            // ---- tag export ------------------------------------------------
            Try("TagTable.Export(xml) + Tag.Export(xml)", () =>
            {
                List<TagTable> tables = new List<TagTable>();
                WalkTagTables(hmi.TagFolder, tables);
                if (tables.Count == 0) return "no tag table";
                TagTable t = tables[0];
                string tableFile = Path.Combine(_outDir, "TagTable_" + SafeFileName(t.Name) + ".xml");
                t.Export(new FileInfo(tableFile), ExportOptions.None);
                string text = "table '" + t.Name + "' -> " + DescribeFile(tableFile);
                int n = 0;
                foreach (Tag tag in t.Tags)
                {
                    n++;
                    if (n > 2) continue;
                    string tagFile = Path.Combine(_outDir, "Tag_" + SafeFileName(tag.Name) + ".xml");
                    tag.Export(new FileInfo(tagFile), ExportOptions.None);
                    text += "; tag '" + tag.Name + "' -> " + DescribeFile(tagFile);
                }
                return text;
            });
            Try("Tag.GetAttributeInfos() on the first tag", () =>
            {
                List<TagTable> tables = new List<TagTable>();
                WalkTagTables(hmi.TagFolder, tables);
                foreach (TagTable t in tables)
                {
                    foreach (Tag tag in t.Tags)
                    {
                        System.Collections.Generic.IList<EngineeringAttributeInfo> infos = tag.GetAttributeInfos();
                        StringBuilder sb = new StringBuilder();
                        int n = 0;
                        foreach (EngineeringAttributeInfo info in infos) { n++; if (n <= 30) sb.Append(n == 1 ? "" : ", ").Append(info.Name); }
                        return n + " attributes on tag '" + tag.Name + "': " + sb;
                    }
                }
                return "no tag";
            });
            Try("Connection.Export(xml)", () =>
            {
                foreach (Connection c in hmi.Connections)
                {
                    string file = Path.Combine(_outDir, "Connection_" + SafeFileName(c.Name) + ".xml");
                    c.Export(new FileInfo(file), ExportOptions.None);
                    return "'" + c.Name + "' -> " + DescribeFile(file);
                }
                return "no connection";
            });

            // ---- top-level import hooks ------------------------------------
            Try("HmiTarget.ImportScreenGlobalElements / ImportScreenOverview are present", () =>
            {
                MethodInfo a = typeof(HmiTarget).GetMethod("ImportScreenGlobalElements");
                MethodInfo b = typeof(HmiTarget).GetMethod("ImportScreenOverview");
                return "ImportScreenGlobalElements=" + (a != null) + ", ImportScreenOverview=" + (b != null);
            });

            Say("");
            Say("    summary: screens=" + screenCount + " templates=" + templateCount + " popups=" + popupCount
                + " slideins=" + slideinCount + " tagTables=" + tagTableCount + " tags=" + tagCount
                + " connections=" + connCount + " textLists=" + textListCount + " graphicLists=" + graphicListCount
                + " cycles=" + cycleCount + " vbs=" + scriptCount);
        }

        internal static IEnumerable<Device> AllDevices(Project project)
        {
            foreach (Device device in project.Devices) yield return device;
            foreach (DeviceUserGroup group in project.DeviceGroups) foreach (Device device in DevicesIn(group)) yield return device;
            foreach (Device device in DevicesIn(project.UngroupedDevicesGroup)) yield return device;
        }

        private static IEnumerable<Device> DevicesIn(DeviceUserGroup group)
        {
            foreach (Device device in group.Devices) yield return device;
            foreach (DeviceUserGroup child in group.Groups) foreach (Device device in DevicesIn(child)) yield return device;
        }

        private static IEnumerable<Device> DevicesIn(Siemens.Engineering.HW.DeviceSystemGroup group)
        {
            foreach (Device device in group.Devices) yield return device;
        }
        // ------------------------------------------------------------ helpers

        private static void Try(string label, Func<string> action)
        {
            try
            {
                string result = action();
                Say("    [OK]   " + label + " -> " + result);
            }
            catch (Exception ex)
            {
                Exception e = ex;
                while (e.InnerException != null) e = e.InnerException;
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 300));
            }
        }

        private static string DescribeFile(string file)
        {
            FileInfo info = new FileInfo(file);
            if (!info.Exists) return "no file written";
            string head = File.ReadAllText(file).Substring(0, (int)Math.Min(220, info.Length)).Replace("\r", " ").Replace("\n", " ");
            return info.Length + " B  head: " + head;
        }

        private static string Trim(string s, int max)
        {
            if (s == null) return "";
            s = s.Replace("\r", " ").Replace("\n", " ");
            return s.Length <= max ? s : s.Substring(0, max) + "…";
        }

        internal static List<Screen> AllScreens(HmiTarget hmi)
        {
            List<Screen> all = new List<Screen>();
            WalkScreens(hmi.ScreenFolder, all);
            return all;
        }

        internal static List<ScreenPopup> AllPopups(HmiTarget hmi)
        {
            List<ScreenPopup> all = new List<ScreenPopup>();
            WalkPopups(hmi.ScreenPopupFolder, all);
            return all;
        }

        internal static List<ScreenTemplate> AllTemplates(HmiTarget hmi)
        {
            List<ScreenTemplate> all = new List<ScreenTemplate>();
            WalkTemplates(hmi.ScreenTemplateFolder, all);
            return all;
        }

        internal static List<TagTable> AllTagTables(HmiTarget hmi)
        {
            List<TagTable> all = new List<TagTable>();
            WalkTagTables(hmi.TagFolder, all);
            return all;
        }
        internal static string SafeFileName(string name)
        {
            foreach (char c in Path.GetInvalidFileNameChars()) name = name.Replace(c, '_');
            return name;
        }

        private static void WalkScreens(ScreenFolder folder, List<Screen> into)
        {
            foreach (Screen s in folder.Screens) into.Add(s);
            foreach (ScreenUserFolder f in folder.Folders) WalkScreens(f, into);
        }

        private static void WalkScreens(ScreenUserFolder folder, List<Screen> into)
        {
            foreach (Screen s in folder.Screens) into.Add(s);
            foreach (ScreenUserFolder f in folder.Folders) WalkScreens(f, into);
        }

        private static void WalkTemplates(ScreenTemplateFolder folder, List<ScreenTemplate> into)
        {
            foreach (ScreenTemplate s in folder.ScreenTemplates) into.Add(s);
            foreach (ScreenTemplateUserFolder f in folder.Folders) WalkTemplates(f, into);
        }

        private static void WalkTemplates(ScreenTemplateUserFolder folder, List<ScreenTemplate> into)
        {
            foreach (ScreenTemplate s in folder.ScreenTemplates) into.Add(s);
            foreach (ScreenTemplateUserFolder f in folder.Folders) WalkTemplates(f, into);
        }

        private static void WalkPopups(ScreenPopupFolder folder, List<ScreenPopup> into)
        {
            foreach (ScreenPopup s in folder.ScreenPopups) into.Add(s);
            foreach (ScreenPopupUserFolder f in folder.Folders) WalkPopups(f, into);
        }

        private static void WalkPopups(ScreenPopupUserFolder folder, List<ScreenPopup> into)
        {
            foreach (ScreenPopup s in folder.ScreenPopups) into.Add(s);
            foreach (ScreenPopupUserFolder f in folder.Folders) WalkPopups(f, into);
        }

        private static void WalkTagTables(TagFolder folder, List<TagTable> into)
        {
            foreach (TagTable t in folder.TagTables) into.Add(t);
            foreach (TagUserFolder f in folder.Folders) WalkTagTables(f, into);
        }

        private static void WalkTagTables(TagUserFolder folder, List<TagTable> into)
        {
            foreach (TagTable t in folder.TagTables) into.Add(t);
            foreach (TagUserFolder f in folder.Folders) WalkTagTables(f, into);
        }

        private static void WalkScripts(Siemens.Engineering.Hmi.RuntimeScripting.VBScriptSystemFolder folder, ref int n)
        {
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScript s in folder.VBScripts) n++;
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScriptUserFolder f in folder.Folders) WalkScripts(f, ref n);
        }

        private static void WalkScripts(Siemens.Engineering.Hmi.RuntimeScripting.VBScriptUserFolder folder, ref int n)
        {
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScript s in folder.VBScripts) n++;
            foreach (Siemens.Engineering.Hmi.RuntimeScripting.VBScriptUserFolder f in folder.Folders) WalkScripts(f, ref n);
        }

        private static string RootOf(string opennessDir)
        {
            DirectoryInfo api = new DirectoryInfo(opennessDir);
            if (api.Parent != null && api.Parent.Parent != null) return api.Parent.Parent.FullName;
            return opennessDir;
        }

        private static Assembly Resolve(object sender, ResolveEventArgs args)
        {
            string simple = new AssemblyName(args.Name).Name;
            if (string.IsNullOrEmpty(simple) || simple.EndsWith(".resources", StringComparison.OrdinalIgnoreCase)) return null;
            string[] dirs =
            {
                _opennessDir,
                Path.Combine(RootOf(_opennessDir), @"Bin\PublicAPI\V17"),
                Path.Combine(RootOf(_opennessDir), @"Bin\PublicAPI"),
                Path.Combine(RootOf(_opennessDir), "Bin"),
                AppDomain.CurrentDomain.BaseDirectory
            };
            foreach (string dir in dirs)
            {
                string candidate = Path.Combine(dir, simple + ".dll");
                if (File.Exists(candidate))
                {
                    try { return Assembly.LoadFrom(candidate); }
                    catch (Exception) { }
                }
            }
            return null;
        }
    }
}

























