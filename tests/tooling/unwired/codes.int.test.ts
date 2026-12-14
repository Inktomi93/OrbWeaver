// The `codes` lens of `pnpm unwired all`: a vocabulary holds codes when production hands a member to the code parameter domainReason reads,
// or when a refusal field of a tRPC answer or a Hono body carries it, and a code is reported when nothing on the server
// builds it or no client branch names it. Each rule's guards have a twin that must stay out of the report.
import { expect, test } from "@orb/testkit/tooling";
import type { CodesReport } from "../../../tooling/src/unwired/index.ts";
import { codesGraph } from "../../../tooling/src/unwired/index.ts";
import type { Ledger } from "../../../tooling/src/unwired/ledger.ts";
import { graphTree, JUDGED_WORK, judgedExpected, judgedOutcome, plantJudged } from "./_planted.ts";

const HOME = "packages/contracts/src/codes.ts";

// The carriers and their error mapping, and the library surfaces a send is known by, which a planted tree has no
// node_modules for.
const BASE = {
  "node_modules/@trpc/server/package.json": JSON.stringify({ name: "@trpc/server", types: "index.d.ts" }),
  "node_modules/@trpc/server/index.d.ts": [
    "export interface Procedure<T> {",
    "  readonly answer?: T;",
    "}",
    "export interface ProcedureBuilder {",
    "  query<T>(resolver: () => T): Procedure<Awaited<T>>;",
    "}",
    "export declare const publicProcedure: ProcedureBuilder;",
  ].join("\n"),
  "node_modules/hono/package.json": JSON.stringify({ name: "hono", types: "index.d.ts" }),
  "node_modules/hono/index.d.ts": ["export interface Context {", "  json<T>(body: T, status?: number): { readonly body: T };", "}"].join("\n"),
  "packages/server/src/kit-errors.ts": [
    "export class DomainOperationError extends Error {",
    "  readonly code: string;",
    "  constructor(code: string, message: string, detail?: Readonly<Record<string, string>>) {",
    "    super(message);",
    "    this.code = code;",
    "    void detail;",
    "  }",
    "}",
    "export class DomainForbiddenError extends Error {",
    "  constructor(",
    "    message: string,",
    "    readonly code?: string,",
    "  ) {",
    "    super(message);",
    "  }",
    "}",
  ].join("\n"),
  "packages/server/src/transport/trpc/error-mapping.ts": [
    'import { DomainForbiddenError, DomainOperationError } from "../../kit-errors.ts";',
    "export function domainReason(error: { readonly cause?: unknown }): string | undefined {",
    "  return error.cause instanceof DomainOperationError || error.cause instanceof DomainForbiddenError ? error.cause.code : undefined;",
    "}",
  ].join("\n"),
};

// One graph session over a planted tree, split by `ledger` when a case plants one.
const codesOf = async (root: string, ledger: Ledger = []): Promise<CodesReport> => await codesGraph(root, { root, ledger }, () => undefined);

const scan = async (plantedTree: (tree: Readonly<Record<string, string>>) => Promise<string>, tree: Readonly<Record<string, string>>): Promise<CodesReport> =>
  await codesOf(await plantedTree(graphTree(tree)));

type Finding = CodesReport["unwired"][number];

const found = (report: CodesReport): readonly Pick<Finding, "kind" | "home" | "member" | "line">[] =>
  report.unwired.map(({ kind, home, member, line }) => ({ kind, home, member, line }));

const THROWN = {
  ...BASE,
  "packages/contracts/src/codes.ts": [
    'export const IMPORT_REFUSALS = ["scroll_unreadable", "scroll_invalid", "scroll_retired"] as const;',
    "export type ImportRefusal = (typeof IMPORT_REFUSALS)[number];",
    "export const OP_CODES = {",
    '  notFound: "op_not_found",',
    '  labelEmpty: "op_label_empty",',
    "} as const;",
    'export const GATE_CODES = ["gate_closed"] as const;',
    "export type GateCode = (typeof GATE_CODES)[number];",
    'export const CHAIN_CODES = ["chain_far"] as const;',
    "export type ChainCode = (typeof CHAIN_CODES)[number];",
    "// No code: a detail object, a second parameter mixed into the code, a constant read in place of the parameter, a",
    "// class the transport does not carry, and an object that is not all string literals.",
    'export const EFFORT_LEVELS = ["low", "high"] as const;',
    "export type Effort = (typeof EFFORT_LEVELS)[number];",
    'export const LEVELS = ["quiet", "loud"] as const;',
    "export type Level = (typeof LEVELS)[number];",
    'export const FALLBACK_CODES = ["fallback_used"] as const;',
    "export type FallbackCode = (typeof FALLBACK_CODES)[number];",
    'export const VAULT_FAULTS = ["vault_locked"] as const;',
    "export type VaultFault = (typeof VAULT_FAULTS)[number];",
    "export const MIXED = {",
    '  closed: "mixed_closed",',
    "  limit: 3,",
    "} as const;",
  ].join("\n"),
  "packages/server/src/errors.ts": [
    'import type { ChainCode, Effort, FallbackCode, GateCode, ImportRefusal, Level, VaultFault } from "../../contracts/src/codes.ts";',
    'import { DomainForbiddenError, DomainOperationError } from "./kit-errors.ts";',
    'const reasonOf = (code: string): string => "import_".concat(code);',
    "export class ImportRefusalError extends DomainOperationError {",
    "  constructor(code: ImportRefusal) {",
    '    super(reasonOf(code), "The scroll was refused.");',
    "  }",
    "}",
    'export const gateRefusal = (code: GateCode): DomainForbiddenError => new DomainForbiddenError("The gate is closed.", code);',
    "class ChainBase extends DomainOperationError {",
    "  constructor(code: string) {",
    '    super(code, "The chain broke.");',
    "  }",
    "}",
    "class ChainMiddle extends ChainBase {",
    "  constructor(code: string) {",
    "    super(code);",
    "  }",
    "}",
    "class ChainTop extends ChainMiddle {",
    "  constructor(code: string) {",
    "    super(code);",
    "  }",
    "}",
    "export const chainRefusal = (code: ChainCode): ChainTop => new ChainTop(code);",
    "export class SlowError extends DomainOperationError {",
    "  constructor(detail: { readonly effort: Effort }) {",
    '    super("slow", "The model was too slow.", detail);',
    "  }",
    "}",
    "const tag = (code: string, level: string): string => (level.length > 99 ? level : code);",
    "export class LevelledError extends DomainOperationError {",
    "  constructor(code: string, level: Level) {",
    '    super(tag(code, level), "Refused.");',
    "  }",
    "}",
    'const FALLBACK = { code: "fallback" } as const;',
    "export class FallbackError extends DomainOperationError {",
    "  constructor(code: FallbackCode) {",
    '    super(FALLBACK.code, "Fell back.");',
    "    void code;",
    "  }",
    "}",
    'export const SERVER_CODES = ["server_only"] as const;',
    "export type ServerCode = (typeof SERVER_CODES)[number];",
    "export class ServerError extends DomainOperationError {",
    "  constructor(code: ServerCode) {",
    '    super(code, "Server refused.");',
    "  }",
    "}",
    "export class VaultError extends Error {",
    "  readonly fault: VaultFault;",
    "  constructor(fault: VaultFault) {",
    '    super("The vault is locked.");',
    "    this.fault = fault;",
    "  }",
    "}",
  ].join("\n"),
  "packages/server/src/verbs.ts": [
    'import type { ImportRefusal } from "../../contracts/src/codes.ts";',
    'import { MIXED, OP_CODES } from "../../contracts/src/codes.ts";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    'import { chainRefusal, FallbackError, gateRefusal, ImportRefusalError, LevelledError, ServerError, SlowError, VaultError } from "./errors.ts";',
    "export function act(step: number, empty: boolean): void {",
    "  if (step === 0) {",
    '    throw new ImportRefusalError(empty ? "scroll_unreadable" : "scroll_invalid");',
    "  }",
    "  if (step === 1) {",
    '    throw new DomainOperationError(empty ? OP_CODES.notFound : "other", "Not found.");',
    "  }",
    "  if (step === 2) {",
    '    throw gateRefusal("gate_closed");',
    "  }",
    "  if (step === 3) {",
    '    throw chainRefusal("chain_far");',
    "  }",
    "  if (step === 4) {",
    '    throw new SlowError({ effort: "high" });',
    "  }",
    "  if (step === 5) {",
    '    throw new LevelledError("plain", "loud");',
    "  }",
    "  if (step === 6) {",
    '    throw new FallbackError("fallback_used");',
    "  }",
    "  if (step === 7) {",
    '    throw new ServerError("server_only");',
    "  }",
    "  if (step === 8) {",
    '    throw new VaultError("vault_locked");',
    "  }",
    '  throw new DomainOperationError(MIXED.closed, "Closed.");',
    "}",
    "// A server-side branch is no client handler.",
    "export function log(code: ImportRefusal): string {",
    "  switch (code) {",
    '    case "scroll_invalid":',
    '      return "invalid";',
    "    default:",
    '      return "other";',
    "  }",
    "}",
  ].join("\n"),
  "packages/client/src/notice.ts": [
    'import type { ImportRefusal } from "../../contracts/src/codes.ts";',
    'import { OP_CODES } from "../../contracts/src/codes.ts";',
    "export function importCopy(code: ImportRefusal): string {",
    "  switch (code) {",
    '    case "scroll_unreadable":',
    '      return "That scroll could not be read.";',
    "    default:",
    '      return "The import failed.";',
    "  }",
    "}",
    "export const isMissing = (reason: string): boolean => reason === OP_CODES.notFound;",
  ].join("\n"),
};

test("a member is a thrown code only where it reaches the carrier's code parameter, through a conditional, a parameter property, a one-parameter helper and a subclass chain", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scan(plantedTree, THROWN);
  expect(report.vocabularies).toEqual([
    { key: `${HOME}:CHAIN_CODES`, channels: ["thrown"], sends: [], frames: [] },
    { key: `${HOME}:GATE_CODES`, channels: ["thrown"], sends: [], frames: [] },
    { key: `${HOME}:IMPORT_REFUSALS`, channels: ["thrown"], sends: [], frames: [] },
    { key: `${HOME}:OP_CODES`, channels: ["thrown"], sends: [], frames: [] },
  ]);
  expect(found(report)).toEqual([
    { kind: "unhandled", home: "CHAIN_CODES", member: "chain_far", line: 9 },
    { kind: "unhandled", home: "GATE_CODES", member: "gate_closed", line: 7 },
    { kind: "unhandled", home: "IMPORT_REFUSALS", member: "scroll_invalid", line: 1 },
    { kind: "unthrown", home: "IMPORT_REFUSALS", member: "scroll_retired", line: 1 },
    { kind: "unthrown", home: "OP_CODES", member: "op_label_empty", line: 5 },
  ]);
  expect(report.codes.map(({ member, throws, handlers }) => ({ member, throws, handlers }))).toEqual([
    { member: "chain_far", throws: ["packages/server/src/verbs.ts:16"], handlers: [] },
    { member: "gate_closed", throws: ["packages/server/src/verbs.ts:13"], handlers: [] },
    { member: "scroll_unreadable", throws: ["packages/server/src/verbs.ts:7"], handlers: ["packages/client/src/notice.ts:5"] },
    { member: "scroll_invalid", throws: ["packages/server/src/verbs.ts:7"], handlers: [] },
    { member: "scroll_retired", throws: [], handlers: [] },
    { member: "op_not_found", throws: ["packages/server/src/verbs.ts:10"], handlers: ["packages/client/src/notice.ts:11"] },
    { member: "op_label_empty", throws: [], handlers: [] },
  ]);
  expect(report.scanned).toBe(8);
});

const RETURNED = {
  ...BASE,
  "packages/contracts/src/codes.ts": [
    "// (a) The `ok: false` arm of a result: in.",
    'export const LEND_REFUSALS = ["lend_busy", "lend_gone"] as const;',
    "export type LendRefusal = (typeof LEND_REFUSALS)[number];",
    "export type LendResult = { readonly ok: true; readonly id: string } | { readonly ok: false; readonly code: LendRefusal; readonly message: string };",
    "// (a) twins: a progress arm with no sentence, a vocabulary on the `true` arm, a `false` arm carrying the success field.",
    'export const PHASES = ["loading", "parsing"] as const;',
    "export type Phase = (typeof PHASES)[number];",
    "export type Progress = { readonly done: true; readonly id: string } | { readonly done: false; readonly phase: Phase };",
    'export const TONES = ["warm", "cold"] as const;',
    "export type Tone = (typeof TONES)[number];",
    "export type ToneResult = { readonly ok: true; readonly id: string; readonly tone: Tone } | { readonly ok: false; readonly wanted: Tone; readonly message: string };",
    'export const KINDS = ["kind_a", "kind_b"] as const;',
    "export type Kind = (typeof KINDS)[number];",
    "export type KindResult = { readonly ok: true; readonly count: number } | { readonly ok: false; readonly count?: number; readonly kind: Kind; readonly message: string };",
    "// (b) A notice that is explicitly null when absent: in.",
    'export const SHARE_REFUSALS = ["share_oidc", "share_single_user"] as const;',
    "export type ShareRefusal = (typeof SHARE_REFUSALS)[number];",
    "export interface ShareNotice {",
    "  readonly code: ShareRefusal;",
    "  readonly message: string;",
    "  readonly hint?: string;",
    "}",
    "// (b) twins: an optional config block, a nullable object with no sentence, one with a required extra field.",
    'export const HEADS = ["seq", "st"] as const;',
    "export type Head = (typeof HEADS)[number];",
    "export interface Onnx {",
    "  readonly head: Head;",
    "  readonly dtype: string;",
    "  readonly revision?: string;",
    "}",
    'export const BADGES = ["badge_gold"] as const;',
    "export type Badge = (typeof BADGES)[number];",
    'export const RANKS = ["rank_top"] as const;',
    "export type Rank = (typeof RANKS)[number];",
    "// (c) The one vocabulary field of a 4xx body: in.",
    'export const ZIP_REFUSALS = ["zip_empty", "zip_too_large"] as const;',
    "export type ZipRefusal = (typeof ZIP_REFUSALS)[number];",
    "// (c) twins: a 4xx body with two vocabulary fields, a 600 body, a field typed with a loose string, and a 200 body.",
    'export const RETRY_REFUSALS = ["retry_later"] as const;',
    "export type RetryRefusal = (typeof RETRY_REFUSALS)[number];",
    'export const UNITS = ["seconds", "minutes"] as const;',
    "export type Unit = (typeof UNITS)[number];",
    'export const CAP_REFUSALS = ["cap_reached"] as const;',
    "export type CapRefusal = (typeof CAP_REFUSALS)[number];",
    'export const LOOSE_REFUSALS = ["loose_refused"] as const;',
    "export type LooseRefusal = (typeof LOOSE_REFUSALS)[number];",
    'export const MODES = ["on", "off"] as const;',
    "export type Mode = (typeof MODES)[number];",
    "// (b) twin: a nullable notice with two vocabulary fields names no single code.",
    'export const SIDES = ["side_left", "side_right"] as const;',
    "export type Side = (typeof SIDES)[number];",
    "// (b) twins: an optional nullable notice, and one beside `false`, are no null notice.",
    'export const TIERS = ["tier_free"] as const;',
    "export type Tier = (typeof TIERS)[number];",
    'export const HINTS = ["hint_shown"] as const;',
    "export type Hint = (typeof HINTS)[number];",
  ].join("\n"),
  "packages/server/src/router.ts": [
    'import { publicProcedure } from "@trpc/server";',
    'import type { Badge, Head, Hint, KindResult, LendResult, Mode, Onnx, Progress, Rank, ShareNotice, Side, Tier, ToneResult } from "../../contracts/src/codes.ts";',
    "export const router = {",
    '  lend: publicProcedure.query((): LendResult => ({ ok: false, code: "lend_busy", message: "The book is out." })),',
    '  progress: publicProcedure.query((): Progress => ({ done: false, phase: "loading" })),',
    '  tone: publicProcedure.query((): ToneResult => ({ ok: false, wanted: "warm", message: "Too warm." })),',
    '  kind: publicProcedure.query((): KindResult => ({ ok: false, kind: "kind_a", message: "No." })),',
    '  share: publicProcedure.query((): { readonly refusal: ShareNotice | null } => ({ refusal: { code: "share_oidc", message: "Sign in first." } })),',
    '  single: publicProcedure.query((): { readonly refusal: ShareNotice | null } => ({ refusal: { code: "share_single_user", message: "One user." } })),',
    '  cap: publicProcedure.query((): { readonly window: number; readonly onnx?: Onnx } => ({ window: 512, onnx: { head: "seq", dtype: "fp32" } })),',
    '  badge: publicProcedure.query((): { readonly badge: { readonly kind: Badge } | null } => ({ badge: { kind: "badge_gold" } })),',
    "  rank: publicProcedure.query((): { readonly rank: { readonly kind: Rank; readonly label: string; readonly score: number } | null } => ({",
    '    rank: { kind: "rank_top", label: "Top", score: 9 },',
    "  })),",
    '  mode: publicProcedure.query((): { readonly mode: Mode } => ({ mode: "off" })),',
    '  head: publicProcedure.query((): { readonly head: Head } => ({ head: "st" })),',
    "  side: publicProcedure.query((): { readonly move: { readonly from: Side; readonly to: Side; readonly message: string } | null } => ({",
    '    move: { from: "side_left", to: "side_right", message: "Moved." },',
    "  })),",
    "  tier: publicProcedure.query((): { readonly tier?: { readonly code: Tier; readonly message: string } | null } => ({",
    '    tier: { code: "tier_free", message: "Free tier." },',
    "  })),",
    "  hint: publicProcedure.query((): { readonly hint: { readonly code: Hint; readonly message: string } | false } => ({",
    '    hint: { code: "hint_shown", message: "A hint." },',
    "  })),",
    "};",
  ].join("\n"),
  "packages/server/src/upload.ts": [
    'import type { Context } from "hono";',
    'import type { CapRefusal, LooseRefusal, Mode, RetryRefusal, Unit, ZipRefusal } from "../../contracts/src/codes.ts";',
    "export function refuseZip(c: Context, big: boolean): unknown {",
    '  const body: { readonly error: string; readonly reason: ZipRefusal } = { error: "The zip was refused.", reason: big ? "zip_too_large" : "zip_empty" };',
    "  return c.json(body, 413);",
    "}",
    "export function refuseRetry(c: Context): unknown {",
    '  const body: { readonly error: string; readonly reason: RetryRefusal; readonly unit: Unit } = { error: "Later.", reason: "retry_later", unit: "seconds" };',
    "  return c.json(body, 429);",
    "}",
    "export function refuseCap(c: Context): unknown {",
    '  const body: { readonly error: string; readonly reason: CapRefusal } = { error: "Full.", reason: "cap_reached" };',
    "  return c.json(body, 600);",
    "}",
    "export function refuseLoose(c: Context): unknown {",
    '  const body: { readonly error: string; readonly reason: LooseRefusal | string } = { error: "No.", reason: "loose_refused" };',
    "  return c.json(body, 400);",
    "}",
    "export function modeBody(c: Context, mode: Mode): unknown {",
    "  return c.json({ mode }, 200);",
    "}",
  ].join("\n"),
  "packages/client/src/notice.ts": [
    'import type { LendResult, ShareRefusal, ZipRefusal } from "../../contracts/src/codes.ts";',
    "// A client construction never builds a code: `lend_gone` stays unbuilt.",
    'export const sample: LendResult = { ok: false, code: "lend_gone", message: "Gone." };',
    "export function shareCopy(code: ShareRefusal): string {",
    "  switch (code) {",
    '    case "share_oidc":',
    '      return "Sharing needs a local sign-in.";',
    "    default:",
    '      return "Sharing is off.";',
    "  }",
    "}",
    'export const zipCopy = (reason: ZipRefusal): string => (reason === "zip_empty" ? "The zip is empty." : "The zip was refused.");',
  ].join("\n"),
  "tests/lend-fixture.ts": [
    'import type { LendResult } from "../packages/contracts/src/codes.ts";',
    "// A test construction never builds a code either.",
    'export const fixture: LendResult = { ok: false, code: "lend_gone", message: "Gone." };',
  ].join("\n"),
};

test("a returned vocabulary is a code only on a refusal arm, an explicitly null notice, or as the one code of a 4xx body, and only a server build makes it live", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scan(plantedTree, RETURNED);
  expect(report.vocabularies).toEqual([
    { key: `${HOME}:LEND_REFUSALS`, channels: ["returned"], sends: ["packages/server/src/router.ts:4"], frames: [] },
    { key: `${HOME}:SHARE_REFUSALS`, channels: ["returned"], sends: ["packages/server/src/router.ts:8", "packages/server/src/router.ts:9"], frames: [] },
    { key: `${HOME}:ZIP_REFUSALS`, channels: ["returned"], sends: ["packages/server/src/upload.ts:5"], frames: [] },
  ]);
  expect(found(report)).toEqual([
    { kind: "unhandled", home: "LEND_REFUSALS", member: "lend_busy", line: 2 },
    { kind: "unthrown", home: "LEND_REFUSALS", member: "lend_gone", line: 2 },
    { kind: "unhandled", home: "SHARE_REFUSALS", member: "share_single_user", line: 16 },
    { kind: "unhandled", home: "ZIP_REFUSALS", member: "zip_too_large", line: 36 },
  ]);
  expect(report.codes.map(({ member, builds, crosses }) => ({ member, builds, crosses }))).toEqual([
    { member: "lend_busy", builds: ["packages/server/src/router.ts:4"], crosses: ["answer"] },
    { member: "lend_gone", builds: [], crosses: ["answer"] },
    { member: "share_oidc", builds: ["packages/server/src/router.ts:8"], crosses: ["answer", "client"] },
    { member: "share_single_user", builds: ["packages/server/src/router.ts:9"], crosses: ["answer", "client"] },
    { member: "zip_empty", builds: ["packages/server/src/upload.ts:4"], crosses: ["answer", "client"] },
    { member: "zip_too_large", builds: ["packages/server/src/upload.ts:4"], crosses: ["answer", "client"] },
  ]);
  expect(report.scanned).toBe(17);
});

// A socket subscription yields frames; a frame member's one vocabulary field beside one required sentence carries a
// code, setting aside its `channel` and `type` tags. A frame field with no sentence beside it is no code.
const FRAMED = {
  ...BASE,
  "node_modules/@trpc/server/index.d.ts": [
    "export interface Procedure<T> {",
    "  readonly answer?: T;",
    "}",
    "export interface ProcedureBuilder {",
    "  subscription<T>(resolver: () => T): Procedure<T>;",
    "}",
    "export declare const publicProcedure: ProcedureBuilder;",
  ].join("\n"),
  "packages/contracts/src/codes.ts": [
    'export const ROOM_CODES = ["room_busy", "room_gone", "room_internal"] as const;',
    "export type RoomCode = (typeof ROOM_CODES)[number];",
    'export const GRADES = ["grade_a", "grade_b"] as const;',
    "export type Grade = (typeof GRADES)[number];",
    'export const PHASES = ["phase_load", "phase_run"] as const;',
    "export type Phase = (typeof PHASES)[number];",
    'export type Frame = { readonly channel: "control" } & (',
    '  | { readonly type: "ready"; readonly id: string }',
    '  | { readonly type: "failed"; readonly room: { readonly id: string }; readonly code: RoomCode; readonly message: string }',
    '  | { readonly type: "graded"; readonly grade: Grade; readonly note: string }',
    '  | { readonly type: "phase"; readonly phase: Phase }',
    ");",
  ].join("\n"),
  "packages/server/src/socket.ts": [
    'import { publicProcedure } from "@trpc/server";',
    'import type { Frame, Phase, RoomCode } from "../../contracts/src/codes.ts";',
    'import { ROOM_CODES } from "../../contracts/src/codes.ts";',
    "// The socket narrows a classified code onto the vocabulary, so any member can ride the frame.",
    'const narrow = (raw: string): RoomCode => ROOM_CODES.find((known) => known === raw) ?? "room_internal";',
    "export const connect = (raw: string, phase: Phase) =>",
    "  publicProcedure.subscription(async function* (): AsyncGenerator<Frame> {",
    '    yield { channel: "control", type: "failed", room: { id: raw }, code: narrow(raw), message: "The room stopped." };',
    '    yield { channel: "control", type: "graded", grade: "grade_a", note: "Good." };',
    '    yield { channel: "control", type: "phase", phase };',
    "  });",
  ].join("\n"),
  "packages/client/src/room.ts": [
    'import type { Grade, RoomCode } from "../../contracts/src/codes.ts";',
    'export const roomCopy = (code: RoomCode): string => (code === "room_busy" ? "The room is busy." : "The room stopped.");',
    'export const gradeCopy = (grade: Grade): string => (grade === "grade_a" ? "Top." : "Fine.");',
  ].join("\n"),
};

test("a code a socket subscription's frame carries beside its sentence reaches the client, and a frame field with no sentence is no code", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scan(plantedTree, FRAMED);
  expect(report.vocabularies).toEqual([
    { key: `${HOME}:GRADES`, channels: ["framed"], sends: [], frames: ["packages/server/src/socket.ts:7"] },
    { key: `${HOME}:ROOM_CODES`, channels: ["framed"], sends: [], frames: ["packages/server/src/socket.ts:7"] },
  ]);
  expect(found(report)).toEqual([
    { kind: "unthrown", home: "GRADES", member: "grade_b", line: 3 },
    { kind: "unhandled", home: "ROOM_CODES", member: "room_gone", line: 1 },
    { kind: "unhandled", home: "ROOM_CODES", member: "room_internal", line: 1 },
  ]);
  expect(report.codes.map(({ member, crosses }) => `${member} ${crosses.join(",")}`)).toEqual([
    "grade_a frame,client",
    "grade_b frame,client",
    "room_busy frame,client",
    "room_gone frame,client",
    "room_internal frame,client",
  ]);
});

// A member a constructor parameter defaults to is thrown when the parameter reaches the carrier's code; a default on a
// parameter that never does is no throw. A member collected into a Set another client file tests with `has` names a
// branch; a Set nobody tests names none.
const DEFAULTS_AND_SETS = {
  ...BASE,
  "packages/contracts/src/codes.ts": [
    'export const UPLOAD_CODES = { rejected: "up_rejected", tooBig: "up_too_big" } as const;',
    "export type UploadCode = (typeof UPLOAD_CODES)[keyof typeof UPLOAD_CODES];",
    'export const FORM_CODES = { urlBad: "form_url_bad", urlRefused: "form_url_refused", nameEmpty: "form_name_empty" } as const;',
  ].join("\n"),
  "packages/server/src/errors.ts": [
    'import type { UploadCode } from "../../contracts/src/codes.ts";',
    'import { FORM_CODES, UPLOAD_CODES } from "../../contracts/src/codes.ts";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    "export class RejectedError extends DomainOperationError {",
    "  constructor(message: string, refusal: UploadCode = UPLOAD_CODES.rejected) {",
    "    super(refusal, message);",
    "  }",
    "}",
    'export const refuse = (): never => { throw new RejectedError("The upload was refused."); };',
    "export const label = (code: UploadCode = UPLOAD_CODES.tooBig): string => code;",
    "export function check(step: number): void {",
    "  if (step === 0) {",
    '    throw new DomainOperationError(FORM_CODES.urlBad, "Bad URL.");',
    "  }",
    "  if (step === 1) {",
    '    throw new DomainOperationError(FORM_CODES.urlRefused, "Refused URL.");',
    "  }",
    '  throw new DomainOperationError(FORM_CODES.nameEmpty, "Name it.");',
    "}",
  ].join("\n"),
  "packages/client/src/url-codes.ts": [
    'import { FORM_CODES } from "../../contracts/src/codes.ts";',
    "export const URL_CODES: ReadonlySet<string> = new Set([FORM_CODES.urlBad, FORM_CODES.urlRefused]);",
  ].join("\n"),
  // A local class named `Set` is no platform collection, so the `has` its binding answers branches on nothing.
  "packages/client/src/name-codes.ts": [
    'import { FORM_CODES } from "../../contracts/src/codes.ts";',
    "class Set<T> { constructor(readonly items: readonly T[]) {} has(item: T): boolean { return this.items.includes(item); } }",
    "export const NAME_CODES = new Set<string>([FORM_CODES.nameEmpty]);",
  ].join("\n"),
  "packages/client/src/form.ts": [
    'import { URL_CODES } from "./url-codes.ts";',
    'import { NAME_CODES } from "./name-codes.ts";',
    "export const onUrl = (reason: string): boolean => URL_CODES.has(reason);",
    "export const onName = (reason: string): boolean => NAME_CODES.has(reason);",
  ].join("\n"),
};

test("a parameter default the carrier's code receives is thrown, and a Set another client file tests is a branch", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scan(plantedTree, DEFAULTS_AND_SETS);
  expect(found(report)).toEqual([
    { kind: "unhandled", home: "FORM_CODES", member: "form_name_empty", line: 3 },
    { kind: "unhandled", home: "UPLOAD_CODES", member: "up_rejected", line: 1 },
    { kind: "unthrown", home: "UPLOAD_CODES", member: "up_too_big", line: 1 },
  ]);
  expect(report.codes.find(({ member }) => member === "up_rejected")?.throws).toEqual(["packages/server/src/errors.ts:5"]);
  expect(report.codes.find(({ member }) => member === "form_url_bad")?.handlers).toEqual(["packages/client/src/url-codes.ts:2"]);
});

const HANDLERS = {
  ...BASE,
  "packages/contracts/src/codes.ts": [
    'export const RULE_CODES = ["bad_name", "bad_expr", "bad_cron"] as const;',
    "export type RuleCode = (typeof RULE_CODES)[number];",
    "export const CONN_CODES = {",
    '  urlInvalid: "conn_url_invalid",',
    '  urlRefused: "conn_url_refused",',
    '  keyMissing: "conn_key_missing",',
    '  seen: "conn_seen",',
    "} as const;",
    'export const RUN_REFUSALS = ["run_not_owner", "run_disabled"] as const;',
    "export type RunRefusal = (typeof RUN_REFUSALS)[number];",
    "// Every refusal has its own sentence, homed beside the codes and read by the client.",
    "export const RUN_REFUSAL_SENTENCES: Readonly<Record<RunRefusal, string>> = {",
    '  run_not_owner: "Only the owner can run this job.",',
    '  run_disabled: "This account is disabled.",',
    "};",
    'export const AUDIT_CODES = ["audit_late", "audit_lost"] as const;',
    "export type AuditCode = (typeof AUDIT_CODES)[number];",
    "// A table with no row for `audit_lost` is no branch on either code.",
    'export const AUDIT_SENTENCES: { readonly [code: string]: string } = { audit_late: "The audit is late." };',
  ].join("\n"),
  "packages/server/src/errors.ts": [
    'import type { AuditCode, RuleCode, RunRefusal } from "../../contracts/src/codes.ts";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    "export class RuleError extends DomainOperationError {",
    "  constructor(code: RuleCode) {",
    '    super(code, "The rule was refused.");',
    "  }",
    "}",
    "export class RunError extends DomainOperationError {",
    "  constructor(code: RunRefusal) {",
    '    super(code, "The run was refused.");',
    "  }",
    "}",
    "export class AuditError extends DomainOperationError {",
    "  constructor(code: AuditCode) {",
    '    super(code, "The audit failed.");',
    "  }",
    "}",
  ].join("\n"),
  "packages/server/src/verbs.ts": [
    'import { CONN_CODES } from "../../contracts/src/codes.ts";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    'import { AuditError, RuleError, RunError } from "./errors.ts";',
    "export function act(step: number): void {",
    "  if (step === 0) {",
    '    throw new RuleError("bad_name");',
    "  }",
    "  if (step === 1) {",
    '    throw new RuleError("bad_expr");',
    "  }",
    "  if (step === 2) {",
    '    throw new RuleError("bad_cron");',
    "  }",
    "  if (step === 3) {",
    '    throw new DomainOperationError(CONN_CODES.urlInvalid, "Bad URL.");',
    "  }",
    "  if (step === 4) {",
    '    throw new DomainOperationError(CONN_CODES.urlRefused, "Refused URL.");',
    "  }",
    "  if (step === 5) {",
    '    throw new DomainOperationError(CONN_CODES.keyMissing, "No key.");',
    "  }",
    "  if (step === 6) {",
    '    throw new DomainOperationError(CONN_CODES.seen, "Seen.");',
    "  }",
    "  if (step === 7) {",
    '    throw new RunError("run_not_owner");',
    "  }",
    "  if (step === 8) {",
    '    throw new RunError("run_disabled");',
    "  }",
    '  throw new AuditError(step > 9 ? "audit_late" : "audit_lost");',
    "}",
  ].join("\n"),
  "packages/client/src/notice.ts": [
    'import type { AuditCode, RuleCode, RunRefusal } from "../../contracts/src/codes.ts";',
    'import { AUDIT_SENTENCES, CONN_CODES, RUN_REFUSAL_SENTENCES } from "../../contracts/src/codes.ts";',
    "// A computed literal key and a plain key both name their code; `bad_cron` has no row.",
    "export const RULE_COPY: Partial<Record<RuleCode, string>> = {",
    '  ["bad_name"]: "Name the rule.",',
    '  bad_expr: "Fix the condition.",',
    "};",
    "const URL_CODES: ReadonlySet<string> = new Set([CONN_CODES.urlInvalid]);",
    "export const urlField = (reason: string): boolean => URL_CODES.has(reason);",
    "export const refusedField = (reason: string): boolean => reason === CONN_CODES.urlRefused;",
    "// A set nothing tests is no branch.",
    "export const SEEN = new Set([CONN_CODES.seen]);",
    "export const runSentence = (refusal: RunRefusal): string => RUN_REFUSAL_SENTENCES[refusal];",
    "export const auditSentence = (code: AuditCode): string | undefined => AUDIT_SENTENCES[code];",
  ].join("\n"),
};

test("a client branch is a computed or plain key, a tested Set element, a comparison, or a lookup into a complete table, and an untested Set or an incomplete table is none", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scan(plantedTree, HANDLERS);
  expect(found(report)).toEqual([
    { kind: "unhandled", home: "AUDIT_CODES", member: "audit_late", line: 16 },
    { kind: "unhandled", home: "AUDIT_CODES", member: "audit_lost", line: 16 },
    { kind: "unhandled", home: "CONN_CODES", member: "conn_key_missing", line: 6 },
    { kind: "unhandled", home: "CONN_CODES", member: "conn_seen", line: 7 },
    { kind: "unhandled", home: "RULE_CODES", member: "bad_cron", line: 1 },
  ]);
  expect(report.codes.filter(({ handlers }) => handlers.length > 0).map(({ member, handlers }) => ({ member, handlers }))).toEqual([
    { member: "conn_url_invalid", handlers: ["packages/client/src/notice.ts:8"] },
    { member: "conn_url_refused", handlers: ["packages/client/src/notice.ts:10"] },
    { member: "bad_name", handlers: ["packages/client/src/notice.ts:5"] },
    { member: "bad_expr", handlers: ["packages/client/src/notice.ts:6"] },
    { member: "run_not_owner", handlers: ["packages/client/src/notice.ts:13"] },
    { member: "run_disabled", handlers: ["packages/client/src/notice.ts:13"] },
  ]);
});

// A table keyed by a tuple composed by spread handles the spread tuple's codes: `REASONS` spreads `CARD_CODES` and adds
// `failed`. `TWIN_CODES` holds the same texts and is spread nowhere, so the table handles none of its codes.
const SPREAD = {
  ...BASE,
  "packages/contracts/src/codes.ts": [
    'export const CARD_CODES = ["card_bad", "card_broken"] as const;',
    "export type CardCode = (typeof CARD_CODES)[number];",
    'export const REASONS = [...CARD_CODES, "failed"] as const;',
    "export type Reason = (typeof REASONS)[number];",
    'export const TWIN_CODES = ["card_bad", "card_broken"] as const;',
    "export type TwinCode = (typeof TWIN_CODES)[number];",
  ].join("\n"),
  "packages/server/src/errors.ts": [
    'import type { CardCode, TwinCode } from "../../contracts/src/codes.ts";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    "export class CardError extends DomainOperationError {",
    "  constructor(code: CardCode) {",
    '    super(code, "The card was refused.");',
    "  }",
    "}",
    "export class TwinError extends DomainOperationError {",
    "  constructor(code: TwinCode) {",
    '    super(code, "The twin was refused.");',
    "  }",
    "}",
    "export function act(step: number): void {",
    "  if (step === 0) {",
    '    throw new CardError("card_bad");',
    "  }",
    "  if (step === 1) {",
    '    throw new CardError("card_broken");',
    "  }",
    '  throw new TwinError(step > 2 ? "card_bad" : "card_broken");',
    "}",
  ].join("\n"),
  "packages/client/src/copy.ts": [
    'import type { Reason } from "../../contracts/src/codes.ts";',
    "export const REASON_COPY: Record<Reason, string> = {",
    '  card_bad: "That file is no card.",',
    '  card_broken: "That card is damaged.",',
    '  failed: "The import failed.",',
    "};",
    "export const reasonCopy = (reason: Reason): string => REASON_COPY[reason];",
  ].join("\n"),
};

test("a table keyed by a tuple composed by spread handles the spread tuple's codes, and a same-text twin it never spreads stays unhandled", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  expect(found(await scan(plantedTree, SPREAD))).toEqual([
    { kind: "unhandled", home: "TWIN_CODES", member: "card_bad", line: 5 },
    { kind: "unhandled", home: "TWIN_CODES", member: "card_broken", line: 5 },
  ]);
});

// The hand-offs a code is followed through and the depth a refusal field is read at are what the tree has, so a chain of
// subclass constructors and a notice nested in an answer are both read to their end.
const CHAIN_DEPTH = 9;
const DEEP = {
  ...BASE,
  "packages/contracts/src/codes.ts": [
    'export const DEEP_CODES = ["deep_thrown"] as const;',
    "export type DeepCode = (typeof DEEP_CODES)[number];",
    'export const NESTED_REFUSALS = ["nested_refused"] as const;',
    "export type NestedRefusal = (typeof NESTED_REFUSALS)[number];",
    "export interface NestedNotice {",
    "  readonly code: NestedRefusal;",
    "  readonly message: string;",
    "}",
    "export interface Answer {",
    "  readonly l1: { readonly l2: { readonly l3: { readonly l4: { readonly l5: { readonly l6: { readonly l7: { readonly notice: NestedNotice | null } } } } } } };",
    "}",
  ].join("\n"),
  "packages/server/src/chain.ts": [
    'import type { Answer, DeepCode } from "../../contracts/src/codes.ts";',
    'import { publicProcedure } from "@trpc/server";',
    'import { DomainOperationError } from "./kit-errors.ts";',
    "export class Link1 extends DomainOperationError {",
    "  constructor(code: string) {",
    '    super(code, "Deep.");',
    "  }",
    "}",
    ...Array.from({ length: CHAIN_DEPTH - 1 }, (_, at) => [
      `export class Link${String(at + 2)} extends Link${String(at + 1)} {`,
      "  constructor(code: string) {",
      "    super(code);",
      "  }",
      "}",
    ]).flat(),
    `export const deep = (code: DeepCode): never => { throw new Link${String(CHAIN_DEPTH)}(code); };`,
    'export const fail = (): never => deep("deep_thrown");',
    "export const router = {",
    '  nested: publicProcedure.query((): Answer => ({ l1: { l2: { l3: { l4: { l5: { l6: { l7: { notice: { code: "nested_refused", message: "No." } } } } } } } } })),',
    "};",
  ].join("\n"),
};

test("a code is followed through every hand-off and a refusal field is read at any depth", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await scan(plantedTree, DEEP);
  expect(report.vocabularies.map(({ key, channels }) => `${key} ${channels.join(",")}`)).toEqual([
    `${HOME}:DEEP_CODES thrown`,
    `${HOME}:NESTED_REFUSALS returned`,
  ]);
  expect(report.codes.map(({ member, throws, builds }) => ({ member, throws, builds }))).toEqual([
    { member: "deep_thrown", throws: ["packages/server/src/chain.ts:50"], builds: [] },
    { member: "nested_refused", throws: [], builds: ["packages/server/src/chain.ts:52"] },
  ]);
});

// A row the ledger gives an item reports apart with it, whether the item is open or done, so a reviewed row never comes
// back as review work; a verdict whose item is done while its row still reports is to judge again, and one whose row no longer
// reports is not, since only a whole-tree run marks a row gone.
test("a judged row reports apart with its item, and a verdict whose item is done while its row reports is to judge again", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(graphTree({ ...THROWN, ...JUDGED_WORK }));
  const judged = plantJudged(await codesOf(root), "OP_CODES.op_label_empty", "IMPORT_REFUSALS.scroll_retired", "codes");
  expect(judgedOutcome(await codesOf(root, judged), "OP_CODES.op_label_empty", "IMPORT_REFUSALS.scroll_retired")).toEqual(
    judgedExpected("OP_CODES.op_label_empty", "IMPORT_REFUSALS.scroll_retired"),
  );
});
