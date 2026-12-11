// @subject packages/client/src/lib/word-risk.ts
// Only a ban or a strong push-down puts a phrase at risk: the strong end starts at -10, so -10 warns and -9 does not.

import { WORD_EFFECT_BAN } from "@orb/contracts/word-lists";
import { expect, test } from "@orb/testkit/node";
import { isRiskyEffect, riskyEntriesOf } from "#client/lib/word-risk.ts";

const COMMON = "because";

test("a push-down at -10 is strong enough to warn, and one at -9 is not", () => {
  expect(riskyEntriesOf([COMMON], -10)).toStrictEqual([{ phrase: COMMON, risk: "common" }]);
  expect(riskyEntriesOf([COMMON], -9)).toStrictEqual([]);
});

test("a ban is always risky, and a boost never is", () => {
  expect(isRiskyEffect(WORD_EFFECT_BAN)).toBe(true);
  expect(isRiskyEffect(10)).toBe(false);
});
