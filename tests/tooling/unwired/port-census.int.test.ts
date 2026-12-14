// `pnpm unwired ports` plans each restating member: derive through the owner's door, a kit type for a concept,
// a contracts move across domains, a hand note where a derive would close an import cycle.

import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import type { Ledger, PortTarget } from "../../../tooling/src/unwired/index.ts";
import { distinctKey, LEDGER_FILE, loadedPortCensus, writeLedger } from "../../../tooling/src/unwired/index.ts";
import { JSX_NAMESPACE, LIB } from "./_planted.ts";

const SERVER = "packages/server/src";

const TREE = {
  "packages/server/tsconfig.json": plantedTsconfig({ paths: { "#*": ["./src/*/index.ts"] } }),
  [`${SERVER}/domain/sessions/contract/service.ts`]: [
    "export interface SessionsService {",
    "  revoke: (token: string) => Promise<void>;",
    "  lookup: (id: string) => Promise<string | null>;",
    "  drop: (input: DropInput, signal: AbortSignal) => Promise<void>;",
    "  statement: (id: string) => StatementToken;",
    "}",
    "export interface DropInput { readonly token: string; }",
    'import type { StatementToken } from "../../../../../db/src/wiring.ts";',
    "export interface SessionsContext {",
    "  now: () => number;",
    "}",
  ].join("\n"),
  [`${SERVER}/domain/sessions/index.ts`]:
    'export type { DropInput, SessionsService } from "./contract/service.ts";\nexport declare const sessions: import("./contract/service.ts").SessionsService;',
  "packages/db/src/wiring.ts": "export interface StatementToken { readonly sql: string; }",
  [`${SERVER}/domain/admin/contract/ops.ts`]: [
    'import type { DropInput } from "../../sessions/contract/service.ts";',
    'import type { StatementToken } from "../../../../../db/src/wiring.ts";',
    "export interface AdminSessionOps {",
    "  revoke: (token: string) => Promise<void>;",
    "  drop: (input: DropInput, signal: AbortSignal) => Promise<void>;",
    "  statement: (id: string) => StatementToken;",
    "}",
  ].join("\n"),
  [`${SERVER}/domain/admin/index.ts`]: 'export type { AdminSessionOps } from "./contract/ops.ts";',
  [`${SERVER}/domain/admin/verbs/kick.ts`]: 'import type { DropInput } from "#domain/sessions";\nexport type Kick = DropInput["token"];',
  [`${SERVER}/entry/http/routes.ts`]: [
    'import { sessions } from "#domain/sessions";',
    'import type { AdminSessionOps } from "#domain/admin";',
    "export interface RoutePort {",
    "  readonly lookup: (id: string) => Promise<string | null>;",
    "  readonly now: () => number;",
    "}",
    "export const port: RoutePort = { lookup: sessions.lookup, now: () => 0 };",
    "export const admin: AdminSessionOps = sessions;",
  ].join("\n"),
};

test("the port census splits runtime-typed shapes and sends db handles to ledger review", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const admin = targets.filter(({ file, form }) => file === `${SERVER}/domain/admin/contract/ops.ts` && form === "member");
  expect(admin.map(({ kind, members, note }) => ({ kind, members, note }))).toEqual(
    expect.arrayContaining([
      { kind: "split", members: ["drop"], note: "data to contracts: DropInput; platform: AbortSignal" },
      { kind: "db-handle-review", members: ["statement"], note: "@orb/db: StatementToken; ruling: unruled" },
    ]),
  );
});

// The census reads every package world twice, once to collect pairs and once to plan them, and the worlds share files:
// each file is parsed once under its settings, and every later ask for it reuses that parse.
test("the port census parses each source file once across its worlds and both its passes", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const lines: string[] = [];
  await loadedPortCensus(root, (line) => lines.push(line));
  const counts = /^source files: parsed=(\d+) reused=(\d+)$/u.exec(lines.find((line) => line.startsWith("source files: ")) ?? "");
  const [parsed, reused] = [Number(counts?.[1] ?? 0), Number(counts?.[2] ?? 0)];
  expect(parsed).toBeGreaterThan(0);
  // the plan pass asks again for every file the collect pass parsed in the worlds it plans
  expect(reused).toBeGreaterThanOrEqual(parsed);
});

// Under nodenext an ES module's imports resolve with the `import` condition. A dependency whose `import` types restate
// the sessions service's `lookup` and whose `require` types do not shows which one the census read: the route's
// `lookup` derives only when the shared parse kept each file's module format.
const NODENEXT_TREE = {
  ...TREE,
  "packages/server/package.json": JSON.stringify({ name: "@orb/server", type: "module" }),
  "packages/server/tsconfig.json": JSON.stringify({
    compilerOptions: {
      strict: true,
      target: "ESNext",
      module: "nodenext",
      moduleResolution: "nodenext",
      allowImportingTsExtensions: true,
      noEmit: true,
      types: [],
      paths: { "#*": ["./src/*/index.ts"] },
    },
    include: ["src"],
  }),
  "packages/server/node_modules/@planted/lookup/package.json": JSON.stringify({
    name: "@planted/lookup",
    exports: { ".": { import: "./esm.d.ts", require: "./cjs.d.cts" } },
  }),
  "packages/server/node_modules/@planted/lookup/esm.d.ts": "export type Id = string;",
  "packages/server/node_modules/@planted/lookup/cjs.d.cts": "export type Id = number;",
  [`${SERVER}/entry/http/routes.ts`]: [
    'import { sessions } from "#domain/sessions";',
    'import type { Id } from "@planted/lookup";',
    "export interface RoutePort {",
    "  readonly lookup: (id: Id) => Promise<string | null>;",
    "}",
    "export const port: RoutePort = { lookup: sessions.lookup };",
  ].join("\n"),
};

test("the port census reads an ES module's imports with the import condition", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(NODENEXT_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const routes = targets.filter(({ file }) => file === `${SERVER}/entry/http/routes.ts`);
  expect(routes.map(({ kind, members }) => ({ kind, members }))).toContainEqual({ kind: "derive", members: ["lookup"] });
});

test("the port census plans derive, concept, cross-domain and import targets", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const plan = targets.map(({ kind, form, file, members, type, imports, exports }) => ({ kind, form, file, members, type, imports, exports }));
  expect(plan).toEqual(
    expect.arrayContaining([
      {
        kind: "derive",
        form: "member",
        file: `${SERVER}/entry/http/routes.ts`,
        members: ["lookup"],
        type: 'SessionsService["lookup"]',
        imports: [{ name: "SessionsService", from: "#domain/sessions" }],
        exports: [],
      },
      {
        kind: "concept",
        form: "member",
        file: `${SERVER}/entry/http/routes.ts`,
        members: ["now"],
        type: "Clock",
        imports: [{ name: "Clock", from: "@orb/kit/time" }],
        exports: [],
      },
      {
        kind: "move-to-contracts",
        form: "member",
        file: `${SERVER}/domain/admin/contract/ops.ts`,
        members: ["revoke"],
        type: null,
        imports: [],
        exports: [],
      },
      {
        kind: "move-to-contracts",
        form: "import",
        file: `${SERVER}/domain/admin/verbs/kick.ts`,
        members: ["DropInput"],
        type: null,
        imports: [],
        exports: [],
      },
    ]),
  );
});

const SPREAD_TREE = {
  ...TREE,
  [`${SERVER}/entry/http/routes.ts`]: [
    'import { sessions } from "#domain/sessions";',
    'import type { SessionsService } from "#domain/sessions";',
    'import type { AdminSessionOps } from "#domain/admin";',
    "export interface RoutePort {",
    '  readonly lookup: SessionsService["lookup"];',
    "}",
    "export const port: RoutePort = { ...sessions };",
    "export const admin: AdminSessionOps = { ...sessions };",
  ].join("\n"),
};

test("a spread of the owner's ops reports the port that restates one and not the port that derives one", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SPREAD_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const members = targets.filter(({ form }) => form === "member").map(({ kind, file, members: names }) => ({ kind, file, members: names }));
  expect(members).toContainEqual({ kind: "move-to-contracts", file: `${SERVER}/domain/admin/contract/ops.ts`, members: ["revoke"] });
  expect(nonEmpty(members).filter(({ file }) => file === `${SERVER}/entry/http/routes.ts`)).toEqual([]);
});

const OVERRIDE_TREE = {
  ...SPREAD_TREE,
  [`${SERVER}/entry/http/routes.ts`]: [
    'import { sessions } from "#domain/sessions";',
    'import type { AdminSessionOps } from "#domain/admin";',
    "declare const override: (token: string) => Promise<void>;",
    "export const admin: AdminSessionOps = { ...sessions, revoke: override };",
  ].join("\n"),
};

test("a property after a spread fills its slot, so the spread's member flow does not reach the census", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(OVERRIDE_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const admin = targets.filter(({ file, form }) => file === `${SERVER}/domain/admin/contract/ops.ts` && form === "member");
  expect(admin.map(({ members }) => members[0])).toContain("drop");
  expect(admin.map(({ members }) => members[0])).not.toContain("revoke");
});

// Contracts reaches only kit and zod, so a copy whose signature carries an @orb/db handle can never move there.
const FORGOTTEN_HANDLE_TREE = {
  "packages/server/tsconfig.json": plantedTsconfig({ paths: { "#*": ["./src/*/index.ts"] } }),
  "packages/db/src/wiring.ts": "export interface StatementToken { readonly sql: string; }",
  [`${SERVER}/domain/embeddings/contract/ops.ts`]: [
    'import type { StatementToken } from "../../../../../db/src/wiring.ts";',
    "export type PlaceStatement = (id: string) => StatementToken;",
    "export type NotificationsEmitOp = (id: string, co?: readonly StatementToken[]) => Promise<void>;",
    "export type HandoffRestampStatements = (chatId: string, pairs: readonly string[]) => readonly StatementToken[];",
  ].join("\n"),
  [`${SERVER}/domain/embeddings/contract/views.ts`]: "export interface AlphaView { readonly id: string; readonly name: string; }",
  [`${SERVER}/domain/embeddings/index.ts`]: [
    'import type { NotificationsEmitOp, PlaceStatement } from "./contract/ops.ts";',
    "export declare const alpha: { readonly place: PlaceStatement; readonly emit: NotificationsEmitOp };",
    "export declare const memoryOps: { readonly storeSegments: (id: string, signal?: AbortSignal) => Promise<void> };",
  ].join("\n"),
  // Chat's own signature over an AbortSignal, which the composition root fills with embeddings' verb.
  [`${SERVER}/domain/chat/contract/store-segments.ts`]: "export type StoreSegmentsOp = (id: string, signal?: AbortSignal) => Promise<void>;",
  [`${SERVER}/domain/chat/contract/service.ts`]: [
    'import type { StoreSegmentsOp } from "./store-segments.ts";',
    'import type { StatementToken } from "../../../../../db/src/wiring.ts";',
    "type RestampHandoffDigestsOp = (chatId: string, pairs: readonly string[]) => readonly StatementToken[];",
    "interface BetaRow { readonly id: string; readonly name: string; }",
    "export interface BetaContext {",
    "  readonly place: (id: string) => StatementToken;",
    "  readonly emit: (id: string, co?: readonly StatementToken[]) => Promise<void>;",
    "  readonly restampHandoffDigests: RestampHandoffDigestsOp;",
    "  readonly rows: readonly BetaRow[];",
    "  readonly storeSegments: StoreSegmentsOp;",
    "}",
  ].join("\n"),
  [`${SERVER}/domain/chat/index.ts`]: 'export type { BetaContext } from "./contract/service.ts";',
  // D337 names chat's `claimStatement`; the same op name between two domains that do not build it is not ruled.
  [`${SERVER}/domain/atlas/contract/claim.ts`]: [
    'import type { StatementToken } from "../../../../../db/src/wiring.ts";',
    "export type AtlasClaim = (id: string, seq: number) => StatementToken;",
  ].join("\n"),
  [`${SERVER}/domain/vault/contract/ops.ts`]: [
    'import type { StatementToken } from "../../../../../db/src/wiring.ts";',
    "export interface VaultOps { readonly claimStatement: (id: string, seq: number) => StatementToken; }",
  ].join("\n"),
  [`${SERVER}/entry/compose/beta.ts`]: [
    'import { alpha, memoryOps } from "#domain/embeddings";',
    'import type { BetaContext } from "#domain/chat";',
    'export const beta: Omit<BetaContext, "restampHandoffDigests" | "rows"> = { place: alpha.place, emit: alpha.emit, storeSegments: memoryOps.storeSegments };',
  ].join("\n"),
};

const typeTargets = (targets: readonly PortTarget[], name: string): readonly Pick<PortTarget, "kind" | "note">[] =>
  targets.filter(({ form, members }) => form === "type" && members[0] === name).map(({ kind, note }) => ({ kind, note }));

test("a handle-carrying type reports ruled only when it resolves to an op the ledger names", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(FORGOTTEN_HANDLE_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  // Unruled: no name of the op is in the ledger tuple, and contracts can never hold its handle.
  expect(typeTargets(targets, "PlaceStatement")).toEqual([
    { kind: "db-handle-review", note: expect.stringContaining("@orb/db: StatementToken; ruling: unruled") },
  ]);
  // Ruled by its own name, as D337's table writes it.
  expect(typeTargets(targets, "NotificationsEmitOp")).toEqual([{ kind: "ruled", note: expect.stringContaining("ruling: D337") }]);
  // Ruled through the consumer's alias, which types the op member D337 names.
  expect(typeTargets(targets, "HandoffRestampStatements")).toEqual([{ kind: "ruled", note: expect.stringContaining("ruling: D337") }]);
  // A ruled op's name alone rules nothing: the ruled owner domain must be one of the two the handle crosses.
  expect(typeTargets(targets, "AtlasClaim")).toEqual([{ kind: "review", note: expect.not.stringContaining("ruling: D337") }]);
  // A split signature the composition root fills is the consumer's own contract, not a copy to move.
  expect(typeTargets(targets, "StoreSegmentsOp")).toEqual([{ kind: "ruled", note: expect.stringContaining("copies:") }]);
  expect(typeTargets(targets, "StoreSegmentsOp")[0]?.note).toContain("stays with its consumer");
});

// Record ledger entries in a planted tree, as a reviewer's `pnpm unwired judge` leaves them.
function judge(root: string, entries: Ledger): void {
  mkdirSync(dirname(join(root, LEDGER_FILE)), { recursive: true });
  writeLedger(root, entries);
}

test("a look-alike reports distinct once the registry records the pair, and review before", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(FORGOTTEN_HANDLE_TREE);
  const pair = distinctKey(`${SERVER}/domain/embeddings/contract/views.ts:AlphaView`, `${SERVER}/domain/chat/contract/service.ts:BetaRow`);
  const unjudged = await loadedPortCensus(root, () => undefined);
  judge(root, [{ scan: "ports", key: pair, verdict: "distinct", reasoning: "planted: two domains' rows that share only {id, name}" }]);
  const judged = await loadedPortCensus(root, () => undefined);
  expect(typeTargets(unjudged.targets, "AlphaView")).toEqual([{ kind: "review", note: expect.stringContaining("same shape, no flow") }]);
  expect(typeTargets(judged.targets, "AlphaView")).toEqual([{ kind: "distinct", note: expect.stringContaining("distinct by registry") }]);
});

test("the registry holds only pairs with no flow: a registered pair a flow links stays open work", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(FORGOTTEN_HANDLE_TREE);
  const linked = distinctKey(`${SERVER}/domain/embeddings/contract/ops.ts:PlaceStatement`, `${SERVER}/domain/chat/contract/service.ts:place`);
  judge(root, [{ scan: "ports", key: linked, verdict: "distinct", reasoning: "planted: a wrong judgment over a real flow" }]);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTargets(targets, "PlaceStatement")).toEqual([{ kind: "db-handle-review", note: expect.stringContaining("copies:") }]);
});

// The flows the census follows to join two declarations into one concept, each beside a look-alike no flow reaches.
const CONTRACTS = "packages/contracts/src";
const RECALL_TREE = {
  "packages/server/tsconfig.json": plantedTsconfig(),
  // An async-iterable element flow: the export's zip files feed the infra writer's entries.
  [`${SERVER}/infra/storage/contract.ts`]: [
    "export interface ZipEntry { readonly path: string; readonly bytes: Uint8Array; }",
    "export declare function packZip(entries: AsyncIterable<ZipEntry>): void;",
  ].join("\n"),
  [`${SERVER}/infra/storage/stage.ts`]: "export interface StagedFile { readonly path: string; readonly bytes: Uint8Array; }",
  [`${SERVER}/domain/export/contract/st-profile.ts`]: [
    "export interface StProfileZipFile { readonly path: string; readonly bytes: Uint8Array; }",
    "export declare function stProfileZip(): AsyncGenerator<StProfileZipFile>;",
  ].join("\n"),
  [`${SERVER}/entry/http/export.ts`]: [
    'import { packZip } from "../../infra/storage/contract.ts";',
    'import { stProfileZip } from "../../domain/export/contract/st-profile.ts";',
    "export function exportProfile(): void { packZip(stProfileZip()); }",
  ].join("\n"),
  // An array element flow: the plan's rows feed the marker placer's rows.
  [`${SERVER}/infra/wire/v4.ts`]: [
    "export interface PlanRow { readonly role: string; readonly toolExchange: boolean; readonly text: string; }",
    "export interface WirePlan { readonly rows: readonly PlanRow[]; }",
  ].join("\n"),
  [`${SERVER}/infra/wire/markers.ts`]: [
    "export interface CacheMarkerRow { readonly role: string; readonly toolExchange: boolean; readonly text: string; }",
    "export declare function placeMarkers(input: { readonly rows: readonly CacheMarkerRow[] }): void;",
  ].join("\n"),
  [`${SERVER}/infra/wire/history.ts`]: "export interface HistoryTurn { readonly role: string; readonly toolExchange: boolean; readonly text: string; }",
  [`${SERVER}/infra/wire/chat.ts`]: [
    'import type { WirePlan } from "./v4.ts";',
    'import { placeMarkers } from "./markers.ts";',
    "export function send(plan: WirePlan): void { placeMarkers({ rows: plan.rows }); }",
  ].join("\n"),
  // A handler registered into a tool slot receives the slot's wider execution data.
  [`${CONTRACTS}/tool-use/index.ts`]: [
    "export interface ToolExecutionData { readonly principal: string; readonly chatId: string; readonly turnId: string; }",
    "export interface ToolDefinition {",
    "  readonly name: string;",
    "  readonly handler: (args: string, exec: ToolExecutionData & { readonly signal: AbortSignal }) => Promise<string>;",
    "}",
  ].join("\n"),
  [`${SERVER}/domain/chat/contract/react-tool.ts`]: [
    "export interface ReactToolHandlerContext { readonly principal: string; readonly chatId: string; }",
    "export type ReactToolHandler = (args: string, exec: ReactToolHandlerContext) => Promise<string>;",
    "export declare function createReactToolHandler(): ReactToolHandler;",
  ].join("\n"),
  [`${SERVER}/domain/chat/contract/params.ts`]: "export interface ListForChatParams { readonly principal: string; readonly chatId: string; }",
  [`${SERVER}/entry/compose/chat-tools.ts`]: [
    'import type { ToolDefinition } from "../../../../contracts/src/tool-use/index.ts";',
    'import { createReactToolHandler } from "../../domain/chat/contract/react-tool.ts";',
    'export function createReactToolDefinition(): ToolDefinition { return { name: "react", handler: createReactToolHandler() }; }',
  ].join("\n"),
  // A domain contract restating a primitive the composition root wires into it.
  [`${SERVER}/primitives/regex/compile-probe.ts`]: [
    "export interface FindCompileProbe { readonly findRegex: string; readonly flags: string; }",
    "export declare function createFindCompileProbe(): (patterns: readonly FindCompileProbe[]) => Promise<readonly boolean[]>;",
  ].join("\n"),
  [`${SERVER}/domain/regex/contract/portability.ts`]: [
    "export interface FindCompileProbe { readonly findRegex: string; readonly flags: string; }",
    "export type ProbeFindCompilesOp = (patterns: readonly FindCompileProbe[]) => Promise<readonly boolean[]>;",
    "export interface RegexPortabilityContext { readonly probeFindCompiles: ProbeFindCompilesOp; }",
    "export declare function createRegexService(context: RegexPortabilityContext): void;",
  ].join("\n"),
  [`${SERVER}/entry/compose/regex.ts`]: [
    'import { createFindCompileProbe } from "../../primitives/regex/compile-probe.ts";',
    'import { createRegexService } from "../../domain/regex/contract/portability.ts";',
    "export function buildRegex(): void {",
    "  const probeFindCompiles = createFindCompileProbe();",
    "  createRegexService({ probeFindCompiles });",
    "}",
  ].join("\n"),
  // The ports review's true findings, which must keep reporting: a private copy of the chat contract's sink a verb builds
  // and hands on, and a domain taking another domain's pure data row.
  [`${SERVER}/domain/chat/contract/gather.ts`]: [
    "export interface SendRegexSink { readonly scripts: readonly string[]; readonly depth: number; }",
    "export declare function gatherAssembleContext(sink: SendRegexSink): void;",
  ].join("\n"),
  [`${SERVER}/domain/chat/verbs/turn.ts`]: [
    'import { gatherAssembleContext } from "../contract/gather.ts";',
    "interface SendRegexSink { readonly scripts: readonly string[]; readonly depth: number; }",
    "export function runTurn(sink: SendRegexSink): void { gatherAssembleContext(sink); }",
  ].join("\n"),
  [`${SERVER}/domain/workloads/contract/contribution.ts`]: "export interface ActiveWorkloadRow { readonly kind: string; readonly params: string; }",
  [`${SERVER}/domain/workloads/index.ts`]: 'export type { ActiveWorkloadRow } from "./contract/contribution.ts";',
  [`${SERVER}/domain/import/workload-contributions.ts`]: [
    'import type { ActiveWorkloadRow } from "../workloads/index.ts";',
    "export type ActiveRows = readonly ActiveWorkloadRow[];",
  ].join("\n"),
  // A domain and the content package may not import each other, so each declares the plate shape.
  "packages/default-content/src/contract/plates.ts": [
    "export interface SeedBackgroundPlate { readonly slug: string; readonly label: string; }",
    "export declare const SEED_BACKGROUND_PLATES: readonly SeedBackgroundPlate[];",
  ].join("\n"),
  [`${SERVER}/domain/settings/contract/seeder.ts`]: [
    "export interface SeedPlate { readonly slug: string; readonly label: string; }",
    "export interface DefaultBackgroundSeederDeps { readonly plates: readonly SeedPlate[]; }",
    "export declare function createDefaultBackgroundSeeder(deps: DefaultBackgroundSeederDeps): void;",
  ].join("\n"),
  [`${SERVER}/entry/compose/settings.ts`]: [
    'import { SEED_BACKGROUND_PLATES } from "../../../../default-content/src/contract/plates.ts";',
    'import { createDefaultBackgroundSeeder } from "../../domain/settings/contract/seeder.ts";',
    "export function seedBackgrounds(): void { createDefaultBackgroundSeeder({ plates: SEED_BACKGROUND_PLATES }); }",
  ].join("\n"),
};

type TypeTarget = Pick<PortTarget, "kind" | "owner" | "ownerAt" | "note">;

const typeTarget = (targets: readonly PortTarget[], file: string, name: string): TypeTarget | undefined =>
  targets
    .filter((target) => target.form === "type" && target.file === file && target.members[0] === name)
    .map(({ kind, owner, ownerAt, note }) => ({ kind, owner, ownerAt, note }))[0];

test("an element flow through an array or an async iterable joins its two row shapes", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(RECALL_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${SERVER}/infra/wire/v4.ts`, "PlanRow")).toMatchObject({
    kind: "forgotten-door-export",
    note: expect.stringContaining(`copies: ${SERVER}/infra/wire/markers.ts:1 CacheMarkerRow`),
  });
  // The export's zip file sits a tier above the infra entry it feeds, so the infra shape owns it.
  expect(typeTarget(targets, `${SERVER}/domain/export/contract/st-profile.ts`, "StProfileZipFile")).toMatchObject({
    kind: "hand",
    owner: "ZipEntry",
    ownerAt: `${SERVER}/infra/storage/contract.ts:1`,
  });
  // The look-alikes no element flow reaches stay shape-only review work.
  expect(typeTarget(targets, `${SERVER}/infra/wire/history.ts`, "HistoryTurn")).toMatchObject({
    kind: "review",
    note: expect.stringContaining("same shape, no flow"),
  });
  expect(typeTarget(targets, `${SERVER}/infra/storage/stage.ts`, "StagedFile")).toMatchObject({
    kind: "review",
    note: expect.stringContaining("same shape, no flow"),
  });
});

test("a handler registered into a slot derives its context from the data the slot passes, not from a look-alike", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(RECALL_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${SERVER}/domain/chat/contract/react-tool.ts`, "ReactToolHandlerContext")).toMatchObject({
    kind: "hand",
    owner: "ToolExecutionData",
    ownerAt: `${CONTRACTS}/tool-use/index.ts:1`,
    note: expect.stringContaining('Pick<ToolExecutionData, "chatId" | "principal">'),
  });
  expect(typeTarget(targets, `${SERVER}/domain/chat/contract/params.ts`, "ListForChatParams")).toMatchObject({
    kind: "review",
    note: expect.stringContaining("same shape, no flow"),
  });
});

test("a domain contract restating a primitive the composition root wires in derives from the primitive", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(RECALL_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${SERVER}/domain/regex/contract/portability.ts`, "FindCompileProbe")).toMatchObject({
    kind: "hand",
    owner: "FindCompileProbe",
    ownerAt: `${SERVER}/primitives/regex/compile-probe.ts:1`,
  });
  // The primitive is the owner: it keeps its own door export and is never told to import the domain's copy.
  expect(typeTarget(targets, `${SERVER}/primitives/regex/compile-probe.ts`, "FindCompileProbe")).toMatchObject({
    kind: "forgotten-door-export",
    note: expect.stringContaining(`copies: ${SERVER}/domain/regex/contract/portability.ts:1 FindCompileProbe`),
  });
});

test("a linked copy neither side may import under a dependency rule is a ruled restatement", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(RECALL_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${SERVER}/domain/settings/contract/seeder.ts`, "SeedPlate")).toMatchObject({
    kind: "ruled",
    note: expect.stringContaining("domain-no-default-content"),
  });
  expect(typeTarget(targets, "packages/default-content/src/contract/plates.ts", "SeedBackgroundPlate")).toMatchObject({
    kind: "ruled",
    note: expect.stringContaining("default-content-cake"),
  });
});

test("the ports review's true findings still report as work", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(RECALL_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${SERVER}/domain/chat/contract/gather.ts`, "SendRegexSink")).toMatchObject({
    kind: "forgotten-door-export",
    note: expect.stringContaining(`copies: ${SERVER}/domain/chat/verbs/turn.ts:2 SendRegexSink`),
  });
  const imports = targets.filter(({ form, file }) => form === "import" && file === `${SERVER}/domain/import/workload-contributions.ts`);
  expect(imports.map(({ kind, members }) => ({ kind, members }))).toEqual([{ kind: "move-to-contracts", members: ["ActiveWorkloadRow"] }]);
});

// ui and contracts may not import each other, but both may import kit, so the copy is a kit-home finding, not a ruling.
const SHARED_HOME_TREE = {
  "packages/client/tsconfig.json": plantedTsconfig({ lib: LIB }),
  "packages/ui/src/primitives/spans/spans.ts": [
    "export interface UiSpan { readonly start: number; readonly end: number; }",
    "export declare function paintSpans(spans: readonly UiSpan[]): void;",
  ].join("\n"),
  "packages/contracts/src/text/index.ts": [
    "export interface TextSpan { readonly start: number; readonly end: number; }",
    "export declare const SPANS: readonly TextSpan[];",
  ].join("\n"),
  "packages/client/src/lib/paint.ts": [
    'import { paintSpans } from "../../../ui/src/primitives/spans/spans.ts";',
    'import { SPANS } from "../../../contracts/src/text/index.ts";',
    "export function paint(): void { paintSpans(SPANS); }",
  ].join("\n"),
};

test("a linked copy two packages may not share stays review when both may import a shared home", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(SHARED_HOME_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, "packages/ui/src/primitives/spans/spans.ts", "UiSpan")).toMatchObject({
    kind: "review",
    owner: "packages/kit/src/",
    note: expect.stringContaining("both may import packages/kit/src/"),
  });
});

const CLIENT = "packages/client/src/features/preset";
const JSX_TREE = {
  "packages/client/tsconfig.json": plantedTsconfig({ lib: LIB, jsx: "preserve" }),
  "packages/client/src/jsx.d.ts": JSX_NAMESPACE,
  [`${CLIENT}/params-limits.tsx`]: [
    "export interface ParamsLimitsProps { readonly form: string; readonly limit: number; }",
    "export function ParamsLimits(props: ParamsLimitsProps): JSX.Element { return <div title={props.form} />; }",
  ].join("\n"),
  // Forwards every prop it receives: one concept.
  [`${CLIENT}/params-deck.tsx`]: [
    'import { ParamsLimits } from "./params-limits.tsx";',
    "export interface ParamsDeckProps { readonly form: string; readonly limit: number; }",
    "export function ParamsDeck({ form, limit }: ParamsDeckProps): JSX.Element { return <ParamsLimits form={form} limit={limit} />; }",
  ].join("\n"),
  // Forwards one prop and fills the other itself: two components that share a shape, not a concept.
  [`${CLIENT}/params-preview.tsx`]: [
    'import { ParamsLimits } from "./params-limits.tsx";',
    "export interface ParamsPreviewProps { readonly form: string; readonly limit: number; }",
    "export function ParamsPreview({ form }: ParamsPreviewProps): JSX.Element { return <ParamsLimits form={form} limit={1} />; }",
  ].join("\n"),
};

test("a component that forwards every prop to a child shares the child's props concept", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(JSX_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${CLIENT}/params-deck.tsx`, "ParamsDeckProps")).toMatchObject({
    kind: "forgotten-door-export",
    note: expect.stringContaining(`copies: ${CLIENT}/params-limits.tsx:1 ParamsLimitsProps`),
  });
  expect(typeTarget(targets, `${CLIENT}/params-preview.tsx`, "ParamsPreviewProps")).toMatchObject({
    kind: "review",
    note: expect.stringContaining("same shape, no flow"),
  });
});

// The door export a forgotten-door-export plans is spelled by the import policy: the package's front door reaches a
// file inside the `features/preset` module through that module's own door, which the checker says carries the name,
// never a relative path into it. With no such door the target keeps no export and says why.
const DOOR_TREE = {
  ...JSX_TREE,
  [`${CLIENT}/index.ts`]: 'export type { ParamsDeckProps } from "./params-deck.tsx";',
  "packages/client/package.json": JSON.stringify({
    name: "@orb/client",
    type: "module",
    exports: { ".": "./src/index.ts" },
    imports: { "#src/*": "./src/*", "#*": "./src/*/index.ts" },
  }),
  "packages/client/src/index.ts": "export {};",
};

const deckTarget = (targets: readonly PortTarget[]): PortTarget | undefined =>
  targets.find((row) => row.form === "type" && row.file === `${CLIENT}/params-deck.tsx` && row.members[0] === "ParamsDeckProps");

test("a forgotten door export is spelled as the import policy spells the door's import", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(DOOR_TREE);
  const target = deckTarget((await loadedPortCensus(root, () => undefined)).targets);
  expect({ kind: target?.kind, exports: target?.exports }).toEqual({
    kind: "forgotten-door-export",
    exports: [{ file: "packages/client/src/index.ts", name: "ParamsDeckProps", from: "#features/preset" }],
  });
});

test("a forgotten door export no front door carries keeps no export and says why", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree({ ...DOOR_TREE, [`${CLIENT}/index.ts`]: "export {};" });
  const target = deckTarget((await loadedPortCensus(root, () => undefined)).targets);
  expect({ kind: target?.kind, exports: target?.exports, note: target?.note }).toEqual({
    kind: "forgotten-door-export",
    exports: [],
    note: expect.stringContaining("no relative path within one module, `#src/` path or front door that carries the import resolves"),
  });
});

// A value passed to a parameter typed by a bounded type parameter flows into the bound, through any generic in between.
// The rows, bounds and calls are the chat assembly's own: shape's runSquash forwards the names pass's rows to the squash.
const ASSEMBLY = `${SERVER}/domain/chat/assembly`;
const ROW_MEMBERS = "role: MessageRole; content: string; name?: string; messageId?: MessageId | undefined;";
const ROW_IMPORTS = [
  'import type { MessageId } from "../../../../../kit/src/ids/index.ts";',
  'import type { MessageRole } from "../../../../../kit/src/message-role/index.ts";',
];
const BOUND_TREE = {
  "packages/server/tsconfig.json": plantedTsconfig({ include: ["src", "types"] }),
  // A package augmenting the default library's arrays, as @total-typescript/ts-reset does: Array and ReadonlyArray
  // stay the library's generics.
  "packages/server/types/reset.d.ts": [
    "interface ReadonlyArray<T> { includes(searchElement: T | (T & {}), fromIndex?: number): boolean; }",
    "interface Array<T> { includes(searchElement: T | (T & {}), fromIndex?: number): boolean; }",
  ].join("\n"),
  "packages/kit/src/ids/index.ts": 'export type MessageId = string & { readonly __brand: "message" };',
  "packages/kit/src/message-role/index.ts": [
    'export const MESSAGE_ROLES = ["system", "user", "assistant"] as const;',
    "export type MessageRole = (typeof MESSAGE_ROLES)[number];",
  ].join("\n"),
  [`${ASSEMBLY}/role-squash.ts`]: [
    ...ROW_IMPORTS,
    `export interface SquashRow { ${ROW_MEMBERS} }`,
    "export declare function squashSameRole<T extends SquashRow>(",
    "  history: readonly T[],",
    "  opts?: { readonly canonApart: boolean; readonly replayToolMessageIds?: ReadonlySet<MessageId> | undefined },",
    "): T[];",
    "export declare function keepRows<T>(rows: readonly T[]): T[];",
  ].join("\n"),
  [`${ASSEMBLY}/names.ts`]: [...ROW_IMPORTS, `interface NamedRow { ${ROW_MEMBERS} }`, "export declare function applyNamesBehavior(): NamedRow[];"].join("\n"),
  // The look-alike reaches only an unbounded type parameter, beside the bound's own type: no bound, no flow.
  [`${ASSEMBLY}/ledger.ts`]: [...ROW_IMPORTS, `export interface LedgerRow { ${ROW_MEMBERS} }`, "export declare function ledgerRows(): LedgerRow[];"].join("\n"),
  // Two wider rows that merely satisfy the bound: each passes into it, yet neither restates it, so they stay apart.
  [`${ASSEMBLY}/stamped.ts`]: [
    ...ROW_IMPORTS,
    `export interface StampedRow { ${ROW_MEMBERS} seq: number; }`,
    "export declare function stampedRows(): StampedRow[];",
  ].join("\n"),
  [`${ASSEMBLY}/numbered.ts`]: [
    ...ROW_IMPORTS,
    `export interface NumberedRow { ${ROW_MEMBERS} seq: number; }`,
    "export declare function numberedRows(): NumberedRow[];",
  ].join("\n"),
  [`${ASSEMBLY}/shape.ts`]: [
    ...ROW_IMPORTS,
    'import { keepRows, squashSameRole, type SquashRow } from "./role-squash.ts";',
    'import { applyNamesBehavior } from "./names.ts";',
    'import { ledgerRows } from "./ledger.ts";',
    'import { stampedRows } from "./stamped.ts";',
    'import { numberedRows } from "./numbered.ts";',
    "declare const squashed: readonly SquashRow[];",
    "declare const squash: { readonly canonApart: boolean };",
    "export function shape(merges: boolean): void {",
    `  const runSquash = <T extends { ${ROW_MEMBERS} }>(rows: readonly T[]): T[] => (merges ? squashSameRole(rows, squash) : rows.filter((r) => r.content.length > 0));`,
    "  const namedInput = applyNamesBehavior();",
    "  runSquash(namedInput);",
    "  keepRows(ledgerRows());",
    "  keepRows(squashed);",
    "  squashSameRole(stampedRows());",
    "  squashSameRole(numberedRows());",
    "}",
  ].join("\n"),
};

test("rows passed into a bounded type parameter join its bound, and a look-alike passed only to an unbounded one stays review", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(BOUND_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  expect(typeTarget(targets, `${ASSEMBLY}/role-squash.ts`, "SquashRow")).toMatchObject({
    note: expect.stringContaining(`copies: ${ASSEMBLY}/names.ts:3 NamedRow`),
  });
  expect(typeTarget(targets, `${ASSEMBLY}/role-squash.ts`, "SquashRow")?.note).toContain(`same shape, no flow: ${ASSEMBLY}/ledger.ts:3 LedgerRow`);
  expect(typeTarget(targets, `${ASSEMBLY}/ledger.ts`, "LedgerRow")).toMatchObject({
    kind: "review",
    note: expect.stringContaining("same shape, no flow"),
  });
  expect(typeTarget(targets, `${ASSEMBLY}/stamped.ts`, "StampedRow")).toMatchObject({
    kind: "review",
    note: expect.stringContaining(`same shape, no flow: ${ASSEMBLY}/numbered.ts:3 NumberedRow`),
  });
});

// packages/server/src/entry/compose/chat.ts hands a bus member, through a member typed by its indexed access, into a
// parameter typed by the chat contract's op. The argument flow links the op and the member, so the pair is a linked
// copy and not a shape-only look-alike. A look-alike member no call hands in stays review.
const ARGUMENT_TREE = {
  "packages/server/tsconfig.json": plantedTsconfig(),
  [`${SERVER}/domain/chat/contract/engine-context.ts`]: [
    "export type PublishChatChangedOp = (userId: string, chatId: string | undefined) => void;",
    "export type NotifyOpenedOp = (chatId: string, viewer: string) => void;",
    "export declare function createEmitChatChanged(input: { readonly at: number }, publish: PublishChatChangedOp): void;",
  ].join("\n"),
  [`${SERVER}/transport/trpc/contract/live-buses.ts`]: [
    "export interface UserEventsBus {",
    "  readonly publishChatChanged: (userId: string, chatId: string | undefined) => void;",
    "  readonly notifyChatOpened: (chatId: string, viewer: string) => void;",
    "}",
    "export interface LiveBuses { readonly user: UserEventsBus }",
  ].join("\n"),
  [`${SERVER}/entry/compose/chat.ts`]: [
    'import type { LiveBuses } from "../../transport/trpc/contract/live-buses.ts";',
    'import { createEmitChatChanged } from "../../domain/chat/contract/engine-context.ts";',
    'export interface ChatComposeInput { readonly publishChatChanged: LiveBuses["user"]["publishChatChanged"] }',
    "export function composeChat(input: ChatComposeInput): void {",
    "  createEmitChatChanged({ at: 0 }, input.publishChatChanged);",
    "}",
  ].join("\n"),
};

// An interface that extends another and adds nothing has the same printed shape, and the heritage clause names the
// base: the two are one concept. A same-shape interface no clause names stays a look-alike.
const HERITAGE = `${SERVER}/infra/tools`;
const HERITAGE_TREE = {
  "packages/server/tsconfig.json": plantedTsconfig(),
  [`${HERITAGE}/wire.ts`]: "export interface WireTool { readonly name: string; readonly description: string; }",
  [`${HERITAGE}/planned.ts`]: ['import type { WireTool } from "./wire.ts";', "export interface PlannedTool extends WireTool {}"].join("\n"),
  [`${HERITAGE}/listed.ts`]: "export interface ListedTool { readonly name: string; readonly description: string; }",
};

test("an interface that extends another is linked to it, and a look-alike no heritage clause names is not", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(HERITAGE_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const planned = typeTarget(targets, `${HERITAGE}/planned.ts`, "PlannedTool")?.note ?? "";
  expect(planned).toContain(`copies: ${HERITAGE}/wire.ts:1 WireTool`);
  expect(planned).toContain(`same shape, no flow: ${HERITAGE}/listed.ts:1 ListedTool`);
});

test("a member handed in as a call argument links the parameter's op to the member", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(ARGUMENT_TREE);
  const { targets } = await loadedPortCensus(root, () => undefined);
  const contract = `${SERVER}/domain/chat/contract/engine-context.ts`;
  expect(typeTarget(targets, contract, "PublishChatChangedOp")?.note).toContain(`copies: ${SERVER}/transport/trpc/contract/live-buses.ts:2 publishChatChanged`);
  expect(typeTarget(targets, contract, "NotifyOpenedOp")).toMatchObject({
    kind: "review",
    note: expect.stringContaining(`same shape, no flow: ${SERVER}/transport/trpc/contract/live-buses.ts:3 notifyChatOpened`),
  });
});
