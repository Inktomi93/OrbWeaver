// `orb/vocabulary-literal` through the repository's resolved config and the real inference program: a literal that
// spells a registered vocabulary member where its slot is typed by that vocabulary, or a key that spells one in an
// object a string-keyed type reads, is refused outside the member map's home; the imported member, the home file and
// the same text in a slot of another concept pass.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { VOCABULARY_HOMES } from "../../tooling/src/eslint/vocabulary-literal.ts";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/vocabulary-literal";
const TSCONFIG = "packages/inference/tsconfig.json";
const PROBE = "packages/inference/src/roles/vocabulary-literal-probe.ts";
const CONTRACT_PROBE = "packages/contracts/src/inference/vocabulary-literal-probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBE));
}, 120_000);

const DECLARATIONS = [
  'import type { CatalogReader, ChatApi, ConnectionApi, Dialect, ImageSpelling, PlannedBodyKey, RerankRequestShape, ResolvedWarning, Wire, WarningCode } from "@orb/contracts/inference";',
  'import { WARNING_CODE, WIRE } from "@orb/contracts/inference";',
  'import { CHAT_WIRE_KEY } from "../contract/wire-vocabulary.ts";',
  "type ChatWireKey = (typeof CHAT_WIRE_KEY)[keyof typeof CHAT_WIRE_KEY];",
  "declare const wire: Wire;",
  "declare const maybeWire: Wire | undefined;",
  "declare function takeWire(value: Wire): void;",
  "declare function log(label: string): void;",
  "declare function assertNever(value: never): never;",
  "export const keep = [WIRE, WARNING_CODE, takeWire, log, assertNever, wire, maybeWire] as const;",
  "export type Keep = CatalogReader | ChatApi | ConnectionApi | Dialect | ImageSpelling | PlannedBodyKey | RerankRequestShape | ResolvedWarning | WarningCode | ChatWireKey;",
].join("\n");

async function findings(path: string, body: string, prefix = DECLARATIONS): Promise<readonly string[]> {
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
  return found.filter(({ ruleId }) => ruleId === RULE).map(({ message }) => message);
}

const refusal = (member: string, literal: string): string =>
  `Import the vocabulary member ${member} instead of spelling "${literal}" (Spine-TypeScript-and-Patterns §3).`;

test.for([
  ["a wire assigned to a wire slot", 'export const w: Wire = "agent-sdk";', "WIRE.agentSdk", "agent-sdk"],
  ["a wire passed to a wire parameter", 'takeWire("local-light");', "WIRE.localLight", "local-light"],
  ["a wire returned from a wire result", 'export function f(): Wire {\n  return "openai-compat";\n}', "WIRE.openaiCompat", "openai-compat"],
  ["a wire compared with a wire", 'export const b = maybeWire === "anthropic-messages";', "WIRE.anthropicMessages", "anthropic-messages"],
  [
    "a wire in a switch case",
    'export function f(): number {\n  switch (wire) {\n    case "google-generative-ai":\n      return 1;\n    default:\n      return 0;\n  }\n}',
    "WIRE.googleGenerativeAi",
    "google-generative-ai",
  ],
  ["a wire in a slot that adds a sentinel", 'export const p: Wire | "auto" = "local-light";', "WIRE.localLight", "local-light"],
  ["a wire listed in a wire array", 'export const ws: readonly Wire[] = ["agent-sdk"];', "WIRE.agentSdk", "agent-sdk"],
  [
    "a wire in a narrowed slot of two members",
    'export const h: Exclude<Wire, "agent-sdk" | "local-light" | "openai-compat"> = "google-generative-ai";',
    "WIRE.googleGenerativeAi",
    "google-generative-ai",
  ],
  [
    "a warning code in a warning",
    `export const w: ResolvedWarning = { code: "${WARNING_CODE.effortDropped}", message: "" };`,
    "WARNING_CODE.effortDropped",
    WARNING_CODE.effortDropped,
  ],
  [
    "a warning code compared with a code",
    `declare const code: WarningCode;\nexport const b = code === "${WARNING_CODE.effortDropped}";`,
    "WARNING_CODE.effortDropped",
    WARNING_CODE.effortDropped,
  ],
  [
    "a dialect default after ??",
    'declare const dialect: Dialect | undefined;\nexport const d = dialect ?? "openai-compatible";',
    "DIALECT.openaiCompatible",
    "openai-compatible",
  ],
  [
    "a default after ?? for a subset of the dialect",
    'declare const hosted: Exclude<Dialect, "openai"> | undefined;\nexport const d = hosted ?? "openrouter";',
    "DIALECT.openrouter",
    "openrouter",
  ],
  [
    "a rerank default after ?? in a keyed read",
    'declare const shape: RerankRequestShape | undefined;\ndeclare const BODIES: Readonly<Record<RerankRequestShape, number>>;\nexport const n = BODIES[shape ?? "score-params"];',
    "RERANK_REQUEST.scoreParams",
    "score-params",
  ],
  [
    "a code in a subset tuple built from the member map",
    `const FALLBACK = [WARNING_CODE.effortDropped, WARNING_CODE.effortClamped] as const;\nexport const f: (typeof FALLBACK)[number] = "${WARNING_CODE.effortDropped}";`,
    "WARNING_CODE.effortDropped",
    WARNING_CODE.effortDropped,
  ],
  [
    "a code in a switch over a constant read off a property typed by a subset tuple",
    `const DROPS = [WARNING_CODE.effortDropped, WARNING_CODE.effortClamped] as const;\ninterface Drop {\n  readonly kind: (typeof DROPS)[number];\n}\ndeclare const drop: Drop;\nexport function f(): number {\n  const kind = drop.kind;\n  switch (kind) {\n    case "${WARNING_CODE.effortClamped}":\n      return 1;\n    default:\n      return 0;\n  }\n}`,
    "WARNING_CODE.effortClamped",
    WARNING_CODE.effortClamped,
  ],
  [
    "a code in a subset tuple that adds a sentinel of its own",
    `const KINDS = [WARNING_CODE.effortDropped, WARNING_CODE.effortClamped, "own_mode"] as const;\nexport const k: (typeof KINDS)[number] = "${WARNING_CODE.effortDropped}";`,
    "WARNING_CODE.effortDropped",
    WARNING_CODE.effortDropped,
  ],
  [
    "a code in a tuple another tuple spreads",
    `const DROPS = [WARNING_CODE.effortDropped, WARNING_CODE.effortClamped] as const;\nconst ALL = [...DROPS, "own_mode"] as const;\nexport const k: (typeof ALL)[number] = "${WARNING_CODE.effortDropped}";`,
    "WARNING_CODE.effortDropped",
    WARNING_CODE.effortDropped,
  ],
  [
    "a code in a slot read off a property by an indexed access",
    `const DROPS = [WARNING_CODE.effortDropped, WARNING_CODE.effortClamped] as const;\ninterface Drop {\n  readonly kind: (typeof DROPS)[number];\n}\nexport const k: Drop["kind"] = "${WARNING_CODE.effortClamped}";`,
    "WARNING_CODE.effortClamped",
    WARNING_CODE.effortClamped,
  ],
  ["a wire body key in its key slot", 'export const k: ChatWireKey = "reasoning_content";', "CHAT_WIRE_KEY.reasoningContent", "reasoning_content"],
  ["a planned body key in a planned key slot", 'export const k: PlannedBodyKey = "tool_choice";', "PLANNED_BODY_KEY.toolChoice", "tool_choice"],
  [
    "a wire probed in a map keyed by wire",
    'declare const seen: ReadonlyMap<Wire, string>;\nexport const b = seen.has("agent-sdk");',
    "WIRE.agentSdk",
    "agent-sdk",
  ],
  ["a wire probed in a set of wires", 'declare const seen: ReadonlySet<Wire>;\nexport const b = seen.has("local-light");', "WIRE.localLight", "local-light"],
  ["a wire looked up in a wire list", 'declare const listed: readonly Wire[];\nexport const n = listed.indexOf("agent-sdk");', "WIRE.agentSdk", "agent-sdk"],
  [
    "a wire tested against a wire list",
    'declare const listed: readonly Wire[];\nexport const b = listed.includes("local-light");',
    "WIRE.localLight",
    "local-light",
  ],
  [
    "a wire as the key of a total wire table",
    'declare const table: Readonly<Record<Wire, number>>;\nexport const n = table["anthropic-messages"];',
    "WIRE.anthropicMessages",
    "anthropic-messages",
  ],
  [
    "a wire as the key of a table that satisfies a wire record",
    'const TABLE = { "openai-compat": 1, "anthropic-messages": 2, "google-generative-ai": 3, "agent-sdk": 4, "local-light": 5 } as const satisfies Record<Wire, number>;\nexport const n = TABLE["agent-sdk"];',
    "WIRE.agentSdk",
    "agent-sdk",
  ],
  [
    "a wire tested with in against a total wire table",
    'declare const table: Readonly<Record<Wire, number>>;\nexport const b = "local-light" in table;',
    "WIRE.localLight",
    "local-light",
  ],
] as const)("refuses %s", async ([, body, member, literal]) => {
  expect(await findings(PROBE, body)).toEqual([refusal(member, literal)]);
});

test.for([
  ["the imported wire member", "export const w: Wire = WIRE.agentSdk;"],
  ["the imported warning code", "export const w: ResolvedWarning = { code: WARNING_CODE.effortDropped, message: '' };"],
  ["a log label of the same text", 'log("agent-sdk");'],
  ["a header value of the same text", 'export const h = new Headers({ "x-client": "agent-sdk" });'],
  ["a plain string of the same text", 'export const label: string = "anthropic-messages";'],
  ["the same text as a catalog reader", 'export const r: CatalogReader = "agent-sdk";'],
  ["the same text as a chat api", 'export const a: ChatApi = "anthropic-messages";'],
  ["the same text in a named vocabulary of its own", 'export const s: ImageSpelling = "openai";'],
  [
    "the same text in a subset slot a schema infers",
    'import { IMAGE_SPELLINGS } from "@orb/contracts/inference";\nimport { z } from "zod";\nconst schema = z.strictObject({ spelling: z.enum(IMAGE_SPELLINGS) });\nexport const v: z.infer<typeof schema> = { spelling: "openrouter" };',
  ],
  ["the same text as a pinned api", 'export const a: ConnectionApi = "anthropic-messages";'],
  [
    "a slot a generic narrows to one member",
    'type ApiOf<W extends Wire> = W extends "agent-sdk" ? "agent-sdk" : ChatApi;\ndeclare function address<W extends Wire>(wire: W, api: ApiOf<W>): void;\ndeclare const sdk: "agent-sdk";\naddress(sdk, "agent-sdk");',
  ],
  ["a slot spelled as the one literal in place", 'export const n: "agent-sdk" = "agent-sdk";'],
  [
    "a code in a tuple of one member beside a sentinel",
    `const ONE = [WARNING_CODE.effortDropped, "own_mode"] as const;\nexport const k: (typeof ONE)[number] = "${WARNING_CODE.effortDropped}";`,
  ],
  [
    "a code compared with a constant whose source spells its subset in place",
    `declare const raw: "${WARNING_CODE.effortDropped}" | "${WARNING_CODE.effortClamped}";\nconst kind = raw;\nexport const b = kind === "${WARNING_CODE.effortDropped}";`,
  ],
  [
    "a key of a total table",
    'export const t: Readonly<Record<Wire, number>> = { "openai-compat": 1, "anthropic-messages": 2, "google-generative-ai": 3, "agent-sdk": 4, "local-light": 5 };',
  ],
  ["a type position", 'export type Hosted = Exclude<Wire, "agent-sdk">;'],
  ["a body key in an object no type reads", 'export const local = { reasoning_content: "" };'],
  ["a body key computed from the member map in a bag", 'export const body: Record<string, unknown> = { [CHAT_WIRE_KEY.reasoningContent]: "" };'],
  ["a body key in an untyped body", 'export const body: Record<string, unknown> = { ["reasoning_content"]: "" };'],
  ["a body key in a bag no vocabulary home declares", 'export const body: Record<string, unknown> = { reasoning_content: "" };'],
  ["a wire as a quoted key of a table no vocabulary home declares", 'export const byWire: Readonly<Record<string, number>> = { "agent-sdk": 1 };'],
  ["a log field that spells a delta key", 'declare function logFields(fields: Readonly<Record<string, unknown>>): void;\nlogFields({ index: 2, model: "m" });'],
  ["the same text probed in a set of strings", 'declare const names: ReadonlySet<string>;\nexport const b = names.has("agent-sdk");'],
  ["the same text as the key of a string-keyed table", 'declare const byName: Readonly<Record<string, number>>;\nexport const n = byName["agent-sdk"];'],
  [
    "the same text tested with in against a string-keyed table",
    'declare const byName: Readonly<Record<string, number>>;\nexport const b = "agent-sdk" in byName;',
  ],
] as const)("passes %s", async ([, body]) => {
  expect(await findings(PROBE, body)).toEqual([]);
});

test("the contracts inference tree is held to the same rule", async () => {
  const prefix = 'import type { Wire } from "./wires.ts";';
  expect(await findings(CONTRACT_PROBE, 'export const w: Wire = "agent-sdk";', prefix)).toEqual([refusal("WIRE.agentSdk", "agent-sdk")]);
});

// A bag whose type a vocabulary home declares carries vocabulary words, so a key spelled there is refused; the same body
// in a bag of a local type is another concept's and passes. The probe is the chat body keys' home with the bag appended,
// so the declaring file is a home while the delta keys, homed in contracts and imported there, stay active.
test("a key in a bag a vocabulary home declares is refused", async () => {
  const [bodyHome] = VOCABULARY_HOMES.filter(({ members }) => members === "CHAT_BODY_KEY").map(({ file }) => file.slice(1));
  const home = bodyHome ?? "";
  const source = readFileSync(join(ROOT, home), "utf8");
  const bag = "export type HomeBag = Record<string, unknown>;\nexport const homeBody: HomeBag = { tool_calls: [] };";
  expect(await findings(home, bag, source)).toEqual([refusal("CHAT_DELTA_KEY.toolCalls", "tool_calls")]);
  const localBag = "type LocalBag = Record<string, unknown>;\nexport const localBody: LocalBag = { tool_calls: [] };";
  expect(await findings(PROBE, localBag)).toEqual([]);
});

// The home spells each member once; the same literal appended there passes, and the control beside it proves the
// rule reads that file's registry entry rather than skipping the program.
test("the home file of a member map spells its members", async () => {
  const [wireHome] = VOCABULARY_HOMES.filter(({ members }) => members === "WIRE").map(({ file }) => file.slice(1));
  expect(wireHome).toBeDefined();
  const home = wireHome ?? "";
  const source = readFileSync(join(ROOT, home), "utf8");
  const appended = 'export const probe: Wire = "agent-sdk";';
  expect(await findings(home, appended, source)).toEqual([]);
  expect(await findings(CONTRACT_PROBE, appended, 'import type { Wire } from "./wires.ts";')).toHaveLength(1);
});
