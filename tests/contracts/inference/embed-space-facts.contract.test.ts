// @subject packages/contracts/src/inference/embed-space-facts.ts
// The move report compares recorded facts, so one state spelled two ways must not read as a change: a route that names
// the no-API sentinel and a generation that recorded no API are the same encoder, while a real API move is named.

import { ENCODER_IDENTITY_NO_API, spaceMoveOf } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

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
