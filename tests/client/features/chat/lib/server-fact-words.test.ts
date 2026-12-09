// @subject packages/client/src/features/chat/lib/server-fact-words.ts
// Each server fact reads in the client's own words: the fix is named from the label constants, so a server refusal that
// carries only the fact still reaches the user as an action, and a fix that would loosen the connection is never offered.

import { ADJUSTED_KNOB_NAMES } from "@orb/contracts/chat";
import { expect, test } from "@orb/testkit/node";
import {
  PARALLEL_CONTROL_REFUSED_LINE,
  ROLES_REFUSED_LINE,
  STOP_PARALLEL_CONTROL_NAME,
  STOP_SENDING_TOOLS_NAME,
  STRICTER_ROLES_NAMES,
  samplerRefusedLine,
  stopSendingSamplerName,
  TOOLS_REFUSED_LINE,
} from "#client/features/chat/lib/server-fact-copy.ts";
import { serverFactWords } from "#client/features/chat/lib/server-fact-words.ts";

test("a tools-off fact reads as the server refusing tools, with the fix that stops sending them", () => {
  expect(serverFactWords({ kind: "tools-off" })).toEqual({ fact: TOOLS_REFUSED_LINE, action: STOP_SENDING_TOOLS_NAME });
});

test("a roles fact is worded from the level it states, and a level that does not tighten offers no fix", () => {
  expect(serverFactWords({ kind: "roles", floor: "semi-strict" })).toEqual({ fact: ROLES_REFUSED_LINE, action: STRICTER_ROLES_NAMES["semi-strict"] });
  expect(serverFactWords({ kind: "roles", floor: "none" })).toBeNull();
});

test("a sampler and the parallel-calls fact are worded from their own labels", () => {
  const label = ADJUSTED_KNOB_NAMES.topK.label;
  expect(serverFactWords({ kind: "sampler", knob: "topK" })).toEqual({ fact: samplerRefusedLine(label), action: stopSendingSamplerName(label) });
  expect(serverFactWords({ kind: "parallel-control" })).toEqual({ fact: PARALLEL_CONTROL_REFUSED_LINE, action: STOP_PARALLEL_CONTROL_NAME });
});
