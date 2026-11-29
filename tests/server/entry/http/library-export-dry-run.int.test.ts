// The library export's dry run answers the notes the zip's export report holds for the same library, without a zip.
// @subject packages/server/src/entry/http/export.ts

import { ST_EXPORT_DRY_RUN_QUERY } from "@orb/contracts/import";
import type { PortableExportReport, PortableKind } from "@orb/contracts/portability";
import { PORTABILITY_ROUTES, portableExportReportSchema } from "@orb/contracts/portability";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { plantForeignSettingsBytes, readLibraryExport, signedInBox } from "@orb/testkit/node/composed";

const NOT_JSON = '{"profile": {"flankCol';
// The settings alone: a whole-library export over an unreadable settings blob fails in the asset reference scan.
const KIND = "user-settings" satisfies PortableKind;

async function dryRun(box: ServerTestHarness): Promise<PortableExportReport> {
  const response = await box.http.request(`${PORTABILITY_ROUTES.exportLibrary}?kinds=${KIND}&${ST_EXPORT_DRY_RUN_QUERY}=1`);
  expect(response.status).toBe(200);
  return portableExportReportSchema.parse(await response.json());
}

test("the library dry run answers the notes the zip's report names for the same library, and none for an intact one", async () => {
  await using box = await signedInBox();
  const principal = await box.principalFor(box.ownerId);
  await box.services.settings.updateUserSettingsSection({ principal, input: { section: "profile", patch: { flankCollapsed: true } } });
  // Positive control: an intact library writes no report, and its dry run names nothing.
  expect((await readLibraryExport(box, [KIND])).report).toBeNull();
  expect(await dryRun(box)).toEqual({ notes: [] });

  await plantForeignSettingsBytes(box, box.ownerId, NOT_JSON);
  const zipped = (await readLibraryExport(box, [KIND])).report;
  expect(zipped?.notes).toHaveLength(1);
  expect(await dryRun(box)).toEqual(zipped);
});
