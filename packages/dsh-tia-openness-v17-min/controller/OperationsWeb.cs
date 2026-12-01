using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using Siemens.Engineering;
using Siemens.Engineering.HW;
using Siemens.Engineering.HW.Features;
using Siemens.Engineering.SW;
using Siemens.Engineering.SW.Blocks;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>
    /// The AWP half of the web-server surface: turning an HTML directory into the Web DB and
    /// fragment DBs a CPU serves user pages from.
    ///
    /// <para><b>Why the four-argument overload.</b> The manual offers
    /// <c>GenerateBlocks(WebDBGenerateOptions)</c> and
    /// <c>GenerateBlocks(DirectoryInfo, FileInfo, string, WebDBGenerateOptions)</c>. The
    /// one-argument form reads the CPU's dynamic attributes — and on the reference project
    /// <c>WebserverHTMLDirectory</c> is <b>null</b> and <c>WebserverDefaultHTMLPage</c> points at
    /// a file that does not exist, so it would throw "HTML directory has invalid path" before
    /// doing anything. The four-argument form takes the values from the caller and, per the same
    /// manual page, does <b>not</b> write them back into the project ("The parameter values for
    /// HTML directory, HTML page and application name are not stored in the project data. So the
    /// values of the corresponding dynamic attributes are not changed."). That is what keeps
    /// this operation from silently reconfiguring the machine.</para>
    ///
    /// <para><b>What it does write.</b> The generated blocks, into the project. Per the manual
    /// those are "system generated data blocks of the PLC", they land under
    /// <c>Program blocks &gt; System blocks &gt; Web server</c>, and editing them by hand breaks
    /// the web server. <c>Override</c> deletes the previous generation first, which is what makes
    /// re-running idempotent; <c>None</c> throws instead of replacing.</para>
    ///
    /// <para><b>There is no delete-all API</b> — the manual says so explicitly, and the only
    /// handle on the blocks is the list this call returns. So the listing below is the caller's
    /// record of what exists, and it is why the result carries names, numbers and sizes rather
    /// than opaque objects.</para>
    /// </summary>
    internal sealed partial class OpennessOperations
    {
        /// <summary>
        /// Generates the Web DB and fragment DBs from an HTML directory.
        ///
        /// Read-only with <c>dry_run</c>: it resolves the CPU, checks the arguments against the
        /// filesystem, and reports what would be generated — the three failures the manual names
        /// (missing directory, missing default page, web server off) are all decidable without
        /// touching the project, so a dry run is a real preview and not a lie.
        /// </summary>
        private JsonObject GenerateUserDefinedPages(
            JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            string deviceName = p.String("device_name", null);
            string htmlDirectory = p.String("html_directory", null);
            string defaultPage = p.String("default_html_page", null);
            string applicationName = p.String("application_name", null);
            string options = p.String("generate_options", "Override");
            bool dryRun = p.Bool("dry_run", true);

            if (string.IsNullOrWhiteSpace(htmlDirectory))
            {
                throw new ControllerException("invalid_params",
                    "'html_directory' is required: the directory that holds the HTML pages to compile into the CPU.");
            }
            if (string.IsNullOrWhiteSpace(defaultPage))
            {
                throw new ControllerException("invalid_params",
                    "'default_html_page' is required: the file name inside html_directory that the application opens first.");
            }

            // The web server must already be on. Checking it here turns the manual's
            // "Webserver has to be enabled" exception into a message that says which attribute
            // is false, before anything is written.
            PlcSoftwareRef software = _host.FindPlcSoftware(deviceName, null);
            Device device = FindDeviceOf(software);
            DeviceItem plcItem = FindPlcDeviceItem(device);
            if (plcItem == null)
            {
                throw new ControllerException("device_item_not_found",
                    "Could not find the device item that carries the PLC software on device "
                        + Text.Quote(device.Name) + "; WebserverUserDefinedPages is a service of that item.");
            }

            JsonObject webState = OpennessHost.ReadAttributes(plcItem, new[]
            {
                "WebserverActivate", "WebserverDBNumber", "WebserverFragmentDBStartNumber",
                "WebserverApplicationName", "WebserverHTMLDirectory", "WebserverDefaultHTMLPage",
                "WebserverFilesWithDynamicContent", "WebserverHttpsOnly",
            });

            bool activated = JsonObject.ReadBool(webState, "WebserverActivate", false);
            JsonObject arguments = new JsonObject();
            arguments.Add("device", device.Name);
            arguments.Add("deviceItem", plcItem.Name);
            arguments.Add("htmlDirectory", htmlDirectory);
            arguments.Add("defaultHtmlPage", defaultPage);
            arguments.Add("applicationName", applicationName ?? string.Empty);
            arguments.Add("generateOptions", NormalizeGenerateOptions(options));
            arguments.Add("dryRun", dryRun);
            arguments.Add("webServer", webState);

            if (!activated && !dryRun)
            {
                throw new ControllerException("webserver_disabled",
                    "The web server of " + Text.Quote(device.Name) + " is switched off (WebserverActivate = false), so "
                        + "no user-page blocks can be generated. Enable it in the CPU properties, download the hardware "
                        + "configuration, then call this again.",
                    JsonObject.Of("webServer", webState));
            }

            // Argument checks the manual names, all decidable without the project.
            DirectoryInfo directory = null;
            try
            {
                directory = new DirectoryInfo(htmlDirectory);
            }
            catch (Exception ex)
            {
                throw new ControllerException("invalid_params",
                    "html_directory " + Text.Quote(htmlDirectory) + " is not a usable path: " + ex.Message);
            }
            List<string> problems = new List<string>();
            if (!directory.Exists) problems.Add("HTML directory does not exist: " + directory.FullName);

            FileInfo page = null;
            if (directory.Exists)
            {
                string candidate = Path.Combine(directory.FullName, defaultPage);
                page = new FileInfo(candidate);
                if (!page.Exists)
                {
                    // The attribute can also hold an absolute path, so accept that form too.
                    FileInfo absolute = null;
                    try { absolute = new FileInfo(defaultPage); }
                    catch (Exception) { absolute = null; }
                    if (absolute != null && absolute.Exists) page = absolute;
                    else problems.Add("Default HTML page does not exist: " + candidate);
                }
            }

            List<JsonObject> pages = new List<JsonObject>();
            if (directory.Exists)
            {
                string dynamicExtensions = JsonObject.ReadString(webState, "WebserverFilesWithDynamicContent", ".htm;.html");
                int count = 0;
                long totalBytes = 0;
                foreach (FileInfo file in directory.GetFiles("*", SearchOption.AllDirectories))
                {
                    count++;
                    totalBytes += file.Length;
                    if (pages.Count < GenerateMaxPagesListed)
                    {
                        pages.Add(JsonObject.Of(
                            "name", file.Name,
                            "bytes", file.Length,
                            "hasAwpCommands", ContainsAwpCommand(file)));
                    }
                }
                arguments.Add("fileCount", count);
                arguments.Add("totalBytes", totalBytes);
                arguments.Add("dynamicContentExtensions", dynamicExtensions);
            }
            if (problems.Count > 0) arguments.Add("problems", problems);

            if (dryRun)
            {
                arguments.Add("wouldGenerate", problems.Count == 0);
                return arguments;
            }
            if (problems.Count > 0)
            {
                throw new ControllerException("invalid_params",
                    "The page source cannot be compiled: " + string.Join(" ", problems.ToArray()),
                    JsonObject.Of("problems", problems));
            }

            WebserverUserDefinedPages service = null;
            try
            {
                service = plcItem.GetService<WebserverUserDefinedPages>();
            }
            catch (Exception ex)
            {
                service = null;
                log.Info("The device item exposes no WebserverUserDefinedPages service: " + ex.Message);
            }
            if (service == null)
            {
                throw new ControllerException("service_unavailable",
                    "The PLC device item " + Text.Quote(plcItem.Name) + " exposes no WebserverUserDefinedPages service. "
                        + "This CPU or project version does not support generating user-page blocks through Openness.",
                    JsonObject.Of("deviceItem", plcItem.Name));
            }

            string normalized = NormalizeGenerateOptions(options);
            WebDBGenerateOptions generateOptions = string.Equals(normalized, "None", StringComparison.Ordinal)
                ? WebDBGenerateOptions.None
                : WebDBGenerateOptions.Override;

            progress.Report("generate",
                "Generating the Web DB and fragment DBs from " + directory.FullName + " (" + normalized + "; "
                    + "the manual warns this replaces a previous generation).");

            IList<PlcBlock> produced;
            DateTime started = DateTime.UtcNow;
            try
            {
                produced = service.GenerateBlocks(directory, page, applicationName ?? string.Empty, generateOptions);
            }
            catch (Exception ex)
            {
                // Every failure the manual names arrives as a plain Exception with a sentence,
                // so the message is carried through verbatim instead of being re-worded.
                throw OpennessHost.OpennessFailure("web_generate_failed",
                    "Generating the user-page blocks failed: " + ex.Message, ex);
            }
            long durationMs = (long)(DateTime.UtcNow - started).TotalMilliseconds;

            List<JsonObject> blocks = new List<JsonObject>();
            foreach (PlcBlock block in produced)
            {
                JsonObject entry = new JsonObject();
                entry.Add("name", block.Name);
                try { entry.Add("number", block.Number); } catch (Exception) { }
                try { entry.Add("programmingLanguage", block.ProgrammingLanguage.ToString()); } catch (Exception) { }
                try { entry.Add("isConsistent", block.IsConsistent); } catch (Exception) { }
                try { entry.Add("modifiedDate", block.ModifiedDate.ToUniversalTime().ToString("o")); } catch (Exception) { }
                // PlcBlock publishes no path of its own (unlike DeviceItem.GetPath), so the
                // group is reported by whoever enumerated it — here, the system group the manual
                // says the blocks land in. Names and numbers are the reliable identity.
                blocks.Add(entry);
                changes.Add("block", block.Name, "generated", "Web DB / fragment DB for user-defined pages");
            }

            arguments.Add("durationMs", durationMs);
            arguments.Add("blocks", blocks);
            arguments.Add("blockCount", blocks.Count);
            arguments.Add("note",
                "The blocks were generated in the project only. They become effective on the CPU after a download, and "
                    + "Openness cannot download an F-enabled PLC: that step stays in the TIA Portal UI. There is no API to "
                    + "delete all user-page blocks at once; keep this list as the record of what exists.");
            return arguments;
        }

        /// <summary>Pages listed in a dry run; the totals stay real.</summary>
        public const int GenerateMaxPagesListed = 50;

        /// <summary>
        /// Finds the <see cref="Device"/> that owns one PLC software.
        ///
        /// Matched by name, not by object identity: Openness hands out a fresh wrapper per
        /// enumeration, so <c>ReferenceEquals</c> on the software never holds. Measured the hard
        /// way — the first version compared references and failed with `device_not_found` on a
        /// project whose only PLC is called exactly the name that had just been resolved.
        /// </summary>
        private Device FindDeviceOf(PlcSoftwareRef software)
        {
            List<Device> devices = _host.CollectDevices().ToList();
            foreach (Device device in devices)
            {
                if (string.Equals(device.Name, software.DeviceName, StringComparison.OrdinalIgnoreCase)) return device;
            }
            throw new ControllerException("device_not_found",
                "The device " + Text.Quote(software.DeviceName) + " that owns PLC software "
                    + Text.Quote(software.SoftwareName) + " could not be resolved. Devices in the project: "
                    + string.Join(", ", devices.Select(d => d.Name)),
                JsonObject.Of("available", devices.Select(d => d.Name).ToList()));
        }

        /// <summary>
        /// Finds the device item the <c>WebserverUserDefinedPages</c> service hangs on.
        ///
        /// The manual says "the new service WebserverUserDefinedPages is added at the DeviceItem
        /// PLC", and the reference-project probe confirmed the shape: the 78 CPU settings —
        /// including all 12 <c>Webserver*</c> attributes — live on the item named after the CPU,
        /// not on the device root. Resolution therefore asks the service itself rather than
        /// guessing a name.
        /// </summary>
        private static DeviceItem FindPlcDeviceItem(Device device)
        {
            DeviceItem found = FindPlcDeviceItem(device.DeviceItems);
            if (found != null) return found;
            return null;
        }

        private static DeviceItem FindPlcDeviceItem(IEnumerable<DeviceItem> items)
        {
            foreach (DeviceItem item in items)
            {
                try
                {
                    if (item.GetService<WebserverUserDefinedPages>() != null) return item;
                }
                catch (Exception)
                {
                    // Not every item can answer this; the CPU one will.
                }
                DeviceItem nested = FindPlcDeviceItem(item.DeviceItems);
                if (nested != null) return nested;
            }
            return null;
        }

        /// <summary>Maps a caller string onto the two documented enumeration values.</summary>
        private static string NormalizeGenerateOptions(string value)
        {
            if (string.IsNullOrWhiteSpace(value)) return "Override";
            if (string.Equals(value, "None", StringComparison.OrdinalIgnoreCase)) return "None";
            if (string.Equals(value, "Override", StringComparison.OrdinalIgnoreCase)) return "Override";
            throw new ControllerException("invalid_params",
                "'generate_options' must be None or Override, but received " + Text.Quote(value) + ". None refuses to "
                    + "replace an existing generation; Override deletes it first.");
        }

        /// <summary>
        /// True when the file carries an AWP command.
        ///
        /// Only used to report what the page set contains; the compile itself is TIA's job, and
        /// the page-side rules live in the plugin's `web_page_check`, which knows far more than
        /// a substring can.
        /// </summary>
        private static bool ContainsAwpCommand(FileInfo file)
        {
            try
            {
                string text = File.ReadAllText(file.FullName);
                if (text.IndexOf(":=", StringComparison.Ordinal) >= 0) return true;
                return text.IndexOf("AWP_", StringComparison.Ordinal) >= 0;
            }
            catch (Exception)
            {
                return false;
            }
        }
    }
}
