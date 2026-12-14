// A close waits on the root's detached work for the budget its shutdown passes (the HTTP drain's, shorter on a hangup)
// and no longer. Work that ignores the cancel signal past it is left running, named on a warn line, and the close
// finishes.
// @subject packages/server/src/entry/compose/services.ts
// @subject packages/server/src/infra/tasks/background.ts

import type { LogLevel } from "@orb/contracts/settings";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { vi } from "vitest";

// The abandoned-work line is a warn.
const WARN_LEVEL = "warn" satisfies LogLevel;
const STUCK = "test.ignores-cancel";
// A budget no default spells, so the armed deadline can only have come from this close.
const BUDGET_MS = 4321;

test("a close waits on stuck detached work for the budget it is given, then names the work it left and finishes", async () => {
  await using lifetime = new AsyncDisposableStack();
  const root = lifetime.use(await createServerHarness({ logLevel: WARN_LEVEL }));
  root.app.supervise("stuck", STUCK, {}, () => new Promise<never>(() => undefined));
  const closing = root.app.closeWithin(BUDGET_MS);
  // The close is held on the stuck work: its only way on is the budget's deadline, armed on the root's own clock.
  await vi.waitFor(() => expect(root.timers.armed()).toContain(BUDGET_MS));
  root.timers.advance(BUDGET_MS);
  await closing;
  expect(root.observability.logLines().filter((line) => line.includes(STUCK))).toHaveLength(1);
});
