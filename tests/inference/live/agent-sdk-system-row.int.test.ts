// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// The curated fact that Sonnet 5 takes a history system row on the agent-sdk wire, against the live service: the row
// seeds as the runtime's own system message after a user turn, and the service answers the turn instead of refusing the
// role. Tagged `live`, so only `E2E_LIVE=1` runs it; it spends a fraction of a cent.
import { toChatRequest } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "../roles/runtime.fixtures.ts";
import type { LiveAsk } from "./agent-sdk-api-key.fixtures.ts";
import { LIVE_AGENT_SDK_TIMEOUT_MS, liveApiKeyTurn } from "./agent-sdk-api-key.fixtures.ts";

const MODEL = "claude-sonnet-5";
const CANARY = "PELICAN";

test("Sonnet 5 answers a turn whose history holds a system row after a user turn", { tags: ["live"], timeout: LIVE_AGENT_SDK_TIMEOUT_MS }, async ({ skip }) => {
  const ask: LiveAsk = {
    model: MODEL,
    history: [
      { role: "user", content: [{ type: "text", text: "Hi." }] },
      { role: "system", content: `Reply only with the word ${CANARY}.` },
      { role: "assistant", content: [{ type: "text", text: "Hello." }] },
      { role: "user", content: [{ type: "text", text: "Say something." }] },
    ],
  };
  await expect(liveApiKeyTurn(createServerHarness, toChatRequest, skip, ask)).resolves.toEqual(expect.any(String));
});
