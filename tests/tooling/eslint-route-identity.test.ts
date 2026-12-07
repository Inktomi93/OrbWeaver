// `orb/no-route-identity-branch` through the repository's resolved config: a planner and the resolver read route data,
// never who the route is (docs/plans/model-facts/design.md). The checker's type decides, whatever the operand is named:
// a branch on a wire, an api or a dialect is refused against anything, a provider id or model id only against a literal
// or a module constant, and a planner may not key a table by wire or api, read the protocol defaults or sniff a model
// family. The resolver scope picks routes by api, so an api comparison and a keyed wire read stay legal there. A backend
// owns its wire, so it may branch on the wire and api it speaks, but never on a dialect, a provider or a model.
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
const BACKEND = "packages/inference/src/backends/route-identity-probe.ts";
const SERVER = "packages/server/src/domain/route-identity-probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PLANNER));
}, 120_000);

const DECLARATIONS = [
  'import type { ChatApi, Dialect, ProviderId, Wire, PrefillMode } from "@orb/contracts/inference";',
  'import type { ModelId } from "@orb/kit/ids";',
  "declare const route: { readonly wire: Wire; readonly api: ChatApi | null; readonly dialect: Dialect; readonly provider: ProviderId; readonly model: ModelId; readonly prefill: PrefillMode };",
  "declare const other: { readonly provider: ProviderId; readonly model: ModelId };",
  'declare const narrowed: Exclude<Wire, "agent-sdk">;',
  "declare const byWire: Readonly<Record<string, number>>;",
  "declare const apis: readonly ChatApi[];",
  'const ANTHROPIC = "anthropic" as const;',
  "export const keep = [byWire, apis, ANTHROPIC, other] as const;",
].join("\n");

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
  expect(
    found.filter(({ fatal }) => fatal === true),
    body,
  ).toEqual([]);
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
  ["an openrouter literal that is no dialect", 'export const f = (reader: "openrouter" | "none"): boolean => reader === "openrouter";'],
  [
    "a route feature whose members a dialect shares",
    'import type { ImageSpelling } from "@orb/contracts/inference";\nexport const f = (s: ImageSpelling): boolean => s !== "openai" && s === "openrouter";',
  ],
  [
    "a catalog reader narrowed to the router",
    'import type { CatalogReader } from "@orb/contracts/inference";\nexport const f = (reader: CatalogReader): boolean => reader === "openrouter";',
  ],
] as const)("the planner scope passes %s", async ([, body]) => {
  expect(await findings(PLANNER, body)).toBe(0);
});

test("the resolver scope picks routes by api and reads the wire's own facts, but never branches on a wire, dialect or name", async () => {
  // Refused: the same identity branches a planner may not take.
  for (const body of [
    'export const f = (): boolean => route.wire === "anthropic";',
    'export const f = (): boolean => route.dialect === "openrouter";',
    'export const f = (): boolean => route.model === "deepseek-chat";',
  ]) {
    expect(await findings(RESOLVER, body), body).toBe(1);
  }
  // Allowed: an api pick, and a keyed read of the wire's own definition.
  for (const body of [
    'export const f = (): boolean => route.api === "responses";',
    'import { WIRE_DEFS } from "@orb/contracts/inference";\nexport const f = (): unknown => WIRE_DEFS[route.wire].runtime;',
  ]) {
    expect(await findings(RESOLVER, body), body).toBe(0);
  }
});

test("the backend scope branches on its own wire and api, but never on a dialect, a provider or a model", async () => {
  for (const body of [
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
    'export const f = (): boolean => route.wire === "anthropic-messages";',
    'export const f = (): boolean => route.api === "responses";',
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

test("every scope refuses a literal api handed to the route fold and a model or provider sniffed by its spelling", async () => {
  const foldImport = 'import { foldRouteFeatures } from "@orb/contracts/inference";';
  for (const path of [PLANNER, RESOLVER, BACKEND, SERVER]) {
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

test("the rule is on for every planner, resolve, backend and server file, and off outside them", async () => {
  expect((await resolvedConfig(eslint, join(ROOT, PLANNER))).rules[RULE]).toEqual([2, { scope: "planner" }]);
  expect((await resolvedConfig(eslint, join(ROOT, RESOLVER))).rules[RULE]).toEqual([2, { scope: "resolver" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/inference/src/backends/openai-compat/chat.ts"))).rules[RULE]).toEqual([2, { scope: "backend" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/server/src/domain/chat/engine/engine.ts"))).rules[RULE]).toEqual([2, { scope: "server" }]);
  expect((await resolvedConfig(eslint, join(ROOT, "packages/inference/src/roles/chat-rounds.ts"))).rules[RULE]).toBeUndefined();
});
