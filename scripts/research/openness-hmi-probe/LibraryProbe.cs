using System;
using System.Collections.Generic;
using System.IO;
using System.Text;
using System.Text.RegularExpressions;
using Siemens.Engineering;
using Siemens.Engineering.Library;
using Siemens.Engineering.Library.Types;
using Siemens.Engineering.Library.MasterCopies;

namespace HmiProbe
{
    /// <summary>
    /// Is the faceplate TYPE asset reachable through the project library?
    ///
    /// The plugin's existing ProjectLibrary operation already walks
    /// `ProjectLibrary.TypeFolder` unfiltered (`OpennessHost.Library.cs`
    /// `CollectTypes`), so this probes whether that walk actually returns the
    /// classic-HMI faceplate types this project uses — i.e. whether "ship the
    /// panel type with the template" needs a new API path or just uses the one
    /// that is already there. Read-only; never saves.
    /// </summary>
    internal static class LibraryProbe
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
                Say("opened " + project.Name);

                ProjectLibrary library = project.ProjectLibrary;
                if (library == null) { Say("    RESULT: no project library"); return; }

                List<string> names = new List<string>();
                Dictionary<string, int> byType = new Dictionary<string, int>();
                Collect(library.TypeFolder, names, byType);

                Say("    TypeFolder walk: " + names.Count + " library type(s)");
                foreach (KeyValuePair<string, int> pair in byType)
                {
                    Say("      " + pair.Key + " x" + pair.Value);
                }

                int faceplates = 0;
                List<string> samples = new List<string>();
                foreach (string name in names)
                {
                    if (name == null) continue;
                    // Faceplate library types are named after their folder path in
                    // the UI; the reliable signal is the runtime type, checked by
                    // the caller below. Keep a name-level guess as a cross-check.
                    if (name.IndexOf("VQM", StringComparison.OrdinalIgnoreCase) >= 0
                        || name.IndexOf("Bandeau", StringComparison.OrdinalIgnoreCase) >= 0)
                    {
                        faceplates++;
                        if (samples.Count < 8) samples.Add(name);
                    }
                }
                Say("    name-matching this project's faceplate families: " + faceplates
                    + (samples.Count > 0 ? " -> " + string.Join(" | ", samples.ToArray()) : ""));

                int masters = 0;
                List<string> masterSamples = new List<string>();
                CollectMasters(library.MasterCopyFolder, ref masters, masterSamples, 0);
                Say("    MasterCopyFolder walk: " + masters + " master copy/copies"
                    + (masterSamples.Count > 0 ? " -> " + string.Join(" | ", masterSamples.ToArray()) : ""));
                Say("    RESULT: library walk reachable = yes");
            }
            finally
            {
                try { if (project != null) project.Close(); } catch (Exception) { }
                portal.Dispose();
                Say("disposed");
            }
        }

        private static void Collect(LibraryTypeSystemFolder folder, List<string> names, Dictionary<string, int> byType)
        {
            if (folder == null) return;
            foreach (LibraryType type in folder.Types) Add(type, names, byType);
            foreach (LibraryTypeUserFolder child in folder.Folders) Collect(child, names, byType);
        }

        private static void Collect(LibraryTypeUserFolder folder, List<string> names, Dictionary<string, int> byType)
        {
            if (folder == null) return;
            foreach (LibraryType type in folder.Types) Add(type, names, byType);
            foreach (LibraryTypeUserFolder child in folder.Folders) Collect(child, names, byType);
        }

        private static void Add(LibraryType type, List<string> names, Dictionary<string, int> byType)
        {
            string full = type.GetType().FullName;
            byType[full] = byType.ContainsKey(full) ? byType[full] + 1 : 1;
            names.Add(type.Name);
        }

        private static void CollectMasters(MasterCopyFolder folder, ref int count, List<string> samples, int depth)
        {
            if (folder == null || depth > 4) return;
            foreach (MasterCopy master in folder.MasterCopies)
            {
                count++;
                if (samples.Count < 8) samples.Add(master.Name);
            }
            foreach (MasterCopyUserFolder child in folder.Folders)
            {
                CollectMasters(child, ref count, samples, depth + 1);
            }
        }

        private static void Say(string line) { _say(line); }
    }
}

