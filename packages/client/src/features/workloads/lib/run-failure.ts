import type { ImportRunFailure } from "@orb/contracts/import";
import { IMPORT_RUN_FAILURES } from "@orb/contracts/import";

const CODES: ReadonlySet<string> = new Set(IMPORT_RUN_FAILURES);

function isImportRunFailure(error: string): error is ImportRunFailure {
  return CODES.has(error);
}

/** The code a failed import row's stored error names, or `null` when it is not one. */
export function importRunFailureOf(error: string | null): ImportRunFailure | null {
  return error !== null && isImportRunFailure(error) ? error : null;
}
