/**
 * The plugin's own failure vocabulary.
 *
 * Every one of these is reported to the model **as data** (`ok: false` plus a
 * structured `error`) rather than thrown: the model acts on the code and the
 * details, and an exception would only reach it as a generic tool failure. The
 * codes are stable — callers and tests match on them.
 *
 * @module dsh-engineering-context/errors
 */

/** Stable failure codes of this plugin. */
export type EngineeringErrorCode =
  /** No session working directory was supplied, so no workspace can be established. */
  | 'scope_unavailable'
  /** A write target is not inside the workspace root (fail-closed). */
  | 'path_outside_workspace'
  /** No `engineeringAccess` service in this composition, so TIA cannot be reached at all. */
  | 'tia_access_unavailable'
  /** The service exists but the call itself failed (controller missing, timeout, protocol). */
  | 'tia_unreachable'
  /** No TIA Openness controller is running, so there is no open project to save. */
  | 'tia_controller_not_running'
  /** The controller is running but TIA holds no project. */
  | 'tia_project_not_open'
  /** The controller is running but TIA holds no project, and no path was given to open one. */
  | 'source_project_required'
  /** Another project is already open; this tool will not silently act on it. */
  | 'project_already_open'
  /** TIA refused to open the requested project. */
  | 'open_failed'
  /** The named source file does not exist (today only checked for archives TIA cannot find). */
  | 'source_project_not_found'
  /** The archive is older than V17 and retrieving it needs `allow_upgrade` consent. */
  | 'archive_upgrade_required'
  /** The archive retrieval was attempted and TIA refused it. */
  | 'retrieve_failed'
  /** The interface plugin has no `retrieveProject`, so a `.zap*` source cannot be used. */
  | 'retrieve_unsupported'
  /** The workspace's source tree already belongs to a different project. */
  | 'source_belongs_to_another_project'
  /** TIA reported no usable project name, so the workspace folder cannot be named. */
  | 'project_name_unavailable'
  /** The save-as operation was attempted and TIA refused it. */
  | 'save_failed'
  /** The source rebuild was attempted and failed; anything already written is kept. */
  | 'rebuild_failed'
  /** The PLC has no compiled checksum: compile it before scanning. */
  | 'needs_compile'
  /** The checksum read failed; the project is not in a compiled state. */
  | 'checksum_unavailable'
  /** Another process holds the workspace lock. */
  | 'lock_held'
  /** The workspace is not a git repository (the sync tool never creates one). */
  | 'repository_not_found'
  /** No `gitContext` service in this composition, so the repository state cannot be established. */
  | 'git_access_unavailable'
  /**
   * The workspace is inside a git repository this plugin may not initialize or
   * commit into: either it is not the repository root, or it is a repository this
   * plugin did not create.
   */
  | 'workspace_is_repository'
  /** A git command failed for a reason other than "no repository". */
  | 'git_failed'
  /** The evidence ledger is present but cannot be read. */
  | 'evidence_invalid'
  /** No PLC software was found in the open project. */
  | 'device_not_found'
  /** More than one PLC is present; the first slice supports one device per workspace. */
  | 'multiple_plc_unsupported'
  /** The scan itself failed; the project and the existing source tree are unchanged. */
  | 'sync_failed'
  /** The commit message is empty or longer than the tool accepts. */
  | 'invalid_commit_message'
  /** There is no evidence ledger to describe a commit against: sync before committing. */
  | 'not_synced'
  /** The artifact directory a commit was asked for (`hmi/` or `hardware/`) does not exist yet. */
  | 'artifact_not_found'
  /** A named workspace path does not exist or is not a directory. */
  | 'workspace_not_found'
  /** An argument is missing or malformed. */
  | 'invalid_argument'
  /** The interface plugin has no projectTextAccess service. */
  | 'project_text_access_unavailable'
  /** A project-text export failed. */
  | 'project_text_export_failed'
  /** The target language is not active; activation requires user permission. */
  | 'target_language_inactive'
  /** The plan file changed after it was generated. */
  | 'plan_changed'
  /** Archiving before a non-transactional import failed. */
  | 'archive_failed'
  /** Project-text import failed or returned state=Error. */
  | 'project_text_import_failed'
  /** The handoff archive named by the caller does not exist. */
  | 'handoff_archive_not_found'
  /** The handoff archive is not a readable ZIP, or does not contain a project. */
  | 'handoff_archive_invalid'
  /** The archive does not carry `UserFiles/_dsh-handoff.json`. */
  | 'handoff_marker_missing'
  /** The marker exists but is not a valid handoff marker. */
  | 'handoff_marker_invalid'
  /** The marker does not match the committed evidence at its base commit. */
  | 'handoff_provenance_invalid'
  /** The workspace HEAD moved past the handoff base; v1 refuses to merge. */
  | 'handoff_workspace_advanced'
  /** The source tree has uncommitted changes; the handoff base is not the tree on disk. */
  | 'handoff_source_dirty'
  /** The archive's project does not match the marker or the managed project. */
  | 'handoff_project_mismatch'
  /** The archive's project name differs from the marker's (TIA renamed it on the other machine). */
  | 'handoff_project_name_changed'
  /** The archive was not written by TIA Portal V17. */
  | 'handoff_version_unsupported'
  /** The open project has unsaved changes, so it cannot be archived or replaced safely. */
  | 'handoff_project_modified'
  /** The interface plugin could not force-scan, so F-only changes may be invisible. */
  | 'handoff_force_scan_unsupported'
  /** The project TIA has open is not inside this workspace's `tia/` directory. */
  | 'handoff_project_outside_workspace'
  /** TIA refused to write the handoff archive. */
  | 'handoff_archive_failed'
  /** TIA refused to retrieve the handoff archive. */
  | 'handoff_retrieve_failed'
  /** TIA refused to close the project that is about to be replaced. */
  | 'handoff_close_failed'
  /** Moving the old project aside failed (usually a file still held by TIA). */
  | 'handoff_backup_failed'
  /** Restoring the old project after a failed retrieval failed. */
  | 'handoff_restore_failed'
  /** Updating the source index after a retrieval failed. */
  | 'handoff_index_failed'
  /** The requested handoff record does not exist. */
  | 'handoff_record_not_found'
  /** A handoff import has already swapped the project and must be resumed, not restarted. */
  | 'handoff_already_imported'

/**
 * A failure with a stable code and machine-readable details.
 *
 * @example
 * throw new EngineeringContextError('tia_project_not_open', 'TIA holds no project', { reason })
 */
export class EngineeringContextError extends Error {
  /** Stable failure code. */
  readonly code: EngineeringErrorCode
  /** Machine-readable context for the failure (never secrets, never payloads). */
  readonly details: Record<string, unknown>

  constructor(code: EngineeringErrorCode, message: string, details: Record<string, unknown> = {}) {
    super(message)
    this.name = 'EngineeringContextError'
    this.code = code
    this.details = details
  }
}

/**
 * Normalizes anything thrown into the envelope's `error` shape.
 *
 * An unexpected error is reported as `internal_error` with its message, so a bug
 * in this plugin never looks like a TIA or path problem to the model.
 *
 * @param error - whatever was thrown.
 * @returns the code, message and details to place in the result.
 */
export function describeFailure(error: unknown): {
  code: string
  message: string
  details: Record<string, unknown>
} {
  if (error instanceof EngineeringContextError) {
    return { code: error.code, message: error.message, details: error.details }
  }
  return {
    code: 'internal_error',
    message: error instanceof Error ? error.message : String(error),
    details: {},
  }
}
