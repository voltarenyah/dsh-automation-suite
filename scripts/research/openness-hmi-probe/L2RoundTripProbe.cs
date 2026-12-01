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
    /// L2 precondition §6: the real round trip.
    ///
    /// Export a screen with <c>ExportOptions.None</c>, import that same XML under a NEW name and a
    /// NEW screen number, export it again, and leave both files on disk. The comparison itself is
    /// done afterwards by the shipping comparator (<c>src/hmi/read-back.ts</c> via
    /// <c>share/acceptance/l2-roundtrip.mjs</c>), because "did it round-trip" must be judged by the
    /// code that will judge it in production, not by this probe.
    ///
    /// What this probe adds beyond the research probes:
    ///   * it runs the exact identity changes the L2 importer will apply (name + number);
    ///   * it reports what TIA did to the screen number, which is the one thing nobody has measured;
    ///   * it captures faceplate-instance counts before/after, so "an import silently dropped
    ///     faceplates" cannot go unnoticed.
    ///
    /// Throwaway copy of the project; never saves.
    /// </summary>
    internal static class L2RoundTripProbe
    {
        private static Action<string> _say = delegate { };
        private static Project _project;
        private static string _outDir;

        public static void Run(string projectPath, string outDir, Action<string> say)
        {
            _say = say;
            _outDir = outDir;
            TiaPortal portal = new TiaPortal(TiaPortalMode.WithoutUserInterface);
            try
            {
                _project = portal.Projects.Open(new FileInfo(projectPath));
                Say("l2: opened " + _project.Name);

                // ---- 1. the whole screen family, so the number allocator has real data ------
                // The number is NOT available from the object model (Screen.GetAttribute("Number")
                // throws EngineeringNotSupportedException) and an ExportOptions.None export omits
                // it entirely. Only a WithDefaults export writes <Number>, so that is what the
                // shipping hmi_export does and what this probe must do too.
                List<Screen> screens = new List<Screen>();
                Dictionary<Screen, int?> numbers = new Dictionary<Screen, int?>();
                int? highest = null;
                Try("enumerate the screens family and read their numbers", () =>
                {
                    string probeFile = Path.Combine(_outDir, "l2-number-probe.xml");
                    foreach (Screen screen in AllScreens(Hmi()))
                    {
                        screens.Add(screen);
                        int? number = null;
                        try
                        {
                            if (File.Exists(probeFile)) File.Delete(probeFile);
                            screen.Export(new FileInfo(probeFile), ExportOptions.WithDefaults);
                            string text = File.ReadAllText(probeFile);
                            Match match = Regex.Match(text, "<Number>([0-9]+)</Number>");
                            if (match.Success) number = int.Parse(match.Groups[1].Value);
                        }
                        catch (Exception) { }
                        finally { if (File.Exists(probeFile)) { try { File.Delete(probeFile); } catch (Exception) { } } }
                        numbers[screen] = number;
                        if (number.HasValue && (!highest.HasValue || number.Value > highest.Value)) highest = number.Value;
                    }
                    int numbered = 0;
                    foreach (KeyValuePair<Screen, int?> pair in numbers) if (pair.Value.HasValue) numbered++;
                    return screens.Count + " screen(s), " + numbered + " with a number, highest = "
                        + (highest.HasValue ? highest.Value.ToString() : "(none)");
                });
                if (screens.Count == 0) { Say("l2: no screens"); return; }

                // ---- 2. pick a screen that actually exercises the hard parts ---------------
                // Preference: one with faceplate instances AND a number AND reasonable size.
                Screen chosen = null;
                string template = null;
                int faceplatesBefore = 0;
                foreach (Screen candidate in screens)
                {
                    if (!numbers[candidate].HasValue) continue;
                    string file = Path.Combine(_outDir, "l2-candidate.xml");
                    if (File.Exists(file)) File.Delete(file);
                    candidate.Export(new FileInfo(file), ExportOptions.WithDefaults);
                    string text = File.ReadAllText(file);
                    int count = Regex.Matches(text, "<Hmi\\.Screen\\.FaceplateInstance ").Count;
                    if (count > faceplatesBefore || chosen == null)
                    {
                        chosen = candidate;
                        template = text;
                        faceplatesBefore = count;
                    }
                    if (count >= 5) break;
                }
                if (chosen == null) { Say("l2: no numbered screen to copy"); return; }

                string sourceName = chosen.Name;
                int? sourceNumber = numbers[chosen];
                // The template is the plain `none` export, because that is what hmi_export writes and
                // therefore what an L2 edit hands back. The WithDefaults copy above was only for the
                // number and the faceplate census.
                string source = Path.Combine(_outDir, "l2-before.xml");
                Try("export the chosen screen with 'none' as the import template", () =>
                {
                    if (File.Exists(source)) File.Delete(source);
                    chosen.Export(new FileInfo(source), ExportOptions.None);
                    template = File.ReadAllText(source);
                    return new FileInfo(source).Length + " B";
                });
                Say("l2: template   '" + sourceName + "'  number=" + (sourceNumber.HasValue ? sourceNumber.Value.ToString() : "-")
                    + "  faceplates=" + faceplatesBefore + "  bytes=" + template.Length);

                // ---- 3. apply the two identity changes the importer will apply -------------
                int newNumber = (highest ?? 0) + 1;
                string newName = sourceName + "_L2RT";
                string edited = ReplaceOwnAttribute(template, "Name", sourceName, newName);
                edited = ReplaceOwnAttribute(edited, "Number",
                    sourceNumber.HasValue ? sourceNumber.Value.ToString() : null, newNumber.ToString());
                string generated = Path.Combine(_outDir, "l2-import.xml");
                File.WriteAllText(generated, edited);
                Say("l2: importing  '" + newName + "'  number=" + newNumber);

                // ---- 4. import -------------------------------------------------------------
                bool imported = false;
                Try("import the copy", () =>
                {
                    IList<Screen> created = Hmi().ScreenFolder.Screens.Import(new FileInfo(generated), ImportOptions.None);
                    imported = created.Count > 0;
                    StringBuilder names = new StringBuilder();
                    foreach (Screen screen in created)
                    {
                        if (names.Length > 0) names.Append(", ");
                        names.Append(screen.Name).Append(" (#").Append(ReadNumber(screen).HasValue ? ReadNumber(screen).Value.ToString() : "-").Append(")");
                    }
                    return created.Count + " created: " + names;
                });
                if (!imported) { Say("l2: import failed — the round trip cannot be judged"); return; }

                // ---- 5. did TIA keep the number we wrote? -----------------------------------
                Try("read the number TIA actually stored", () =>
                {
                    Screen created = FindScreen(Hmi(), newName);
                    if (created == null) return "the created screen is not findable by name";
                    int? stored = ReadNumber(created);
                    return "asked " + newNumber + ", stored " + (stored.HasValue ? stored.Value.ToString() : "(none)")
                        + (stored.HasValue && stored.Value == newNumber ? "   <= HONOURED" : "   <= NOT honoured");
                });

                // ---- 6. export it again ----------------------------------------------------
                string after = Path.Combine(_outDir, "l2-after.xml");
                bool reexported = false;
                Try("re-export the imported screen", () =>
                {
                    Screen created = FindScreen(Hmi(), newName);
                    if (created == null) return "not found";
                    if (File.Exists(after)) File.Delete(after);
                    created.Export(new FileInfo(after), ExportOptions.None);
                    reexported = true;
                    return new FileInfo(after).Length + " B";
                });
                if (!reexported) { Say("l2: re-export failed"); return; }

                // ---- 7. cheap structural facts the comparator also checks ------------------
                string round = File.ReadAllText(after);
                int faceplatesAfter = Regex.Matches(round, "<Hmi\\.Screen\\.FaceplateInstance ").Count;
                Say("l2: faceplates  before=" + faceplatesBefore + "  after=" + faceplatesAfter
                    + (faceplatesBefore == faceplatesAfter ? "   <= conserved" : "   <= LOST SOME"));
                Say("l2: bytes       before=" + template.Length + "  after=" + round.Length);
                Say("l2: IDs         before=" + Count(template, " ID=\"") + "  after=" + Count(round, " ID=\""));
                Say("l2: files       " + source);
                Say("l2:             " + after);
                Say("l2: NOTE the comparator (src/hmi/read-back.ts) decides the verdict, not this probe.");

                // ---- 8. clean up the imported screen ---------------------------------------
                Try("delete the imported screen", () =>
                {
                    Screen created = FindScreen(Hmi(), newName);
                    if (created == null) return "not found";
                    created.Delete();
                    return "deleted";
                });
            }
            finally
            {
                try { if (_project != null) _project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("l2: TIA Portal disposed");
            }
        }

        // ------------------------------------------------------------- helpers

        /// <summary>
        /// Rewrites one attribute of the screen's own &lt;AttributeList&gt;, leaving every other
        /// occurrence untouched — the same rule the production importer follows.
        /// </summary>
        private static string ReplaceOwnAttribute(string xml, string attribute, string expected, string value)
        {
            Match root = Regex.Match(xml, @"<Hmi\.Screen\.Screen\s[^>]*>");
            if (!root.Success) return xml;
            // `list` is matched on a substring that starts at root.Index, so every group index
            // inside it is already relative to root.Index — adding root.Index once is enough.
            Match list = Regex.Match(xml.Substring(root.Index), @"<AttributeList>([\s\S]*?)</AttributeList>");
            if (!list.Success) return xml;
            string body = list.Groups[1].Value;
            Match element = Regex.Match(body, "<" + attribute + @">([^<]*)</" + attribute + ">");
            if (!element.Success)
            {
                // A `none` export omits <Number> entirely (it equals nothing but is stored out of
                // band), so a copy has to have it inserted. AttributeList children are in
                // alphabetical order, so insert by name to keep the document shaped like TIA's.
                string tag = "<" + attribute + ">" + value + "</" + attribute + ">";
                int insertAt = -1;
                foreach (Match candidate in Regex.Matches(body, @"<([A-Za-z][A-Za-z0-9]*)>"))
                {
                    if (string.Compare(candidate.Groups[1].Value, attribute, StringComparison.Ordinal) > 0)
                    {
                        insertAt = root.Index + list.Groups[1].Index + candidate.Index;
                        break;
                    }
                }
                if (insertAt < 0)
                {
                    insertAt = root.Index + list.Groups[1].Index + body.Length;
                }
                Say("l2: " + attribute + " absent in the source; inserting " + tag + " at offset " + insertAt);
                return xml.Substring(0, insertAt) + tag + xml.Substring(insertAt);
            }
            string current = element.Groups[1].Value;
            if (expected != null && !string.Equals(current, expected, StringComparison.Ordinal))
                Say("l2: WARNING " + attribute + " was '" + current + "', expected '" + expected + "'");
            int absolute = root.Index + list.Groups[1].Index + element.Groups[1].Index;
            if (!string.Equals(xml.Substring(absolute, current.Length), current, StringComparison.Ordinal))
                Say("l2: WARNING the " + attribute + " offset did not land on '" + current + "'");
            return xml.Substring(0, absolute) + value + xml.Substring(absolute + current.Length);
        }

        /// <summary>
        /// The number TIA stored for a screen. The object model has no readable Number attribute
        /// (it throws EngineeringNotSupportedException), so this exports a throw-away copy with
        /// WithDefaults — the same trick the shipping hmi_export uses.
        /// </summary>
        private static int? ReadNumber(Screen screen)
        {
            string probe = Path.Combine(_outDir, "l2-number-read.xml");
            try
            {
                if (File.Exists(probe)) File.Delete(probe);
                screen.Export(new FileInfo(probe), ExportOptions.WithDefaults);
                Match match = Regex.Match(File.ReadAllText(probe), "<Number>([0-9]+)</Number>");
                return match.Success ? (int?)int.Parse(match.Groups[1].Value) : null;
            }
            catch (Exception) { return null; }
            finally { if (File.Exists(probe)) { try { File.Delete(probe); } catch (Exception) { } } }
        }

        private static List<Screen> AllScreens(HmiTarget hmi)
        {
            List<Screen> all = new List<Screen>();
            foreach (Screen screen in hmi.ScreenFolder.Screens) all.Add(screen);
            Collect(hmi.ScreenFolder.Folders, all);
            return all;
        }

        private static void Collect(ScreenUserFolderComposition folders, List<Screen> all)
        {
            foreach (ScreenUserFolder folder in folders)
            {
                foreach (Screen screen in folder.Screens) all.Add(screen);
                Collect(folder.Folders, all);
            }
        }

        private static Screen FindScreen(HmiTarget hmi, string name)
        {
            foreach (Screen screen in AllScreens(hmi))
            {
                if (string.Equals(screen.Name, name, StringComparison.Ordinal)) return screen;
            }
            return null;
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
                Say("    [FAIL] " + label + " -> " + e.GetType().Name + ": " + Trim(e.Message, 600));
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

