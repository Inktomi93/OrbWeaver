// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// The model listing asks a held daemon through the SDK's control channel, bounded by a discovery deadline and, once it
// gives up, a teardown deadline of its own. The scripted child never answers its initialize request, so the listing waits
// on the runtime's timers: the case reads each window the root asks for, by its length, and fires it by hand.
import { CLAUDE_OAUTH_TOKEN_ENV } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { createServerHarness, observeRuntimeTimers } from "../../roles/runtime.fixtures.ts";

// A synthetic token of the real shape: the controlled daemon sees exactly this value, so it cannot be an env read.
// ast-grep-ignore: ts-hardcoded-secret
const TOKEN = "sk-ant-oat01-0123456789abcdef0123456789abcdef";
const DISCOVERY_WINDOW_MS = 15_000;
const TEARDOWN_WINDOW_MS = 2000;

test("a daemon that never answers the listing ends it at the discovery deadline, and arms the teardown deadline of its own", {
  tags: "slow",
}, async () => {
  const timer = observeRuntimeTimers({ unref: true });
  await using held = physicalSdkScenario({ catalogHold: true });
  await using root = await createServerHarness({
    secretBoxKey: SECRET_BOX_TEST_KEY,
    sdkSpawn: held.spawn,
    startJobs: false,
    timers: timer.timers,
    logLevel: "warn",
  });
  const principal = await root.principalFor(root.ownerId);
  const key = await root.services.credentials.add({ principal, provider: "claude-sub", key: TOKEN });
  const cancel = new AbortController();
  let settled = false;
  const listing = root.services.connection
    .draftCatalogModels({ signal: cancel.signal, principal, providerId: "claude-sub", credentialId: key.id })
    .finally(() => {
      settled = true;
    });
  const discovery = await timer.next((window) => window.ms === DISCOVERY_WINDOW_MS, cancel.signal);
  expect(held.environments.map((env) => env[CLAUDE_OAUTH_TOKEN_ENV])).toEqual([TOKEN]);
  expect(settled).toBe(false);
  discovery.fire();
  // The listing gives up on the daemon, and its teardown is bounded by a window of its own.
  const teardown = await timer.next((window) => window.ms === TEARDOWN_WINDOW_MS, cancel.signal);
  expect(teardown.live()).toBe(true);

  const answer = await listing;
  expect(answer.listed).toBe(false);
  expect(JSON.stringify(answer)).toContain(`model discovery timed out after ${DISCOVERY_WINDOW_MS}ms`);
  const lines = root.observability.logLines(500).filter((line) => line.includes("turn teardown did not complete"));
  expect(lines).toHaveLength(1);
});
