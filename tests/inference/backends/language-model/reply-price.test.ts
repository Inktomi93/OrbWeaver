// @subject packages/inference/src/backends/language-model/result.ts
// A media or embedding reply records the cost the server reported; a reply the response cache answered with none reported
// cost nothing; any other reply with none reported has no price.
import type { ResponseCache } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { replyPriceOf, reportedCostOf } from "#inference/backends/language-model/result.ts";

const HIT: ResponseCache = { status: "hit", ageSeconds: 5, ttlSeconds: 300, sourceGenerationId: null };
const MISS: ResponseCache = { status: "miss", ageSeconds: null, ttlSeconds: null, sourceGenerationId: null };

test("a response-cache hit with no reported cost is priced at zero, with its detail", () => {
  expect(replyPriceOf(null, HIT)).toEqual({ costUsd: 0, costDetails: { totalUsd: 0 } });
});

test("a miss, or no cache status at all, with no reported cost has no price", () => {
  expect(replyPriceOf(null, MISS)).toBeNull();
  expect(replyPriceOf(null, undefined)).toBeNull();
});

test("a cost the server reported wins over the cache's zero", () => {
  const measured = reportedCostOf({ cost: 0.25 });
  expect(measured).not.toBeNull();
  expect(replyPriceOf(measured, HIT)).toBe(measured);
});
