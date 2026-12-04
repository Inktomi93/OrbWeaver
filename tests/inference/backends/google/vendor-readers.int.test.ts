// @subject packages/inference/src/backends/google/refusal.ts
// A field with no destination must not LOOK read. Google reports `usageMetadata.serviceTier` on the finish bag,
// but the closed `VariantProviderMetadata` union (`packages/contracts/src/chat/messages.ts`) has no Google arm, so
// `wire/provider-metadata.ts` has nothing to build and a Google turn lands NO provider sidecar even when the bag
// carries a tier. The token counts read from the SAME bag prove the bag was on the wire and folded: the sidecar's
// absence is the table's `not read:` verdict, not a fixture that never sent the field.
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn } from "./chat-stream.fixtures.ts";

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
const TIERED_FINISH_FRAME = {
  candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12, serviceTier: "standard" },
};

test("a Google turn that reports a service tier lands no provider sidecar", async () => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, TIERED_FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  if (turn === undefined) {
    throw new Error("the tier-carrying turn did not resolve");
  }
  // Control: the same usage bag folded into the turn's token counts, so `serviceTier` rode the wire beside them.
  expect(turn.usage.tokensIn).toBe(9);
  expect(turn.usage.tokensOut).toBe(3);
  // Absence: no Google arm exists, so nothing lands here — exactly what the reader table says.
  expect(turn.providerMetadata).toBeUndefined();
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
  expect(turn.events.filter((event) => event.kind === "refusal")).toEqual([]);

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
