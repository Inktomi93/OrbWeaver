// A part the export writes reads back as the same part (D362): every field the export put in the file is a field the
// restore reads, over the emitter's whole input space rather than a chosen fixture. The export is not canonical on its
// first write — the zod strict object reads keys in shape order and its transform appends the header last — so the
// property pins what the restore owes: the VALUE survives the read, and every export after the first is byte-identical
// to the one before it.
//
// Red: a parse transform that drops a carried field (the agent part's reactions), so the value read back is no longer
// the part the export wrote.
// @subject packages/server/src/primitives/serde/buddy/index.ts

import { FROZEN_AT_MS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { BuiltBuddyPart } from "@orb/testkit/node/arbitraries";
import { buddyParts, builtPartOf } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { buildBuddyPart, parseBuddyPart } from "#server/primitives/serde/buddy/index.ts";

const RESTORED_AT = FROZEN_AT_MS;

/** The current-version value of a parse result. A failure names the reason the export's own bytes did not read back,
 *  so a broken restore fails the case instead of narrowing to a stale value. */
function restoredPart(result: ReturnType<typeof parseBuddyPart>): BuiltBuddyPart {
  if (!result.ok) {
    throw new Error(`the export's own bytes did not read back: ${result.reason}`);
  }
  return builtPartOf(result.value);
}

test("a generated part reads back as the part the export wrote, and every later export is byte-identical", () => {
  fc.assert(
    fc.property(buddyParts, (part) => {
      const first = buildBuddyPart(part);
      // The value's key order is not the file's, and is not the property: every field the export wrote is here, with
      // the value it wrote.
      const restored = restoredPart(parseBuddyPart(first, RESTORED_AT));
      expect(restored).toEqual(part);

      // From the first read on, the export is a fixed point: writing the read of an export reproduces that export's
      // exact bytes, so a restore hands the next export a stable file.
      const second = buildBuddyPart(restored);
      expect(buildBuddyPart(restoredPart(parseBuddyPart(second, RESTORED_AT)))).toStrictEqual(second);
    }),
  );
});
