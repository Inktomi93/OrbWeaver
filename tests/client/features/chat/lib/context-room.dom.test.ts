// @subject packages/client/src/features/chat/lib/context-room.ts
// The divider's budget line and the Preview's gloss follow the mechanism that counted the fit, so a measured figure and an
// estimate never read the same. Each case compares the readouts with one another, never with spelled copy.

import { REPORTED_CONTEXT_FILL_LABEL, TOKEN_COUNT_WORDS } from "@orb/client/lib";
import type { ContextFitPreview } from "@orb/contracts/chat";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import { contextFitSegments } from "#client/features/chat/lib/context-room.ts";

const FIT: ContextFitPreview = {
  boundaryMessageId: null,
  usedTokens: 12_000,
  ceilingTokens: 32_000,
  ceilingEstimated: false,
  countMechanism: "endpoint",
  reserveOutputTokens: 1000,
  limit: { kind: "window", tokens: 34_000, source: "advertised" },
  compactSummary: null,
};

test("every count mechanism has its own label, its own gloss and its own note", () => {
  for (const field of ["label", "gloss", "note"] as const) {
    expect(new Set(TOKEN_COUNT_MECHANISMS.map((mechanism) => TOKEN_COUNT_WORDS[mechanism][field])).size).toBe(TOKEN_COUNT_MECHANISMS.length);
  }
});

test("the divider's budget line carries the label of the mechanism that counted it, on a known room and on an unknown window", () => {
  for (const fit of [FIT, { ...FIT, ceilingEstimated: true }]) {
    const lines = TOKEN_COUNT_MECHANISMS.map((countMechanism) => contextFitSegments({ ...fit, countMechanism }, null));
    expect(new Set(lines.map((segments) => segments.join(" · "))).size).toBe(TOKEN_COUNT_MECHANISMS.length);
    for (const mechanism of TOKEN_COUNT_MECHANISMS) {
      expect(contextFitSegments({ ...fit, countMechanism: mechanism }, null)).toContain(TOKEN_COUNT_WORDS[mechanism].label);
    }
  }
});

test("a fill the runtime reported replaces the fit's count on the divider and says so; without one the line keeps the estimate", () => {
  const reported = contextFitSegments({ ...FIT, countMechanism: "quad-chars" }, { used: 54_321, window: 200_000 });
  expect(reported).toContain(REPORTED_CONTEXT_FILL_LABEL);
  expect(reported).not.toContain(TOKEN_COUNT_WORDS["quad-chars"].label);
  expect(reported[0]).toBe("54,321 of 200,000");
  const estimated = contextFitSegments({ ...FIT, countMechanism: "quad-chars" }, null);
  expect(estimated).toContain(TOKEN_COUNT_WORDS["quad-chars"].label);
  expect(estimated).not.toContain(REPORTED_CONTEXT_FILL_LABEL);
});
