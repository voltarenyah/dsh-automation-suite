using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using Siemens.Engineering;
using Siemens.Engineering.HW;
using Siemens.Engineering.Hmi;

namespace HmiProbe
{
    /// <summary>
    /// Can an HMI device be created from scratch through Openness? Tries the
    /// documented TypeIdentifier form "OrderNumber:&lt;MLFB&gt;//&lt;orientation&gt;"
    /// with a few Comfort/Basic panels, reports which ones the installed catalog
    /// accepts, and — if one is created — checks that its HmiTarget shows up.
    /// Throwaway copy; never saves.
    /// </summary>
    internal static class DeviceProbe
    {
        private static Action<string> _say = delegate { };

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            Project project = null;
            try
            {
                project = portal.Projects.Open(new FileInfo(projectPath));
                Say("device: opened " + project.Name);

                // Common Comfort/Basic panels (MLFB prefixes only; the suffix is
                // irrelevant to the catalog lookup).
                // What does the existing HMI device say about itself?
                Try("attributes of the existing HMI device", () =>
                {
                    foreach (Device device in Program.AllDevices(project))
                    {
                        if (!device.Name.StartsWith("HMI", StringComparison.OrdinalIgnoreCase)
                            && device.Name.IndexOf("HMI", StringComparison.OrdinalIgnoreCase) < 0) continue;
                        StringBuilder sb = new StringBuilder();
                        sb.Append("'" + device.Name + "' typeIdentifier='" + device.TypeIdentifier + "'");
                        foreach (EngineeringAttributeInfo info in device.GetAttributeInfos())
                        {
                            object value = null;
                            try { value = device.GetAttribute(info.Name); } catch (Exception) { }
                            sb.Append(" | ").Append(info.Name).Append("=").Append(value == null ? "-" : value.ToString());
                        }
                        return sb.ToString();
                    }
                    return "no HMI device";
                });

                Try("every attribute of the HMI device and its items", () =>
                {
                    StringBuilder sb = new StringBuilder();
                    foreach (Device device in Program.AllDevices(project))
                    {
                        if (device.Name.IndexOf("HMI", StringComparison.OrdinalIgnoreCase) < 0) continue;
                        sb.Append("DEVICE '").Append(device.Name).Append("'");
                        foreach (EngineeringAttributeInfo info in device.GetAttributeInfos())
                        {
                            object value = null;
                            try { value = device.GetAttribute(info.Name); } catch (Exception) { }
                            if (value is string || value == null || value is bool) sb.Append(" | ").Append(info.Name).Append("=").Append(value ?? "-");
                        }
                        foreach (DeviceItem item in device.DeviceItems)
                        {
                            sb.Append(" || ITEM '").Append(item.Name).Append("'");
                            foreach (EngineeringAttributeInfo info in item.GetAttributeInfos())
                            {
                                object value = null;
                                try { value = item.GetAttribute(info.Name); } catch (Exception) { }
                                if (value is string || value == null) sb.Append(" | ").Append(info.Name).Append("=").Append(value ?? "-");
                            }
                        }
                    }
                    return sb.ToString();
                });
                Try("device-item type identifiers of every device (looking for HMI types)", () =>
                {
                    StringBuilder sb = new StringBuilder();
                    int n = 0;
                    foreach (Device device in Program.AllDevices(project))
                    {
                        foreach (DeviceItem item in device.DeviceItems)
                        {
                            string id;
                            try { id = item.TypeIdentifier; } catch (Exception) { id = null; }
                            if (string.IsNullOrEmpty(id)) continue;
                            if (id.IndexOf("Hmi", StringComparison.OrdinalIgnoreCase) < 0
                                && id.IndexOf("Panel", StringComparison.OrdinalIgnoreCase) < 0
                                && id.IndexOf("KTP", StringComparison.OrdinalIgnoreCase) < 0
                                && id.IndexOf("TP", StringComparison.OrdinalIgnoreCase) < 0) continue;
                            n++;
                            if (n <= 10) sb.Append(" | ").Append(device.Name).Append(':').Append(item.Name).Append("=").Append(id);
                        }
                    }
                    return n + " HMI-ish device item(s)" + sb;
                });
                // The TypeIdentifier form the project itself uses for this panel:
                //   OrderNumber:<unspaced MLFB>/<catalog version>
                string[] candidates =
                {
                    "OrderNumber:6AV2124-0GC01-0AX0/16.0.0.0",   // TP1200 Comfort (as in HMI_1)
                    "OrderNumber:6AV2124-0GC01-0AX0",            // same, no version suffix
                    "OrderNumber:6AV2124-0QC02-0AX1/16.0.0.0",   // TP1500 Comfort
                };

                foreach (string identifier in candidates)
                {
                    string id = identifier;
                    Try("create device '" + id + "'", () =>
                    {
                        Device device = project.Devices.CreateWithItem(id, "ZZ_Probe_Device", "ZZ_Probe_Device");
                        StringBuilder sb = new StringBuilder();
                        sb.Append("created '" + device.Name + "' type=" + device.TypeIdentifier);
                        foreach (DeviceItem item in device.DeviceItems)
                        {
                            Siemens.Engineering.HW.Features.SoftwareContainer container = null;
                            try { container = item.GetService<Siemens.Engineering.HW.Features.SoftwareContainer>(); }
                            catch (Exception) { }
                            sb.Append(" | item '" + item.Name + "' sw=" + (container == null || container.Software == null
                                ? "-" : container.Software.GetType().Name));
                            if (container != null && container.Software is HmiTarget)
                            {
                                HmiTarget hmi = (HmiTarget)container.Software;
                                sb.Append(" screens=" + hmi.ScreenFolder.Screens.Count
                                    + " tagTables=" + hmi.TagFolder.TagTables.Count
                                    + " textLists=" + hmi.TextLists.Count);
                            }
                        }
                        device.Delete();
                        sb.Append(" | deleted");
                        return sb.ToString();
                    });
                }
            }
            finally
            {
                try { if (project != null) project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("device: TIA Portal disposed");
            }
        }

        private static void Try(string label, Func<string> action)
        {
            try { Say("    [OK]   " + label + " -> " + action()); }
            catch (Exception ex)
            {
                Exception e = ex;
                while (e.InnerException != null) e = e.InnerException;
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 260));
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






