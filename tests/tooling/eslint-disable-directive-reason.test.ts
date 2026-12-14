// `orb/disable-directive-reason` through the repository's resolved config: a disable directive states why after ` -- `.
// A blanket disable or one that names the rule would suppress the rule's own report, so the config's processor keeps it;
// the cases below run the processor through `Linter`, and through `ESLint` with its cache and with concurrent workers.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { DIRECTIVE_REASON_PROCESSOR } from "../../tooling/src/eslint/index.ts";
import { resolvedConfig } from "./_eslint-config.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/disable-directive-reason";
const SUBJECT = "packages/server/src/x/probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, SUBJECT));
}, 120_000);

// The plugin's processor, which the test proves is the one the config resolves for the file: a file the config gives
// another processor, or none, fails here.
async function processorFor(path: string): Promise<Linter.Processor | undefined> {
  const config = await resolvedConfig(eslint, join(ROOT, path));
  const processor = config.plugins["orb"]?.processors?.[DIRECTIVE_REASON_PROCESSOR];
  const computed: unknown = await eslint.calculateConfigForFile(join(ROOT, path));
  const resolved = typeof computed === "object" && computed !== null && "processor" in computed ? computed.processor : undefined;
  expect(resolved, path).toBe(processor);
  return processor;
}

async function findings(source: string, path = SUBJECT): Promise<readonly Linter.LintMessage[]> {
  const config = await resolvedConfig(eslint, join(ROOT, path));
  const processor = await processorFor(path);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      ...(processor === undefined ? {} : { processor }),
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs: null } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: join(ROOT, path) },
  );
  expect(found, source).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE);
}

const REASON = "the fixture parses a third-party body whose shape has no schema";

test.for([
  ["a block disable", "/* eslint-disable no-console */"],
  ["a next-line disable", "// eslint-disable-next-line no-console"],
  ["a block next-line disable", "/* eslint-disable-next-line no-console */"],
  ["a same-line disable", "run(); // eslint-disable-line no-console"],
  ["a reason too short to name the finding", "// eslint-disable-next-line no-console -- ok"],
  ["a reason with no words", "// eslint-disable-next-line no-console -- ----------------"],
  ["dashes with no space after them, which ESLint reads as part of the rule list", `// eslint-disable-next-line no-console --${REASON}`],
  // A directive that suppresses this rule's own report still fails: the processor adds the report back.
  ["a blanket block disable", "/* eslint-disable */"],
  ["a blanket same-line disable", "run(); // eslint-disable-line"],
  ["a block disable that names this rule", `/* eslint-disable ${RULE} */`],
  ["a same-line disable that names this rule", `run(); // eslint-disable-line ${RULE}`],
  ["a block disable that names this rule among others", `/* eslint-disable no-console, ${RULE} */`],
  ["a biome-ignore with no reason", "// biome-ignore lint/suspicious/noExplicitAny:"],
  ["a biome-ignore with a reason too short", "// biome-ignore lint/suspicious/noExplicitAny: ok"],
  ["a file-wide biome-ignore with no reason", "/* biome-ignore-all lint/style/useNamingConvention: */"],
  ["a range biome-ignore with no colon", "// biome-ignore-start lint/style/useNamingConvention"],
  ["a ts-expect-error with no reason", "// @ts-expect-error"],
  ["a ts-expect-error with a reason too short", "// @ts-expect-error: bad"],
] as const)("%s without a reason is reported", async ([, line]) => {
  expect(await findings(`${line}\nrun();\n`)).toHaveLength(1);
});

test.for([
  ["a next-line disable", `// eslint-disable-next-line no-console -- ${REASON}`],
  ["a block disable", `/* eslint-disable no-console -- ${REASON} */`],
  ["a reason after a longer dash run", `// eslint-disable-next-line no-console --- ${REASON}`],
  ["a reason on the lines after a block directive", `/* eslint-disable-next-line no-console --\n * ${REASON}\n */`],
  ["an enable, which ends a suppression", "/* eslint-enable no-console */"],
  ["a blanket disable with a reason", `/* eslint-disable -- ${REASON} */`],
  ["a disable that names this rule with a reason", `// eslint-disable-next-line ${RULE} -- ${REASON}`],
  ["a line comment with a block-only label, which ESLint does not read as a directive", "// eslint-disable no-console"],
  ["prose that names a directive", "// see the eslint-disable directive rule for the grammar"],
  ["a biome-ignore with a reason", `// biome-ignore lint/suspicious/noExplicitAny: ${REASON}`],
  ["the end of a biome-ignore range", "// biome-ignore-end lint/style/useNamingConvention"],
  ["a ts-expect-error with a reason", `// @ts-expect-error ${REASON}`],
  ["prose that names biome-ignore", "// the biome-ignore grammar puts the reason after a colon"],
] as const)("%s is not reported", async ([, line]) => {
  expect(await findings(`${line}\nrun();\n`)).toEqual([]);
});

test("the rule covers tests, tooling and scripts as well as packages", async () => {
  for (const path of ["tests/server/probe.test.ts", "tooling/src/probe/probe.ts", "scripts/probe.ts", "packages/client/src/probe.tsx"]) {
    expect(await findings("// eslint-disable-next-line no-console\nrun();\n", path), path).toHaveLength(1);
  }
});

test("a blanket disable without a reason is reported once, whether or not it suppresses the report", async () => {
  expect(await findings("/* eslint-disable */\n// eslint-disable-next-line no-console\nrun();\n")).toHaveLength(2);
});

// A real run through `ESLint`: a config file that names the plugin's rule and processor, in a scratch tree.
function scratchConfig(scratch: string): void {
  const general = pathToFileURL(join(ROOT, "tooling/src/eslint/general.ts")).href;
  writeFileSync(
    join(scratch, "eslint.config.mjs"),
    [
      `import { directiveReasonProcessor, disableDirectiveReasonRule } from ${JSON.stringify(general)};`,
      "export default [",
      "  {",
      '    linterOptions: { reportUnusedDisableDirectives: "off" },',
      '    files: ["**/*.js"],',
      `    plugins: { orb: { processors: { ${JSON.stringify(DIRECTIVE_REASON_PROCESSOR)}: directiveReasonProcessor }, rules: { "disable-directive-reason": disableDirectiveReasonRule } } },`,
      `    processor: ${JSON.stringify(`orb/${DIRECTIVE_REASON_PROCESSOR}`)},`,
      `    rules: { ${JSON.stringify(RULE)}: "error" },`,
      "  },",
      "];",
    ].join("\n"),
  );
}

const reportedRules = (results: readonly ESLint.LintResult[]): readonly (readonly (string | null)[])[] =>
  results.map(({ messages }) => messages.map(({ ruleId }) => ruleId));

test("a cached run reports a self-suppressing directive again", async ({ scratch }) => {
  scratchConfig(scratch);
  writeFileSync(join(scratch, "blanket.js"), "/* eslint-disable */\nrun();\n");
  const cached = (): ESLint => new ESLint({ cwd: scratch, cache: true, cacheLocation: join(scratch, ".eslintcache") });
  expect(reportedRules(await cached().lintFiles(["blanket.js"]))).toEqual([[RULE]]);
  expect(reportedRules(await cached().lintFiles(["blanket.js"]))).toEqual([[RULE]]);
});

test("a concurrent run reports each file's self-suppressing directive in its own file", async ({ scratch }) => {
  scratchConfig(scratch);
  const files = ["blanket.js", "named.js", "reasoned.js", "plain.js"];
  writeFileSync(join(scratch, "blanket.js"), "/* eslint-disable */\nrun();\n");
  writeFileSync(join(scratch, "named.js"), `run(); // eslint-disable-line ${RULE}\n`);
  writeFileSync(join(scratch, "reasoned.js"), `/* eslint-disable -- ${REASON} */\nrun();\n`);
  writeFileSync(join(scratch, "plain.js"), "run();\n");
  const results = await new ESLint({ cwd: scratch, concurrency: 2 }).lintFiles(files);
  const byFile = new Map(results.map((result) => [result.filePath, result.messages.map(({ ruleId }) => ruleId)]));
  expect(files.map((file) => byFile.get(join(scratch, file)))).toEqual([[RULE], [RULE], [], []]);
});
