// A run that stored the import's storage code reads on its workload row as the storage words, never the code itself.
// tests/server/domain/import/persistence/restore-storage-failure.int.test.ts proves a restore the database fails
// stores that code.
// @subject packages/client/src/features/workloads/lib/workloads-failure-copy.ts

import { IMPORT_STORAGE_FAILED } from "@orb/contracts/import";
import { expect, test } from "@orb/testkit/node";
import { friendlyWorkloadError, IMPORT_RUN_FAILURE_COPY } from "#client/features/workloads/lib/workloads-failure-copy.ts";

// A database's own words for a failed statement, as a run stored them before failures were coded.
const DRIVER_TEXT = "too many SQL variables";

test("the stored storage code reads as the storage words, and the database's own text maps to nothing", () => {
  expect({ coded: friendlyWorkloadError(IMPORT_STORAGE_FAILED), raw: friendlyWorkloadError(DRIVER_TEXT) }).toEqual({
    coded: IMPORT_RUN_FAILURE_COPY[IMPORT_STORAGE_FAILED],
    // The control: text the mapping does not know gets no words, so the row shows it raw.
    raw: null,
  });
});
