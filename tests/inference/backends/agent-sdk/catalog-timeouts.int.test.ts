// @subject packages/inference/src/backends/agent-sdk/catalog.ts
// The model listing asks a held daemon through the SDK's control channel, bounded by a discovery deadline, and tears its
// query down under a teardown deadline of its own. The SDK's control request has no timeout of its own, so a daemon that
// stops answering holds the listing or its teardown for as long as it lives. The scripted child stops answering at the step
// each case names, so the listing waits on the runtime's timers: the case reads each window the root asks for, by its
// length, and fires it by hand.
import { CLAUDE_OAUTH_TOKEN_ENV } from "@orb/contracts/preset";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import {
  DISCOVERY_STEP,
  DISCOVERY_TIMEOUT_MS,
  INTERRUPT_TIMEOUT_MS,
  stepTimedOutMessage,
  TEARDOWN_INCOMPLETE_MESSAGE,
  TEARDOWN_STEP,
} from "#inference/backends/agent-sdk/catalog-copy.ts";
import { createServerHarness, observeRuntimeTimers } from "../../roles/runtime.fixtures.ts";

// A synthetic token of the real shape: the controlled daemon sees exactly this value, so it cannot be an env read.
// ast-grep-ignore: ts-hardcoded-secret
const TOKEN = "sk-ant-oat01-0123456789abcdef0123456789abcdef";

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
  const discovery = await timer.next((window) => window.ms === DISCOVERY_TIMEOUT_MS, cancel.signal);
  expect(held.environments.map((env) => env[CLAUDE_OAUTH_TOKEN_ENV])).toEqual([TOKEN]);
  expect(settled).toBe(false);
  discovery.fire();
  // The listing gives up on the daemon, and its teardown is bounded by a window of its own.
  const teardown = await timer.next((window) => window.ms === INTERRUPT_TIMEOUT_MS, cancel.signal);
  expect(teardown.live()).toBe(true);

  const answer = await listing;
  expect(answer.listed).toBe(false);
  expect(JSON.stringify(answer)).toContain(stepTimedOutMessage(DISCOVERY_STEP, DISCOVERY_TIMEOUT_MS));
  const lines = root.observability.logLines(500).filter((line) => line.includes(TEARDOWN_INCOMPLETE_MESSAGE));
  expect(lines).toHaveLength(1);
});

test("a daemon that listed its models and then never answers the teardown is let go at the teardown deadline, and the listing still answers", {
  tags: "slow",
}, async () => {
  const timer = observeRuntimeTimers({ unref: true });
  await using held = physicalSdkScenario({
    models: [{ value: "sonnet", resolvedModel: "claude-sonnet-4-5", displayName: "Sonnet", description: "listed" }],
    interruptHold: true,
  });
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
  const listing = root.services.connection.draftCatalogModels({ signal: cancel.signal, principal, providerId: "claude-sub", credentialId: key.id });
  const teardown = await timer.next((window) => window.ms === INTERRUPT_TIMEOUT_MS, cancel.signal);
  // The daemon answered the listing, so the discovery window was disarmed and only the teardown's is live.
  expect(root.observability.logLines(500).filter((line) => line.includes(TEARDOWN_INCOMPLETE_MESSAGE))).toEqual([]);
  teardown.fire();

  const answer = await listing;
  expect(answer).toMatchObject({ listed: true, models: [{ id: "sonnet" }] });
  const lines = root.observability.logLines(500).filter((line) => line.includes(TEARDOWN_INCOMPLETE_MESSAGE));
  expect(lines).toHaveLength(1);
  expect(lines[0]).toContain(stepTimedOutMessage(TEARDOWN_STEP, INTERRUPT_TIMEOUT_MS));
});
