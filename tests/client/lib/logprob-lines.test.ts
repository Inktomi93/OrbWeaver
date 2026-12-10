// @subject packages/client/src/lib/logprob-lines.ts
// A scored token's line names the chosen token once, lists only the other choices, and never prints a negative zero.

import { logprobLine } from "@orb/client/lib";
import { expect, test } from "@orb/testkit/node";

test("the chosen token is not listed again among the alternatives it was weighed against", () => {
  const line = logprobLine({
    token: " seemed",
    logprob: Math.log(0.259),
    top: [
      { token: " seemed", logprob: Math.log(0.259) },
      { token: " breathed", logprob: Math.log(0.178) },
    ],
  });
  expect(line).toContain('also " breathed" 17.8%');
  expect(line.match(/seemed/gu)).toHaveLength(1);
});

test("a token whose only top choice is itself has no alternatives clause", () => {
  expect(logprobLine({ token: "a", logprob: -0.5, top: [{ token: "a", logprob: -0.5 }] })).not.toContain("also");
});

test("a score that rounds to zero prints as zero, not as a negative zero", () => {
  const line = logprobLine({ token: "a", logprob: -0.001, top: [] });
  expect(line).toContain("(0.00)");
  expect(line).not.toContain("-0.00");
});
