// @subject packages/inference/src/backends/google/frames.ts
// The Google GenerateContent stream's part vocabulary is read at the raw seam. The installed SDK's part cascade
// (`@ai-sdk/google@4.0.133`, `doStream`) ends without an `else`: a candidate part carrying none of the keys it models is
// stripped by the chunk schema and skipped by the transform. A vendor that starts streaming a new content kind is
// WITNESSED instead of lost in silence: the turn completes with an `unmodelled_wire_field` warning naming the part's
// keys and the route, and is refused only when it ended with no content.
import { WARNING_CODE } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { googleChatTurn, rejected } from "./chat-stream.fixtures.ts";

const TEXT_FRAME = { candidates: [{ content: { role: "model", parts: [{ text: "Half." }] } }] };
const FUTURE_PART_FRAME = { candidates: [{ content: { role: "model", parts: [{ futureContentKind: { payload: "x" } }] } }] };
const FINISH_FRAME = {
  candidates: [{ content: { role: "model", parts: [] }, finishReason: "STOP" }],
  usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
};

test("a candidate part carrying none of the modelled keys is witnessed by its keys and the route, and the turn completes", async () => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, FUTURE_PART_FRAME, FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  expect(turn?.reply, "the answer the SDK did read survives the unread part").toBe("Half.");
  expect(turn?.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toMatchObject([
    { key: "futureContentKind", route: { provider: "google", api: "google-generative-ai" } },
  ]);
});

test("a turn that ends with no content after an unread part is refused naming the part and the route", async () => {
  const { rejection } = await googleChatTurn([FUTURE_PART_FRAME, FINISH_FRAME]);
  const failure = rejected(rejection, "unread answer part");
  expect(failure.kind).toBe("invalid");
  expect(failure.retryable).toBe(false);
  expect(failure.message).toMatch(
    /google chat \(gemini-3.8-flash\): the stream ended with no content after the content part "futureContentKind" arrived on the google google-generative-ai route/u,
  );
});

// The finish the vendor classified is never replaced by the witness: the cap already says why the turn has no content.
test("a turn the output cap ends with no content after an unread part reports the cap, with the part warned", async () => {
  const capped = {
    candidates: [{ content: { role: "model", parts: [] }, finishReason: "MAX_TOKENS" }],
    usageMetadata: { promptTokenCount: 9, candidatesTokenCount: 3, totalTokenCount: 12 },
  };
  const { turn, rejection } = await googleChatTurn([FUTURE_PART_FRAME, capped]);
  expect(rejection, "the cap explains the empty turn").toBeUndefined();
  expect(turn?.finishReason).toBe("length");
  expect(turn?.reply).toBe("");
  expect(turn?.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toMatchObject([
    { key: "futureContentKind", route: { provider: "google", api: "google-generative-ai" } },
  ]);
});

// Positive control: the same scripted service and the same harness on a tape of modelled parts folds the
// turn with no witness, so the warning above is the unknown part kind and not the harness failing on every stream.
test("the same service with modelled parts folds the turn and witnesses nothing", async () => {
  const { turn, rejection } = await googleChatTurn([TEXT_FRAME, FINISH_FRAME]);
  expect(rejection).toBeUndefined();
  expect(turn?.reply).toBe("Half.");
  expect(present(turn).events).not.toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.unmodelledWireField }));
});
