// @subject packages/inference-next/src/backends/anthropic-messages/events.ts
// The SDK's Anthropic stream schema is a closed union, so an event type, a content block type or a delta type it does not
// model is a parse miss that fails the turn. A vendor adding one must not break a route (decision 18): the SDK never sees
// the frame, the turn completes and carries an `unmodelled_wire_field` warning naming the thing and the route, and the turn
// is refused only when it ended with no content. Each case streams the real bytes through the production executor, with
// only the provider's reply scripted.
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { textBlock } from "@orb/testkit/node/helpers";
import { ANSWER, cutAfter, ROUTE, turnOf, UNMODELLED, withinMessage } from "./unmodelled-events.fixtures.ts";

test.for(UNMODELLED)("an unmodelled $kind beside an answer is witnessed by name and route, and the turn completes", async (thing) => {
  const { turn, rejection } = await turnOf(withinMessage(thing.frames(true)));
  expect(rejection, "the SDK must not see the frame").toBeUndefined();
  expect(turn?.reply, "the answer the SDK did read survives the unread frame").toBe(ANSWER);
  expect(turn?.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toMatchObject([
    { key: thing.name, route: ROUTE },
  ]);
});

test.for(UNMODELLED)("a turn that ends with no content after an unmodelled $kind is refused naming it and the route", async (thing) => {
  const { turn, rejection } = await turnOf(withinMessage(thing.frames(false)));
  expect(turn, "the turn must not resolve empty with the frame dropped").toBeUndefined();
  expect(rejection?.kind).toBe("invalid");
  expect(rejection?.retryable).toBe(false);
  expect(rejection?.message).toContain(`the ${thing.kind} "${thing.name}" arrived on the ${ROUTE} route`);
});

// A stream cut after the screen withheld content it could not read: the SDK reads what is left as a plain truncation,
// which is retried into the same frame, so the turn is refused instead. A bare unmodelled event carried no content, so a
// cut after only that keeps the cut's own retry.
test.for([
  {
    what: "an unmodelled block that never closes",
    frames: [{ type: "content_block_start", index: 0, ["content_block"]: { type: "future_block" } }],
    kind: "content block type",
    name: "future_block",
  },
  {
    what: "an unmodelled delta",
    frames: [
      { type: "content_block_start", index: 0, ["content_block"]: { type: "text", text: "", citations: null } },
      { type: "content_block_delta", index: 0, delta: { type: "future_delta", payload: "x" } },
    ],
    kind: "delta type",
    name: "future_delta",
  },
  { what: "an unmodelled event that carried content", frames: [{ type: "future_event", payload: 1 }], kind: "event type", name: "future_event" },
] as const)("a stream that ends after $what is refused naming it and is not retried", async ({ frames, kind, name }) => {
  const { turn, rejection, requests } = await turnOf(cutAfter(frames));
  expect(turn, "the cut stream must not resolve").toBeUndefined();
  expect(rejection?.kind).toBe("invalid");
  expect(rejection?.retryable).toBe(false);
  expect(rejection?.message).toContain(`the ${kind} "${name}" arrived on the ${ROUTE} route`);
  expect(requests, "a redial would meet the same frame").toBe(1);
});

test("a stream that ends after a bare unmodelled event keeps the cut's retry", async () => {
  const { turn, rejection, requests } = await turnOf(cutAfter([{ type: "future_ping" }]));
  expect(turn).toBeUndefined();
  expect(rejection?.kind).toBe("truncated");
  expect(rejection?.retryable).toBe(true);
  expect(requests, "the cut was retried").toBeGreaterThan(1);
});

// Positive control: the same scripted service and the same harness on a tape of modelled events folds the turn with no
// witness, so the cases above are the unknown frames and not the harness failing on every stream.
test("the same service with modelled events folds the turn and witnesses nothing", async () => {
  const { turn, rejection } = await turnOf(withinMessage(textBlock(0, ANSWER)));
  expect(rejection).toBeUndefined();
  expect(turn?.reply).toBe(ANSWER);
  expect(turn?.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toEqual([]);
});
