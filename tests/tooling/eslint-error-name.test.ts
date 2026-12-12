// `orb/no-error-name-comparison` through the repository's resolved config: an error is matched by its class, never by
// the string its `name` holds, in every package's source. The rule reads which declaration the checker resolves the
// `name` to, so an error typed as `Error`, an SDK class and a subclass are refused whatever the operand is called, and a
// `DOMException`'s specified error code and a plain `{ name }` shape pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-error-name-comparison";
const PROBES = [
  { path: "packages/inference/src/backends/http/error-name-probe.ts", tsconfig: "packages/inference/tsconfig.json" },
  { path: "packages/server/src/infra/plugin-host/error-name-probe.ts", tsconfig: "packages/server/tsconfig.json" },
  { path: "packages/kit/src/guards/error-name-probe.ts", tsconfig: "packages/kit/tsconfig.json" },
  { path: "packages/client/src/lib/error-name-probe.ts", tsconfig: "packages/client/tsconfig.json" },
] as const;
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBES[0].path));
}, 120_000);

const DECLARATIONS = [
  'import { isAlwaysAllowedHost } from "@orb/kit/allowed-hosts";',
  "class VendorError extends Error {",
  '  override readonly name = "VendorError";',
  "  static isInstance(error: unknown): error is VendorError {",
  "    return error instanceof VendorError;",
  "  }",
  "}",
  "class WrappedError extends VendorError {}",
  "interface SerializedError { readonly name: string; readonly message: string }",
  "declare const error: Error;",
  "declare const vendor: VendorError;",
  "declare const wrapped: WrappedError;",
  "declare const thrown: unknown;",
  "declare const maybe: Error | undefined;",
  "declare const sent: SerializedError;",
  "declare const named: { readonly name: string };",
  "declare const domAbort: DOMException;",
  'const ABORT_NAME = "AbortError";',
  "const ABORT_NAMES: ReadonlySet<string> = new Set([ABORT_NAME]);",
  "const ABORT_PATTERN = /Abort/u;",
  "const SHAPE = /^[A-Za-z_$][\\w$]{0,59}$/u;",
  "function isAbortName(name: string): boolean {",
  "  return ABORT_PATTERN.test(name);",
  "}",
  "const isAbortArrow = (name: string): boolean => ABORT_PATTERN.test(name);",
  "const aliasFn = isAbortName;",
  'const WIDE: string = "AbortError";',
  "const WIDE_NAMES: readonly string[] = [WIDE];",
  "function isWideName(name: string): boolean {",
  "  return name === WIDE;",
  "}",
  "function isWireRecord(value: unknown): value is Record<string, unknown> {",
  '  return typeof value === "object" && value !== null;',
  "}",
  "function describe(name: string): string {",
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  "  return `failed: ${name}`;",
  "}",
  "export const keep = [error, vendor, wrapped, thrown, maybe, sent, named, domAbort, ABORT_NAMES, isAbortName, describe, SHAPE, isAbortArrow, aliasFn, isAlwaysAllowedHost, isWireRecord, isWideName, WIDE_NAMES] as const;",
].join("\n");

async function findings(probe: (typeof PROBES)[number], body: string): Promise<number> {
  const fileName = join(ROOT, probe.path);
  const source = `${DECLARATIONS}\n${body}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, probe.tsconfig, fileName, source)] },
      },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(
    found.filter(({ fatal }) => fatal === true),
    body,
  ).toEqual([]);
  return found.filter(({ ruleId }) => ruleId === RULE).length;
}

test.for([
  ["a strict equality against a literal", 'export const f = (): boolean => error.name === "AbortError";', 1],
  ["a literal on the left of an inequality", 'export const f = (): boolean => "AbortError" !== error.name;', 1],
  ["a loose equality against a constant", "export const f = (): boolean => error.name == ABORT_NAME;", 1],
  ["a name read through a bracket key", 'export const f = (): boolean => error["name"] === ABORT_NAME;', 1],
  ["an optional read", "export const f = (): boolean => maybe?.name === ABORT_NAME;", 1],
  ["an SDK class's own name", 'export const f = (): boolean => vendor.name === "VendorError";', 1],
  ["a subclass", 'export const f = (): boolean => wrapped.name === "VendorError";', 1],
  ["a value narrowed by instanceof", "export const f = (): boolean => thrown instanceof Error && thrown.name === ABORT_NAME;", 1],
  [
    "a switch on the name",
    "export function f(): number {\n  switch (error.name) {\n    case ABORT_NAME:\n      return 1;\n    default:\n      return 0;\n  }\n}",
    1,
  ],
  ["a set membership", "export const f = (): boolean => ABORT_NAMES.has(error.name);", 1],
  ["a list membership", 'export const f = (): boolean => ["AbortError", "TimeoutError"].includes(error.name);', 1],
  ["a prefix probe", 'export const f = (): boolean => error.name.startsWith("AI_");', 1],
  ["a pattern run over the name", "export const f = (): boolean => ABORT_PATTERN.test(error.name);", 1],
  ["an inline pattern that spells a class", "export const f = (): boolean => /^Abort/u.test(error.name);", 1],
  ["a match against a pattern that spells a class", "export const f = (): boolean => error.name.match(/Timeout|Abort/u) !== null;", 1],
  ["a const that holds the name", "export function f(): boolean {\n  const name = error.name;\n  return name === ABORT_NAME;\n}", 1],
  [
    "a conditional that reads the name",
    'export function f(): boolean {\n  const name = thrown instanceof Error ? thrown.name : "";\n  return ABORT_PATTERN.test(name);\n}',
    1,
  ],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["a template that embeds the name", "export const f = (): boolean => ABORT_PATTERN.test(`${error.name} ${error.message}`);", 1],
  ["a callee that probes the parameter it is handed", "export const f = (): boolean => isAbortName(error.name);", 1],
  [
    "a callee handed a const that holds the name",
    'export function f(): boolean {\n  const name = thrown instanceof Error ? thrown.name : "";\n  return isAbortName(name);\n}',
    1,
  ],
  ["an optional bracket read on a nullable error", 'export const f = (): boolean => maybe?.["name"] === ABORT_NAME;', 1],
  ["a destructured name", "export function f(): boolean {\n  const { name } = error;\n  return name === ABORT_NAME;\n}", 1],
  ["a destructured name under another binding", "export function f(): boolean {\n  const { name: n } = error;\n  return n === ABORT_NAME;\n}", 1],
  ["a let that holds the name", "export function f(): boolean {\n  let n = error.name;\n  n = n.trim();\n  return n === ABORT_NAME;\n}", 1],
  ["an arrow helper held by a const", "export const f = (): boolean => isAbortArrow(error.name);", 1],
  ["an aliased helper", "export const f = (): boolean => aliasFn(error.name);", 1],
  ["an imported helper that compares its parameter", "export const f = (): boolean => isAlwaysAllowedHost(error.name);", 1],
  [
    "a caught value narrowed by an in check",
    'export function f(value: unknown): boolean {\n  return typeof value === "object" && value !== null && "name" in value && value.name === ABORT_NAME;\n}',
    1,
  ],
  [
    "a local class that calls itself DOMException",
    "export function f(): boolean {\n  class DOMException extends Error {\n    override readonly name: string = ABORT_NAME;\n  }\n  return new DOMException().name === ABORT_NAME;\n}",
    1,
  ],
  ["an equality against a name a widened const holds", "export const f = (): boolean => error.name === WIDE;", 1],
  [
    "a switch case on a name a widened const holds",
    "export function f(): number {\n  switch (error.name) {\n    case WIDE:\n      return 1;\n    default:\n      return 0;\n  }\n}",
    1,
  ],
  ["a callee that compares with a widened const", "export const f = (): boolean => isWideName(error.name);", 1],
  ["a membership in a widened list of held names", "export const f = (): boolean => WIDE_NAMES.includes(error.name);", 1],
] as const)("refuses %s", async ([, body, count]) => {
  for (const probe of PROBES) {
    expect(await findings(probe, body), probe.path).toBe(count);
  }
});

test.for([
  ["the SDK's class guard", "export const f = (): boolean => VendorError.isInstance(thrown);"],
  ["instanceof", "export const f = (): boolean => thrown instanceof WrappedError;"],
  ["a DOMException's specified error code", "export const f = (): boolean => domAbort.name === ABORT_NAME;"],
  ["an error serialized across a boundary", "export const f = (): boolean => sent.name === ABORT_NAME;"],
  ["a plain shape that only carries a name", 'export const f = (): boolean => named.name === "AbortError";'],
  ["a presence test", "export const f = (): boolean => error.name !== undefined;"],
  ["a shape grammar checked before the name is recorded", "export const f = (): string | null => (SHAPE.test(error.name) ? error.name : null);"],
  ["an inline shape grammar", "export const f = (): boolean => error.name.match(/^[\\w$]{1,60}$/u) !== null;"],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the rule reads.
  ["the name only read for a message", "export const f = (): string => `failed: ${error.name}`;"],
  ["a callee that only formats the parameter", "export const f = (): string => describe(error.name);"],
  ["a display label that hides the base name", 'export const f = (): string => (error.name === "Error" ? "" : error.name);'],
  ["a dedupe of names already seen", "export const f = (seen: Set<string>): boolean => seen.has(error.name);"],
  ["a message that mentions the name", "export const f = (message: string): boolean => message.includes(error.name);"],
  ["a method of the caller's own named test", "export const f = (check: { test(name: string): boolean }): boolean => check.test(error.name);"],
  ["two names compared with each other", "export const f = (other: Error): boolean => error.name === other.name;"],
  ["a name read off a wire record", 'export const f = (): boolean => isWireRecord(thrown) && thrown["name"] === ABORT_NAME;'],
  ["an empty-name test", 'export const f = (): boolean => error.name !== "";'],
] as const)("passes %s", async ([, body]) => {
  for (const probe of PROBES) {
    expect(await findings(probe, body), probe.path).toBe(0);
  }
});

test("the rule runs on every package's source", async () => {
  for (const probe of PROBES) {
    expect((await resolvedConfig(eslint, join(ROOT, probe.path))).rules[RULE], probe.path).toEqual([2]);
  }
});
