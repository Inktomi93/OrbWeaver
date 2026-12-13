// @subject packages/inference/src/backends/language-model/stream.ts
// @subject packages/inference/src/backends/agent-sdk/runner.ts
import type { Wire } from "@orb/contracts/inference";

import { CUSTOM_OPENAI_PROVIDER_ID, NORMALIZED_FINISH_REASONS, OPENAI_PROVIDER_ID, WIRE } from "@orb/contracts/inference";

import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { STREAM_CUT_WITHOUT_FINISH_PART } from "#inference/backends/language-model/stream.ts";

import type { ChatScript } from "./runtime.fixtures.ts";

import { CONFORMANCE_CHAT_ROUTES, cellTest, driveChat, settledProviderError } from "./runtime.fixtures.ts";

const DELTAS = ["Con", "form", "ance."];

const REPLY = DELTAS.join("");

const COMPLETE: ChatScript = { deltas: DELTAS, stop: "stop", tokensIn: 11, tokensOut: 7 };

function terminatedScript(wire: Wire): ChatScript {
  return wire === WIRE.anthropicMessages ? { ...COMPLETE, stop: "end_turn" } : COMPLETE;
}

for (const route of CONFORMANCE_CHAT_ROUTES) {
  const { wire } = route;
  cellTest(route, "chat", "the deltas the caller saw are the reply the record commits", async () => {
    const { deltas, turn } = await driveChat(route, { script: terminatedScript(wire) });
    expect(deltas.join(""), "streamed deltas").toBe(REPLY);
    expect(turn.reply, "committed reply").toBe(REPLY);
    expect(turn.usage.tokensIn, "tokensIn off the terminal frame").toBe(COMPLETE.tokensIn);
    expect(turn.usage.tokensOut, "tokensOut off the terminal frame").toBe(COMPLETE.tokensOut);
    expect(NORMALIZED_FINISH_REASONS, "finish is normalized").toContain(turn.finishReason);
  });

  cellTest(route, "chat", "a stream that ends WITHOUT its terminal frame fails closed (#1400)", async () => {
    // The assertion is on the RESOLUTION as much as on the rejection: "it resolved with an empty reply" IS
    // the defect, and a bare `.rejects.toThrow` accepts any rejection while saying nothing about a
    // resolution — which is the arm that ships a blank message as canon.
    const { error, value } = await settledProviderError(() => driveChat(route, { script: { ...terminatedScript(wire), stop: null } }));
    expect(value, "resolved a truncated stream instead of failing closed").toBeUndefined();
    // The kind names the cut on every wire, so a caller can retake the turn rather than blame the provider.
    expect(error?.kind, "truncated-stream error kind").toBe("truncated");
    expect(error?.retryable, "truncated-stream retryability").toBe(true);
  });

  cellTest(route, "chat", "a delta sink needs no chat room: a turn whose id an untyped consumer dropped still streams (4437)", async () => {
    const { deltas, rawDeltas, turn } = await driveChat(route, { script: terminatedScript(wire), omitChatIdAtRuntime: true });
    // The buddy's build step is exactly this turn: no room in it, and its text still reaches the caller's sink.
    expect(deltas.join(""), "deltas without a room").toBe(REPLY);
    // The provider-level chunk names no room; the one bus emit site that has one stamps it for a chat turn.
    expect(
      nonEmpty(rawDeltas).every((delta) => !("chatId" in delta)),
      "a delta names no room",
    ).toBe(true);
    // The provider result remains truthful and complete.
    expect(turn.reply).toBe(REPLY);
  });
}

test("openai-compat/chat-completions — the plain dialect's cut is truncated, not an unknown crash (#4523)", async () => {
  // The cells above drive the wire's FIRST row, the openrouter dialect, whose flush leaves a synthesized finish
  // the reducer already reads as a cut. The plain `@ai-sdk/openai-compatible` dialect ends the same way with no
  // finish reason, but its flush enqueues the SDK's sentinel as an ERROR part first; re-throwing that Error into
  // the HTTP classifier (which has no status to read) floors it to `unknown`, and the build ends `failed`. The
  // wire CAN tell: the SDK's own sentence names the end, so the reducer must classify it `truncated`.
  const { error, value } = await settledProviderError(() =>
    driveChat(
      { wire: WIRE.openaiCompat, api: "chat-completions" },
      { providerId: CUSTOM_OPENAI_PROVIDER_ID, script: { deltas: DELTAS, stop: null, tokensIn: 11, tokensOut: 7 } },
    ),
  );
  expect(value, "resolved a truncated stream instead of failing closed").toBeUndefined();
  expect(error?.kind, "a clean close with no terminal frame is a TRUNCATED turn").toBe("truncated");
  expect(error?.retryable, "a truncated turn may be retaken once").toBe(true);
  // The sentence is the SDK's, spelled here on purpose: the fold matches it by text, so an SDK rewording must red this case.
  expect(error?.message, "the operator reads the SDK's own verdict").toContain("Response stream ended without a finish reason.");
});

test("openai-compat/chat-completions — the OpenAI dialect's cut is truncated too, in the fold's own words", async () => {
  // `@ai-sdk/openai`'s chat model raises no sentinel: it ends a cut stream with a synthesized finish, which the reducer
  // already reads as a cut. The kind and retryability are the plain dialect's; only the sentence is ours.
  const { error, value } = await settledProviderError(() =>
    driveChat(
      { wire: WIRE.openaiCompat, api: "chat-completions" },
      { providerId: OPENAI_PROVIDER_ID, script: { deltas: DELTAS, stop: null, tokensIn: 11, tokensOut: 7 } },
    ),
  );
  expect(value, "resolved a truncated stream instead of failing closed").toBeUndefined();
  expect(error?.kind).toBe("truncated");
  expect(error?.retryable).toBe(true);
  expect(error?.message).toContain(STREAM_CUT_WITHOUT_FINISH_PART);
});
