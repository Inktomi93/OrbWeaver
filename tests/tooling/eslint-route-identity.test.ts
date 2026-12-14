// `orb/no-route-identity-branch` through the repository's resolved config: inference and the server read route data,
// never who the route is (.claude/rules/inference.md, docs/law/inference-model-facts-detail.md). The checker's type decides,
// whatever the operand is named: a closed axis (a wire, an api, a dialect, a server protocol, an image-plan wire)
// compared with a fixed value or switched on without a `never` default, and a provider id or model id compared with a
// literal or a module constant. A total table keyed by the axis and a total switch pass. A planner may not key a table
// by wire or api, read the protocol defaults or sniff a model family, and a backend keys no read by dialect.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/no-route-identity-branch";
const TSCONFIG = "packages/inference/tsconfig.json";
const PLANNER = "packages/inference/src/plan/route-identity-probe.ts";
const RESOLVER = "packages/inference/src/resolve/route-identity-probe.ts";
const ROLES = "packages/inference/src/roles/route-identity-probe.ts";
const BACKEND = "packages/inference/src/backends/route-identity-probe.ts";
const SERVER = "packages/server/src/domain/route-identity-probe.ts";
const CONTRACTS = "packages/contracts/src/inference/route-identity-probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PLANNER));
}, 120_000);

const DECLARATIONS = [
  'import type { CatalogReader, ChatApi, ConnectionApi, Dialect, ModelInfoApi, NativeChatApi, ProviderId, ServerDiagnostics, Wire, PrefillMode } from "@orb/contracts/inference";',
  'import { CONNECTION_API_AUTO } from "@orb/contracts/inference";',
  'import type { ModelId } from "@orb/kit/ids";',
  "declare const route: { readonly wire: Wire; readonly api: ChatApi | null; readonly dialect: Dialect; readonly provider: ProviderId; readonly model: ModelId; readonly prefill: PrefillMode };",
  "declare const row: { readonly wire: Wire; readonly api: ChatApi; readonly pin: ConnectionApi };",
  "declare const server: { readonly nativeChat: NativeChatApi; readonly modelInfoApi: ModelInfoApi; readonly catalogReader: CatalogReader; readonly diagnostics: ServerDiagnostics };",
  "declare const other: { readonly wire: Wire; readonly provider: ProviderId; readonly model: ModelId };",
  'declare const narrowed: Exclude<Wire, "agent-sdk">;',
  "declare const byWire: Readonly<Record<string, number>>;",
  "declare const apis: readonly ChatApi[];",
  "declare function assertNever(value: never, where: string): never;",
  'const ANTHROPIC = "anthropic" as const;',
  "export const keep = [byWire, apis, ANTHROPIC, other, row, server, CONNECTION_API_AUTO, assertNever] as const;",
].join("\n");

const TOTAL_TABLE =
  'const ANSWERS_AS_GOOGLE: Readonly<Record<Wire, boolean>> = { "google-generative-ai": true, "openai-compat": false, "anthropic-messages": false, "agent-sdk": false, "local-light": false };\nexport const f = (): boolean => ANSWERS_AS_GOOGLE[row.wire];';
const FIXED_APIS = 'const FIXED_APIS = ["responses", "agent-sdk"] as const satisfies readonly ChatApi[];';
const TOTAL_SWITCH =
  'export function f(): number {\n  switch (row.api) {\n    case "chat-completions":\n    case "responses":\n      return 1;\n    case "anthropic-messages":\n    case "google-generative-ai":\n    case "agent-sdk":\n      return 2;\n    default:\n      return assertNever(row.api, "f");\n  }\n}';

async function findings(path: string, body: string): Promise<number> {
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
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(found, body).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found.filter(({ ruleId }) => ruleId === RULE).length;
}

test.for([
  ["a wire compared with a literal", 'export const f = (): boolean => route.wire === "anthropic";'],
  ["a narrowed wire", 'export const f = (): boolean => narrowed !== "google";'],
  [
    "a named type derived from the wire",
    'type HistoryWire = Exclude<Wire, "agent-sdk">;\ndeclare const history: HistoryWire;\nexport const f = (): boolean => history === "google";',
  ],
  ["an api compared with a literal", 'export const f = (): boolean => route.api === "responses";'],
  ["a dialect comparison", 'export const f = (): boolean => route.dialect === "openrouter";'],
  ["a provider id against a module constant", "export const f = (): boolean => route.provider === ANTHROPIC;"],
  ["a model id against a literal", 'export const f = (): boolean => route.model === "deepseek-chat";'],
  [
    "a switch on the wire",
    'export function f(): number {\n  switch (route.wire) {\n    case "google":\n      return 1;\n    default:\n      return 0;\n  }\n}',
  ],
  ["an api membership test", "export const f = (): boolean => route.api !== null && apis.includes(route.api);"],
  ["a table keyed by wire", "export const f = (): number | undefined => byWire[route.wire];"],
  [
    "a Record over the api",
    'export const table: Record<ChatApi, number> = { "agent-sdk": 0, "chat-completions": 0, responses: 0, "anthropic-messages": 0, "google-generative-ai": 0 };',
  ],
  ["a mapped type over the wire", "export type PerWire = { readonly [W in Wire]: number };"],
  [
    "a read of the protocol defaults",
    'import { PROTOCOL_DEFAULT_FEATURES } from "@orb/contracts/inference";\nexport const f = (): unknown => PROTOCOL_DEFAULT_FEATURES["responses"];',
  ],
  ["a read of the wire table", 'import { WIRE_DEFS } from "@orb/contracts/inference";\nexport const f = (): unknown => WIRE_DEFS[route.wire].runtime;'],
  [
    "a namespace read of the protocol defaults",
    'import * as inference from "@orb/contracts/inference";\nexport const f = (): unknown => inference.PROTOCOL_DEFAULT_FEATURES["responses"];',
  ],
  [
    "a namespace read of the wire table",
    'import * as inference from "@orb/contracts/inference";\nexport const f = (): unknown => inference.WIRE_DEFS["google"].runtime;',
  ],
] as const)("the planner scope refuses %s", async ([, body]) => {
  expect(await findings(PLANNER, body)).toBeGreaterThan(0);
});

test.for([
  ["a route feature read", 'export const f = (): boolean => route.prefill === "prefix-flag";'],
  ["a provider id compared with another route's", "export const f = (): boolean => route.provider === other.provider;"],
  ["a presence test on the api", "export const f = (): boolean => route.api === null;"],
  ["an openrouter literal of no axis", 'export const f = (reader: "openrouter" | "elsewhere"): boolean => reader === "openrouter";'],
  [
    "a route feature whose members a dialect shares",
    'import type { ImageSpelling } from "@orb/contracts/inference";\nexport const f = (s: ImageSpelling): boolean => s !== "openai" && s === "openrouter";',
  ],
  ["a total switch on the api", TOTAL_SWITCH],
] as const)("the planner scope passes %s", async ([, body]) => {
  expect(await findings(PLANNER, body)).toBe(0);
});

// One row per closed axis, so an axis the rule stops reading fails here.
test.for([
  ["a wire against a literal", 'export const f = (): boolean => route.wire === "google-generative-ai";'],
  ["a wire against a module constant", 'const GOOGLE = "google-generative-ai" satisfies Wire;\nexport const f = (): boolean => row.wire !== GOOGLE;'],
  ["a wire through optional chaining", 'declare const maybe: typeof row | undefined;\nexport const f = (): boolean => maybe?.wire === "agent-sdk";'],
  ["a wire through a computed key", 'export const f = (): boolean => row["wire"] === "agent-sdk";'],
  ["an api against a literal", 'export const f = (): boolean => row.api === "responses";'],
  ["a native chat protocol", 'export const f = (): boolean => server.nativeChat === "ollama";'],
  ["a model-info protocol", 'export const f = (): boolean => server.modelInfoApi !== "nanogpt";'],
  ["a catalog reader", 'export const f = (): boolean => server.catalogReader === "openrouter";'],
  ["a diagnostics protocol", 'export const f = (): boolean => server.diagnostics === "google";'],
  ["a pin compared with an api it may hold", 'export const f = (): boolean => row.pin === "responses";'],
  [
    "a switch on the api whose default absorbs a new member",
    'export function f(): number {\n  switch (row.api) {\n    case "responses":\n      return 1;\n    default:\n      return 0;\n  }\n}',
  ],
  [
    "a switch on the api whose default checks `never` only on another axis",
    'export function f(): number {\n  switch (row.api) {\n    case "responses":\n      return 1;\n    default:\n      switch (row.wire) {\n        case "google-generative-ai":\n        case "openai-compat":\n        case "anthropic-messages":\n        case "agent-sdk":\n        case "local-light":\n          return 2;\n        default:\n          return assertNever(row.wire, "f");\n      }\n  }\n}',
  ],
  [
    "a switch on the api whose default checks `never` on another value",
    'declare const nothing: never;\nexport function f(): number {\n  switch (row.api) {\n    case "responses":\n      return 1;\n    default:\n      nothing satisfies never;\n      return 0;\n  }\n}',
  ],
  [
    "a switch on a native chat protocol with no default",
    'export function f(): number {\n  switch (server.nativeChat) {\n    case "ollama":\n      return 1;\n    case "none":\n      return 0;\n  }\n}',
  ],
  ["a fixed list probed for an api", 'export const f = (): boolean => (["responses", "agent-sdk"] as readonly ChatApi[]).includes(row.api);'],
  ["a fixed list searched for an api", 'export const f = (): boolean => (["responses"] as readonly ChatApi[]).indexOf(row.api) !== -1;'],
  ["a module list walked for an api", `${FIXED_APIS}\nexport const f = (): boolean => FIXED_APIS.some((x) => x === row.api);`],
  [
    "a literal list walked for a wire",
    'export const f = (): boolean => (["agent-sdk", "local-light"] as const).every(function (x) {\n  return row.wire !== x;\n});',
  ],
  ["a literal list searched by a predicate", 'export const f = (): unknown => ["openrouter"].find((x) => route.dialect === x);'],
  ["a literal set probed for an api", 'export const f = (): boolean => new Set<ChatApi>(["responses"]).has(row.api);'],
  ["a module set probed for a wire", 'const HELD = new Set<Wire>(["agent-sdk"]);\nexport const f = (): boolean => HELD.has(row.wire);'],
  ["a literal list probed for a provider id", 'export const f = (): boolean => ["anthropic", "openai"].includes(route.provider);'],
  ["a module constant walked for a provider id", "export const f = (): boolean => [ANTHROPIC].some((p) => p === route.provider);"],
] as const)("the inference scope refuses %s", async ([, body]) => {
  expect(await findings(ROLES, body)).toBe(1);
});

test.for([
  ["a total table keyed by the wire", TOTAL_TABLE],
  ["a total switch on the api", TOTAL_SWITCH],
  ["a wire compared with another route's", "export const f = (): boolean => row.wire === other.wire;"],
  ["a pin compared with its sentinel", "export const f = (): boolean => row.pin === CONNECTION_API_AUTO;"],
  ["a list of route data probed for an api", "export const f = (offered: readonly ChatApi[]): boolean => offered.includes(row.api);"],
  ["a list of route data walked for an api", "export const f = (offered: readonly ChatApi[]): boolean => offered.some((x) => x === row.api);"],
  [
    "a membership test against a total table keyed by the wire",
    'const ANSWERS: Readonly<Record<Wire, boolean>> = { "google-generative-ai": true, "openai-compat": false, "anthropic-messages": false, "agent-sdk": false, "local-light": false };\nexport const f = (): boolean => row.wire in ANSWERS && Object.hasOwn(ANSWERS, row.wire);',
  ],
  ["a fixed list walked for a value of no axis", `${FIXED_APIS}\nexport const f = (label: string): boolean => FIXED_APIS.some((x) => x === label);`],
  ["a curated row's pattern run over a model", "export const f = (pattern: RegExp): boolean => pattern.test(route.model);"],
] as const)("the inference scope passes %s", async ([, body]) => {
  expect(await findings(ROLES, body)).toBe(0);
});

test("the resolver is an inference file: it refuses an api pick by name and reads the wire's own facts", async () => {
  expect(await findings(RESOLVER, 'export const f = (): boolean => route.api === "responses";')).toBe(1);
  expect(
    await findings(RESOLVER, 'import { WIRE_DEFS } from "@orb/contracts/inference";\nexport const f = (): unknown => WIRE_DEFS[route.wire].runtime;'),
  ).toBe(0);
});

test("the backend scope reads its wire and api through tables, and never keys a read by dialect, provider or model", async () => {
  for (const body of [
    'export const f = (): boolean => route.wire === "google-generative-ai";',
    'export const f = (): boolean => route.api === "responses";',
    'export function f(): number {\n  switch (row.api) {\n    case "responses":\n      return 1;\n    default:\n      return 0;\n  }\n}',
    'export const f = (): boolean => route.dialect === "openrouter";',
    'export const f = (): boolean => route.provider === "anthropic";',
    'export const f = (): boolean => route.model === "deepseek-chat";',
    'export const f = (): boolean => (["openai"] as readonly Dialect[]).includes(route.dialect);',
    "declare const KEYED: Record<Dialect, number>;\nexport const f = (): number => KEYED[route.dialect];",
    'export const f = (): boolean => route.provider.startsWith("plugin:");',
    "declare const BAG: Record<string, number>;\nexport const f = (): number | undefined => BAG[route.provider];",
  ]) {
    expect(await findings(BACKEND, body), body).toBe(1);
  }
  for (const body of [
    TOTAL_TABLE,
    TOTAL_SWITCH,
    "declare const OPTIONS_KEY: ProviderId;\ndeclare const BAG: Record<string, number>;\nexport const f = (): number | undefined => BAG[OPTIONS_KEY];",
    'const ROUTER_KEY = "openrouter" as const;\ndeclare const BAG: Record<string, number>;\nexport const f = (): number | undefined => BAG[ROUTER_KEY];',
  ]) {
    expect(await findings(BACKEND, body), body).toBe(0);
  }
});

test("the server scope asks inference for route facts: no branch on a wire, api, dialect, provider or model", async () => {
  for (const body of [
    'export const f = (): boolean => route.wire === "agent-sdk";',
    'export const f = (): boolean => route.api === "responses";',
    'export const f = (): boolean => route.dialect === "openrouter";',
    'export const f = (): boolean => route.provider === "deepseek";',
    "export const f = (): boolean => route.provider === ANTHROPIC;",
    'export const f = (): boolean => route.model === "deepseek-chat";',
    'export function f(): number {\n  switch (route.wire) {\n    case "agent-sdk":\n      return 1;\n    default:\n      return 0;\n  }\n}',
    "export const f = (): boolean => route.api !== null && apis.includes(route.api);",
    'export const f = (): boolean => route.model.startsWith("claude-");',
    'import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";\nexport const f = (): boolean => route.provider === OPENROUTER_PROVIDER_ID;',
    'import type { CredentialView } from "@orb/contracts/credentials";\nimport { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";\ndeclare const held: readonly CredentialView[];\nexport const f = (): boolean => held.some((c) => c.provider === OPENROUTER_PROVIDER_ID);',
  ]) {
    expect(await findings(SERVER, body), body).toBe(1);
  }
  for (const body of [
    'export const f = (): boolean => route.prefill === "prefix-flag";',
    "export const f = (): boolean => route.provider === other.provider;",
    "export const f = (): boolean => route.api === null;",
  ]) {
    expect(await findings(SERVER, body), body).toBe(0);
  }
});

test("the contracts scope reads a wire's facts and a total table, and never compares a route's wire, api, dialect or reader with a name", async () => {
  for (const body of [
    'export const f = (): boolean => route.wire === "openai-compat";',
    'export const f = (): boolean => route.wire !== "agent-sdk";',
    'export const f = (): boolean => server.catalogReader === "openrouter";',
    'export const f = (): boolean => server.catalogReader !== "none";',
    'export const f = (): boolean => route.api === "responses";',
    'export function f(): number {\n  switch (route.wire) {\n    case "agent-sdk":\n      return 1;\n    default:\n      return 0;\n  }\n}',
  ]) {
    expect(await findings(CONTRACTS, body), body).toBe(1);
  }
  for (const body of [
    TOTAL_TABLE,
    TOTAL_SWITCH,
    'import { WIRE_DEFS } from "@orb/contracts/inference";\nexport const f = (): boolean => WIRE_DEFS[route.wire].takesDialect;',
    "export const f = (): boolean => row.wire === other.wire;",
  ]) {
    expect(await findings(CONTRACTS, body), body).toBe(0);
  }
});

test("every scope refuses a literal api handed to the route fold and a model or provider sniffed by its spelling", async () => {
  const foldImport = 'import { foldRouteFeatures } from "@orb/contracts/inference";';
  for (const path of [PLANNER, RESOLVER, ROLES, BACKEND, SERVER, CONTRACTS]) {
    for (const body of [
      `${foldImport}\nexport const f = (): unknown => foldRouteFeatures("responses");`,
      `${foldImport}\nexport const f = (): unknown => foldRouteFeatures(\`chat-completions\`);`,
      "export const f = (): boolean => /^claude-/u.test(route.model);",
      "export const f = (): boolean => /^anthropic$/u.exec(route.provider) !== null;",
      'export const f = (): boolean => route.model.split("/")[0] === "anthropic";',
      'export const f = (): boolean => route.model.slice(0, 7) === "claude-";',
      "export const f = (): boolean => route.provider.toLowerCase() === ANTHROPIC;",
      'export const f = (): boolean => route.model.toLowerCase().startsWith("gpt-");',
    ]) {
      expect(await findings(path, body), `${path}: ${body}`).toBe(1);
    }
    for (const body of [
      `${foldImport}\nexport const f = (): unknown => foldRouteFeatures(route.api);`,
      `${foldImport}\nexport const f = (): unknown => foldRouteFeatures(null);`,
      'declare const label: string;\nexport const f = (): boolean => /^claude-/u.test(label) && label.split("/")[0] === "anthropic";',
      'export const f = (): boolean => route.model.split("/")[0] === other.model;',
    ]) {
      expect(await findings(path, body), `${path}: ${body}`).toBe(0);
    }
  }
});

test("a namespace import is a table read only in the planner, and a member of another object never is", async () => {
  const namespaceImport = 'import * as inference from "@orb/contracts/inference";';
  expect(await findings(RESOLVER, `${namespaceImport}\nexport const f = (): unknown => inference.WIRE_DEFS["google"].runtime;`)).toBe(0);
  expect(await findings(PLANNER, "declare const own: { readonly WIRE_DEFS: number };\nexport const f = (): number => own.WIRE_DEFS;")).toBe(0);
});

test("a server file the allowance table names may branch on its one axis there, and on no other", async () => {
  const seed = "packages/server/src/entry/boot/seed-credential.ts";
  expect(await findings(seed, 'export const f = (): boolean => route.provider === "openrouter";')).toBe(0);
  expect(await findings(seed, 'export const f = (): boolean => route.wire === "agent-sdk";')).toBe(1);
  // Positive control: the same provider branch in a file the table does not name.
  expect(await findings(SERVER, 'export const f = (): boolean => route.provider === "openrouter";')).toBe(1);
});

test.for<readonly [string, Linter.RuleEntry]>([
  ["no options", "error"],
  ["an options object without a scope", ["error", {}]],
])("a mount with %s is a config error, never a silent planner scope", async ([, entry]) => {
  const fileName = join(ROOT, ROLES);
  const source = `${DECLARATIONS}\n${TOTAL_SWITCH}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const verify = (rule: Linter.RuleEntry): Linter.LintMessage[] =>
    new Linter({ cwd: ROOT }).verify(
      source,
      {
        files: ["**/*.ts"],
        plugins: config.plugins,
        languageOptions: {
          parser: tseslint.parser,
          parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, TSCONFIG, fileName, source)] },
        },
        rules: { [RULE]: rule },
      },
      { filename: fileName },
    );
  // Positive control: the same mount with its scope lints the file.
  expect(verify(["error", { scope: "inference" }])).toEqual([]);
  expect(() => verify(entry)).toThrow(/no-route-identity-branch/u);
});

test("the rule is on for every inference, inference-contracts and server file, and off outside them", async () => {
  expect((await resolvedConfig(eslint, join(ROOT, PLANNER))).rules[RULE]).toEqual([2, { scope: "planner" }]);
  expect((await resolvedConfig(eslint, join(ROOT, RESOLVER))).rules[RULE]).toEqual([2, { scope: "inference" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/inference/src/roles/chat-rounds.ts"))).rules[RULE]).toEqual([2, { scope: "inference" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/inference/src/backends/openai-compat/chat.ts"))).rules[RULE]).toEqual([2, { scope: "backend" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/server/src/domain/chat/engine/engine.ts"))).rules[RULE]).toEqual([2, { scope: "server" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/contracts/src/inference/wires.ts"))).rules[RULE]).toEqual([2, { scope: "inference" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/contracts/src/preset/index.ts"))).rules[RULE]).toBeUndefined();
});
