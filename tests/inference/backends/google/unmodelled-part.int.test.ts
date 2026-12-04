// @subject packages/inference/src/backends/google/frames.ts
// The Google GenerateContent stream's part vocabulary is an allowlist checked at the raw seam. The installed
// SDK's part cascade (`@ai-sdk/google@4.0.102`, `doStream`) ends without an `else`: a candidate part carrying
// none of the keys it models is stripped by the chunk schema and skipped by the transform, so a vendor that
// starts streaming a new content kind would lose it in silence — a turn whose reply simply omits that part.
// The seam refuses by name instead, and the route's label says which wire refused.
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn, rejected } from "./chat-stream.fixtures.ts";

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
const FINISH_FRAME = {
  candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
};

test("a candidate part carrying none of the modelled keys is a named refusal naming the route", async () => {
  const { rejection } = await googleChatTurn([
    TEXT_FRAME,
    { candidates: [{ content: { role: "model", parts: [{ futureContentKind: { payload: "x" } }] } }] },
    FINISH_FRAME,
  ]);
  const failure = rejected(rejection, "unmodelled part");
  expect(failure.kind).toBe("invalid");
  expect(failure.retryable).toBe(false);
  expect(failure.message).toMatch(/google chat \(gemini-3-flash\): the Google stream sent a content part carrying none of the modelled keys/u);
  expect(failure.message).toContain("futureContentKind");
});

// Positive control: the same scripted service and the same harness on a tape of modelled parts folds the
// turn, so the refusal above is the unknown part kind and not the harness failing on every stream.
test("the same service with modelled parts folds the turn", async () => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  expect(turn?.reply).toBe("Half.");
});
