using System;
using System.Collections.Generic;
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
        ///
        /// <para><b>Why it is not a <c>dry_run</c> operation.</b> <c>dry_run</c> is accepted for
        /// symmetry with <c>compile_plc</c>, but a compile is never a no-op: it writes TIA's
        /// compile state. The flag is therefore echoed back as <c>dryRun: false</c> rather than
        /// pretending a preview ran — the same contract <see cref="CompilePlc"/> uses.</para>
        /// </summary>
        private JsonObject HmiCompile(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            string deviceName = p.String("device_name", null);
            string softwareName = p.String("software_name", null);
            int maxMessages = p.Int("max_messages", HmiDefaultMaxMessages);
            if (maxMessages <= 0) maxMessages = HmiDefaultMaxMessages;

            // Re-resolve before touching anything: a previous failed import poisons the handle
            // chain, so a cached target would keep failing long after the caller moved on.
            HmiTargetRef target = _host.ReparseHmiTarget(deviceName, softwareName);

            JsonObject data = new JsonObject();
            data.Add("device", target.DeviceName);
            data.Add("software", target.SoftwareName);
            data.Add("dryRun", false);

            ICompilable compilable = HmiCompilableFor(target);
            progress.Report("compile", "Compiling " + target.DisplayName + " (an HMI compile takes about 30 s on the reference project).");

            CompilerResult result;
            DateTime started = DateTime.UtcNow;
            try
            {
                result = compilable.Compile();
            }
            catch (ControllerException)
            {
                throw;
            }
            catch (Exception ex)
            {
                throw OpennessHost.OpennessFailure("hmi_compile_failed",
                    "Compiling the HMI software " + target.DisplayName + " failed: " + ex.Message, ex);
            }
            long durationMs = (long)(DateTime.UtcNow - started).TotalMilliseconds;

            List<JsonObject> messages = new List<JsonObject>();
            int nodes = 0;
            foreach (CompilerResultMessage message in result.Messages)
            {
                Flatten(message, 0, messages, ref nodes);
            }

            // Same ordering rule as the PLC compile: the diagnostics a reader must act on lead,
            // and the successes only fill what is left of max_messages. Without this the 645
            // warnings of the reference project sit behind hundreds of Success entries.
            List<JsonObject> problems = new List<JsonObject>();
            List<JsonObject> others = new List<JsonObject>();
            int collected = 0;
            foreach (JsonObject item in messages)
            {
                if (IsProblemLevel(item))
                {
                    problems.Add(item);
                    continue;
                }
                // Bound the harmless side: a huge project must not turn into a huge frame.
                if (collected >= MaxCollectedInformational) continue;
                collected++;
                others.Add(item);
            }

            List<JsonObject> listed = new List<JsonObject>();
            foreach (JsonObject item in problems)
            {
                if (listed.Count >= maxMessages) break;
                listed.Add(item);
            }
            foreach (JsonObject item in others)
            {
                if (listed.Count >= maxMessages) break;
                listed.Add(item);
            }

            Dictionary<string, int> levelCounts = new Dictionary<string, int>(StringComparer.OrdinalIgnoreCase);
            foreach (JsonObject item in messages)
            {
                string level = JsonObject.ReadString(item, "level", "Unknown");
                int seen;
                levelCounts.TryGetValue(level, out seen);
                levelCounts[level] = seen + 1;
            }
            JsonObject counts = new JsonObject();
            foreach (KeyValuePair<string, int> pair in levelCounts) counts.Add(pair.Key, pair.Value);

            string state = Convert.ToString(result.State);
            data.Add("state", state);
            data.Add("errorCount", result.ErrorCount);
            data.Add("warningCount", result.WarningCount);
            // Two different facts, both needed: `messageCount` is how many messages a reader can
            // act on (the leaves), `messageNodes` is every node of TIA's tree including parents.
            data.Add("messageCount", messages.Count);
            data.Add("total", messages.Count);
            data.Add("messageNodes", nodes);
            data.Add("messagesByLevel", counts);
            data.Add("messages", listed);
            data.Add("truncated", messages.Count > listed.Count);
            data.Add("messagesTruncated", messages.Count > listed.Count);
            data.Add("returned", listed.Count);
            data.Add("maxMessages", maxMessages);
            data.Add("durationMs", durationMs);
            data.AddIfPresent("baseline", "30.3 s / 0 errors / 645 warnings on SWT2_PEI_1026_Night (research report 3.4)");

            changes.Add("compile", target.DisplayName,
                string.Equals(state, "Success", StringComparison.Ordinal) ? "succeeded" : "reported_problems",
                result.ErrorCount + " error(s), " + result.WarningCount + " warning(s)");

            if (result.ErrorCount > 0)
            {
                log.Error("The HMI compiler reported " + result.ErrorCount + " error(s) in " + target.DisplayName + ".");
            }
            else
            {
                log.Info("HMI compile finished in " + Text.Elapsed(durationMs) + " with "
                    + result.WarningCount + " warning(s).");
            }
            return data;
        }

        /// <summary>
        /// The <see cref="ICompilable"/> service of one HMI target.
        ///
        /// <para>The report measured it as available on V17
        /// (<c>hmi.GetService&lt;ICompilable&gt;()</c> returns a <c>CompileProvider</c>), so a
        /// missing service is a structured <c>hmi_compile_unavailable</c> failure and never a raw
        /// exception: the caller has to be told that this particular software cannot be compiled
        /// through Openness, not that the tool crashed.</para>
        ///
        /// <para>Deliberately **not** falling back to the project-level service the PLC path
        /// uses: compiling the whole project because one HMI target published no service would
        /// compile the PLC too, which is a different operation with a different cost.</para>
        /// </summary>
        private ICompilable HmiCompilableFor(HmiTargetRef target)
        {
            ICompilable compilable = null;
            try
            {
                compilable = target.Target.GetService<ICompilable>();
            }
            catch (Exception ex)
            {
                throw new ControllerException(
                    "hmi_compile_unavailable",
                    "TIA Portal returned no ICompilable service for the HMI software " + target.DisplayName
                        + " (" + ex.GetType().Name + ": " + ex.Message + "). Openness can only compile an HMI "
                        + "software whose object model publishes a compile provider.",
                    JsonObject.Of("device", target.DeviceName, "software", target.SoftwareName,
                        "exceptionType", ex.GetType().FullName));
            }

            if (compilable == null)
            {
                throw new ControllerException(
                    "hmi_compile_unavailable",
                    "TIA Portal returned no ICompilable service for the HMI software " + target.DisplayName
                        + ", so it cannot be compiled through Openness. Check that the HMI software is complete "
                        + "and that the project is not in a state that blocks compilation.",
                    JsonObject.Of("device", target.DeviceName, "software", target.SoftwareName));
            }
            return compilable;
        }

        /// <summary>
        /// L1 static pre-import validation (issue #30): the five checks that cover the five failure
        /// modes measured on real imports. Pure file reading — no TIA Portal, no project, no
        /// controller session state.
        ///
        /// <para><b>Implemented in TypeScript on purpose.</b> The checks have to run offline (a
        /// committed <c>source/</c> tree, a fixture, a session with no project open) and have to be
        /// unit-testable, which `node:test` can only do for the TS side. <c>hmi_validate</c>
        /// therefore does the work locally in <c>src/hmi/xml-validate.ts</c> and never asks the
        /// controller. This operation stays a placeholder so the whitelist, the dispatcher and the
        /// wire still list it; a caller who reaches it is told exactly where the work happens.</para>
        /// </summary>
        private JsonObject HmiValidate(JsonArgs p, DiagnosticLog log, ChangeLog changes, IProgressSink progress)
        {
            throw new ControllerException(
                "not_implemented",
                "HmiValidate is implemented in TypeScript (src/hmi/xml-validate.ts) and is answered by the "
                    + "hmi_validate tool locally, without the controller. The controller keeps this entry only so "
                    + "the operation stays whitelisted and listed; do not route the tool here.",
                JsonObject.Of("operation", OperationCatalog.HmiValidate,
                    "implementedIn", "src/hmi/xml-validate.ts", "issue", "issue #30"));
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
