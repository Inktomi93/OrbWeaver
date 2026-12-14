// @subject packages/contracts/src/inference/embed-space-facts.ts
// @subject packages/server/src/domain/embeddings/substrate/embed-space-facts.ts
// The move report compares recorded facts, so one state spelled two ways must not read as a change: a route that names
// the no-API sentinel and a generation that recorded no API are the same encoder, while a real API move is named.

import { ENCODER_IDENTITY_NO_API, spaceMoveSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { spaceMoveOf } from "#server/domain/embeddings/substrate/embed-space-facts.ts";

test("the no-API sentinel and an unrecorded API are one state, so neither reads as a change, while a real API move is named", () => {
  // A generation recorded the sentinel; one recorded nothing. Neither is a move.
  expect(spaceMoveOf({ api: ENCODER_IDENTITY_NO_API }, {})).toEqual({ recorded: true, moved: [] });
  expect(spaceMoveOf({}, { api: ENCODER_IDENTITY_NO_API })).toEqual({ recorded: true, moved: [] });
  // A real API on either side is a change, named with the API label.
  const toReal = spaceMoveOf({}, { api: "chat-completions" });
  expect(toReal.moved).toEqual([{ name: "API", before: null, after: "chat-completions", reason: expect.any(String) }]);
  const fromReal = spaceMoveOf({ api: "chat-completions" }, {});
  expect(fromReal.moved).toEqual([{ name: "API", before: "chat-completions", after: null, reason: expect.any(String) }]);
});

// A move whose earlier facts were never recorded has nothing to compare, so the wire refuses one that names a fact: the
// confirm would read a from value and "not recorded" side by side.
test("a move that recorded no facts names none, so the wire refuses one carrying a moved fact", () => {
  const fact = { name: "model", before: "embed-a", after: "embed-b", reason: "another model answers the same input with another vector" };
  expect(spaceMoveSchema.safeParse({ recorded: false, moved: [fact] }).success).toBe(false);
  expect(spaceMoveSchema.safeParse({ recorded: false, moved: [] }).success).toBe(true);
  expect(spaceMoveSchema.safeParse({ recorded: true, moved: [fact] }).success).toBe(true);
});
