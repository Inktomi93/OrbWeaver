// A shutdown waits on the root's detached work for the HTTP drain's deadline and no longer. Work that ignores the
// cancel signal past it is left running, named on a warn line, and the close finishes.
// @subject packages/server/src/entry/compose/services.ts
// @subject packages/server/src/infra/tasks/background.ts

import type { LogLevel } from "@orb/contracts/settings";
import { SHUTDOWN_DRAIN_MS } from "@orb/server/infra/network";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { vi } from "vitest";

// The abandoned-work line is a warn.
const WARN_LEVEL = "warn" satisfies LogLevel;
const STUCK = "test.ignores-cancel";

test("a shutdown leaves detached work that ignores cancel behind at the drain deadline, names it, and finishes closing", async () => {
  await using lifetime = new AsyncDisposableStack();
  const root = lifetime.use(await createServerHarness({ logLevel: WARN_LEVEL }));
  root.app.supervise("stuck", STUCK, {}, () => new Promise<never>(() => undefined));
  const closing = root[Symbol.asyncDispose]();
  // The close is held on the stuck work: its only way on is the drain deadline, armed on the root's own clock.
  await vi.waitFor(() => expect(root.timers.armed()).toContain(SHUTDOWN_DRAIN_MS));
  root.timers.advance(SHUTDOWN_DRAIN_MS);
  await closing;
  expect(root.observability.logLines().filter((line) => line.includes(STUCK))).toHaveLength(1);
});
