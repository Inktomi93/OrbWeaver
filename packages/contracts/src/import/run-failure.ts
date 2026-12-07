// The coded failures an import run stores as its failed row's error. The client words each code, so a person never
// reads the server's own failure text, and the server logs that text beside the owner.

/** Every code an import run's failed row can carry. */
export const IMPORT_RUN_FAILURES = ["import_storage_failed", "import_backup_newer", "import_backup_unreadable"] as const;
export type ImportRunFailure = (typeof IMPORT_RUN_FAILURES)[number];

/** The library database refused or could not run a statement the import needed. */
export const IMPORT_STORAGE_FAILED = "import_storage_failed" satisfies ImportRunFailure;

/** The backup's format file names a version a newer build wrote, so nothing was imported. */
export const IMPORT_BACKUP_NEWER = "import_backup_newer" satisfies ImportRunFailure;

/** The backup's format file cannot be read, so nothing was imported. */
export const IMPORT_BACKUP_UNREADABLE = "import_backup_unreadable" satisfies ImportRunFailure;

const CODES: ReadonlySet<string> = new Set(IMPORT_RUN_FAILURES);

function isImportRunFailure(error: string): error is ImportRunFailure {
  return CODES.has(error);
}

/** The code a failed import row's stored error names, or `null` when it is not one. */
export function importRunFailureOf(error: string | null): ImportRunFailure | null {
  return error !== null && isImportRunFailure(error) ? error : null;
}
