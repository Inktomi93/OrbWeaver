// `orb/closed-union-dispatch` through the repository's resolved config (tooling/src/eslint/closed-union-dispatch.ts): an
// if/else-if chain over a closed literal union of three or more members is refused unless its final `else` is a never
// sink; a sink, a two-member union and a chain that tests anything else pass. The live reasoning-mode chain is then
// proven to fail `tsc` when the mode union grows, which is what the sink is for.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/closed-union-dispatch";
const TSCONFIG = "packages/inference/tsconfig.json";
const PROBE = "packages/inference/src/plan/closed-union-dispatch-probe.ts";
const CONTRACT_PROBE = "packages/contracts/src/inference/closed-union-dispatch-probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBE));
}, 120_000);

const DECLARATIONS = [
  'type Mode = "none" | "effort" | "budget";',
  'type Pair = "on" | "off";',
  "declare const mode: Mode;",
  "declare const pair: Pair;",
  "declare const flag: boolean;",
  'declare const turn: { readonly kind: "chat" | "embed" | "rerank" };',
  "declare function assertNever(value: never, where: string): never;",
  "declare function run(value: string): void;",
  "export const keep = [mode, pair, flag, turn, assertNever, run] as const;",
].join("\n");

async function findings(path: string, body: string, prefix = DECLARATIONS): Promise<number> {
  const fileName = join(ROOT, path);
  const source = `${prefix}\n${body}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, TSCONFIG, fileName, source)] },
      },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE).length;
}

const DEFAULT_BRANCH = 'if (mode === "none") {\n  run("a");\n} else if (mode === "effort") {\n  run("b");\n} else {\n  run("c");\n}';

test.for([
  ["a chain whose last else is a default branch", DEFAULT_BRANCH],
  [
    "a chain that covers every member and has no else",
    'if (mode === "none") {\n  run("a");\n} else if (mode === "effort") {\n  run("b");\n} else if (mode === "budget") {\n  run("c");\n}',
  ],
  [
    "a chain whose tests are disjunctions",
    'if (mode === "none" || mode === "effort") {\n  run("a");\n} else if (mode === "budget") {\n  run("b");\n} else {\n  run("c");\n}',
  ],
  ["a chain with the literal on the left", 'if ("none" === mode) {\n  run("a");\n} else if ("effort" === mode) {\n  run("b");\n} else {\n  run("c");\n}'],
  [
    "a chain on an object's discriminant",
    'if (turn.kind === "chat") {\n  run("a");\n} else if (turn.kind === "embed") {\n  run("b");\n} else {\n  run("c");\n}',
  ],
  [
    "a chain over imported vocabulary members",
    'import type { Wire } from "@orb/contracts/inference";\nimport { WIRE } from "@orb/contracts/inference";\ndeclare const wire: Wire;\nif (wire === WIRE.agentSdk) {\n  run("a");\n} else if (wire === WIRE.localLight) {\n  run("b");\n} else {\n  run("c");\n}',
  ],
  [
    "a chain whose else only logs",
    'if (mode === "none") {\n  run("a");\n} else if (mode === "effort") {\n  run("b");\n} else if (mode === "budget") {\n  run("c");\n} else {\n  run("never");\n}',
  ],
  ["a ternary chain whose last alternate is a default value", 'export const label = mode === "none" ? "a" : mode === "effort" ? "b" : "c";'],
  ["a ternary chain over an object's discriminant", 'export const label = turn.kind === "chat" ? "a" : turn.kind === "embed" ? "b" : "c";'],
  [
    "a run of early returns that falls through to a default return",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (mode === "effort") {\n    return "b";\n  }\n  return "c";\n}',
  ],
  [
    "a run of early returns that covers every member and falls off the end",
    'export function f(): void {\n  if (mode === "none") {\n    run("a");\n    return;\n  }\n  if (mode === "effort") return;\n  if (mode === "budget") {\n    throw new Error("budget");\n  }\n}',
  ],
  [
    "a run of early returns broken by a statement",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  const held = "b";\n  if (mode === "effort") {\n    return held;\n  }\n  return "c";\n}',
  ],
  [
    "a run of early returns broken by an early return over another subject",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (flag) {\n    return "x";\n  }\n  if (mode === "effort") {\n    return "b";\n  }\n  return "c";\n}',
  ],
  [
    "an early return followed by an if/else",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (mode === "effort") {\n    return "b";\n  } else {\n    return "c";\n  }\n}',
  ],
  [
    "a run of early continues in a loop",
    'export function f(modes: readonly Mode[]): void {\n  for (const each of modes) {\n    if (each === "none") {\n      continue;\n    }\n    if (each === "effort") continue;\n    run(each);\n  }\n}',
  ],
  [
    "a run of early breaks in a loop",
    'export function f(modes: readonly Mode[]): void {\n  for (const each of modes) {\n    if (each === "none") {\n      run("a");\n      break;\n    }\n    if (each === "effort") break;\n    run(each);\n  }\n}',
  ],
] as const)("refuses %s", async ([, body]) => {
  expect(await findings(PROBE, body)).toBe(1);
});

test.for([
  [
    "a chain ending in assertNever",
    'if (mode === "none") {\n  run("a");\n} else if (mode === "effort" || mode === "budget") {\n  run("b");\n} else {\n  assertNever(mode, "probe");\n}',
  ],
  [
    "a chain ending in satisfies never",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  } else if (mode === "effort") {\n    return "b";\n  } else if (mode === "budget") {\n    return "c";\n  } else {\n    return mode satisfies never;\n  }\n}',
  ],
  ["a chain over a two-member union", 'if (pair === "on") {\n  run("a");\n} else if (pair === "off") {\n  run("b");\n} else {\n  run("c");\n}'],
  ["a chain that also tests something else", 'if (mode === "none") {\n  run("a");\n} else if (flag) {\n  run("b");\n} else {\n  run("c");\n}'],
  ["a single test with an else", 'if (mode === "none") {\n  run("a");\n} else {\n  run("b");\n}'],
  [
    "a chain over an open string",
    'declare const text: string;\nif (text === "a") {\n  run("a");\n} else if (text === "b") {\n  run("b");\n} else {\n  run("c");\n}',
  ],
  [
    "a ternary chain ending in assertNever",
    'export const label = mode === "none" ? "a" : mode === "effort" ? "b" : mode === "budget" ? "c" : assertNever(mode, "probe");',
  ],
  [
    "a ternary chain ending in satisfies never",
    'export const label = mode === "none" ? "a" : mode === "effort" || mode === "budget" ? "b" : (mode satisfies never);',
  ],
  ["a single ternary", 'export const label = mode === "none" ? "a" : "b";'],
  ["a ternary chain over a two-member union", 'export const label = pair === "on" ? "a" : pair === "off" ? "b" : "c";'],
  ["a ternary chain that also tests something else", 'export const label = mode === "none" ? "a" : flag ? "b" : "c";'],
  [
    "a run of early returns ending in assertNever",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (mode === "effort" || mode === "budget") {\n    return "b";\n  }\n  return assertNever(mode, "probe");\n}',
  ],
  ["a lone early return before a default", 'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  return "b";\n}'],
  [
    "early returns on different subjects",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (turn.kind === "chat") {\n    return "b";\n  }\n  return "c";\n}',
  ],
  [
    "a broken run of early returns ending in assertNever",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  const held = "b";\n  if (mode === "effort" || mode === "budget") {\n    return held;\n  }\n  return assertNever(mode, "probe");\n}',
  ],
  [
    "an early return followed by an if/else ending in satisfies never",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (mode === "effort") {\n    return "b";\n  } else if (mode === "budget") {\n    return "c";\n  } else {\n    return mode satisfies never;\n  }\n}',
  ],
  [
    "an early return followed by an if/else over another subject",
    'export function f(): string {\n  if (mode === "none") {\n    return "a";\n  }\n  if (flag) {\n    return "b";\n  } else {\n    return "c";\n  }\n}',
  ],
  [
    "a run of early continues ending in assertNever",
    'export function f(modes: readonly Mode[]): void {\n  for (const each of modes) {\n    if (each === "none") {\n      continue;\n    }\n    if (each === "effort" || each === "budget") continue;\n    assertNever(each, "probe");\n  }\n}',
  ],
  [
    "a run of tests that do not return",
    'export function f(): string {\n  if (mode === "none") {\n    run("a");\n  }\n  if (mode === "effort") {\n    run("b");\n  }\n  return "c";\n}',
  ],
] as const)("passes %s", async ([, body]) => {
  expect(await findings(PROBE, body)).toBe(0);
});

test("the contracts inference tree is held to the same rule", async () => {
  expect(await findings(CONTRACT_PROBE, DEFAULT_BRANCH)).toBe(1);
});

// The sink's purpose, at the live site: with a fifth reasoning mode in the contracts tuple, the Agent SDK speller's chain
// stops compiling at its sink. A default `else` would take the new mode as enabled thinking and compile.
const MODES_HOME = join(ROOT, "packages/contracts/src/inference/capability/generation.ts");
const SPELLER = join(ROOT, "packages/inference/src/plan/reasoning.ts");
const MODES_TUPLE = 'export const REASONING_MODES = ["none", "effort", "budget", "adaptive"] as const;';

test("a new reasoning mode fails tsc at the Agent SDK speller's sink", { timeout: 120_000 }, () => {
  const home = readFileSync(MODES_HOME, "utf8");
  expect(home).toContain(MODES_TUPLE);
  const grown = home.replace(MODES_TUPLE, 'export const REASONING_MODES = ["none", "effort", "budget", "adaptive", "interleaved"] as const;');
  const parsed = ts.getParsedCommandLineOfConfigFile(join(ROOT, TSCONFIG), {}, { ...ts.sys, onUnRecoverableConfigFileDiagnostic: () => undefined });
  expect(parsed).toBeDefined();
  const options = { ...parsed?.options, noEmit: true };
  const host = ts.createCompilerHost(options, true);
  const read = host.getSourceFile.bind(host);
  host.getSourceFile = (name, version, onError, create): ts.SourceFile | undefined =>
    name === MODES_HOME ? ts.createSourceFile(name, grown, version, true) : read(name, version, onError, create);
  const program = ts.createProgram([SPELLER], options, host);
  const speller = program.getSourceFile(SPELLER);
  expect(speller).toBeDefined();
  const errors = speller === undefined ? [] : program.getSemanticDiagnostics(speller);
  // The sink is the `assertNever(resolved, ...)` call; its second argument is a branded text whose spelling is not the test's business.
  const sinks: ts.CallExpression[] = [];
  const collect = (node: ts.Node): void => {
    const [first] = ts.isCallExpression(node) ? node.arguments : [];
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === "assertNever" &&
      first !== undefined &&
      ts.isIdentifier(first) &&
      first.text === "resolved"
    ) {
      sinks.push(node);
    }
    ts.forEachChild(node, collect);
  };
  if (speller !== undefined) {
    collect(speller);
  }
  expect(sinks).toHaveLength(1);
  const failing = sinks.filter((sink) => errors.some(({ start }) => start !== undefined && start >= sink.getStart() && start < sink.end));
  expect(failing).toHaveLength(1);
});
