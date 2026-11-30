using System;
using System.Collections.Generic;
using System.IO;
using Siemens.Engineering;

namespace TiaOpennessV17Min.Controller
{
    internal sealed partial class OpennessOperations
    {
        /// <summary>
        /// L1 batch export (issue #29): screens of all four families, tag tables, text lists,
        /// graphic lists, cycles and VB scripts into one tree, plus <c>_manifest.json</c> and
        /// <c>faceplate_types.json</c>.
        ///
        /// <para>The manifest is the contract the rest of L1 reads: <c>screenNumber</c> is the only
        /// source of "which numbers are taken", and the sum of <c>faceplateInstanceCount</c> is the
        /// only assertable proof that no faceplate was dropped by an export.</para>
        /// </summary>
        private JsonObject HmiExport(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            return HmiNotImplemented(OperationCatalog.HmiExport, "issue #29");
        }
    }
}
