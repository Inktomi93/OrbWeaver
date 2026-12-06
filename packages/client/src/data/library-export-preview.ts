// The library export's dry run: a raw GET of the library export door with the dry-run flag, which answers the notes the
// zip's export report would hold and writes nothing, or refuses with a bare 409 while the owner's export already runs.

import type { PortableExportReport } from "@orb/contracts/portability";
import { portableExportReportSchema } from "@orb/contracts/portability";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { throwHttpError } from "./http-error.ts";

/** The notes the library zip at `dryRunHref` would hold, or `null` while another export of the owner's library runs.
 *  Throws {@link HttpError} on any other refused read. */
export async function fetchLibraryExportPreview(dryRunHref: string, signal: AbortSignal): Promise<PortableExportReport | null> {
  const response = await fetch(dryRunHref, { credentials: "same-origin", signal });
  if (response.status === HTTP_STATUS.conflict) {
    return null;
  }
  if (!response.ok) {
    await throwHttpError("libraryExportPreview", response);
  }
  return portableExportReportSchema.parse(await response.json());
}
