// A bounded settle stops waiting at its deadline and closes the lifetime: work supervised after it is refused, so
// nothing new can hold the lifetime's final settle open.
// @subject packages/server/src/infra/tasks/background.ts

import { createControlledTimers, createFrozenClock } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createTestLogger } from "@orb/testkit/node/composed";
import { createBackgroundWork } from "#server/infra/tasks/index.ts";

const DEADLINE_MS = 1000;
const STUCK = "test.ignores-cancel";

test("a bounded settle names the work it left at the deadline, refuses later work, and the final settle ends", async () => {
  using timers = createControlledTimers(createFrozenClock());
  // Disposed on exit: that final settle ending is the last thing the case proves.
  await using work = createBackgroundWork(createTestLogger(), null);
  work.supervise("stuck", STUCK, {}, () => new Promise<never>(() => undefined));
  const bounded = work.settleWithin(timers.timeout, DEADLINE_MS);
  timers.advance(DEADLINE_MS);
  expect(await bounded).toEqual([STUCK]);
  expect(() => work.supervise("late", "test.late", {}, () => undefined)).toThrow(/closed background-work lifetime/u);
});
