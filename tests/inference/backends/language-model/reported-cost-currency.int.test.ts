// @subject packages/inference/src/backends/language-model/result.ts
// A charge the usage frame reports is recorded as dollars only when it is in dollars. NanoGPT names the currency beside
// `usage.cost`, and reports `XNO` when a Nano balance paid (`docs/law/nanogpt-api-surface.md`, Chat Completions response).

import { NANOGPT_PROVIDER_ID } from "@orb/contracts/inference";
import type { ChatResult } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { OpenAiReply, RecordedRequest } from "@orb/testkit/node/helpers";
import { openAiServer, transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const CHARGE = 0.000_621;

async function turnReporting(usage: NonNullable<OpenAiReply["usage"]>): Promise<ChatResult> {
  const recorded: RecordedRequest[] = [];
  using server = openAiServer(recorded, () => ({ usage }));
  await using root = await createRuntimeRoot({ providerFetch: server.execute });
  const connection = await wireConnection(root, { task: "chat", providerId: NANOGPT_PROVIDER_ID, model: "vendor/chat-model" });
  return await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: {},
    systemPrompt: { static: "You are a fixture.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "Hello." }] }],
  });
}

test("a charge reported in XNO records no measured dollar cost, and the same charge in USD records it", async () => {
  const nano = await turnReporting({ prompt: 6191, completion: 4, vendor: { cost: CHARGE, currency: "XNO" } });
  expect(nano.usage.costProvenance).not.toBe("measured");
  expect(nano.usage.costUsd).not.toBe(CHARGE);

  const dollars = await turnReporting({ prompt: 6191, completion: 4, vendor: { cost: CHARGE, currency: "USD" } });
  expect(dollars.usage.costProvenance).toBe("measured");
  expect(dollars.usage.costUsd).toBe(CHARGE);
});
