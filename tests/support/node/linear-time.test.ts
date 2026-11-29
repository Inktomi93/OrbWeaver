// A growth read lets a linear subject through and refuses a quadratic one, whatever speed the machine runs at.
// @subject tests/support/node/linear-time.ts

import { readLinearTime } from "@orb/testkit/node/helpers";
import { expect, test } from "vitest";

const buildText = (units: number): string => "a".repeat(units);

function walkOnce(body: string): number {
  let sum = 0;
  for (let at = 0; at < body.length; at += 1) {
    sum += body.charCodeAt(at);
  }
  return sum;
}

// Each character is compared with every character after it: the shape of a scan that restarts at each marker.
function walkPairs(body: string): number {
  let sum = 0;
  for (let at = 0; at < body.length; at += 1) {
    for (let after = at + 1; after < body.length; after += 1) {
      sum += body.charCodeAt(at) - body.charCodeAt(after);
    }
  }
  return sum;
}

test("a subject that reads each character once stays inside the allowance", () => {
  const read = readLinearTime(buildText, walkOnce, 8_000_000);
  expect(read.largeMs).toBeLessThan(read.allowedMs);
});

// The planted quadratic is the cost of the case: about half a second alone, several times that on a loaded box.
test("a subject that reads every pair of characters exceeds the allowance", { tags: ["slow"] }, () => {
  const read = readLinearTime(buildText, walkPairs, 12_000);
  expect(read.largeMs).toBeGreaterThan(read.allowedMs);
});
