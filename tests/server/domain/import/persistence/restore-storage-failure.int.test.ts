// A restore the library database fails mid-run stores the failure as its import code, never the database's own text,
// so the client words it; with the fault lifted, the same backup restores. The fault is a real SQLite refusal of the
// stats rebuild's owner rollup write, which every restore that lands a file runs.
// @subject packages/server/src/domain/import/workload-contributions.ts

import { CSRF_HEADER } from "@orb/contracts/identity";
import { IMPORT_STORAGE_FAILED, importStartedSchema } from "@orb/contracts/import";
import { PORTABILITY_ROUTES } from "@orb/contracts/portability";
import { ownerStats } from "@orb/db";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { exportLibrary, refuseWrites, signedInBox, WORKLOAD_DEADLINE_MS } from "@orb/testkit/node/composed";

const REFUSAL = "lane fault: the owner rollup write is refused";

/** Upload the backup through the bundle route and run its workload to the end; the row's status and stored error. */
async function restore(root: ServerTestHarness, bundle: Uint8Array): Promise<{ readonly status: string; readonly error: string | null }> {
  const response = await root.http.request(PORTABILITY_ROUTES.importBundle, { method: "POST", headers: { [CSRF_HEADER]: "1" }, body: Uint8Array.from(bundle) });
  expect(response.status).toBe(HTTP_STATUS.accepted);
  const id = importStartedSchema.parse(await response.json()).workloadId;
  const run = root.runAdmittedWorkload;
  if (run === undefined) {
    throw new Error("the harness owns workload execution only with startJobs: false");
  }
  await run(id, AbortSignal.timeout(WORKLOAD_DEADLINE_MS));
  const row = await root.services.workloads.get({ caller: await root.principalFor(root.ownerId), id });
  return { status: row.status, error: row.error };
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
