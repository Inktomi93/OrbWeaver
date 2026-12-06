// The SillyTavern export's dry run: a raw GET of the library export door, which answers the report the zip would carry
// and writes nothing, or refuses with a bare 409 while the owner's export or dry run already runs.

import type { StExportReport } from "@orb/contracts/import";
import { stExportReportSchema, stProfileExportPath } from "@orb/contracts/import";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { throwHttpError } from "./http-error.ts";

/** What the SillyTavern export would carry and leave behind, or `null` while another export of the owner's library
 *  runs. Throws {@link HttpError} on any other refused read. */
export async function fetchStExportPreview(signal: AbortSignal): Promise<StExportReport | null> {
  const response = await fetch(stProfileExportPath(true), { credentials: "same-origin", signal });
  if (response.status === HTTP_STATUS.conflict) {
    return null;
  }
  if (!response.ok) {
    await throwHttpError("stExportPreview", response);
  }
  return stExportReportSchema.parse(await response.json());
}
