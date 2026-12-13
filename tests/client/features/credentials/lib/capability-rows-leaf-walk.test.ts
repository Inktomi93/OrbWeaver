// @subject packages/client/src/features/credentials/lib/connection-capability-fact-model.ts
// The type half (`connection-capability-fact-model.test-d.ts`) holds the row tables to the block's facts; this half holds
// them to the runtime walk of the schemas, so a table believable to `tsc` and wrong at runtime still fails. Every
// table lists exactly the leaves the walk enumerates, nested by their keys, and every row names its leaf with a key
// chain that sits under the fact it is filed under, never with a string.
import type { CapabilityBlockName } from "@orb/contracts/inference";
import { FACT_SPECS, leavesUnder, modelKindSchema, sameKeys } from "@orb/contracts/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { CAPABILITY_ROWS } from "#client/features/credentials/lib/connection-capability-fact-model.ts";

/** A row table or one of its levels: a fact's row list, or a level keyed by the next key of its facts. */
type RowTree = readonly { readonly keys: unknown }[] | { readonly [key: string]: RowTree };

/** One fact the table files rows under: the fact's keys and its rows. */
interface Filed {
  readonly fact: readonly string[];
  readonly rows: readonly { readonly keys: unknown }[];
}

function isRowList(tree: RowTree): tree is Filed["rows"] {
  return Array.isArray(tree);
}

function filedUnder(tree: RowTree, prefix: readonly string[] = []): readonly Filed[] {
  if (isRowList(tree)) {
    return [{ fact: prefix, rows: tree }];
  }
  return Object.entries(tree).flatMap(([key, level]) => filedUnder(level, [...prefix, key]));
}

/** Every row in `tree` that names its leaf with anything but a key chain under the fact it is filed under. */
function misfiled(block: CapabilityBlockName, tree: RowTree): readonly string[] {
  return filedUnder(tree).flatMap(({ fact, rows }) =>
    rows.flatMap((row) => {
      const { keys } = row;
      const chain = Array.isArray(keys) && keys.every((key) => typeof key === "number" || (typeof key === "string" && !key.includes(".")));
      if (!chain) {
        return [`${fact.join(" ")}: ${JSON.stringify(keys)}`];
      }
      const [root, ...inner] = keys.map(String);
      const under = root === block && sameKeys(inner.slice(0, fact.length), fact);
      return under ? [] : [`${fact.join(" ")}: ${JSON.stringify(keys)}`];
    }),
  );
}

test.each(modelKindSchema.options)("the %s row table lists exactly the walked leaves", (block) => {
  // A closed set's members walk under the set's one fact, so the walk names that fact once per member.
  const everyWalk = leavesUnder(FACT_SPECS[block]).map((leaf) => leaf.spec.keys);
  const walked = everyWalk.filter((keys, index) => everyWalk.findIndex((other) => sameKeys(other, keys)) === index);
  const filed = filedUnder(CAPABILITY_ROWS[block]).map(({ fact }) => fact);
  expect(walked.length).toBeGreaterThan(0);
  expect(nonEmpty(filed).filter((fact) => !walked.some((keys) => sameKeys(keys, fact)))).toEqual([]);
  expect(nonEmpty(walked).filter((keys) => !filed.some((fact) => sameKeys(keys, fact)))).toEqual([]);
  expect(filed).toHaveLength(walked.length);
});

test.each(modelKindSchema.options)("every %s row names its leaf with a chain under its fact", (block) => {
  const tree: RowTree = CAPABILITY_ROWS[block];
  expect(filedUnder(tree).flatMap(({ rows }) => rows).length).toBeGreaterThan(0);
  expect(misfiled(block, tree)).toEqual([]);
});

test("a planted row with a dotted path, a mark key or another fact's chain is caught", () => {
  const planted: RowTree = {
    context: { window: [{ keys: "generation.context.window" }, { keys: ["generation", "context", "windowEstimated"] }, { keys: ["generation", "sampling"] }] },
  };
  expect(misfiled("generation", planted)).toHaveLength(3);
  // The control: the same fact's real chain is not caught.
  expect(misfiled("generation", { context: { window: [{ keys: ["generation", "context", "window"] }] } })).toEqual([]);
});
