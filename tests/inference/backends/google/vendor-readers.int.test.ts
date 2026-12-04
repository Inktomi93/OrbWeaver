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
