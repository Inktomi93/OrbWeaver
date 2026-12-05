// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The type half (`connection-capability-fact-model.test-d.ts`) holds the row tables to the leaf names; this half holds
// them to the runtime walk of the schemas, so a table believable to `tsc` and wrong at runtime still fails. Every
// table lists exactly the leaves the walk enumerates, and every row names its leaf with a key chain that sits under
// the fact it is filed under, never with a string.
import type { CapabilityBlockName } from "@orb/contracts/inference";
import { FACT_SPECS, LEAF_NAME_SEPARATOR, leafNameOf, leavesUnder, modelKindSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { CAPABILITY_ROWS } from "#client/features/credentials/lib/connection-capability-fact-model.ts";

type RowTable = Readonly<Record<string, readonly { readonly keys: unknown }[]>>;

/** The leaf names the runtime walk enumerates for a block, a closed set's members under the set's one fact. */
function walkedLeaves(block: CapabilityBlockName): ReadonlySet<string> {
  return new Set(leavesUnder(FACT_SPECS[block]).map((leaf) => leafNameOf(leaf.spec.keys)));
}

/** Every row in `table` that names its leaf with anything but a key chain under the fact it is filed under. */
function misfiled(block: CapabilityBlockName, table: RowTable): readonly string[] {
  return Object.entries(table).flatMap(([fact, rows]) =>
    rows.flatMap((row) => {
      const { keys } = row;
      const chain = Array.isArray(keys) && keys.every((key) => typeof key === "number" || (typeof key === "string" && !key.includes(".")));
      if (!chain) {
        return [`${fact}: ${JSON.stringify(keys)}`];
      }
      const [root, ...inner] = keys.map(String);
      const under = root === block && leafNameOf(inner.slice(0, fact.split(LEAF_NAME_SEPARATOR).length)) === fact;
      return under ? [] : [`${fact}: ${JSON.stringify(keys)}`];
    }),
  );
}

test.each(modelKindSchema.options)("the %s row table lists exactly the walked leaves", (block) => {
  const walked = walkedLeaves(block);
  expect(walked.size).toBeGreaterThan(0);
  expect(new Set(Object.keys(CAPABILITY_ROWS[block]))).toEqual(walked);
});

test.each(modelKindSchema.options)("every %s row names its leaf with a chain under its fact", (block) => {
  const table: RowTable = CAPABILITY_ROWS[block];
  expect(Object.values(table).flat().length).toBeGreaterThan(0);
  expect(misfiled(block, table)).toEqual([]);
});

test("a planted row with a dotted path, a mark key or another fact's chain is caught", () => {
  const planted: RowTable = {
    "context>window": [{ keys: "generation.context.window" }, { keys: ["generation", "context", "windowEstimated"] }, { keys: ["generation", "sampling"] }],
  };
  expect(misfiled("generation", planted)).toHaveLength(3);
  // The control: the same fact's real chain is not caught.
  expect(misfiled("generation", { "context>window": [{ keys: ["generation", "context", "window"] }] })).toEqual([]);
});
