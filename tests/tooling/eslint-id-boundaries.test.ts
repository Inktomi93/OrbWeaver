// The id-brand, wire-object and response-body bans run as native ESLint rules; these controls drive the configured rules through
// the real flat config, one planted source per arm, so a rule that loses its scope or its selector goes red here.

import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import type { ResolvedConfig } from "./_eslint-config.ts";
import { resolvedConfig } from "./_eslint-config.ts";
import { scaledBudget } from "./_load-budget.ts";
import { programForSource } from "./_typescript-program.ts";

// The first case loads the whole flat config, which dwarfs every later one.
const CONFIG_LOAD_TIMEOUT_MS = scaledBudget(60_000);

const FAKE_DISABLED = "orb/no-fake-disabled-id";

const RAW_ID = "orb/no-raw-id";
const WIRE_JSON = "orb/wire-json-parsed-at-consumer";
const SANDBOX_WIRE_ID = "orb/sandbox-wire-id";
const PLUGIN_CONTRACT = "packages/contracts/src/plugin/probe.ts";

const CLIENT = "packages/client/src/data/probe.ts";
const SERVER = "packages/server/src/probe.ts";
const CONTRACTS = "packages/contracts/src/probe.ts";

const eslints = new Map<string, ESLint>();
const configs = new Map<string, Promise<ResolvedConfig>>();

async function configFor(root: string, filename: string): Promise<ResolvedConfig> {
  const key = `${root}\0${filename}`;
  return await configs.getOrInsertComputed(key, () =>
    resolvedConfig(
      eslints.getOrInsertComputed(root, () => new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: root })),
      filename,
    ),
  );
}

async function messages(root: string, rule: string, source: string, path: string): Promise<readonly Linter.LintMessage[]> {
  const filename = join(root, path);
  const config = await configFor(root, filename);
  expect(config).toBeDefined();
  let configPath = "tsconfig.node.json";
  if (path.startsWith("packages/contracts/")) {
    configPath = "packages/contracts/tsconfig.json";
  } else if (path.startsWith("tooling/")) {
    configPath = "tooling/tsconfig.json";
  }
  const programs = rule === RAW_ID ? [programForSource(root, configPath, filename, source)] : null;
  const found = new Linter().verify(
    source,
    {
      files: ["**/*.{ts,tsx}"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { project: false, projectService: false, programs, ecmaFeatures: { jsx: true } } },
      linterOptions: { reportUnusedDisableDirectives: "error" },
      rules: { [rule]: config.rules[rule] ?? "off" },
    },
    { filename },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return found;
}

type Row = readonly [name: string, source: string, count: number];

function rows(rule: string, path: string, table: readonly Row[]): void {
  for (const [name, source, count] of table) {
    test(
      `${rule} ${name}`,
      async ({ repoRoot }) => {
        expect(await messages(repoRoot, rule, source, path)).toHaveLength(count);
      },
      CONFIG_LOAD_TIMEOUT_MS,
    );
  }
}

rows(FAKE_DISABLED, CLIENT, [
  ["direct empty sentinel", 'import { castId } from "@orb/kit/ids";\nexport const x = castId("");\n', 1],
  ["single-quoted sentinel", "import { castId } from '@orb/kit/ids';\nexport const x = castId('');\n", 1],
  ["empty template sentinel", 'import { castId } from "@orb/kit/ids";\nexport const x = castId(``);\n', 1],
  ["typed call keeps the sentinel", 'import { castId } from "@orb/kit/ids";\nexport const x = castId<ChatId>("");\n', 1],
  ["cast operand cannot hide the sentinel", 'import { castId } from "@orb/kit/ids";\nexport const x = castId("" as string);\n', 1],
  ["two stacked assertions cannot hide the sentinel", 'import { castId } from "@orb/kit/ids";\nexport const x = castId("" as string as string);\n', 1],
  [
    "a template under two wrappers cannot hide the sentinel",
    'import { castId } from "@orb/kit/ids";\nexport const x = castId(`` satisfies string as string);\n',
    1,
  ],
  ["satisfies operand cannot hide the sentinel", 'import { castId } from "@orb/kit/ids";\nexport const x = castId("" satisfies string);\n', 1],
  ["namespace member", 'import * as ids from "@orb/kit/ids";\nexport const x = ids.castId("");\n', 1],
  ["computed namespace member", 'import * as ids from "@orb/kit/ids";\nexport const x = ids["castId"]("");\n', 1],
  ["an import alias is itself refused so no spelling hides the seam", 'import { castId as brand } from "@orb/kit/ids";\nexport const x = brand(1);\n', 1],
  ["an unresolvable door cannot hide the sentinel", 'import { castId } from "./nowhere.ts";\nexport const x = castId("");\n', 1],
  ["nonempty id", 'import { castId } from "@orb/kit/ids";\nexport const x = castId("chat_123");\n', 0],
  ["dynamic argument", 'import { castId } from "@orb/kit/ids";\nexport const x = castId(raw);\n', 0],
  // biome-ignore lint/suspicious/noTemplateCurlyInString: The fixture asserts literal template-source bytes, not interpolation in this test.
  ["template with a substitution", 'import { castId } from "@orb/kit/ids";\nexport const x = castId(`${raw}`);\n', 0],
  ["empty argument list", 'import { castId } from "@orb/kit/ids";\nexport const x = castId();\n', 0],
  ["unrelated helper", 'export const x = other("");\n', 0],
]);

rows(FAKE_DISABLED, SERVER, [["the sentinel is a query-key defect, so the server has no version of it", 'export const x = castId("");\n', 0]]);

test(
  `${FAKE_DISABLED} a line permission names the rule and is consumed`,
  async ({ repoRoot }) => {
    const permission = `// eslint-disable-next-line ${FAKE_DISABLED} -- Bounded native permission control.\n`;
    const bad = 'export const x = castId("");\n';
    expect(await messages(repoRoot, FAKE_DISABLED, permission + bad, CLIENT)).toEqual([]);
    expect(await messages(repoRoot, FAKE_DISABLED, `${permission}export const y = 1;\n`, CLIENT)).toMatchObject([
      { ruleId: null, message: expect.stringContaining("Unused eslint-disable directive") },
    ]);
  },
  CONFIG_LOAD_TIMEOUT_MS,
);

const ZOD = 'import { z } from "zod";\n';

rows(RAW_ID, CONTRACTS, [
  ["a raw id field loses its brand", `${ZOD}export const schema = z.object({ userId: z.string() });\n`, 1],
  ["wrapper chains cannot hide the raw string root", `${ZOD}export const schema = z.object({ chatId: z.string().nullable().optional() });\n`, 1],
  ["an aliased z", 'import { z as schema } from "zod";\nexport const value = schema.object({ chatId: schema.string().nullable() });\n', 1],
  ["the bare builder export", 'import { string } from "zod";\nexport const schema = { userId: string() };\n', 1],
  ["a renamed bare builder export", 'import { string as text } from "zod";\nexport const schema = { userId: text() };\n', 1],
  ["the namespace spelling", 'import * as z from "zod";\nexport const schema = { userId: z.string() };\n', 1],
  ["a namespace member", 'import * as zod from "zod";\nexport const schema = { userId: zod.z.string() };\n', 1],
  ["a computed builder member", `${ZOD}export const schema = { userId: z["string"]() };\n`, 1],
  ["a string-literal key", `${ZOD}export const schema = { "userId": z.string() };\n`, 1],
  ["a parenthesized builder", `${ZOD}export const schema = { userId: ((z.string))() };\n`, 1],
  ["a zod subpath door", 'import { z } from "zod/v4";\nexport const schema = { userId: z.string() };\n', 1],
  ["the coerce builder is still a raw string", `${ZOD}export const schema = z.object({ ownerId: z.coerce.string() });\n`, 1],
  ["a bare coerce import", 'import { coerce } from "zod";\nexport const schema = { ownerId: coerce.string() };\n', 1],
  ["a const-bound builder", `${ZOD}const str = z.string;\nexport const schema = { chatId: str() };\n`, 1],
  ["a const bound to the coerce builder", `${ZOD}const str = z.coerce.string;\nexport const schema = { chatId: str() };\n`, 1],
  ["a builder rebound through two consts", `${ZOD}const first = z.string;\nconst second = first;\nexport const schema = { chatId: second() };\n`, 1],
  ["a const bound to a project builder is not zod", 'import { text } from "./local-zod";\nconst str = text;\nexport const schema = { chatId: str() };\n', 0],
  ["a reassigned binding is not a stable builder", `${ZOD}let str = z.string;\nstr = () => ({});\nexport const schema = { chatId: str() };\n`, 0],
  ["two raw ids keep two findings", `${ZOD}export const schema = { userId: z.string(), chatId: z.string() };\n`, 2],
  ["the canonical validating schema", 'import { typeIdSchema } from "@orb/kit/ids";\nexport const schema = { userId: typeIdSchema("user") };\n', 0],
  ["ordinary strings with no id position", `${ZOD}export const schema = z.object({ username: z.string() });\n`, 0],
  ["a different builder at an id position", `${ZOD}export const schema = z.object({ userId: z.number() });\n`, 0],
  ["a local same-named builder is not zod evidence", "const z = { string: () => ({}) };\nexport const schema = { userId: z.string() };\n", 0],
  ["an inner binding shadows the import", `${ZOD}{\n  const z = { string: () => ({}) };\n  const value = { shadowId: z.string() };\n}\n`, 0],
  ["a project module spelling itself z is not zod", 'import { z } from "./local-zod";\nexport const schema = { userId: z.string() };\n', 0],
  ["a computed key is not an id name", `${ZOD}const userId = "x";\nexport const schema = { [userId]: z.string() };\n`, 0],
  ["a shorthand property has no builder", `${ZOD}const userId = z.string();\nexport const schema = { userId };\n`, 0],
  ["a lowercase suffix is not an id name", `${ZOD}export const schema = { valid: z.string() };\n`, 0],
]);

rows(RAW_ID, "tooling/src/probe.ts", [["the authored tooling tree is judged too", `${ZOD}export const schema = { runId: z.string() };\n`, 1]]);
rows(RAW_ID, "tests/x/probe.ts", [["the tests tree is judged too", `${ZOD}export const schema = { runId: z.string() };\n`, 1]]);

test(
  `${RAW_ID} a line permission names the rule and is consumed`,
  async ({ repoRoot }) => {
    const permission = `// eslint-disable-next-line ${RAW_ID} -- Bounded native permission control.\n`;
    expect(await messages(repoRoot, RAW_ID, `${ZOD}export const s = {\n  ${permission}  requestId: z.string(),\n};\n`, CONTRACTS)).toEqual([]);
    expect(await messages(repoRoot, RAW_ID, `${ZOD}${permission}export const s = 1;\n`, CONTRACTS)).toMatchObject([
      { ruleId: null, message: expect.stringContaining("Unused eslint-disable directive") },
    ]);
  },
  CONFIG_LOAD_TIMEOUT_MS,
);

const WIRE_OBJECT = "orb/wire-object-declares-mode";

rows(WIRE_OBJECT, CONTRACTS, [
  ["a bare object strips an undeclared key silently", `${ZOD}export const s = z.object({ a: z.string() });\n`, 1],
  ["a multi-line chain is the same call", `${ZOD}export const s = z\n  .object({ a: z.string() })\n  .optional();\n`, 1],
  ["a method spelling of loose mode", `${ZOD}export const s = z.object({ a: z.string() }).loose();\n`, 1],
  ["a method spelling of strict mode", `${ZOD}export const s = z.object({ a: z.string() }).strict();\n`, 1],
  ["a bare object nested in a strict one", `${ZOD}export const s = z.strictObject({ inner: z.object({ a: z.string() }) });\n`, 1],
  ["a strip read after another method", `${ZOD}export const s = z.object({ a: z.string() }).optional().strip;\n`, 1],
  ["the wire spelling", `${ZOD}export const s = z.strictObject({ a: z.string() });\n`, 0],
  ["the declared loose spelling", `${ZOD}export const s = z.looseObject({ a: z.string() });\n`, 0],
  ["the declared strip spelling", `${ZOD}export const s = z.object({ a: z.string() }).strip();\n`, 0],
  ["a declared strip with a later wrapper", `${ZOD}export const s = z\n  .object({ a: z.string() })\n  .strip()\n  .optional();\n`, 0],
  ["an uncalled strip declares nothing", `${ZOD}export const s = z.object({ a: z.string() }).strip;\n`, 1],
  ["an uncalled object builder", `${ZOD}export const make = z.object;\n`, 1],
  ["the declared typed-remainder spelling", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.number());\n`, 0],
  ["an uncalled catchall declares nothing", `${ZOD}export const s = z.object({ a: z.string() }).catchall;\n`, 1],
  ["a catchall typed by a named schema", `${ZOD}const member = z.number();\nexport const s = z.object({ a: z.string() }).catchall(member);\n`, 0],
  ["an unknown catchall remainder", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.unknown());\n`, 1],
  ["an any catchall remainder", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.any());\n`, 1],
  ["a wrapped unknown catchall remainder", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.unknown().nullable());\n`, 1],
  ["an any nested in a catchall remainder", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.array(z.any()));\n`, 1],
  ["an untyped custom catchall remainder", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.custom());\n`, 1],
  ["an unchecked custom catchall remainder", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.custom<number>());\n`, 1],
  [
    "a typed and checked custom catchall remainder",
    `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.custom<number>((v) => typeof v === "number"));\n`,
    0,
  ],
  ["a declared catchall re-moded to strip", `${ZOD}export const s = z.object({ a: z.string() }).catchall(z.number()).strip();\n`, 1],
  ["a strict constructor re-moded by catchall", `${ZOD}export const s = z.strictObject({ a: z.string() }).catchall(z.number());\n`, 1],
  ["a declared strip re-moded to loose", `${ZOD}export const s = z.object({ a: z.string() }).strip().loose();\n`, 1],
  ["a strict constructor re-moded to loose", `${ZOD}export const s = z.strictObject({ a: z.string() }).loose();\n`, 1],
  ["a loose constructor re-moded by passthrough", `${ZOD}export const s = z.looseObject({ a: z.string() }).passthrough();\n`, 1],
  ["a computed builder member", `${ZOD}export const s = z["object"]({ a: z.string() });\n`, 1],
  ["a destructured builder", `${ZOD}const { object } = z;\nexport const s = object({ a: z.string() });\n`, 1],
  ["the namespace rebound to another name", `${ZOD}const y = z;\nexport const s = y.object({ a: z.string() });\n`, 1],
  ["an aliased z import", 'import { z as zod } from "zod";\nexport const s = zod.object({ a: zod.string() });\n', 1],
  ["a bare builder import", 'import { object, string } from "zod";\nexport const s = object({ a: string() });\n', 2],
  ["a namespace import", 'import * as zod from "zod";\nexport const s = zod.object({ a: zod.string() });\n', 1],
  ["a default import", 'import zod from "zod";\nexport const s = zod.object({ a: zod.string() });\n', 1],
  ["an aliased z from a zod subpath", 'import { z as v4 } from "zod/v4";\nexport const s = v4.object({ a: v4.string() });\n', 1],
  ["the house import from a zod subpath", 'import { z } from "zod/v4";\nexport const s = z.strictObject({ a: z.string() });\n', 0],
  ["a type-only zod import", 'import type { ZodType } from "zod";\nexport type T = ZodType;\n', 0],
  ["an inline type specifier beside z", 'import { type ZodType, z } from "zod";\nexport const s: ZodType = z.strictObject({ a: z.string() });\n', 0],
]);

rows(WIRE_OBJECT, "packages/server/src/transport/trpc/probe.ts", [
  ["the transport tree is judged", `${ZOD}export const s = z.object({ a: z.string() });\n`, 1],
]);
rows(WIRE_OBJECT, SERVER, [["a server domain is judged", `${ZOD}export const s = z.object({ a: z.string() });\n`, 1]]);
rows(WIRE_OBJECT, "packages/inference/src/backends/probe.ts", [["an inference backend is judged", `${ZOD}export const s = z.object({ a: z.string() });\n`, 1]]);
rows(WIRE_OBJECT, "tooling/src/probe/probe.ts", [["a tooling source is judged", `${ZOD}export const s = z.object({ a: z.string() });\n`, 1]]);
rows(WIRE_OBJECT, "scripts/ci/probe.ts", [["a repository script is judged", `${ZOD}export const s = z.object({ a: z.string() });\n`, 1]]);
rows(WIRE_OBJECT, "tests/tooling/probe.ts", [["a test sits outside the source trees", `${ZOD}export const s = z.object({ a: z.string() });\n`, 0]]);

const WIRE_IDS = 'import type { AssetId, CharacterId, MessageId, SandboxWireId } from "@orb/kit/ids";\n';

rows(SANDBOX_WIRE_ID, PLUGIN_CONTRACT, [
  ["a bare id field", "export interface Upsert { readonly bookId: string }\n", 1],
  ["a nullable bare id field", "export interface View { readonly characterId: string | null }\n", 1],
  ["a readonly bare id list", "export interface Quiet { readonly imageAssetIds?: readonly string[] }\n", 1],
  ["a mutable bare id list", "export interface Quiet { imageAssetIds: string[] }\n", 1],
  ["a bare id parameter of a host function type", "export interface Host { listEntries: (chat: string, bookId: string) => void }\n", 1],
  ["a bare id inside an inline argument object", "export interface Host { requestTurn: (p?: { speakerCharacterId?: string }) => void }\n", 1],
  ["a guest-facing view's own id", "export interface PluginMessageView { readonly id: string }\n", 1],
  ["the typed wire id", `${WIRE_IDS}export interface View { readonly characterId: SandboxWireId<CharacterId> | null }\n`, 0],
  ["a typed wire id list", `${WIRE_IDS}export interface Quiet { readonly imageAssetIds?: readonly SandboxWireId<AssetId>[] }\n`, 0],
  ["a typed view id", `${WIRE_IDS}export interface PluginMessageView { readonly id: SandboxWireId<MessageId> }\n`, 0],
  ["guest-authored keys are not entity ids", "export interface Act { readonly actionId: string; readonly surfaceId: string; readonly callId: string }\n", 0],
  ["an author key named id outside a view", "export interface PluginGridTile { readonly id: string }\n", 0],
  ["a lowercase suffix is not an id name", "export interface Row { readonly valid: string }\n", 0],
]);

rows(SANDBOX_WIRE_ID, SERVER, [["the rule judges only the plugin contracts", "export interface Row { readonly bookId: string }\n", 0]]);

const ROW_TYPE = "interface Row { readonly id: string }\n";

rows(WIRE_JSON, CLIENT, [
  [
    "an annotated binding of the body",
    `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  const body: Row = await res.json();\n  return body;\n}\n`,
    1,
  ],
  ["an angle-bracket cast of the body", `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  return <Row>await res.json();\n}\n`, 1],
  [
    "a body bound as unknown",
    `${ROW_TYPE}export async function read(res: Response): Promise<unknown> {\n  const body: unknown = await res.json();\n  return body;\n}\n`,
    0,
  ],
  ["an awaited body cast to a hand-spelled shape", `${ROW_TYPE}export const read = async (res: Response): Promise<Row> => (await res.json()) as Row;\n`, 1],
  ["a satisfies over the body", `${ROW_TYPE}export const read = async (res: Response) => (await res.json()) satisfies Row;\n`, 1],
  ["an unawaited Promise cast", `${ROW_TYPE}export const read = (res: Response): Promise<Row> => res.json() as Promise<Row>;\n`, 1],
  [
    "a then callback returning the body, as an expression",
    `${ROW_TYPE}export const load = (u: string): Promise<Row> => fetch(u).then((r) => r.json()) as Promise<Row>;\n`,
    1,
  ],
  [
    "a then callback returning the body, as a final return",
    `${ROW_TYPE}export const load = (u: string): Promise<Row> => fetch(u).then(function (r) {\n  return r.json();\n}) as Promise<Row>;\n`,
    1,
  ],
  ["JSON.parse over the text body", `${ROW_TYPE}export const load = async (res: Response): Promise<Row> => JSON.parse(await res.text()) as Row;\n`, 1],
  [
    "an unknown step does not launder the body",
    `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  return (await res.json()) as unknown as Row;\n}\n`,
    1,
  ],
  [
    "a body held in an unreassigned const",
    `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  const body = await res.json();\n  return body as Row;\n}\n`,
    1,
  ],
  [
    "a body held in an unreassigned let",
    `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  let body = await res.json();\n  return body as Row;\n}\n`,
    1,
  ],
  [
    "a local body inside a then block",
    `${ROW_TYPE}export const inThen = (u: string): Promise<Row> => fetch(u).then(async (r) => {\n  const b = await r.json();\n  return b;\n}) as Promise<Row>;\n`,
    1,
  ],
  [
    "the bracket spelling of the body read",
    `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  return (await res["json"]()) as Row;\n}\n`,
    1,
  ],
  [
    "the bracket spelling of the then callback",
    `${ROW_TYPE}export const chained = (u: string): Promise<Row> => fetch(u)["then"]((r) => r["json"]()) as Promise<Row>;\n`,
    1,
  ],
  [
    "the bracket spelling of JSON.parse over text",
    `${ROW_TYPE}export const texted = async (res: Response): Promise<Row> => JSON["parse"](await res["text"]()) as Row;\n`,
    1,
  ],
  [
    "a cast and a satisfies each keep their finding",
    `${ROW_TYPE}export const peek = async (res: Response): Promise<{ readonly error?: string }> => (await res.json()) satisfies { readonly error?: string } as never;\n`,
    1,
  ],
  [
    "the remedy is a schema parse",
    "declare const schema: { parse(value: unknown): { id: string } };\nexport const parsed = async (res: Response) => schema.parse(await res.json());\n",
    0,
  ],
  [
    "the remedy inside a then callback",
    "declare const schema: { parse(value: unknown): { id: string } };\nexport const viaSchema = (u: string): Promise<{ id: string }> => fetch(u).then(async (r) => schema.parse(await r.json()));\n",
    0,
  ],
  [
    "the bracket spelling of the remedy",
    'declare const schema: { parse(value: unknown): { id: string } };\nexport const parsed = async (res: Response) => schema.parse(await res["json"]());\n',
    0,
  ],
  [
    "the bracket spelling of a json method that takes an argument",
    'declare const doc: { json(key: string): unknown };\nexport const other = (): string => doc["json"]("k") as string;\n',
    0,
  ],
  ["the bracket spelling of an unknown target", 'export const opaque = async (res: Response): Promise<unknown> => (await res["json"]()) as unknown;\n', 0],
  ["an unknown target stays opaque", "export const opaque = async (res: Response): Promise<unknown> => (await res.json()) as unknown;\n", 0],
  [
    "an unknown Promise target through then",
    "export const chained = (u: string): Promise<unknown> => fetch(u).then((r) => r.json()) as Promise<unknown>;\n",
    0,
  ],
  [
    "a literal of only unknown members stays opaque",
    "export const open = async (res: Response): Promise<{ readonly error?: unknown }> => (await res.json()) as { readonly error?: unknown; readonly written?: { readonly json?: unknown } };\n",
    0,
  ],
  [
    "a json method that takes an argument",
    'declare const doc: { json(key: string): unknown };\nexport const other = (): string => doc.json("k") as string;\n',
    0,
  ],
  [
    "JSON.parse of a string that is not a text body",
    "declare const stored: string;\nexport const local = (): { id: string } => JSON.parse(stored) as { id: string };\n",
    0,
  ],
  [
    "a reassigned local is not followed",
    "declare const schema: { parse(value: unknown): { id: string } };\nexport async function reassigned(res: Response): Promise<{ id: string }> {\n  let body: unknown = await res.json();\n  body = schema.parse(body);\n  return body as { id: string };\n}\n",
    0,
  ],
  [
    "a parameter shadows an outer body const",
    "const outer = fetch('/x').then((r) => r.json());\nexport const shadow = (outer: unknown): { id: string } => outer as { id: string };\n",
    0,
  ],
  [
    "an inner block binding shadows an outer body const",
    "declare const schema: { parse(value: unknown): { id: string } };\nexport async function inner(res: Response): Promise<{ id: string }> {\n  const body = await res.json();\n  {\n    let body: unknown = schema.parse(await res.json());\n    return body as { id: string };\n  }\n}\n",
    0,
  ],
  [
    "a destructured body is not a single-binding hop",
    `${ROW_TYPE}export async function read(res: Response): Promise<Row> {\n  const { id } = await res.json();\n  return id as Row;\n}\n`,
    0,
  ],
]);

rows(WIRE_JSON, "packages/server/src/infra/upstream/read.ts", [
  ["the former server exclusion is removed", `${ROW_TYPE}export const read = async (res: Response): Promise<Row> => (await res.json()) as Row;\n`, 1],
]);
rows(WIRE_JSON, "packages/inference/src/catalog/read.ts", [
  [
    "inference plain-fetch reads are admitted",
    `${ROW_TYPE}export const read = async (res: Response): Promise<Row> => JSON["parse"](await res["text"]()) as Row;\n`,
    1,
  ],
]);
rows(WIRE_JSON, "tooling/src/probe/x.ts", [
  [
    "tooling is outside the application wire-reader population",
    `${ROW_TYPE}export const read = async (res: Response): Promise<Row> => (await res.json()) as Row;\n`,
    0,
  ],
]);

test(
  `${WIRE_JSON} a line permission names the rule and is consumed`,
  async ({ repoRoot }) => {
    const bad = `${ROW_TYPE}export const read = async (res: Response): Promise<Row> => (await res.json()) as Row;\n`;
    const permission = `// eslint-disable-next-line ${WIRE_JSON} -- Bounded native permission control.\n`;
    expect(await messages(repoRoot, WIRE_JSON, `${ROW_TYPE}${permission}${bad.slice(ROW_TYPE.length)}`, CLIENT)).toEqual([]);
    expect(await messages(repoRoot, WIRE_JSON, `${permission}export const y = 1;\n`, CLIENT)).toMatchObject([
      { ruleId: null, message: expect.stringContaining("Unused eslint-disable directive") },
    ]);
  },
  CONFIG_LOAD_TIMEOUT_MS,
);
