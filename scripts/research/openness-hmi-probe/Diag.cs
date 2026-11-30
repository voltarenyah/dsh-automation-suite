using System;
using System.Collections.Generic;
using System.IO;
using System.Text;

namespace HmiProbe
{
    /// <summary>Diagnoses why the headless connection fails: lists processes and tries Attach().</summary>
    internal static class Diag
    {
        public static void Run(string projectPath)
        {
            Console.WriteLine("probe processes:");
            foreach (Siemens.Engineering.TiaPortalProcess p in Siemens.Engineering.TiaPortal.GetProcesses())
            {
                Console.WriteLine("  id=" + p.Id + " mode=" + p.Mode + " file=" + (p.ProjectPath == null ? "-" : p.ProjectPath.FullName));
            }
            List<Siemens.Engineering.TiaPortalProcess> all = new List<Siemens.Engineering.TiaPortalProcess>(Siemens.Engineering.TiaPortal.GetProcesses());
            if (all.Count == 0) { Console.WriteLine("  (none)"); return; }
            try
            {
                Siemens.Engineering.TiaPortal portal = all[0].Attach();
                Console.WriteLine("attached to " + all[0].Id);
                Console.WriteLine("projects open: " + portal.Projects.Count);
                foreach (Siemens.Engineering.Project p in portal.Projects) Console.WriteLine("  project: " + p.Name + " " + p.Path);
                portal.Dispose();
            }
            catch (Exception ex)
            {
                Console.WriteLine("attach failed: " + ex.GetType().Name + ": " + ex.Message);
            }
        }
    }
}

