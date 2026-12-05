// @subject packages/inference/src/backends/agent-sdk/env.ts
// The shipped package's column of the live API-key agent-sdk case
// (`tests/inference-next/live/agent-sdk-api-key.fixtures.ts` owns it). Tagged `live`, so only `E2E_LIVE=1` runs it.
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { LIVE_AGENT_SDK_TIMEOUT_MS, liveApiKeyTurn } from "../../inference-next/live/agent-sdk-api-key.fixtures.ts";

test("an API-key agent-sdk row signs in and answers one turn on the live service", { tags: ["live"], timeout: LIVE_AGENT_SDK_TIMEOUT_MS }, async ({ skip }) => {
  await expect(liveApiKeyTurn(createServerHarness, toChatRequest, skip)).resolves.toBeUndefined();
});
