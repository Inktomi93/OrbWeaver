// `orb/refusal-code-literal` and `orb/no-platform-throw` through the repository's resolved config and the real server
// program: a string spelled at a refusal-code slot is refused wherever the slot is reached, through a subclass's
// constructor, a template it composes or an options property; a code read from its home passes, and so does a message.
// A platform Error thrown in a verb or a persistence module is refused; a domain error, and the same throw outside
// those directories, pass.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const TSCONFIG = "packages/server/tsconfig.json";
const LITERAL_RULE = "orb/refusal-code-literal";
const THROW_RULE = "orb/no-platform-throw";
const VERB = "packages/server/src/domain/alpha/verbs/refusal-probe.ts";
const PERSISTENCE = "packages/server/src/domain/alpha/persistence/refusal-probe.ts";
const SUBSTRATE = "packages/server/src/domain/alpha/substrate/refusal-probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, VERB));
}, 120_000);

const DECLARATIONS = [
  'import { DomainForbiddenError, DomainInternalFaultError, DomainOperationError } from "@orb/kit/errors";',
  'export const CODE = { gone: "alpha_gone", taken: "alpha_taken" } as const;',
  "type AlphaCode = (typeof CODE)[keyof typeof CODE];",
  "class AlphaError extends DomainOperationError {",
  "  constructor(code: AlphaCode, message: string) {",
  "    super(code, message);",
  "  }",
  "}",
  "class OptionsError extends DomainOperationError {",
  "  constructor(message: string, options: { readonly code: AlphaCode }) {",
  "    super(options.code, message);",
  "  }",
  "}",
  "class GrandchildError extends AlphaError {}",
  "class MessageError extends DomainOperationError {",
  "  constructor(message: string) {",
  "    super(CODE.gone, message);",
  "  }",
  "}",
  "declare const flag: boolean;",
  "export const keep = [AlphaError, OptionsError, GrandchildError, MessageError, DomainForbiddenError, DomainInternalFaultError, flag] as const;",
].join("\n");

async function findings(path: string, rule: string, body: string): Promise<readonly string[]> {
  const fileName = join(ROOT, path);
  const source = `${DECLARATIONS}\n${body}\n`;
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
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === rule).map(({ message }) => message);
}

test.for([
  ["the kit base's code", 'export const e = new DomainOperationError("alpha_gone", "Gone.");'],
  ["the forbidden base's code", 'export const e = new DomainForbiddenError("Not yours.", "alpha_not_yours");'],
  ["a subclass's code parameter", 'export const e = new AlphaError("alpha_gone", "Gone.");'],
  ["an inherited constructor's code parameter", 'export const e = new GrandchildError("alpha_taken", "Taken.");'],
  ["an options property the subclass passes as the code", 'export const e = new OptionsError("Gone.", { code: "alpha_gone" });'],
  ["a template at the code", `export const e = new DomainOperationError(\`alpha_\${String(flag)}\`, "Gone.");`],
  ["a branch of a conditional code", 'export const e = new AlphaError(flag ? CODE.gone : "alpha_taken", "Gone.");'],
  [
    "a code spelled in a subclass's super call",
    'export class OwnError extends DomainOperationError {\n  constructor() {\n    super("alpha_own", "Own.");\n  }\n}',
  ],
  ["a code behind an as cast", 'export const e = new AlphaError("alpha_gone" as AlphaCode, "Gone.");'],
  ["a code behind satisfies", 'export const e = new DomainOperationError("alpha_gone" satisfies string, "Gone.");'],
  ["a concatenated code", 'export const e = new DomainOperationError("alpha_" + String(flag), "Gone.");'],
  ["a module const with no export", 'const LOCAL = "alpha_gone";\nexport const e = new DomainOperationError(LOCAL, "Gone.");'],
  [
    "a const inside a function",
    'export function f(): DomainOperationError {\n  const local = "alpha_gone";\n  return new DomainOperationError(local, "Gone.");\n}',
  ],
  ["a member of a map with no export", 'const LOCAL = { gone: "alpha_gone" } as const;\nexport const e = new DomainOperationError(LOCAL.gone, "Gone.");'],
  ["a class reached through a const alias", 'const Alias = AlphaError;\nexport const e = new Alias("alpha_gone", "Gone.");'],
  ["a spread of a local array", 'const args = ["alpha_gone", "Gone."] as const;\nexport const e = new AlphaError(...args);'],
  ["a shorthand options property", 'const code = "alpha_gone";\nexport const e = new OptionsError("Gone.", { code });'],
] as const)("the code slot refuses %s", async ([, body]) => {
  expect(await findings(SUBSTRATE, LITERAL_RULE, body)).toHaveLength(1);
});

// The template composes the code in the subclass's own super call, and the suffix it is handed is a code slot too.
test("a code a subclass composes from a suffix is refused where it is composed and where the suffix is spelled", async () => {
  const body = [
    "export class PrefixedError extends DomainOperationError {",
    "  constructor(code: string, message: string) {",
    "    super(`alpha_\u0024{code}`, message);",
    "  }",
    "}",
    'export const e = new PrefixedError("gone", "Gone.");',
  ].join("\n");
  expect(await findings(SUBSTRATE, LITERAL_RULE, body)).toHaveLength(2);
});

test.for([
  ["a code read from its home", 'export const e = new AlphaError(CODE.gone, flag ? "Gone." : "Lost.");'],
  ["a message beside a code read from its home", 'export const e = new DomainOperationError(CODE.taken, "Taken.");'],
  ["a class whose constructor fixes the code", 'export const e = new MessageError("Gone.");'],
  ["the forbidden base's message alone", 'export const e = new DomainForbiddenError("Not yours.");'],
  ["an invariant fault's message", 'export const e = new DomainInternalFaultError("Unreachable.");'],
  ["an exported const", 'export const HOME = "alpha_home";\nexport const e = new DomainOperationError(HOME, "Gone.");'],
  ["a parameter", 'export function f(code: AlphaCode): AlphaError {\n  return new AlphaError(code, "Gone.");\n}'],
  ["a spread of a parameter", "export function f(args: readonly [AlphaCode, string]): AlphaError {\n  return new AlphaError(...args);\n}"],
] as const)("the code slot passes %s", async ([, body]) => {
  expect(await findings(SUBSTRATE, LITERAL_RULE, body)).toEqual([]);
});

const PLATFORM_THROWS = [
  'export function f(): never {\n  throw new Error("boom");\n}',
  'export function f(): never {\n  throw new TypeError("boom");\n}',
  'export function f(): never {\n  throw Error("boom");\n}',
  'export function f(failure: unknown): never {\n  throw Error.isError(failure) ? failure : new Error("boom", { cause: failure });\n}',
  'export function f(): never {\n  const failure = new Error("boom");\n  throw failure;\n}',
  'export function f(held: Error | undefined): never {\n  throw held ?? new Error("boom");\n}',
  'export function f(): never {\n  throw new DOMException("boom");\n}',
  'export async function f(): Promise<never> {\n  return Promise.reject(new Error("boom"));\n}',
] as const;

test.for([VERB, PERSISTENCE] as const)("%s refuses a platform Error throw and passes a domain error", async (path) => {
  for (const body of PLATFORM_THROWS) {
    expect(await findings(path, THROW_RULE, body), body).toHaveLength(1);
  }
  expect(await findings(path, THROW_RULE, 'export function f(): never {\n  throw new DomainInternalFaultError("Unreachable.");\n}')).toEqual([]);
  expect(await findings(path, THROW_RULE, 'export function f(): never {\n  throw new AlphaError(CODE.gone, "Gone.");\n}')).toEqual([]);
  expect(
    await findings(path, THROW_RULE, 'export async function f(): Promise<never> {\n  return Promise.reject(new DomainInternalFaultError("Unreachable."));\n}'),
  ).toEqual([]);
  expect(await findings(path, THROW_RULE, "export function f(caught: unknown): never {\n  throw caught;\n}")).toEqual([]);
});

test("a platform Error outside verbs and persistence is not this rule's", async () => {
  expect(await findings(SUBSTRATE, THROW_RULE, PLATFORM_THROWS[0])).toEqual([]);
});
