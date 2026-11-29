// The names the Jobs, Schedules, export and tuning sections print. A zero-import leaf, so a spec's node side reads them
// without loading the component graph.

/** The kind picker of the run and the schedule dialogs. */
export const WORKLOAD_JOB_FIELD_NAME = "Job";

/** The run dialog's dependency picker. */
export const WORKLOAD_RUN_AFTER_NAME = "Run after these complete";

/** The owner's bulk switch of the run and the schedule dialogs. */
export const WORKLOAD_BULK_MODE_NAME = "Bulk mode";

/** The run dialog's bulk target picker: the user whose library receives the imported entities. */
export const WORKLOAD_BULK_TARGET_NAME = "Import into";

/** The asset-index rebuild's kind picker. */
export const WORKLOAD_REBUILD_KIND_NAME = "What to rebuild";

/** The Jobs section's status tabs. */
export const WORKLOAD_FILTER_TABS_NAME = "Filter jobs";

/** The badge on a run or schedule that spans every user's data. */
export const WORKLOAD_BULK_BADGE = "Bulk";

/** The badge on a run queued for a later time. */
export const WORKLOAD_SCHEDULED_BADGE = "Scheduled";

/** The badge on a run held behind another. */
export const WORKLOAD_WAITING_BADGE = "Waiting";

/** The badge on a run whose saved settings this version cannot read. */
export const WORKLOAD_UNREADABLE_BADGE = "Unreadable";

/** The cancel confirmation's title, its confirm and its keep button. */
export const WORKLOAD_CANCEL_TITLE = "Cancel this job?";
export const WORKLOAD_CANCEL_CONFIRM_NAME = "Cancel job";
export const WORKLOAD_KEEP_RUNNING_NAME = "Keep running";

const NO_BREAK_SPACE_CODE_POINT = 0xa0;
const NO_BREAK_SPACE = String.fromCodePoint(NO_BREAK_SPACE_CODE_POINT);

// A narrow row wraps at spaces, and a run time has five of them: without this the break lands inside the stamp and leaves "02:54 PM" alone on a line.
// The lead keeps its plain space, so the stamp as a whole is what moves to the next line.
function unbreakable(when: string): string {
  return when.replaceAll(" ", NO_BREAK_SPACE);
}

/** An enabled schedule's next-run line, over the run time as the row prints it. */
export function scheduleNextRunLine(when: string): string {
  return `Next ${unbreakable(when)}`;
}

/** The lead of a schedule row's last-run line, over the run time as the row prints it. */
export const SCHEDULE_LAST_RUN_LEAD = "Last run";

/** What a schedule row says in place of a last run while none has fired. */
export const SCHEDULE_NEVER_RUN_TEXT = "Never run";

/** A schedule row's last-run line; `null` is a schedule whose tick has never started a run. */
export function scheduleLastRunLine(when: string | null): string {
  return when === null ? SCHEDULE_NEVER_RUN_TEXT : `${SCHEDULE_LAST_RUN_LEAD} ${unbreakable(when)}`;
}

/** A run row's cancel button, named for the job it stops. */
export function cancelWorkloadName(kindLabel: string): string {
  return `Cancel: ${kindLabel}`;
}

/** A run row's retry button, named for the job it starts again. */
export function retryWorkloadName(kindLabel: string): string {
  return `Retry: ${kindLabel}`;
}

/** The part of a run row's subtitle that names another user's run. */
export function workloadOwnerLabel(ownerHandle: string): string {
  return `for ${ownerHandle}`;
}

/** The create dialog's title. */
export const SCHEDULE_CREATE_TITLE = "Create a schedule";

/** The create dialog's submit, and the paid-run confirm it raises. */
export const SCHEDULE_CREATE_NAME = "Create schedule";

/** The edit dialog's submit, and the paid-run confirm it raises. */
export const SCHEDULE_SAVE_NAME = "Save schedule";

/** What the create dialog says when the create is refused. */
export const SCHEDULE_CREATE_FAILED = "Couldn't create the schedule. Try again.";

/** The edit dialog's title, and what it says when the update is refused. */
export const SCHEDULE_EDIT_TITLE = "Edit schedule";
export const SCHEDULE_UPDATE_FAILED = "Couldn't update the schedule. Try again.";

/** The schedule dialogs' cadence picker. */
export const SCHEDULE_CADENCE_FIELD_NAME = "Runs";

/** The door to the create dialog; the header copy adds an ellipsis, the empty state's does not. */
export const SCHEDULE_NEW_NAME = "New schedule";

/** The schedule delete confirmation's confirm. */
export const SCHEDULE_DELETE_CONFIRM_NAME = "Delete schedule";

/** The export section's kind checklist. */
export const EXPORT_INCLUDE_LEGEND = "Include";

/** The export section's door to its preflight, and the preflight's download. */
export const EXPORT_DOWNLOAD_NAME = "Download my library";

/** The library export preflight's group name and the list of rows its zip report names. */
export const EXPORT_PREFLIGHT_TITLE = "Before you download";
export const EXPORT_NOTES_LIST_NAME = "Export notes";

/** The preflight's states before its dry run answers. */
export const EXPORT_READING = "Checking what the zip can carry. Nothing is downloaded yet.";
export const EXPORT_PREVIEW_FAILED = "Couldn't check what the zip can carry. Try again.";
export const EXPORT_RUNNING = "Another export of your library is running. Try again when it finishes.";

/** How many rows the zip's report names, in words. */
export function exportNotesCountLine(count: number, reportFile: string): string {
  if (count === 0) {
    return "Every row travels as stored.";
  }
  return `${reportFile} will name ${String(count)} ${count === 1 ? "row" : "rows"} the zip can't carry as stored:`;
}

/** One row the zip's report names: its kind, its name, and how the zip carries it. */
export function exportNoteLine(kindLabel: string, item: string, leftOut: boolean): string {
  return `${kindLabel}: ${item}, ${leftOut ? "left out" : "carried without its metadata"}`;
}

/** The tuning section's duplicate threshold field. */
export const DUPLICATE_THRESHOLD_NAME = "Duplicate threshold";

/** The documents a finished indexing run could not index: how many rows list, the longest error line one row prints, and the names. */
export const WORKLOAD_FAILED_DOCUMENTS_SHOWN = 5;
export const WORKLOAD_FAILED_DOCUMENT_ERROR_MAX = 200;
export const WORKLOAD_FAILED_DOCUMENT_GONE_NAME = "A document no longer in the library";
export function workloadFailedDocumentLine(name: string, error: string): string {
  return `${name}: ${error}`;
}
export function workloadFailedDocumentsMore(rest: number): string {
  return `and ${String(rest)} more`;
}
export function openFailedDocumentName(name: string): string {
  return `Open ${name}`;
}
