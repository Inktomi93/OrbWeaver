import { expect, test } from "@orb/testkit/tooling";
import { UsageError } from "../../../tooling/src/floor/cli/run-tool.ts";
import { applyEdits, foldJsonLines, parsePlan, refusalsOf, specifiersOf } from "../../../tooling/src/package-swap/index.ts";

const NAMES = { retire: "p", adopt: "p-next" } as const;

test("a workflow that exits clean still refuses every file its stream logs at error level, first line only", () => {
  const stream = [
    "Workflow started 1",
    JSON.stringify({ seq: 0, level: "info", event: "log", msg: "Starting workflow run 1" }),
    JSON.stringify({ seq: 1, level: "error", event: "log", msg: "Failed to execute codemod on a.ts: the swap cannot decide 1 site(s)\n    at codemod (x.ts)" }),
    JSON.stringify({ seq: 2, level: "info", event: "step_end", outcome: "success" }),
    "Workflow completed in 1.0s",
  ].join("\n");
  expect(refusalsOf(stream)).toEqual(["Failed to execute codemod on a.ts: the swap cannot decide 1 site(s)"]);
  expect(refusalsOf(stream.replace('"error"', '"info"'))).toEqual([]);
});

test("a JSON line the rename makes equal to another replaces it, and a line naming neither package stays", () => {
  const manifest = [
    '  "imports": {',
    '    "#p-next/*": "./packages/p-next/src/*",',
    '    "#p/*": "./packages/p/src/*",',
    '    "#q/*": "./packages/q/src/*"',
    "  }",
  ].join("\n");
  expect(foldJsonLines(manifest, NAMES)).toBe(['  "imports": {', '    "#p/*": "./packages/p/src/*",', '    "#q/*": "./packages/q/src/*"', "  }"].join("\n"));
});

test("a retired line that ended its block hands the block's end to the line that replaces it", () => {
  const references = ['  "references": [', '    { "path": "./packages/p-next/tsconfig.json" },', '    { "path": "./packages/p/tsconfig.json" }', "  ]"].join(
    "\n",
  );
  expect(foldJsonLines(references, NAMES)).toBe(['  "references": [', '    { "path": "./packages/p/tsconfig.json" }', "  ]"].join("\n"));
});

test("a JSON line with no retired twin is renamed in place", () => {
  expect(foldJsonLines('{ "name": "@orb/p-next", "next": "p-nextgen" }', NAMES)).toBe('{ "name": "@orb/p", "next": "p-nextgen" }');
});

test("a planned edit applies once and refuses text it finds zero or two times", () => {
  const read = (): string => "const a = seam ?? factory;\nconst b = seam ?? factory;\n";
  const edit = { file: "a.ts", find: "const a = seam ?? factory;", replace: "const a = factory;", reason: "the seam goes" };
  expect(applyEdits([edit], read).get("a.ts")).toBe("const a = factory;\nconst b = seam ?? factory;\n");
  expect(() => applyEdits([{ ...edit, find: "seam ?? factory" }], read)).toThrow(
    new UsageError("a.ts: planned edit (the seam goes) finds its text 2 times, not once"),
  );
  expect(() => applyEdits([{ ...edit, find: "absent" }], read)).toThrow(UsageError);
});

test("edits to one file chain, so a second edit reads the first one's result", () => {
  const edits = [
    { file: "a.ts", find: "one", replace: "two", reason: "first" },
    { file: "a.ts", find: "two", replace: "three", reason: "second" },
  ];
  expect(applyEdits(edits, () => "one").get("a.ts")).toBe("three");
});

test("the specifier census reads static, re-export, side-effect and dynamic imports, and nothing in prose", () => {
  const source = [
    'import { a } from "@orb/p";',
    'import type { B } from "#p/b.ts";',
    'export { c } from "./c.ts";',
    'import "./effects.ts";',
    'const d = await import("@orb/p/sub");',
    'const prose = "imported from somewhere";',
  ].join("\n");
  expect(specifiersOf(source)).toEqual(["@orb/p", "#p/b.ts", "./c.ts", "./effects.ts", "@orb/p/sub"]);
});

test("a plan missing its driver fields is refused before anything runs", () => {
  expect(() => parsePlan(JSON.stringify({ retire: "p", adopt: "p-next", cites: {} }))).toThrow(UsageError);
});
