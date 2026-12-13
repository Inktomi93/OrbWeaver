// @subject packages/inference/src/backends/language-model/result.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
// @subject packages/inference/src/backends/language-model/stream.ts
// @subject packages/inference/src/backends/google/chat.ts
import type { TokenProvenance } from "@orb/contracts/chat";
import { TOKEN_PROVENANCES } from "@orb/contracts/chat";
import type { ChatApi, UnpricedReason, Wire } from "@orb/contracts/inference";
import { unpricedReasonOf, WIRE } from "@orb/contracts/inference";

import { expect, test } from "@orb/testkit/node";

import type { ChatScript } from "./runtime.fixtures.ts";

import { CONFORMANCE_CHAT_ROUTES, CONTEXT_WINDOW, cellTest, driveChat, MAX_OUTPUT_TOKENS, meteredFor } from "./runtime.fixtures.ts";

const COST_BEARING: ChatScript = { deltas: ["ok"], stop: "stop", tokensIn: 1000, tokensOut: 500, costUsd: 0.0042 };

function scriptFor(wire: Wire): ChatScript {
  return wire === WIRE.anthropicMessages ? { ...COST_BEARING, stop: "end_turn" } : COST_BEARING;
}

for (const route of CONFORMANCE_CHAT_ROUTES) {
  cellTest(route, "chat", "the normalized ChatUsage core is complete and its provenance is honest", async () => {
    const { turn } = await driveChat(route, { script: scriptFor(route.wire), pricing: true });
    const usage = turn.usage;

    // U3 — the core.
    expect(usage.tokensIn, "tokensIn off the terminal frame").toBe(COST_BEARING.tokensIn);
    expect(usage.tokensOut, "tokensOut off the terminal frame").toBe(COST_BEARING.tokensOut);
    expect(usage.cacheReadTokens, "a wire reporting no cache has 0, never unknown").toBe(0);
    expect(usage.cacheWriteTokens, "a wire reporting no cache has 0, never unknown").toBe(0);
    expect(usage.contextWindow, "the caller-filled context window").toBe(CONTEXT_WINDOW);
    expect(usage.maxOutputTokens, "the caller-filled output cap").toBe(MAX_OUTPUT_TOKENS);
    expect(TOKEN_PROVENANCES, "provenance is inside the closed vocabulary").toContain(usage.costProvenance);

    // U1 — spelled as the forbidden pair so it asserts on every wire rather than only on the ones that
    // happen to reach `measured`.
    expect(
      usage.costProvenance === "measured" && !meteredFor(route),
      "a NON-metered wire reported its cost as `measured` — a notional price can never be an invoice",
    ).toBe(false);

    // U2 — a cost-bearing turn on a priced row records a figure, and a priced cost carries no unpriced reason.
    expect(usage.costUsd, "a cost-bearing turn records a cost").not.toBeNull();
    expect(unpricedReasonOf(usage.costDetails), "a priced cost never carries an unpriced reason").toBeNull();
  });
}

// The model id a server reports serving, with a credential-shaped run inside it: a server that echoes what it was sent.
const SERVED_MODEL = "served-model-7";
const ECHOED_KEY = ["sk", "served", "0".repeat(16)].join("-");

for (const route of CONFORMANCE_CHAT_ROUTES) {
  cellTest(route, "chat", "the served model the server reports reaches the usage with a credential it carries scrubbed out", async () => {
    const { turn } = await driveChat(route, { script: { ...scriptFor(route.wire), servedModel: `${SERVED_MODEL} ${ECHOED_KEY}` } });
    // The route's own word survives, so a scrub that blanked the field, or a route that read none, fails here.
    expect(turn.usage.servedModel).toContain(SERVED_MODEL);
    expect(turn.usage.servedModel).not.toContain(ECHOED_KEY);
  });
}

const CACHED = { deltas: ["ok"], stop: "stop", tokensIn: 18_580, tokensOut: 20, cacheRead: 18_568 } satisfies ChatScript;

for (const route of CONFORMANCE_CHAT_ROUTES) {
  cellTest(route, "chat", "tokensIn is the whole prompt, so the cache read is a part of it", async () => {
    const script = route.wire === WIRE.anthropicMessages ? { ...CACHED, stop: "end_turn" } : CACHED;
    const { turn } = await driveChat(route, { script });
    expect(turn.usage.tokensIn).toBe(CACHED.tokensIn);
    expect(turn.usage.cacheReadTokens).toBe(CACHED.cacheRead);
  });
}

// The wires DIFFER here for individually correct reasons, and recording that is the point: a suite that only
// proved "they all agree" would have nothing to say about the one axis where agreeing would itself be the defect.
// One case per route, so each composed root and drive is billed to its own case; the chat-completions case observing
// `measured` while the others observe `estimated` is itself the proof that the suite can see both arms.
const COST_PROVENANCE_ARMS = {
  // OpenRouter reports a real charge on its own accounting channel — a metered figure, so `measured` wins
  // over the row's pricing.
  "chat-completions": "measured",
  // The `/responses` protocol has no cost channel; the row's pricing × tokens is the honest arm.
  responses: "estimated",
  // The direct Anthropic wire has NO cost channel; the row's shipped pricing × tokens is the honest arm.
  "anthropic-messages": "estimated",
  "google-generative-ai": "estimated",
  // The subscription: the SDK computes what the turn WOULD have billed at API prices. No invoice exists,
  // so it is `estimated` BY RULING even though a number is present (`contracts/inference/usage.ts`).
  "agent-sdk": "estimated",
} as const satisfies Record<ChatApi, TokenProvenance>;

for (const route of CONFORMANCE_CHAT_ROUTES) {
  const arm: TokenProvenance = COST_PROVENANCE_ARMS[route.api];
  test(`${route.wire}/${route.api} reaches the ${arm} cost-provenance arm on a cost-bearing turn — an observation, not a roster`, async () => {
    const { turn } = await driveChat(route, { script: scriptFor(route.wire), pricing: true });
    expect(turn.usage.costProvenance).toBe(arm);
  });
}

// The other direction of U2: a turn that reports no cost on a row with no shipped price records none, and says why. The
// direct Anthropic row ships a curated price and the subscription reports its own notional figure, so those two price.
const UNPRICED_OUTCOME = {
  "chat-completions": { costProvenance: "unrecorded", reason: "no-price" },
  responses: { costProvenance: "unrecorded", reason: "no-price" },
  "anthropic-messages": { costProvenance: "estimated", reason: null },
  "google-generative-ai": { costProvenance: "unrecorded", reason: "no-price" },
  "agent-sdk": { costProvenance: "estimated", reason: null },
} as const satisfies Record<ChatApi, { readonly costProvenance: TokenProvenance; readonly reason: UnpricedReason | null }>;

for (const route of CONFORMANCE_CHAT_ROUTES) {
  const outcome = UNPRICED_OUTCOME[route.api];
  cellTest(route, "chat", `a turn reporting no cost on ${outcome.reason === null ? "a priced" : "an unpriced"} row is ${outcome.costProvenance}`, async () => {
    const { costUsd, costProvenance, costDetails } = (await driveChat(route, { script: { ...scriptFor(route.wire), costUsd: undefined } })).turn.usage;
    expect({ costProvenance, reason: unpricedReasonOf(costDetails), recorded: costUsd !== null }).toEqual({
      costProvenance: outcome.costProvenance,
      reason: outcome.reason,
      recorded: outcome.reason === null,
    });
  });
}
