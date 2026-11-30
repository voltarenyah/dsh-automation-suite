using System;
using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Xml.Linq;
using Siemens.Engineering;
using Siemens.Engineering.Compiler;
using Siemens.Engineering.Hmi;
using Siemens.Engineering.Hmi.Cycle;
using Siemens.Engineering.Hmi.RuntimeScripting;
using Siemens.Engineering.Hmi.Screen;
using Siemens.Engineering.Hmi.Tag;
using Siemens.Engineering.Hmi.TextGraphicList;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>
    /// Classic HMI operations (decision D44): the shared entry points, parameter parsing, the
    /// screen-family walk and the file helpers every HMI operation needs.
    ///
    /// <para><b>File split.</b> This file holds only what more than one HMI operation uses. The
    /// operations themselves sit in their own partial files so two issues can land in parallel
    /// without editing the same file:</para>
    ///
    ///   * <c>OperationsHmiInventory.cs</c> — <c>HmiInventory</c>, <c>HmiScreenDetail</c> (L0);
    ///   * <c>OperationsHmiExport.cs</c> — <c>HmiExport</c> (L1);
    ///   * <c>OperationsHmiCompile.cs</c> — <c>HmiCompile</c>, <c>HmiValidate</c>, <c>HmiCrossCheck</c> (L1).
    ///
    /// <para><b>Three rules every HMI operation follows</b> (HMI-PLAN §3.4):</para>
    /// <list type="number">
    ///   <item>re-resolve the target with <c>_host.ReparseHmiTarget</c> instead of caching it —
    ///   one failed import poisons the whole handle chain;</item>
    ///   <item>walk the device tree through <c>OpennessHost.Hmi.cs</c> — <c>project.Devices</c>
    ///   alone misses grouped devices;</item>
    ///   <item><c>max_items</c> truncates only: no offset, the same contract as
    ///   <c>list_plc_objects</c>.</item>
    /// </list>
    /// </summary>
    internal sealed partial class OpennessOperations
    {
        // --------------------------------------------------------------- shared constants

        /// <summary>Screen families, in the order they appear in the export tree.</summary>
        private static readonly string[] HmiScreenKindNames = { "screens", "popups", "slideins", "templates" };

        private const string HmiKindScreens = "screens";
        private const string HmiKindPopups = "popups";
        private const string HmiKindSlideins = "slideins";
        private const string HmiKindTemplates = "templates";

        /// <summary>Non-screen families, one folder each in the export tree.</summary>
        private static readonly string[] HmiNonScreenCategoryNames =
            { "tag_tables", "text_lists", "graphic_lists", "cycles", "scripts" };

        /// <summary>Everything <c>hmi_export</c> can write.</summary>
        private static readonly string[] HmiCategoryNames =
            { "screens", "popups", "slideins", "templates", "tag_tables", "text_lists", "graphic_lists", "cycles", "scripts" };

        /// <summary>Export options, spelled exactly like the PLC side.</summary>
        private static readonly string[] HmiExportOptionNames = { "none", "with_defaults", "with_read_only" };

        private const int HmiDefaultMaxItems = 1000;
        private const int HmiDefaultMaxScreens = 20;
        private const int HmiDefaultMaxMessages = 200;

        /// <summary>
        /// Component names of the screen families. Needed because one <c>Screen</c> export has to be
        /// attributed to <c>screens</c> / <c>popups</c> / <c>slideins</c> / <c>templates</c> from the
        /// XML alone (see <see cref="HmiScreenKindOfElement"/>).
        /// </summary>
        private const string HmiScreenRootElement = "Hmi.Screen.Screen";
        private const string HmiTemplateRootElement = "Hmi.Screen.ScreenTemplate";
        private const string HmiPopupRootElement = "Hmi.Screen.ScreenPopup";
        private const string HmiSlideinRootElement = "Hmi.Screen.ScreenSlidein";

        // --------------------------------------------------------------- parameter helpers

        private static ExportOptions ParseHmiExportOptions(string name)
        {
            if (string.Equals(name, "with_defaults", StringComparison.Ordinal)) return ExportOptions.WithDefaults;
            if (string.Equals(name, "with_read_only", StringComparison.Ordinal)) return ExportOptions.WithReadOnly;
            return ExportOptions.None;
        }

        /// <summary>
        /// Makes a caller-supplied directory absolute and creates it. Every HMI operation that
        /// writes files goes through this so a relative path means "relative to the controller",
        /// never to whatever directory the child process happened to inherit.
        /// </summary>
        private static string EnsureOutputDirectory(string value, string parameterName)
        {
            if (string.IsNullOrWhiteSpace(value))
            {
                throw new ControllerException("invalid_params", "'" + parameterName + "' is required.");
            }
            string full = Path.GetFullPath(value.Trim().Trim('"'));
            Directory.CreateDirectory(full);
            return full;
        }

        // --------------------------------------------------------------- screen families

        /// <summary>One screen-family object plus the user-folder path it was found under.</summary>
        private sealed class HmiScreenRef
        {
            /// <summary><c>screens</c> | <c>popups</c> | <c>slideins</c> | <c>templates</c>.</summary>
            public string Kind;

            /// <summary>Object name exactly as TIA reports it.</summary>
            public string Name;

            /// <summary>User-folder path below the family root, with a trailing slash ("A/B/"), or "".</summary>
            public string GroupPath;

            /// <summary>The object itself; every family exposes <c>Export(FileInfo, ExportOptions)</c>.</summary>
            public object Item;

            /// <summary>Screen number when the object is a screen-like object; null otherwise.</summary>
            public int? Number;

            /// <summary>The weak-typed <c>Export</c> call for this family.</summary>
            public Action<FileInfo, ExportOptions> Export;
        }

        private List<HmiScreenRef> CollectHmiScreens(HmiTargetRef target, bool recursive)
        {
            List<HmiScreenRef> found = new List<HmiScreenRef>();
            HmiTarget hmi = target.Target;

            foreach (Screen screen in hmi.ScreenFolder.Screens)
            {
                found.Add(MakeScreenRef(HmiKindScreens, screen, string.Empty));
            }
            if (recursive)
            {
                foreach (ScreenUserFolder folder in hmi.ScreenFolder.Folders)
                {
                    CollectScreenFolder(folder, string.Empty, found);
                }
            }

            foreach (ScreenPopup popup in hmi.ScreenPopupFolder.ScreenPopups)
            {
                found.Add(MakePopupRef(popup, string.Empty));
            }
            if (recursive)
            {
                foreach (ScreenPopupUserFolder folder in hmi.ScreenPopupFolder.Folders)
                {
                    CollectPopupFolder(folder, string.Empty, found);
                }
            }

            foreach (ScreenTemplate template in hmi.ScreenTemplateFolder.ScreenTemplates)
            {
                found.Add(MakeTemplateRef(template, string.Empty));
            }
            if (recursive)
            {
                foreach (ScreenTemplateUserFolder folder in hmi.ScreenTemplateFolder.Folders)
                {
                    CollectTemplateFolder(folder, string.Empty, found);
                }
            }

            foreach (ScreenSlidein slidein in hmi.ScreenSlideinFolder.ScreenSlideins)
            {
                found.Add(MakeSlideinRef(slidein, string.Empty));
            }

            return found;
        }

        private void CollectScreenFolder(ScreenUserFolder folder, string path, List<HmiScreenRef> found)
        {
            string here = path + folder.Name + "/";
            foreach (Screen screen in folder.Screens) found.Add(MakeScreenRef(HmiKindScreens, screen, here));
            foreach (ScreenUserFolder child in folder.Folders) CollectScreenFolder(child, here, found);
        }

        private void CollectPopupFolder(ScreenPopupUserFolder folder, string path, List<HmiScreenRef> found)
        {
            string here = path + folder.Name + "/";
            foreach (ScreenPopup popup in folder.ScreenPopups) found.Add(MakePopupRef(popup, here));
            foreach (ScreenPopupUserFolder child in folder.Folders) CollectPopupFolder(child, here, found);
        }

        private void CollectTemplateFolder(ScreenTemplateUserFolder folder, string path, List<HmiScreenRef> found)
        {
            string here = path + folder.Name + "/";
            foreach (ScreenTemplate template in folder.ScreenTemplates) found.Add(MakeTemplateRef(template, here));
            foreach (ScreenTemplateUserFolder child in folder.Folders) CollectTemplateFolder(child, here, found);
        }

        private static HmiScreenRef MakeScreenRef(string kind, Screen screen, string group)
        {
            HmiScreenRef reference = new HmiScreenRef();
            reference.Kind = kind;
            reference.Name = screen.Name;
            reference.GroupPath = group;
            reference.Item = screen;
            reference.Number = HmiScreenNumber(screen);
            reference.Export = (file, options) => screen.Export(file, options);
            return reference;
        }

        private static HmiScreenRef MakePopupRef(ScreenPopup popup, string group)
        {
            HmiScreenRef reference = new HmiScreenRef();
            reference.Kind = HmiKindPopups;
            reference.Name = popup.Name;
            reference.GroupPath = group;
            reference.Item = popup;
            reference.Number = HmiScreenNumber(popup);
            reference.Export = (file, options) => popup.Export(file, options);
            return reference;
        }

        private static HmiScreenRef MakeTemplateRef(ScreenTemplate template, string group)
        {
            HmiScreenRef reference = new HmiScreenRef();
            reference.Kind = HmiKindTemplates;
            reference.Name = template.Name;
            reference.GroupPath = group;
            reference.Item = template;
            reference.Export = (file, options) => template.Export(file, options);
            return reference;
        }

        private static HmiScreenRef MakeSlideinRef(ScreenSlidein slidein, string group)
        {
            HmiScreenRef reference = new HmiScreenRef();
            reference.Kind = HmiKindSlideins;
            reference.Name = HmiObjectName(slidein);
            reference.GroupPath = group;
            reference.Item = slidein;
            reference.Export = (file, options) => slidein.Export(file, options);
            return reference;
        }

        /// <summary>
        /// The name of an HMI object that publishes no typed <c>Name</c> property.
        ///
        /// <c>ScreenSlidein</c> is the one such family: the documented surface is
        /// <c>Parent</c>, <c>SlideinType</c> and <c>Export</c> only (Siemens.Engineering.xml), so the
        /// name is read as the generic <c>Name</c> attribute and falls back to the slide-in type
        /// rather than inventing an identifier.
        /// </summary>
        private static string HmiObjectName(object item)
        {
            IEngineeringObject engineering = item as IEngineeringObject;
            if (engineering != null)
            {
                try
                {
                    object name = engineering.GetAttribute("Name");
                    if (name != null && !string.IsNullOrEmpty(name.ToString())) return name.ToString();
                }
                catch (Exception)
                {
                    // Fall through to the caller-visible fallback below.
                }
            }
            ScreenSlidein slidein = item as ScreenSlidein;
            if (slidein != null)
            {
                try
                {
                    return Convert.ToString(slidein.SlideinType);
                }
                catch (Exception)
                {
                    return null;
                }
            }
            return null;
        }

        /// <summary>
        /// The screen number of a screen or pop-up, read through the object model.
        ///
        /// The attribute is called <c>Number</c> on screens and pop-ups; a template has no number
        /// at all, which is why the value is nullable rather than defaulted to 0 — "no number" and
        /// "number 0" are different facts, and L2 assigns the next free number from this field.
        /// </summary>
        private static int? HmiScreenNumber(object item)
        {
            IEngineeringObject engineering = item as IEngineeringObject;
            if (engineering == null) return null;
            try
            {
                object value = engineering.GetAttribute("Number");
                if (value == null) return null;
                return Convert.ToInt32(value, System.Globalization.CultureInfo.InvariantCulture);
            }
            catch (Exception)
            {
                // An object without a Number attribute (templates) is not an error.
                return null;
            }
        }

        // --------------------------------------------------------------- non-screen families

        /// <summary>One exportable HMI object of a non-screen family.</summary>
        private sealed class HmiNamedRef
        {
            public string Category;
            public string Name;
            public string GroupPath;
            public Action<FileInfo, ExportOptions> Export;
        }

        private List<HmiNamedRef> CollectHmiNamed(HmiTargetRef target, string category)
        {
            List<HmiNamedRef> found = new List<HmiNamedRef>();
            HmiTarget hmi = target.Target;

            if (string.Equals(category, "tag_tables", StringComparison.Ordinal))
            {
                foreach (TagTable table in hmi.TagFolder.TagTables) found.Add(MakeTagTableRef(table, string.Empty));
                foreach (TagUserFolder folder in hmi.TagFolder.Folders) CollectTagTables(folder, string.Empty, found);
                return found;
            }
            if (string.Equals(category, "text_lists", StringComparison.Ordinal))
            {
                foreach (TextList list in hmi.TextLists)
                {
                    TextList captured = list;
                    found.Add(MakeNamedRef("text_lists", list.Name, string.Empty, (file, options) => captured.Export(file, options)));
                }
                return found;
            }
            if (string.Equals(category, "graphic_lists", StringComparison.Ordinal))
            {
                foreach (GraphicList list in hmi.GraphicLists)
                {
                    GraphicList captured = list;
                    found.Add(MakeNamedRef("graphic_lists", list.Name, string.Empty, (file, options) => captured.Export(file, options)));
                }
                return found;
            }
            if (string.Equals(category, "cycles", StringComparison.Ordinal))
            {
                foreach (Cycle cycle in hmi.Cycles)
                {
                    Cycle captured = cycle;
                    found.Add(MakeNamedRef("cycles", cycle.Name, string.Empty, (file, options) => captured.Export(file, options)));
                }
                return found;
            }
            if (string.Equals(category, "scripts", StringComparison.Ordinal))
            {
                foreach (VBScript script in hmi.VBScriptFolder.VBScripts)
                {
                    VBScript captured = script;
                    found.Add(MakeNamedRef("scripts", script.Name, string.Empty, (file, options) => captured.Export(file, options)));
                }
                foreach (VBScriptUserFolder folder in hmi.VBScriptFolder.Folders) CollectScripts(folder, string.Empty, found);
                return found;
            }

            throw new ControllerException("invalid_params", "Unknown HMI export category " + Text.Quote(category) + ".");
        }

        private void CollectTagTables(TagUserFolder folder, string path, List<HmiNamedRef> found)
        {
            string here = path + folder.Name + "/";
            foreach (TagTable table in folder.TagTables) found.Add(MakeTagTableRef(table, here));
            foreach (TagUserFolder child in folder.Folders) CollectTagTables(child, here, found);
        }

        private static HmiNamedRef MakeTagTableRef(TagTable table, string group)
        {
            TagTable captured = table;
            return MakeNamedRef("tag_tables", table.Name, group, (file, options) => captured.Export(file, options));
        }

        private void CollectScripts(VBScriptUserFolder folder, string path, List<HmiNamedRef> found)
        {
            string here = path + folder.Name + "/";
            foreach (VBScript script in folder.VBScripts)
            {
                VBScript captured = script;
                found.Add(MakeNamedRef("scripts", script.Name, here, (file, options) => captured.Export(file, options)));
            }
            foreach (VBScriptUserFolder child in folder.Folders) CollectScripts(child, here, found);
        }

        private static HmiNamedRef MakeNamedRef(string category, string name, string group, Action<FileInfo, ExportOptions> export)
        {
            HmiNamedRef reference = new HmiNamedRef();
            reference.Category = category;
            reference.Name = name;
            reference.GroupPath = group;
            reference.Export = export;
            return reference;
        }

        // --------------------------------------------------------------- file helpers

        /// <summary>
        /// Deletes an existing export target. Openness <c>Export</c> refuses to overwrite: calling it
        /// on an existing file fails with "the file ... already exists" (research report §9), so
        /// every HMI export goes delete-then-export.
        /// </summary>
        private static void RemoveExistingFile(string path)
        {
            try
            {
                if (File.Exists(path)) File.Delete(path);
            }
            catch (Exception ex)
            {
                throw new ControllerException("export_target_locked",
                    "The export target " + Text.Quote(path) + " exists and cannot be replaced: " + ex.Message, null, null);
            }
        }

        /// <summary>
        /// Writes one HMI export and reads it back: non-empty, parses as XML, and reports the root
        /// object element. Nothing is reported as exported on the strength of "Openness did not
        /// throw" — the read-back is what makes the manifest's <c>verified</c> flag mean something.
        /// </summary>
        private static JsonObject ExportAndVerify(Action<FileInfo, ExportOptions> export, string file, ExportOptions options,
            bool skipped = false)
        {
            if (!skipped)
            {
                RemoveExistingFile(file);
                string directory = Path.GetDirectoryName(file);
                if (!string.IsNullOrEmpty(directory)) Directory.CreateDirectory(directory);
                export(new FileInfo(file), options);
            }

            return VerifyWrittenXml(file, skipped);
        }

        /// <summary>
        /// Read-back of one written XML file: existence, size, syntactic validity and root element.
        /// </summary>
        private static JsonObject VerifyWrittenXml(string file, bool skipped)
        {
            JsonObject result = new JsonObject();
            result.Add("file", file);
            FileInfo info = new FileInfo(file);
            if (!info.Exists)
            {
                result.Add("verified", false);
                result.Add("problem", "the file was not written");
                return result;
            }
            result.Add("bytes", info.Length);
            if (info.Length == 0)
            {
                result.Add("verified", false);
                result.Add("problem", "the file is empty");
                return result;
            }
            try
            {
                result.Add("sha256", Hashing.Sha256OfFile(file));
            }
            catch (Exception ex)
            {
                result.Add("verified", false);
                result.Add("problem", "the file could not be hashed: " + ex.Message);
                return result;
            }
            try
            {
                XDocument document = XDocument.Load(file, LoadOptions.None);
                XElement root = document.Root;
                if (root == null)
                {
                    result.Add("verified", false);
                    result.Add("problem", "the file has no XML root element");
                    return result;
                }
                result.Add("documentRoot", root.Name.LocalName);
                // A TIA XML export is <Document><Engineering/><DocumentInfo/><the object/>: the
                // first child is the version marker, not the exported object. Measured on a real
                // export 2026-11-30 — taking the first child recorded "Engineering" as the root
                // object of all 406 files, which is exactly the false "verified" a read-back must
                // not produce.
                string objectName = HmiRootObjectOf(document);
                result.AddIfPresent("rootObject", objectName);
                result.Add("verified", true);
                if (skipped) result.Add("skipped", true);
                return result;
            }
            catch (Exception ex)
            {
                result.Add("verified", false);
                result.Add("problem", "the file is not valid XML: " + ex.Message);
                return result;
            }
        }

        /// <summary>
        /// Reads the first child element of the XML document root — the element that carries the
        /// exported object (<c>Hmi.Screen.Screen</c>, <c>Hmi.Tag.TagTable</c>, ...).
        /// </summary>
        private static string HmiRootObjectOf(XDocument document)
        {
            XElement root = document.Root;
            if (root == null) return null;
            // A TIA XML export is <Document><Engineering/><DocumentInfo/><the object/>. The object is
            // therefore the first child that is neither of the two document-level elements.
            // Measured on a real export 2026-11-30: root children were
            // Engineering | DocumentInfo | Hmi.Screen.Screen.
            foreach (XElement child in root.Elements())
            {
                string name = child.Name.LocalName;
                if (string.Equals(name, "Engineering", StringComparison.Ordinal)) continue;
                if (string.Equals(name, "DocumentInfo", StringComparison.Ordinal)) continue;
                return name;
            }
            return root.Name.LocalName;
        }

        /// <summary>
        /// Counts <c>Hmi.Screen.FaceplateInstance</c> elements in a screen document.
        ///
        /// The count is the one fact that proves an export did not silently drop faceplates: the
        /// reference project has 336 instances over 142 screens, and faceplates exist only inside
        /// the screen XML (the object model has no faceplate instance type at all).
        /// </summary>
        private static int HmiCountFaceplateInstances(XDocument document)
        {
            int count = 0;
            foreach (XElement element in document.Descendants())
            {
                if (element.Name.LocalName == "Hmi.Screen.FaceplateInstance") count++;
            }
            return count;
        }

        /// <summary>Counts the faceplate instance in one already-written file, or 0 when unreadable.</summary>
        private static int HmiCountFaceplateInstances(string file)
        {
            try
            {
                return HmiCountFaceplateInstances(XDocument.Load(file, LoadOptions.None));
            }
            catch (Exception)
            {
                return 0;
            }
        }

        /// <summary>
        /// The component name an exported screen-family document declares, so a file can be
        /// attributed to its family even when the caller only named it (no composition handy).
        /// </summary>
        private static string HmiScreenKindOfElement(string rootObject)
        {
            if (string.Equals(rootObject, HmiPopupRootElement, StringComparison.Ordinal)) return HmiKindPopups;
            if (string.Equals(rootObject, HmiSlideinRootElement, StringComparison.Ordinal)) return HmiKindSlideins;
            if (string.Equals(rootObject, HmiTemplateRootElement, StringComparison.Ordinal)) return HmiKindTemplates;
            return HmiKindScreens;
        }

        private static string HmiCategoryFolder(string kind)
        {
            return kind;
        }

        /// <summary>A user-folder path made safe for use as a directory tree.</summary>
        private static string HmiSafeGroupPath(string groupPath)
        {
            if (string.IsNullOrEmpty(groupPath)) return string.Empty;
            string[] segments = groupPath.Split(new[] { '/' }, StringSplitOptions.RemoveEmptyEntries);
            StringBuilder builder = new StringBuilder();
            foreach (string segment in segments) builder.Append(SanitizeFileName(segment)).Append(Path.DirectorySeparatorChar);
            return builder.ToString();
        }

        // --------------------------------------------------------------- not-yet-implemented guard

        /// <summary>
        /// The one place an operation family that is not implemented yet reports itself.
        ///
        /// The point is the *code*: a name in the whitelist answering <c>not_implemented</c> proves the
        /// catalog, the dispatcher and the wire all reached it, which is exactly what the skeleton
        /// issue asks for. Leaving it to fall through to <c>unsupported_operation</c> would prove the
        /// opposite.
        /// </summary>
        private static JsonObject HmiNotImplemented(string operation, string issue)
        {
            throw new ControllerException(
                "not_implemented",
                operation + " is whitelisted but not implemented yet (" + issue + ").",
                JsonObject.Of("operation", operation, "issue", issue));
        }
    }
}
