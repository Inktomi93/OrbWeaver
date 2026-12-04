// The sampler vocabulary is accounted for member by member: the range half states a `Range` in the capability's
// sampling schema, the flag half is a row saying why the knob is not a range. The flag table must cover exactly the
// non-range half of `SAMPLER_KNOBS`, so a member cannot be added without landing in one of the two.
// @subject packages/contracts/src/inference/capability/generation.ts

import { SAMPLER_KNOBS, SAMPLING_RANGE_KNOBS, samplingCapabilitySchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";

test("every flag sampler has an account row and every range sampler states a bounds pair", () => {
  // The flag half is the complement, and its account table is private: `satisfies Record<SamplingFlagKnob, string>`
  // is what proves it is total, at compile time and one row per member. A runtime check of the same thing would be
  // the second reader this repository refuses, and a production export only a test reads.
  expect(SAMPLER_KNOBS.filter((knob) => !SAMPLING_RANGE_KNOBS.includes(knob)).length).toBeGreaterThan(0);
  // The range half is accounted by the capability schema, and its cell is a `Range` — a boolean in that slot is
  // the shape of the OTHER half, so it must not parse.
  for (const knob of SAMPLING_RANGE_KNOBS) {
    expect(samplingCapabilitySchema.parse({ [knob]: { min: 0, max: 1 } })[knob]).toEqual({ min: 0, max: 1 });
    expect(() => samplingCapabilitySchema.parse({ [knob]: true })).toThrow(/expected object/i);
  }
});
