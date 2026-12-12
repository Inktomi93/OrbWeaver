// `orb/no-hand-cause-walk` through the repository's resolved config (tooling/src/eslint/cause-walk.ts): a step that
// assigns a link's `cause`, directly or through a conditional or logical arm, and a function that calls itself on a
// link's `cause`, are refused in every package, the tooling and script sources and the test helpers; a single read, a
// constructor's store, `causeChain` itself and a step over a record of ours whose `cause` is no error pass. A test case
// outside the helpers may walk a chain to prove it ends.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-hand-cause-walk";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

const HELPER = "tests/support/iso/probe.ts";
// Each covered path with the program that types it.
const COVERED = [
  ["packages/kit/src/probe.ts", "packages/kit/tsconfig.json"],
  ["packages/kit/src/time/index.ts", "packages/kit/tsconfig.json"],
  ["packages/contracts/src/probe.ts", "packages/contracts/tsconfig.json"],
  ["packages/db/src/probe.ts", "packages/db/tsconfig.json"],
  ["packages/inference/src/probe.ts", "packages/inference/tsconfig.json"],
  ["packages/server/src/domain/probe.ts", "packages/server/tsconfig.json"],
  ["packages/server/src/entry/lifecycle.ts", "packages/server/tsconfig.json"],
  ["packages/client/src/probe.tsx", "packages/client/tsconfig.json"],
  ["packages/ui/src/probe.tsx", "packages/ui/tsconfig.json"],
  ["tooling/src/probe.ts", "tooling/tsconfig.json"],
  ["scripts/probe.ts", "tsconfig.node.json"],
  [HELPER, "tsconfig.tests-iso.json"],
] as const;
const TEST_CASE = "tests/inference/contract/probe.test.ts";

const WALKS = [
  "let at: unknown = error; while (at instanceof Error) { at = at.cause; }",
  'let current: unknown = error; current = (current as Error)["cause"];',
  "for (let at: unknown = error; at !== undefined; at = (at as Error).cause) {}",
  "let at: unknown = error; while (at !== undefined) { at = at instanceof Error ? at.cause : undefined; }",
  "let at: Error | undefined = error; at = (at?.cause as Error | undefined) ?? undefined;",
  "function depth(error: unknown): number { return error instanceof Error ? 1 + depth(error.cause) : 0; }",
  "const scrub = (error: unknown): unknown => (error instanceof Error ? scrub(error.cause) : error);",
] as const;
const READS = [
  "const cause = error.cause;",
  "class Failure extends Error { constructor(options: { cause: unknown }) { super(); this.cause = options.cause; } }",
  "const out = { cause: undefined as unknown }; out.cause = scrubbed(error.cause);",
  "function rebuild(error: Error): unknown { return scrubbed(error.cause); }",
  "for (const at of causeChain(error)) { void at; }",
  // A graph cascade's reason: a record of ours whose `cause` is a string, never an error link.
  "let reason: string | null = null; reason ??= cascades[0]?.cause ?? null;",
  "let at: Cascade | undefined = cascades[0]; while (at !== undefined) { at = at.parent; } const why: string | null = at === undefined ? null : at.cause;",
] as const;
const DECLARATIONS =
  "declare const error: Error; declare function scrubbed(value: unknown): unknown; declare function causeChain(value: unknown): Iterable<unknown>; interface Cascade { readonly cause: string | null; readonly parent?: Cascade } declare const cascades: readonly Cascade[];";

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, COVERED[0][0]));
}, 120_000);

async function findings(path: string, tsconfig: string, body: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(ROOT, path);
  const config = await resolvedConfig(eslint, filename);
  const source = `export {};\n${DECLARATIONS}\n${body}\n`;
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, tsconfig, filename, source)], ecmaFeatures: { jsx: true } },
      },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename },
  );
  expect(
    found.filter(({ fatal }) => fatal === true),
    body,
  ).toEqual([]);
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test.for(COVERED)("%s refuses each hand-rolled cause walk and passes each single read", async ([path, tsconfig]) => {
  for (const walk of WALKS) {
    const found = await findings(path, tsconfig, walk);
    expect(found, walk).toHaveLength(1);
    expect(found[0]?.message, walk).toContain("causeChain");
  }
  for (const read of READS) {
    expect(await findings(path, tsconfig, read), read).toEqual([]);
  }
});

test("a test case outside the helpers may walk a chain by hand, where a helper may not", async () => {
  expect(await findings(TEST_CASE, "tsconfig.tests-iso.json", WALKS[0])).toEqual([]);
  // The control: the same walk in a helper is refused.
  expect(await findings(HELPER, "tsconfig.tests-iso.json", WALKS[0])).toHaveLength(1);
});
