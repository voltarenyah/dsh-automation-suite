using System;
using System.Collections.Generic;
using System.IO;
using Siemens.Engineering;

namespace TiaOpennessV17Min.Controller
{
    internal sealed partial class OpennessOperations
    {
        /// <summary>
        /// L0 read-only inventory (issue #28): the metadata of every HMI device without writing a
        /// single export file.
        ///
        /// <para>This operation exists because "how big is this HMI" must never cost a 59 MB export:
        /// a full export of the reference project takes 52 s and writes 385 files, while the counts
        /// come from the object model in seconds.</para>
        /// </summary>
        private JsonObject HmiInventory(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            return HmiNotImplemented(OperationCatalog.HmiInventory, "issue #28");
        }

        /// <summary>
        /// L0 one-screen view (issue #28): exports the named screens into the caller's directory and
        /// reports control counts, faceplate instances with their bindings, and referenced HMI tags.
        /// The XML stays on disk; a 1.17 MB document must never be returned inline.
        /// </summary>
        private JsonObject HmiScreenDetail(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            return HmiNotImplemented(OperationCatalog.HmiScreenDetail, "issue #28");
        }
    }
}
