// @subject tests/support/node/arbitraries/inference.ts
// A generator is only worth the property it feeds if its draws are legal and they MOVE: an invalid draw makes a
// round-trip assertion vacuous, and a constant one makes it redundant with the floor. Both halves are asserted here.
import { generationCapabilitySchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { generationCapabilities } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";

test("every drawn generation capability is a shape the schema accepts", () => {
  fc.assert(
    fc.property(generationCapabilities, (drawn) => {
      expect(generationCapabilitySchema.parse(drawn)).toEqual(drawn);
    }),
  );
});

test("the draws vary the leaves the record maps independently", () => {
  const windows = new Set<number>();
  const modalitySets = new Set<string>();
  fc.assert(
    fc.property(generationCapabilities, (drawn) => {
      windows.add(drawn.context.window);
      modalitySets.add(drawn.output.modalities.join("+"));
      // The one invariant the generator must never break: a window is a positive count.
      expect(drawn.context.window).toBeGreaterThan(0);
    }),
  );
  expect(windows.size, "the window leaf moves").toBeGreaterThan(1);
  expect(modalitySets.size, "the modality set moves").toBeGreaterThan(1);
});
