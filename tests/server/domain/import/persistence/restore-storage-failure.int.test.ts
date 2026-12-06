// A restore the library database fails mid-run stores the failure as its import code, never the database's own text,
// so the client words it; with the fault lifted, the same backup restores. The fault is a real SQLite refusal of the
// stats rebuild's owner rollup write, which every restore that lands a file runs. A file whose write the database
// fails mid-restore counts as failed while the rest of the backup lands, and the database's own words reach the log only.
// @subject packages/server/src/domain/import/workload-contributions.ts
// @subject packages/server/src/domain/import/loader/import-bundle.ts

import { IMPORT_STORAGE_FAILED } from "@orb/contracts/import";
import type { LogLevel } from "@orb/contracts/settings";
import { ownerStats, tags } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { exportLibrary, refuseWrites, restoreBundleRun, signedInBox } from "@orb/testkit/node/composed";

const REFUSAL = "lane fault: the owner rollup write is refused";
const TAG_REFUSAL = "lane fault: the tag write is refused";
// Far more lines than one restore logs, so the scan reaches back past the run's start.
const LOG_SCAN_LIMIT = 500;
const LOGGED_LEVEL = "error" satisfies LogLevel;

/** Upload the backup through the bundle route and run its workload to the end; the row's status and stored error. */
async function restore(root: ServerTestHarness, bundle: Uint8Array): Promise<{ readonly status: string; readonly error: string | null }> {
  const { status, error } = await restoreBundleRun(root, bundle);
  return { status, error };
}

test("a restore the database fails stores the import's storage code, and the same backup restores once the fault lifts", { tags: ["slow"] }, async () => {
  await using box = await signedInBox();
  const backup = await exportLibrary(box, ["user-settings"]);

  await using fault = await refuseWrites(box.db, { table: ownerStats, event: "INSERT", message: REFUSAL });
  const failed = await restore(box, backup);
  await fault.lift();
  const restored = await restore(box, backup);

  expect({ failed, restored }).toEqual({ failed: { status: "failed", error: IMPORT_STORAGE_FAILED }, restored: { status: "succeeded", error: null } });
});

test("a file the database fails mid-restore counts as failed, the run still lands, and the database's words reach the log only", {
  tags: ["slow"],
}, async () => {
  await using source = await signedInBox();
  await source.services.tag.createTag({ principal: await source.principalFor(source.ownerId), input: { name: "Harbor watch" } });
  const backup = await exportLibrary(source, ["tag"]);
  await using box = await signedInBox({ logLevel: LOGGED_LEVEL });

  await using fault = await refuseWrites(box.db, { table: tags, event: "INSERT", message: TAG_REFUSAL });
  const run = await restoreBundleRun(box, backup);
  await fault.lift();
  const logged = box.observability.logLines(LOG_SCAN_LIMIT).filter((line) => line.includes(TAG_REFUSAL) && line.includes(box.ownerId));

  expect({
    status: run.status,
    error: run.error,
    failed: run.result?.failed,
    notesCarryDriverWords: run.result?.notes.some((note) => note.includes(TAG_REFUSAL)),
    logged: logged.length,
  }).toEqual({ status: "succeeded", error: null, failed: 1, notesCarryDriverWords: false, logged: 1 });
});
