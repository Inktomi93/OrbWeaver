// The graph build's Node-side syntax work over a file whose lists grow: an array literal's elements, a module's functions,
// computed brand keys and a destructuring assignment's targets. The work is counted as calls into the native AST's list
// reads and child walks, counted on the classes themselves, so a scan of a list inside a per-node loop shows as a
// count that grows with the square of the list. The count over three sizes must grow linearly: the step from the middle
// size to the largest may cost at most `GROWTH` times the step before it, which doubles the list each time.
import { expect, test } from "@orb/testkit/tooling";
import type { SourceFile } from "@typescript/native/ast";
import { NativeWorld } from "../../../tooling/src/unwired/engine/native.ts";
import { GRAPH_SOURCE, graphScan } from "./_planted.ts";

const TIMEOUT = { timeout: 300_000 };
const SIZES = [60, 120, 240] as const;
// A doubled list doubles a linear count's step; a quadratic count's step grows four times.
const GROWTH = 2.6;

const LIST_READ = "at";
const CHILD_WALK = "forEachChild";

// A file whose every list holds `n` items.
function grown(n: number): string {
  const at = Array.from({ length: n }, (_, index) => index);
  return [
    "declare const x: number;",
    `export const rows = [${at.map(() => "x").join(", ")}];`,
    ...at.map((index) => `export function f${String(index)}(): number { return ${String(index)}; }`),
    ...at.map((index) => `declare const k${String(index)}: unique symbol;`),
    `export interface Branded { ${at.map((index) => `readonly [k${String(index)}]: true;`).join(" ")} }`,
    `let ${at.map((index) => `t${String(index)}`).join(", ")}: number;`,
    `[${at.map((index) => `{ v: t${String(index)} }`).join(", ")}] = rows;`,
  ].join("\n");
}

// The native AST's list and node classes, taken from a parse.
function nativeClasses(root: string): { readonly list: unknown; readonly node: unknown } {
  const [classes] = NativeWorld.readTexts(root, new Map([["probe.ts", "const a = 1;"]]), (source: SourceFile) => {
    const [first] = source.statements;
    const list: unknown = Object.getPrototypeOf(source.statements);
    const node: unknown = first === undefined ? undefined : Object.getPrototypeOf(first);
    return { list, node };
  }).values();
  if (classes === undefined) {
    throw new Error("the probe parse returned nothing");
  }
  return classes;
}

type Method = (...args: unknown[]) => unknown;

const isMethod = (value: unknown): value is Method => typeof value === "function";

// A stand-in for `original` that counts each call into `tally` and runs it.
const countingCalls = (tally: { calls: number }, original: Method) =>
  function (this: unknown, ...args: unknown[]): unknown {
    tally.calls += 1;
    return Reflect.apply(original, this, args);
  };

// Count every call of each method on its class while `run` runs; each method is restored after.
async function counted(targets: readonly (readonly [unknown, string])[], run: () => Promise<unknown>): Promise<number> {
  const tally = { calls: 0 };
  const saved = targets.map(([target, method]) => {
    const original: unknown = typeof target === "object" && target !== null ? Reflect.get(target, method) : undefined;
    if (typeof target !== "object" || target === null || !isMethod(original)) {
      throw new Error(`the native AST holds no method ${method}`);
    }
    return { target, method, original };
  });
  for (const { target, method, original } of saved) {
    Reflect.set(target, method, countingCalls(tally, original));
  }
  try {
    await run();
  } finally {
    for (const { target, method, original } of saved) {
      Reflect.set(target, method, original);
    }
  }
  return tally.calls;
}

test("the build's syntax work grows linearly with a file's lists", TIMEOUT, async ({ plantedTree }) => {
  const { list, node } = nativeClasses(await plantedTree({ "probe.ts": "" }));
  const costs: number[] = [];
  for (const size of SIZES) {
    const files = { [`${GRAPH_SOURCE}/grown.ts`]: grown(size) };
    costs.push(
      await counted(
        [
          [list, LIST_READ],
          [node, CHILD_WALK],
        ],
        () => graphScan(plantedTree, files),
      ),
    );
  }
  const [small = 0, middle = 0, large = 0] = costs;
  // the control: the work grows at all, so the counters count the walk
  expect(middle).toBeGreaterThan(small);
  expect(large - middle).toBeLessThanOrEqual(GROWTH * (middle - small));
});
