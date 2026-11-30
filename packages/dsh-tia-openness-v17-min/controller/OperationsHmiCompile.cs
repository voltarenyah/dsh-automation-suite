using System;
using System.Collections.Generic;
using System.IO;
using Siemens.Engineering;
using Siemens.Engineering.Compiler;

namespace TiaOpennessV17Min.Controller
{
    internal sealed partial class OpennessOperations
    {
        /// <summary>
        /// L1 compile (issue #30): <c>ICompilable.Compile()</c> on the HMI target.
        ///
        /// <para>Baseline on the reference project: 30.3 s, 0 errors, 645 warnings. Those 645
        /// warnings are why the message list is ordered problems-first and cut at
        /// <c>max_messages</c> instead of shipped whole.</para>
        /// </summary>
        private JsonObject HmiCompile(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            return HmiNotImplemented(OperationCatalog.HmiCompile, "issue #30");
        }

        /// <summary>
        /// L1 static pre-import validation (issue #30): the five checks that cover the five failure
        /// modes measured on real imports. Pure file reading — no TIA Portal, no project, no
        /// controller session state.
        /// </summary>
        private JsonObject HmiValidate(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            return HmiNotImplemented(OperationCatalog.HmiValidate, "issue #30");
        }

        /// <summary>
        /// L1 variable cross check (issue #31): HMI tag → PLC tag, screen control → HMI tag, and
        /// "PLC tags nothing references", all derived from exported XML so the check also runs on a
        /// committed <c>source/</c> tree in a session without TIA.
        /// </summary>
        private JsonObject HmiCrossCheck(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            return HmiNotImplemented(OperationCatalog.HmiCrossCheck, "issue #31");
        }
    }
}
