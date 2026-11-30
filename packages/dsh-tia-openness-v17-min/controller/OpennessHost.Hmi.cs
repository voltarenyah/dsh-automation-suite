using System;
using System.Collections.Generic;
using Siemens.Engineering;
using Siemens.Engineering.HW;
using Siemens.Engineering.HW.Features;
using Siemens.Engineering.Hmi;

namespace TiaOpennessV17Min.Controller
{
    /// <summary>One HMI software instance found in the open project.</summary>
    internal sealed class HmiTargetRef
    {
        public HmiTarget Target;
        public string DeviceName;
        public string SoftwareName;

        /// <summary>
        /// The panel type of the owning device item (<c>DeviceItem.TypeIdentifier</c>), for
        /// example <c>OrderNumber:6AV2124-0GC01-0AX0/16.0.0.0</c>. Empty when TIA reports none:
        /// the value is copied, never guessed.
        /// </summary>
        public string DeviceTypeIdentifier;

        public string DisplayName
        {
            get
            {
                return string.IsNullOrEmpty(DeviceName) ? SoftwareName : DeviceName + " / " + SoftwareName;
            }
        }
    }

    /// <summary>
    /// HMI half of the Openness session: finding the <see cref="HmiTarget"/> behind a device, and
    /// re-resolving it before every operation.
    ///
    /// The class is partial: this file only answers "which HMI software is in this project".
    /// The operations themselves live in <c>OperationsHmi.cs</c> and its siblings.
    /// </summary>
    /// <remarks>
    /// <para><b>Why every operation re-resolves the target.</b> A failed <c>Import</c> poisons the
    /// whole handle chain: afterwards every call on the same objects throws
    /// <c>EngineeringObjectDisposedException</c> (measured, research report §3.4). Re-walking the
    /// device tree costs milliseconds and is the only way an L1/L2 session survives one bad
    /// import.</para>
    ///
    /// <para><b>Why the device walk looks like this.</b> <c>project.Devices</c> alone does not
    /// enumerate a real project: a project whose devices live in user groups reports a single
    /// device there (measured on an 18-device project, research report §3.1). The three sources are
    /// walked exactly as <see cref="OpennessHost.ListPlcSoftware"/> does it — flat devices,
    /// ungrouped devices, then the nested user groups.</para>
    /// </remarks>
    internal sealed partial class OpennessHost
    {
        /// <summary>
        /// Every HMI software instance of the open project.
        ///
        /// Empty is a legitimate answer: a PLC-only project has no HMI device, and the caller must
        /// say so instead of failing (a PLC project is a normal input to a read-only inventory).
        /// </summary>
        public List<HmiTargetRef> ListHmiTargets()
        {
            EnsureProjectOpen("ListHmiTargets");
            List<HmiTargetRef> found = new List<HmiTargetRef>();

            foreach (Device device in _project.Devices)
            {
                CollectHmiTargets(device, device.Name, found);
            }

            DeviceSystemGroup ungrouped = _project.UngroupedDevicesGroup;
            if (ungrouped != null)
            {
                foreach (Device device in ungrouped.Devices)
                {
                    CollectHmiTargets(device, device.Name, found);
                }
            }

            foreach (DeviceUserGroup group in _project.DeviceGroups)
            {
                CollectHmiTargets(group, found);
            }

            return found;
        }

        private void CollectHmiTargets(DeviceUserGroup group, List<HmiTargetRef> found)
        {
            foreach (Device device in group.Devices)
            {
                CollectHmiTargets(device, device.Name, found);
            }
            foreach (DeviceUserGroup child in group.Groups)
            {
                CollectHmiTargets(child, found);
            }
        }

        /// <summary>
        /// Collects the HMI software of one device and of its device items.
        ///
        /// The panel type lives on the device item whose <c>SoftwareContainer</c> carries the
        /// <see cref="HmiTarget"/>; a device-level container is the fallback. The first non-empty
        /// type identifier wins and is copied verbatim.
        /// </summary>
        private void CollectHmiTargets(Device device, string deviceName, List<HmiTargetRef> found)
        {
            SoftwareContainer container = device.GetService<SoftwareContainer>();
            AddHmiTarget(container, deviceName, device.TypeIdentifier, found);

            foreach (DeviceItem item in device.DeviceItems)
            {
                CollectHmiTargets(item, deviceName, found);
            }
        }

        private void CollectHmiTargets(DeviceItem item, string deviceName, List<HmiTargetRef> found)
        {
            SoftwareContainer container = null;
            try
            {
                container = item.GetService<SoftwareContainer>();
            }
            catch (Exception)
            {
                // A device item without a software container is the normal case, not an error.
            }
            AddHmiTarget(container, deviceName, TypeIdentifierOf(item), found);

            foreach (DeviceItem child in item.DeviceItems)
            {
                CollectHmiTargets(child, deviceName, found);
            }
        }

        private static string TypeIdentifierOf(DeviceItem item)
        {
            try
            {
                return item.TypeIdentifier;
            }
            catch (Exception)
            {
                return null;
            }
        }

        private void AddHmiTarget(SoftwareContainer container, string deviceName, string typeIdentifier, List<HmiTargetRef> found)
        {
            if (container == null || container.Software == null) return;
            HmiTarget hmi = container.Software as HmiTarget;
            if (hmi == null) return;

            foreach (HmiTargetRef existing in found)
            {
                if (ReferenceEquals(existing.Target, hmi)) return;
            }

            HmiTargetRef reference = new HmiTargetRef();
            reference.Target = hmi;
            reference.DeviceName = deviceName;
            reference.SoftwareName = hmi.Name;
            reference.DeviceTypeIdentifier = typeIdentifier;
            found.Add(reference);
        }

        /// <summary>
        /// Resolves the HMI software to operate on. Device and software names are optional; when
        /// omitted and exactly one HMI exists it is used, and an ambiguous project fails with the
        /// candidate list rather than guessing (the same contract as
        /// <see cref="FindPlcSoftware"/>).
        /// </summary>
        public HmiTargetRef FindHmiTarget(string deviceName, string softwareName)
        {
            List<HmiTargetRef> all = ListHmiTargets();
            if (all.Count == 0)
            {
                throw new ControllerException(
                    "hmi_target_not_found",
                    "The open project contains no HMI software (no device exposes an HmiTarget). HMI operations need "
                        + "a classic WinCC HMI device; a PLC-only project has none.",
                    DescribeHmiDevices());
            }

            List<HmiTargetRef> matches = new List<HmiTargetRef>();
            foreach (HmiTargetRef candidate in all)
            {
                if (!string.IsNullOrEmpty(deviceName)
                    && !string.Equals(candidate.DeviceName, deviceName, StringComparison.OrdinalIgnoreCase)) continue;
                if (!string.IsNullOrEmpty(softwareName)
                    && !string.Equals(candidate.SoftwareName, softwareName, StringComparison.OrdinalIgnoreCase)) continue;
                matches.Add(candidate);
            }

            if (matches.Count == 1) return matches[0];

            List<string> names = new List<string>();
            foreach (HmiTargetRef candidate in (matches.Count > 0 ? matches : all)) names.Add(candidate.DisplayName);

            if (matches.Count == 0)
            {
                throw new ControllerException(
                    "hmi_target_not_found",
                    "No HMI software matches device " + Text.Quote(deviceName) + " / software " + Text.Quote(softwareName)
                        + ". Available: " + string.Join(", ", names.ToArray()) + ".",
                    JsonObject.Of("available", names));
            }

            throw new ControllerException(
                "hmi_target_ambiguous",
                "More than one HMI software matches; pass device_name and/or software_name. Candidates: "
                    + string.Join(", ", names.ToArray()) + ".",
                JsonObject.Of("candidates", names));
        }

        /// <summary>
        /// Re-resolves the HMI target for one operation. Every HMI operation starts here: Openness
        /// object handles do not survive a failed import, and a cached reference would keep failing
        /// long after the caller has moved on.
        /// </summary>
        public HmiTargetRef ReparseHmiTarget(string deviceName, string softwareName)
        {
            HmiTargetRef resolved = FindHmiTarget(deviceName, softwareName);
            _log.Info("Re-resolved HMI target " + resolved.DisplayName
                + (string.IsNullOrEmpty(resolved.DeviceTypeIdentifier) ? string.Empty : " [" + resolved.DeviceTypeIdentifier + "]")
                + " for this operation.");
            return resolved;
        }

        /// <summary>
        /// What the project actually contains, for the "no HMI software" failure: a project with
        /// only PLC devices is a legitimate input, and the caller needs to see that instead of a
        /// bare refusal.
        /// </summary>
        private JsonObject DescribeHmiDevices()
        {
            List<JsonObject> devices = new List<JsonObject>();
            foreach (Device device in _project.Devices) devices.Add(DescribeHmiDevice(device, null));
            DeviceSystemGroup ungrouped = _project.UngroupedDevicesGroup;
            if (ungrouped != null)
            {
                foreach (Device device in ungrouped.Devices) devices.Add(DescribeHmiDevice(device, ungrouped.Name));
            }
            foreach (DeviceUserGroup group in _project.DeviceGroups) DescribeHmiGroup(group, group.Name, devices);

            JsonObject result = new JsonObject();
            result.Add("deviceCount", devices.Count);
            result.Add("devices", devices);
            result.Add("hint", "Only classic WinCC HMI software (HmiTarget) can be handled. A project that contains only "
                + "PLC devices has no HMI data to read.");
            return result;
        }

        private void DescribeHmiGroup(DeviceUserGroup group, string path, List<JsonObject> devices)
        {
            foreach (Device device in group.Devices) devices.Add(DescribeHmiDevice(device, path));
            foreach (DeviceUserGroup child in group.Groups) DescribeHmiGroup(child, path + "/" + child.Name, devices);
        }

        private static JsonObject DescribeHmiDevice(Device device, string groupPath)
        {
            JsonObject item = new JsonObject();
            item.Add("name", device.Name);
            item.AddIfPresent("group", groupPath);
            try
            {
                item.AddIfPresent("typeIdentifier", device.TypeIdentifier);
            }
            catch (Exception)
            {
                // A device without a readable type identifier is still reported by name.
            }
            return item;
        }
    }
}
