// E2E (SINGLE-USER): the document the specs drive is the client's dev build exactly when the run asked for the
// dev front door, and only that document installs the agent bridge (`__orb`) an interrogation run reads the app
// through. The shipped bundle carries no bridge by design, so a run that wants one must prove it asked.
import { waitForAppReady } from "./support/chat-room.ts";
import { expect, test } from "./support/corpus-test.ts";
import { bridgePresent, raiseConsoleError, readBridge } from "./support/dev-client.ts";
import { devClientProject } from "./support/modes.ts";

const PROBE_ERROR = "e2e dev-client bridge probe";

test("the client under test installs the agent bridge exactly when the dev front door is on", async ({ coldPage: page }, info) => {
  const devClient = devClientProject(info.project.metadata);
  await page.goto("/");
  await waitForAppReady(page);
  expect(
    await bridgePresent(page),
    devClient
      ? "A run with E2E_DEV_CLIENT=1 drives the vite document, which must install the agent bridge"
      : "The ready production client must not install the development agent bridge",
  ).toBe(devClient);
});

test("the dev front door's bridge reads the query cache and records a console error the page raises", async ({ coldPage: page }, info) => {
  test.skip(!devClientProject(info.project.metadata), "The bridge exists only under E2E_DEV_CLIENT=1; this run proved its absence instead");
  await page.goto("/");
  await waitForAppReady(page);
  const settled = await readBridge(page);
  expect(settled.queryCount, "the settled shell has at least one query in the cache").toBeGreaterThan(0);
  expect(settled.snapQueriesTotal, "snap() reports the same query cache").toBe(settled.queryCount);
  expect(settled.errorsCap, "the console-error ring publishes its cap").toBeGreaterThan(0);
  // Raising the error AFTER the baseline read keeps the two claims independent: the ring must capture a failure
  // the page raises now, not merely answer with whatever the first navigation left in it.
  await raiseConsoleError(page, PROBE_ERROR);
  expect((await readBridge(page)).errorTexts, "consoleErrors() records the raised error").toContain(PROBE_ERROR);
});
