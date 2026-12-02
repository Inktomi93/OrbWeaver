// The run's log id crosses the workbench's port as the session's build-log id, not a plain string: the server records
// it on the build trace unchanged, and only the `logs` argv path (an untyped command line) parses back to the brand.
import type { BuddyBuildLogId } from "@orb/kit/ids";
import type { WorkbenchOutputLog, WorkbenchRunResult } from "@orb/workbench";
import { expectTypeOf, test } from "vitest";

test("the output log answers the build-log id the finished run carries, or none when the log could not be stored", () => {
  expectTypeOf<ReturnType<WorkbenchOutputLog["record"]>>().toEqualTypeOf<Promise<BuddyBuildLogId>>();
  expectTypeOf<Extract<WorkbenchRunResult, { readonly kind: "finished" }>["logId"]>().toEqualTypeOf<BuddyBuildLogId | undefined>();
});
