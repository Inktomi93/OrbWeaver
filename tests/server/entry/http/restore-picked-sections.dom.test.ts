// A backup of any one section the export dialog offers restores through the upload path the Restore pane takes: the
// profile zip door answers that the zip is a backup, and the bundle door restores it. A backup made before backups
// carried a format file restores when its layout says so, and a characters-only one, whose layout a SillyTavern
// characters folder shares, is refused with its own reason instead of being guessed into either importer.
// @subject packages/server/src/entry/http/import-tree-zip.ts
// @subject packages/server/src/entry/http/export.ts

import { CSRF_HEADER } from "@orb/contracts/identity";
import type { ProfileZipRefusal } from "@orb/contracts/import";
import { profileZipRefusalSchema } from "@orb/contracts/import";
import type { PortableKind } from "@orb/contracts/portability";
import { PORTABILITY_ROUTES, PORTABLE_BACKUP_FORMAT_FILE } from "@orb/contracts/portability";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { exportLibrary, restoreBundle, signedInBox } from "@orb/testkit/node/composed";
import { unzipSync, zipSync } from "fflate";
import { buildLibraryExportHref, EXPORTABLE_KINDS } from "#client/features/workloads/lib/portability-model.ts";

// fflate's zipSync reads its DOS date from local time and refuses the epoch, so archives carry a mid-year UTC stamp.
const ZIP_MTIME = new Date("2025-07-01T12:00:00Z");

/** The download the export dialog starts for `kinds` ticked alone. */
async function dialogExport(root: ServerTestHarness, kinds: readonly PortableKind[]): Promise<Uint8Array> {
  const response = await root.http.request(buildLibraryExportHref(new Set(kinds)));
  expect(response.status).toBe(HTTP_STATUS.ok);
  return new Uint8Array(await response.arrayBuffer());
}

/** The zip door's answer to an upload, as the Restore pane sends it first: its status and any refusal reason. */
async function zipDoor(root: ServerTestHarness, zip: Uint8Array): Promise<{ readonly status: number; readonly reason: ProfileZipRefusal | null }> {
  const response = await root.http.request(PORTABILITY_ROUTES.importTreeZip, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: Uint8Array.from(zip) });
  if (response.status === HTTP_STATUS.noContent) {
    return { status: response.status, reason: null };
  }
  return { status: response.status, reason: profileZipRefusalSchema.safeParse(await response.json()).data?.reason ?? null };
}

/** The same archive as an older build wrote it: every entry but the format file. */
function withoutFormatFile(zip: Uint8Array): Uint8Array {
  const { [PORTABLE_BACKUP_FORMAT_FILE]: format, ...entries } = unzipSync(zip);
  expect(format, "the export wrote its format file").toBeDefined();
  return zipSync(entries, { mtime: ZIP_MTIME });
}

async function jobsOf(root: ServerTestHarness): Promise<number> {
  return (await root.services.workloads.list({ caller: await root.principalFor(root.ownerId) })).length;
}

for (const kind of EXPORTABLE_KINDS) {
  test(`a backup of ${kind} alone, as the export dialog downloads it, is a backup to the zip door and restores`, async () => {
    await using box = await signedInBox();
    const backup = await dialogExport(box, [kind]);

    const door = await zipDoor(box, backup);
    const restored = await restoreBundle(box, backup);

    expect({ door, restored }).toEqual({ door: { status: HTTP_STATUS.noContent, reason: null }, restored: { status: "succeeded", skipped: 0, failed: 0 } });
  });
}

test("a settings-only library export with no media directory is a backup to the zip door and restores", async () => {
  await using box = await signedInBox();
  const backup = await exportLibrary(box, ["user-settings"]);

  const door = await zipDoor(box, backup);
  const restored = await restoreBundle(box, backup);

  expect({ door, restored }).toEqual({ door: { status: HTTP_STATUS.noContent, reason: null }, restored: { status: "succeeded", skipped: 0, failed: 0 } });
});

test("a whole-library backup made before the format file is still a backup to the zip door", async () => {
  await using box = await signedInBox();
  const older = withoutFormatFile(await exportLibrary(box));

  expect(await zipDoor(box, older)).toEqual({ status: HTTP_STATUS.noContent, reason: null });
});

test("a characters-only backup made before the format file is refused as unmarked, and starts no import", async () => {
  await using box = await signedInBox();
  const older = withoutFormatFile(await dialogExport(box, ["character"]));
  const before = await jobsOf(box);

  const door = await zipDoor(box, older);

  expect({ door, started: (await jobsOf(box)) - before }).toEqual({
    door: { status: HTTP_STATUS.badRequest, reason: "unmarked-backup" satisfies ProfileZipRefusal },
    started: 0,
  });
});
