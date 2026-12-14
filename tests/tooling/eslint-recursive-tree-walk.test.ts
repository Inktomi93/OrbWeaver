// `orb/no-recursive-tree-walk` through the repository's resolved config (tooling/src/eslint/recursive-tree-walk.ts): under
// tooling/src/unwired a function that hands itself to `forEachChild`, a callback there that calls a function it sits in,
// and a function that calls itself on a child node are refused; a walk on `walkNodes`, a recursion on a node's own
// member and a counter callback pass, and the rule holds nowhere else.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-recursive-tree-walk";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });
const COVERED = "tooling/src/unwired/engine/probe.ts";
const OUTSIDE = "tooling/src/snap/probe.ts";

const RECURSIVE = [
  "function visit(node: Node): void { node.forEachChild(visit); }",
  "const visit = (node: Node): void => { forEachChild(node, visit); };",
  "function walk(node: Node): void { node.forEachChild((child) => { walk(child); }); }",
  "function walk(node: Node): void { forEachNode(node, function (child: Node) { walk(child.parent); }); }",
  "function walk(node: Node): void { for (const child of childrenOf(node)) { walk(child); } }",
  "function walk(node: Node): number { return childrenOf(node).map((child) => walk(child)).length; }",
  "function walk(node: Node): void { for (const child of node.getChildren()) { walk(child); } }",
] as const;
const FLAT = [
  "walkNodes([root], (node) => node.kind > 0);",
  "function unwrap(node: Node): Node { return isParen(node) ? unwrap(node.expression) : node; }",
  "function count(node: Node): number { let seen = 0; node.forEachChild(() => { seen += 1; }); return seen; }",
  "function depth(level: number): number { return level === 0 ? 0 : depth(level - 1); }",
  "function first(node: Node): Node | undefined { for (const child of childrenOf(node)) { return child; } return undefined; }",
] as const;
const DECLARATIONS =
  "interface Node { readonly kind: number; readonly parent: Node; readonly expression: Node; forEachChild(visit: (child: Node) => void): void; getChildren(): readonly Node[] } declare const root: Node; declare function walkNodes(roots: readonly Node[], enter: (node: Node) => boolean): void; declare function childrenOf(node: Node): readonly Node[]; declare function forEachChild(node: Node, visit: (child: Node) => void): void; declare function forEachNode(node: Node, visit: (child: Node) => void): void; declare function isParen(node: Node): boolean;";

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, COVERED));
}, 120_000);

async function findings(path: string, body: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const found = new Linter({ cwd: ROOT }).verify(
    `export {};\n${DECLARATIONS}\n${body}\n`,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test("an unwired source refuses each recursive tree walk and passes each flat one", async () => {
  for (const walk of RECURSIVE) {
    const found = await findings(COVERED, walk);
    expect(found, walk).toHaveLength(1);
    expect(found[0]?.message, walk).toContain("walkTree");
  }
  for (const flat of FLAT) {
    expect(await findings(COVERED, flat), flat).toEqual([]);
  }
});

test("a recursive walk outside the unwired scans is not this rule's", async () => {
  expect(await findings(OUTSIDE, RECURSIVE[0])).toEqual([]);
  // The control: the same walk under unwired is refused.
  expect(await findings(COVERED, RECURSIVE[0])).toHaveLength(1);
});
