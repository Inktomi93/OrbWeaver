// The live build ladder's one ordering rule (4578): the still-running report must land before the case's own cap,
// or a slow build would be timed out by the harness instead of reported under its own name. Every other rung is a
// wait a spec names; these two are the pair whose order decides whether the report is reachable at all.

import { expect, test } from "@orb/testkit/node";
import { CASE_BUDDY_BUILD_MS, WAIT_BUDDY_BUILD_MS } from "./timeouts.ts";

test("the still-running report fires before the case's own cap", () => {
  // A build still alive at the wait rung is skipped as `buddy-build-still-running`; the case's longer allowance
  // leaves room for that skip and its cleanup. Invert these and the case times out in the helper's own wait.
  expect(WAIT_BUDDY_BUILD_MS).toBeLessThan(CASE_BUDDY_BUILD_MS);
});
