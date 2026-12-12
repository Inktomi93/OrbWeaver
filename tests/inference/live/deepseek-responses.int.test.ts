// @subject packages/inference/src/backends/openai-compat/responses.ts
// The revived `/responses` protocol against the live DeepSeek service through the composed root — the
// money path the deterministic fetch-seam suite cannot prove: the vendor's REAL `response.reasoning_text.*`
// dialect folding into reasoning deltas, and a forced tool round with thinking off. Tagged `live`, so only
// `E2E_LIVE=1` runs it, and it skips naming the keys it looked for when none is set. It spends fractions of a cent.

import { toolInputOf } from "@orb/kit/json-schema";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, noKeyReason, resolveHost } from "./live-key.fixtures.ts";

const KEY_NAMES = keyNamesOf("deepseek", true);
const KEY = keyFromNames(KEY_NAMES);
const LIVE_TIMEOUT_MS = 240_000;

test("a live reasoned turn folds the vendor's raw reasoning dialect into reasoning deltas", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({ skip }) => {
  if (KEY === null) {
    return skip(noKeyReason("DeepSeek", KEY_NAMES));
  }
  await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "deepseek",
    model: "deepseek-flash",
    api: "responses",
    key: KEY,
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: { effort: "high", maxOutputTokens: 600 },
    systemPrompt: { static: "Show the multiplication, then state the product.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "What is 17*23? Think it through." }] }],
  });
  // The vendor streams `response.reasoning_text.delta` frames the SDK models only as summary events;
  // non-empty reasoning text on the result means the dialect rewriter folded the real stream.
  expect(turn.reasoning.length).toBeGreaterThan(0);
  expect(turn.appliedEffort).toBe("high");
  expect(turn.reply).toContain("391");
  expect(turn.usage.tokensIn).toBeGreaterThan(0);
  expect(turn.usage.tokensOut).toBeGreaterThan(0);
});

test("a live forced-tool round rides `effort: none` and returns the vendor's call (thinking-off makes the required choice legal)", {
  tags: ["live"],
  timeout: LIVE_TIMEOUT_MS,
}, async ({ skip }) => {
  if (KEY === null) {
    return skip(noKeyReason("DeepSeek", KEY_NAMES));
  }
  await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: "deepseek",
    model: "deepseek-flash",
    api: "responses",
    key: KEY,
  });
  const turn = await root.app.runtime.executor.runChatTurn({
    connection: transcriptConnection(connection),
    signal: new AbortController().signal,
    params: { effort: "none", maxOutputTokens: 300 },
    systemPrompt: { static: "Use the tool for any weather question.", dynamic: "" },
    history: [{ role: "user", content: [{ type: "text", text: "What is the weather in Oslo?" }] }],
    tools: [
      {
        type: "function",
        name: "get_weather",
        description: "Weather for a city.",
        inputSchema: present(toolInputOf({ type: "object", properties: { city: { type: "string" } }, required: ["city"] })),
      },
    ],
    toolChoice: { type: "required" },
  });
  const call = turn.toolCalls?.[0];
  expect(call?.name).toBe("get_weather");
  expect(JSON.stringify(call?.arguments)).toContain("Oslo");
});
