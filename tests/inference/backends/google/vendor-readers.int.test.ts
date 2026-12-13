// @subject packages/inference/src/backends/google/refusal.ts
// @subject packages/inference/src/backends/wire/provider-metadata.ts
// What the Google wire reports that no field models is kept, not dropped: `usageMetadata.serviceTier` has no typed
// field, so the Google arm keeps the usage frame whole in its `raw` bag. The token counts read from the SAME frame
// prove it was on the wire and folded.

import { WIRE } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn } from "./chat-stream.fixtures.ts";

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
const TIERED_FINISH_FRAME = {
  candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12, serviceTier: "standard" },
};

test("a Google turn that reports a service tier keeps it in its arm's raw usage", async () => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, TIERED_FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  if (turn === undefined) {
    throw new Error("the tier-carrying turn did not resolve");
  }
  // Control: the same usage bag folded into the turn's token counts, so `serviceTier` rode the wire beside them.
  expect(turn.usage.tokensIn).toBe(9);
  expect(turn.usage.tokensOut).toBe(3);
  expect(turn.providerMetadata).toMatchObject({ wire: "google-generative-ai", raw: { usage: { serviceTier: "standard" } } });
  // The bag repeats the usage frame; the arm keeps it once.
  const raw = present(turn.providerMetadata?.wire === WIRE.googleGenerativeAi ? turn.providerMetadata.raw : undefined);
  expect(raw.metadata).not.toHaveProperty("usageMetadata");
});

const MAX_TOKENS_FINISH_FRAME = {
  candidates: [
    {
      content: { role: "model", parts: [{ text: "Cut." }] },
      finishReason: "MAX_TOKENS",
      continuationToken: "google-continuation-1",
    },
  ],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
};

test("a continuation token rides only a length cut, which is never a refusal", async () => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, MAX_TOKENS_FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  if (turn === undefined) {
    throw new Error("the length-cut turn did not resolve");
  }
  // The token's only reachable finish is a length cut: the turn says so and carries no refusal event.
  expect(turn.finishReason).toBe("length");
  expect(turn.events).not.toContainEqual(expect.objectContaining({ kind: "refusal" }));

  // Control: the SAME harness on a blocked finish does produce the refusal, so the empty list above is the
  // length cut's own shape and not a reader that never fires.
  const blocked = await googleChatTurn([
    TEXT_FRAME,
    {
      candidates: [{ finishReason: "SAFETY", safetyRatings: [{ category: "HARM_CATEGORY_HATE_SPEECH", probability: "HIGH", blocked: true }] }],
    },
  ]);
  expect(blocked.turn?.events.filter((event) => event.kind === "refusal")).toHaveLength(1);
});
