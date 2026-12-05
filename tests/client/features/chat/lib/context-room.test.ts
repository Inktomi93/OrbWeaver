// @subject packages/client/src/features/chat/lib/context-room.ts
// The divider's budget line and the Preview's gloss follow the mechanism that counted the fit, so a measured figure and an
// estimate never read the same. Each case compares the readouts with one another, never with spelled copy.

import type { ContextFitPreview } from "@orb/contracts/chat";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import { contextFitLabel, countGloss, countName } from "#client/features/chat/lib/context-room.ts";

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

test("every count mechanism has its own name and its own gloss", () => {
  expect(new Set(TOKEN_COUNT_MECHANISMS.map(countName)).size).toBe(TOKEN_COUNT_MECHANISMS.length);
  expect(new Set(TOKEN_COUNT_MECHANISMS.map(countGloss)).size).toBe(TOKEN_COUNT_MECHANISMS.length);
});

test("the divider's budget line carries the name of the mechanism that counted it, on a known room and on an unknown window", () => {
  for (const fit of [FIT, { ...FIT, ceilingEstimated: true }]) {
    const lines = TOKEN_COUNT_MECHANISMS.map((countMechanism) => contextFitLabel({ ...fit, countMechanism }));
    expect(new Set(lines).size).toBe(TOKEN_COUNT_MECHANISMS.length);
    for (const mechanism of TOKEN_COUNT_MECHANISMS) {
      expect(contextFitLabel({ ...fit, countMechanism: mechanism })).toContain(countName(mechanism));
    }
  }
});
