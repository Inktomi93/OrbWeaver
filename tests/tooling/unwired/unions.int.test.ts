// `pnpm unwired all --lenses=unions` reports a tuple member no production literal builds into its union, with the branches, checks
// and Record keys that name it, and in its own list, with the site that parses outside input in, a tuple only a z.enum
// parse or a membership guard builds. A same-text literal
// in a plain string slot and an enumerated tuple are controls.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import type { UnionsReport } from "../../../tooling/src/unwired/index.ts";

import type { Ledger } from "../../../tooling/src/unwired/ledger/ledger.ts";
import { graphTree, JUDGED_WORK, judgedExpected, judgedOutcome, LIB, lensReport, plantJudged, ZOD_MODULE } from "./_planted.ts";

type Report = UnionsReport;

// The unions scan over a graph session of a planted tree.
async function scanUnions(
  plantedTree: (tree: Record<string, string>) => Promise<string>,
  files: Readonly<Record<string, string>>,
  ledger: Ledger = [],
): Promise<Report> {
  return await lensReport("unions", await plantedTree(graphTree(files)), ledger);
}

const TREE = {
  ...ZOD_MODULE,
  "packages/a/src/mode.ts": [
    'export const MODES = ["on", "off", "auto"] as const;',
    "export type Mode = (typeof MODES)[number];",
    "export function level(mode: Mode): number {",
    "  switch (mode) {",
    '    case "on":',
    "      return 1;",
    '    case "auto":',
    "      return 3;",
    "    default:",
    "      return 0;",
    "  }",
    "}",
    'export const LABEL: Record<Mode, string> = { on: "On", off: "Off", auto: "Auto" };',
    'export const isAuto = (mode: Mode): boolean => mode === "auto";',
    'export const TARGETS = ["x64", "arm64"] as const;',
    "export const isTarget = (value: string): boolean => (TARGETS as readonly string[]).includes(value);",
    "export const log = (line: string): string => line;",
    'export const picked: Mode = "off";',
    'export const levels = [level("on"), log("auto")];',
    'export const SIZES = ["s", "m"] as const;',
    "export const all = SIZES.map((size) => size.toUpperCase());",
  ].join("\n"),
  // A model's structured output fills this vocabulary through a parse, so no literal builds `warm` or `cold`.
  "packages/a/src/tone.ts": [
    'import { z } from "zod";',
    'export const TONES = ["warm", "cold"] as const;',
    "export type Tone = (typeof TONES)[number];",
    "export const toneSchema = z.enum(TONES);",
    'export const isWarm = (tone: Tone): boolean => tone === "warm";',
  ].join("\n"),
};

// snap uses the product as its user does: a literal it writes into a product tuple's slot builds the member, and its own
// tuples are never judged. Any other tooling literal builds nothing. A snap literal in a slot no tuple can be read from (a
// handler's contextually typed parameter, as the snap flag table is) builds no product member that shares its text.
const DRIVEN = {
  "tsconfig.json": JSON.stringify({ files: [], references: [{ path: "packages/a" }, { path: "tooling" }] }),
  "tooling/tsconfig.json": plantedTsconfig({ lib: LIB, include: ["src"] }),
  "packages/a/src/view.ts": [
    'export const VIEWS = ["grid", "list", "table"] as const;',
    "export type View = (typeof VIEWS)[number];",
    "export const show = (view: View): View => view;",
    'export const shown = show("grid");',
    'export const PALETTES = ["dark", "warm", "cool"] as const;',
    "export type Palette = (typeof PALETTES)[number];",
    "export const paint = (palette: Palette): Palette => palette;",
    'export const painted = paint("warm");',
  ].join("\n"),
  "tooling/src/snap/drive.ts": [
    'import { paint, show } from "../../../packages/a/src/view.ts";',
    'export const driven = show("list");',
    'export const PACES = ["fast", "slow"] as const;',
    'export const tinted = paint("cool");',
  ].join("\n"),
  "tooling/src/snap/flags.ts": [
    'interface Args { colorScheme: "light" | "dark" | null }',
    "type FlagHandler = (args: Args, rest: string[]) => void;",
    'export const HANDLERS: Record<string, FlagHandler> = { "--dark": (a) => { a.colorScheme = "dark"; } };',
  ].join("\n"),
  "tooling/src/other/drive.ts": ['import { show } from "../../../packages/a/src/view.ts";', 'export const other = show("table");'].join("\n"),
};

test("a snap literal builds a product member through its slot, a snap tuple is not judged, and another tooling literal or an unreadable snap slot builds nothing", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, DRIVEN);
  expect(report.unwired.map(({ home, member }) => `${home}.${member}`)).toEqual(["VIEWS.table", "PALETTES.dark"]);
});

test("the unions scan reports an unbuilt member with its dead branch, check and key, marks a parsed vocabulary apart, and skips an enumerated tuple", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, TREE);
  expect(report.unwired.map(({ kind, home, member, cases, checks, keys }) => ({ kind, home, member, cases, checks, keys }))).toEqual([
    {
      kind: "unbuilt",
      home: "MODES",
      member: "auto",
      cases: ["packages/a/src/mode.ts:7"],
      checks: ["packages/a/src/mode.ts:14"],
      keys: ["packages/a/src/mode.ts:13"],
    },
  ]);
  expect(report.parsed.map(({ home, member, checks, sources }) => ({ home, member, checks, sources }))).toEqual([
    { home: "TARGETS", member: "x64", checks: [], sources: ["membership test packages/a/src/mode.ts:16"] },
    { home: "TARGETS", member: "arm64", checks: [], sources: ["membership test packages/a/src/mode.ts:16"] },
    { home: "TONES", member: "warm", checks: ["packages/a/src/tone.ts:5"], sources: ["z.enum packages/a/src/tone.ts:4"] },
    { home: "TONES", member: "cold", checks: [], sources: ["z.enum packages/a/src/tone.ts:4"] },
  ]);
  expect(report.enumerated).toEqual(["packages/a/src/mode.ts:SIZES"]);
});

// A tuple element read from a constant is the member its type names: `CODE.clamped` is `knob_clamped`, which nothing
// builds, and `CODE.dropped` is `knob_dropped`, which a literal builds in the tuple's slot. `LOOSE` is the control: an
// element typed `string` names no member, so the tuple stays out and its `loose` is never judged.
const CONSTANT_TREE = {
  "packages/a/src/codes.ts": 'export const CODE = { dropped: "knob_dropped", clamped: "knob_clamped", spare: "knob_spare" } as const;',
  "packages/a/src/kinds.ts": [
    'import { CODE } from "./codes.ts";',
    "export const KINDS = [",
    "  CODE.dropped,",
    "  CODE.clamped,",
    '  "own",',
    "] as const;",
    "export type Kind = (typeof KINDS)[number];",
    "export const take = (kind: Kind): Kind => kind;",
    'export const built = [take("knob_dropped"), take("own")];',
    'export const title: string = "t";',
    'export const LOOSE = [title, "loose"] as const;',
    "export const takeLoose = (kind: (typeof LOOSE)[number]): string => kind;",
  ].join("\n"),
};

test("the unions scan reads a tuple element built from a constant as the literal its type names, and still skips a tuple with a string-typed element", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, CONSTANT_TREE);
  expect(report.unwired.map(({ kind, home, member, file, line }) => ({ kind, home, member, file, line }))).toEqual([
    { kind: "unbuilt", home: "KINDS", member: "knob_clamped", file: "packages/a/src/kinds.ts", line: 4 },
  ]);
  expect(report.scanned).toBe(1);
});

// Construction evidence belongs to the vocabulary whose slot it lands in. `KINDS_A` and `KINDS_B` share the text
// `shared`; only `KINDS_B`'s slot is ever built with it. The remaining tuples are controls that must clear: a slot
// that unions two vocabularies builds `dual` in both, and a slot derived from one tuple builds its own member.
const SHARED_TREE = {
  "packages/a/src/shared.ts": [
    'export const KINDS_A = ["alpha", "shared"] as const;',
    "export type KindA = (typeof KINDS_A)[number];",
    'export const KINDS_B = ["beta", "shared"] as const;',
    "export type KindB = (typeof KINDS_B)[number];",
    "export const takeA = (kind: KindA): KindA => kind;",
    "export const takeB = (kind: KindB): KindB => kind;",
    'export const builtA = takeA("alpha");',
    'export const builtB = [takeB("beta"), takeB("shared")];',
  ].join("\n"),
  "packages/a/src/dual.ts": [
    'export const KINDS_P = ["p", "dual"] as const;',
    'export const KINDS_Q = ["q", "dual"] as const;',
    "type Either = (typeof KINDS_P)[number] | (typeof KINDS_Q)[number];",
    "export const takeEither = (kind: Either): Either => kind;",
    'export const builtDual = [takeEither("dual"), takeEither("p"), takeEither("q")];',
  ].join("\n"),
  "packages/a/src/narrow.ts": [
    'export const KINDS_R = ["r", "narrow", "other"] as const;',
    "type Narrow = Exclude<(typeof KINDS_R)[number], 'other'>;",
    "export const takeNarrow = (kind: Narrow): Narrow => kind;",
    "export const takeR = (kind: (typeof KINDS_R)[number]): string => kind;",
    'export const builtR = [takeNarrow("r"), takeNarrow("narrow"), takeR("other")];',
  ].join("\n"),
};

test("the unions scan keeps construction evidence with its own vocabulary: a shared text built only in another tuple's slot stays unbuilt", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, SHARED_TREE);
  expect(report.unwired.map(({ kind, home, member }) => ({ kind, home, member }))).toEqual([{ kind: "unbuilt", home: "KINDS_A", member: "shared" }]);
});

// A slot belongs to a tuple by what its declaration spells, never by which literals its type happens to hold: a
// one-member union, a discriminated union and an independent subset tuple all hold a tuple's texts without being it.
const ORIGIN_TREE = {
  "packages/a/src/derived.ts": [
    'export const KINDS_V = ["v1", "v2", "v3"] as const;',
    "export type KindV = (typeof KINDS_V)[number];",
    'type Mixed = Exclude<KindV, "v3"> | "extra";',
    "export const takeMixed = (kind: Mixed): Mixed => kind;",
    'export const builtMixed = [takeMixed("v1"), takeMixed("v2"), takeMixed("extra")];',
  ].join("\n"),
  "packages/a/src/foreign.ts": [
    'export const KINDS_S = ["open", "mid"] as const;',
    "export type KindS = (typeof KINDS_S)[number];",
    "export const takeS = (kind: KindS): KindS => kind;",
    'export const builtS = takeS("mid");',
    'interface Evt { readonly kind: "open" }',
    'export const evt: Evt = { kind: "open" };',
    'export const KINDS_D = ["dopen", "dmid"] as const;',
    "export type KindD = (typeof KINDS_D)[number];",
    "export const takeD = (kind: KindD): KindD => kind;",
    'export const builtD = takeD("dmid");',
    'type Ev = { readonly t: "dopen"; readonly a: number } | { readonly t: "dclose"; readonly b: number };',
    'export const ev: Ev = { t: "dopen", a: 1 };',
  ].join("\n"),
  "packages/a/src/subset.ts": [
    'export const KINDS_T = ["a1", "b1", "c1"] as const;',
    "export type KindT = (typeof KINDS_T)[number];",
    'export const KINDS_U = ["a1", "b1"] as const;',
    "export type KindU = (typeof KINDS_U)[number];",
    "export const takeT = (kind: KindT): KindT => kind;",
    "export const takeU = (kind: KindU): KindU => kind;",
    'export const builtSubset = [takeU("a1"), takeU("b1"), takeT("c1")];',
  ].join("\n"),
  // A library signature declares `push`'s parameter, so the slot's tuple cannot be read and it rules no tuple out.
  "packages/a/src/unread.ts": [
    'export const KINDS_W = ["w1", "w2"] as const;',
    "export type KindW = (typeof KINDS_W)[number];",
    "export const bag: KindW[] = [];",
    'bag.push("w1");',
  ].join("\n"),
  // `gshared` is KINDS_H's: the Record key and the equality below read H's slot, so neither is evidence about G.
  "packages/a/src/records.ts": [
    'export const KINDS_G = ["gshared", "gown"] as const;',
    "export type KindG = (typeof KINDS_G)[number];",
    'export const KINDS_H = ["gshared", "hown"] as const;',
    "export type KindH = (typeof KINDS_H)[number];",
    "export const takeG = (kind: KindG): KindG => kind;",
    "export const takeH = (kind: KindH): KindH => kind;",
    'export const builtG = takeG("gown");',
    'export const builtH = [takeH("gshared"), takeH("hown")];',
    'export const LABELS: Record<KindH, string> = { gshared: "G", hown: "H" };',
    'export const isShared = (kind: KindH): boolean => kind === "gshared";',
  ].join("\n"),
};

test("the unions scan reads a slot's tuple from its declaration, so derived slots clear and foreign ones do not", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, ORIGIN_TREE);
  const found = report.unwired
    .map(({ home, member, checks, keys }) => ({ home, member, checks, keys }))
    .toSorted((a, b) => `${a.home}.${a.member}`.localeCompare(`${b.home}.${b.member}`));
  expect(found).toEqual([
    { home: "KINDS_D", member: "dopen", checks: [], keys: [] },
    { home: "KINDS_G", member: "gshared", checks: [], keys: [] },
    { home: "KINDS_S", member: "open", checks: [], keys: [] },
    { home: "KINDS_T", member: "a1", checks: [], keys: [] },
    { home: "KINDS_T", member: "b1", checks: [], keys: [] },
    { home: "KINDS_V", member: "v3", checks: [], keys: [] },
    { home: "KINDS_W", member: "w2", checks: [], keys: [] },
  ]);
});

// Slots whose type is not an annotation on the tuple, copied from the real tree. A construction through one of them
// builds the member, so the scan must not call it unbuilt: a schema-inferred property (`z.infer` of a `z.object`
// written from `z.enum(TUPLE)`), and a generated table whose `satisfies` type is generic over the tuples.
const SCHEMA_TREE = {
  // zod's package, outside the production sources, as in the real tree: the scans know zod by its declarations.
  "node_modules/zod/package.json": JSON.stringify({ name: "zod", types: "index.d.ts" }),
  "node_modules/zod/index.d.ts": [
    "export interface ZodType<T> { readonly output?: T; optional(): ZodType<T | undefined>; nullable(): ZodType<T | null> }",
    "type Out<S> = { [K in keyof S]: S[K] extends ZodType<infer V> ? V : never };",
    "export declare const z: {",
    "  enum<const T extends readonly [string, ...string[]]>(values: T): ZodType<T[number]>;",
    "  array<T>(item: ZodType<T>): ZodType<T[]>;",
    "  object<S extends Record<string, ZodType<unknown>>>(shape: S): ZodType<Out<S>>;",
    "};",
    "export declare namespace z {",
    "  type infer<T> = T extends ZodType<infer V> ? V : never;",
    "}",
  ].join("\n"),
  "packages/a/src/capability.ts": [
    'import { z } from "zod";',
    'export const OFF_MODES = ["disabled", "between-tools"] as const;',
    'export const STAGES = ["penalties", "dry", "xtc"] as const;',
    "const offModeSchema = z.enum(OFF_MODES);",
    "const stageSchema = z.enum(STAGES);",
    "export const entrySchema = z.object({ offMode: offModeSchema.optional(), order: z.array(stageSchema).optional() });",
    "export type Entry = z.infer<typeof entrySchema>;",
  ].join("\n"),
  "packages/a/src/curated.ts": [
    'import type { Entry } from "./capability.ts";',
    'export const ENTRY: Entry = { offMode: "between-tools", order: ["penalties", "dry"] };',
  ].join("\n"),
  // An interface slot typed through an indexed access on an inferred schema type, and a return type spelled the same way.
  "packages/a/src/probes.ts": [
    'import { z } from "zod";',
    'const SERVERS = ["alpha", "beta"] as const;',
    'const PROVENANCES = ["fresh", "request"] as const;',
    "const detectedSchema = z.object({ server: z.enum(SERVERS).nullable() });",
    "export type Detected = z.infer<typeof detectedSchema>;",
    'export interface Probe { readonly server: NonNullable<Detected["server"]> }',
    'export const PROBES = [{ server: "alpha" }] as const satisfies readonly Probe[];',
    "const policySchema = z.object({ provenance: z.enum(PROVENANCES) });",
    "export type Policy = z.infer<typeof policySchema>;",
    'export const provenanceOf = (): Policy["provenance"] => "fresh";',
    // An unannotated constant carries its text to the slot it is read into; one that is only compared, or read into an
    // unrelated slot, builds nothing.
    'const MODES = ["quick", "deep"] as const;',
    "type Mode = (typeof MODES)[number];",
    "const takeMode = (mode: Mode): Mode => mode;",
    'const SWEEP = "quick";',
    "export const swept = takeMode(SWEEP);",
    'const LABEL = "deep";',
    "export const label: string = LABEL;",
    'const GHOST = "tooled";',
    "export const isGhost = (cause: string): boolean => cause === GHOST;",
    // The slot is a member read off an interface, and off one arm of a union of interfaces.
    'const CAUSES = ["denied", "unsupported", "tooled"] as const;',
    "type Cause = (typeof CAUSES)[number];",
    'interface Deny { readonly kind: "deny"; readonly cause: Cause }',
    'interface Other { readonly kind: "other"; readonly note: string }',
    "type Outcome = Deny | Other;",
    'export const deny = (cause: Deny["cause"]): Deny => ({ kind: "deny", cause });',
    'export const refused = deny("denied");',
    'export const causeOf = (): Extract<Outcome, { kind: "deny" }>["cause"] => "unsupported";',
  ].join("\n"),
  "packages/a/src/tones.ts": [
    'export const ROLES = ["solid", "solid-hover", "tint"] as const;',
    "export type Role = (typeof ROLES)[number];",
    'export const HOSTS = ["background", "card"] as const;',
    "export type Host = (typeof HOSTS)[number];",
    "interface Floor<R extends string, H extends string> { readonly role?: R; readonly host?: H }",
    "type Recipes<R extends string, H extends string> = Readonly<Record<R, { readonly floor: readonly Floor<R, H>[] }>>;",
    "export const RECIPES = {",
    '  "solid": { floor: [] },',
    '  "solid-hover": { floor: [{ role: "solid" }] },',
    '  "tint": { floor: [{ host: "card" }] },',
    "} as const satisfies Recipes<Role, Host>;",
  ].join("\n"),
};

test("the unions scan reads a schema-inferred slot and a generic generated table through to the tuples they are written from", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, SCHEMA_TREE);
  const listed = (rows: Report["unwired"]): string[] => rows.map(({ home, member }) => `${home}.${member}`).toSorted((a, b) => a.localeCompare(b));
  // between-tools, penalties and dry are built through the schema; ROLES.solid and HOSTS.card through the table; alpha
  // and fresh through an indexed access on an inferred type; denied and unsupported through one on an interface.
  expect(listed(report.unwired)).toEqual(["CAUSES.tooled", "HOSTS.background", "MODES.deep", "ROLES.solid-hover", "ROLES.tint"]);
  expect(listed(report.parsed)).toEqual(["OFF_MODES.disabled", "PROVENANCES.request", "SERVERS.beta", "STAGES.xtc"]);
});

// A literal type that re-spells a member builds it once the scan links that type to the tuple: the tuple `satisfies` a
// type that writes it, or a value typed by it feeds the tuple's slot as an element-access key or an argument. Each
// tuple keeps one member nothing builds, and `Ev` in the ORIGIN tree above stays the unlinked control.
const LINKED_TREE = {
  "packages/a/src/events.ts": [
    // A generic member type beside the discriminant: the link reads past its type parameter.
    "type Brand<T, B extends string> = T & { readonly brand: B };",
    'interface Made { readonly type: "made"; readonly id: Brand<number, "made-id"> }',
    'type Gone = { readonly type: "gone"; readonly id: number };',
    "type Ev = Made | Gone;",
    'export const EVENT_TYPES = ["made", "gone"] as const satisfies readonly Ev["type"][];',
    "export const emit = (event: Ev): Ev => event;",
    'export const made = emit({ type: "made", id: 1 });',
  ].join("\n"),
  "packages/a/src/spans.ts": [
    'type Span = { readonly kind: "text"; readonly t: string } | { readonly kind: "dice"; readonly n: number };',
    'const SPAN_KINDS = ["text", "dice", "unused"] as const;',
    "type SpanKind = (typeof SPAN_KINDS)[number];",
    "const POLICY: Record<SpanKind, number> = { text: 1, dice: 2, unused: 3 };",
    "export const policyOf = (span: Span): number => POLICY[span.kind];",
    'export const spans: readonly Span[] = [{ kind: "text", t: "a" }, { kind: "dice", n: 2 }];',
  ].join("\n"),
  "packages/a/src/phases.ts": [
    'const PHASES = ["recalling", "recalled", "skipped"] as const;',
    "type Phase = (typeof PHASES)[number];",
    'type Recall = { readonly type: "recall"; readonly phase: "recalling" } | { readonly type: "recall"; readonly phase: "recalled" };',
    "const shown: Phase[] = [];",
    "export const setPhase = (phase: Phase): number => shown.push(phase);",
    "export const apply = (event: Recall): number => setPhase(event.phase);",
    'export const opened = (emit: (event: Recall) => void): void => emit({ type: "recall", phase: "recalling" });',
    'export const closed = (emit: (event: Recall) => void): void => emit({ type: "recall", phase: "recalled" });',
  ].join("\n"),
};

test("the unions scan builds a member through a literal type the tuple satisfies or whose value feeds the tuple's slot", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, LINKED_TREE);
  const found = report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`).toSorted((a, b) => a.localeCompare(b));
  expect(found).toEqual(["unbuilt EVENT_TYPES.gone", "unbuilt PHASES.skipped", "unbuilt SPAN_KINDS.unused"]);
});

// Production uses a member without a literal in the tuple's slot: a `Record` entry read by name, a switch that hands
// the narrowed value on, an enumerated subset handed whole into the parent's slot, and a module-private constant whose
// property or spread reaches the slot. Each tuple keeps one member nothing builds; `LOOSE` is exported, so its literal
// reaches no readable slot and builds nothing.
const UNSPELLED_TREE = {
  "packages/a/src/floors.ts": [
    'const STAGES = ["warm", "cold", "idle"] as const;',
    "type Stage = (typeof STAGES)[number];",
    "const FLOOR = { warm: 1, cold: 2, idle: 3 } as const satisfies Record<Stage, number>;",
    'export const floors = [FLOOR.warm, FLOOR["cold"]];',
  ].join("\n"),
  "packages/a/src/adjust.ts": [
    'const CODES = ["a_dropped", "b_dropped", "c_kept"] as const;',
    "type Code = (typeof CODES)[number];",
    'const ADJUSTMENTS = ["a_dropped", "b_dropped", "z_never"] as const;',
    "type Adjustment = (typeof ADJUSTMENTS)[number];",
    "export const takeCode = (code: Code): Code => code;",
    'export const codes = [takeCode("a_dropped"), takeCode("b_dropped"), takeCode("c_kept")];',
    "export function adjust(code: Code): { readonly adjustment: Adjustment } | null {",
    "  switch (code) {",
    '    case "a_dropped":',
    '    case "b_dropped":',
    "      return { adjustment: code };",
    "    default:",
    "      return null;",
    "  }",
    "}",
  ].join("\n"),
  "packages/a/src/sources.ts": [
    'const SOURCES = ["global", "theme", "inline", "dead"] as const;',
    "type Source = (typeof SOURCES)[number];",
    "interface Expect { readonly sources: readonly Source[] }",
    'const THEMED = ["theme", "inline"] as const satisfies readonly Source[];',
    'export const EXPECT: readonly Expect[] = [{ sources: THEMED }, { sources: ["global"] }];',
  ].join("\n"),
  "packages/a/src/carriers.ts": [
    'const PLANES = ["root", "grid", "shell", "scope", "unused_plane"] as const;',
    "type Plane = (typeof PLANES)[number];",
    "interface Carrier { readonly carriers: readonly Plane[]; readonly owner: string }",
    'const ROOT = { carriers: ["root"] } as const;',
    'export const CARRIERS: readonly Carrier[] = [{ owner: "a", ...ROOT }];',
    'const GRID = { carriers: ["grid"] } as const;',
    "export const gridPlanes: readonly Plane[] = GRID.carriers;",
    'export const LOOSE = { carriers: ["unused_plane"] } as const;',
    // A mapped type's key types the slot: it ranges over the tuple and no caller instantiates it.
    "type Pairing = { readonly [P in Plane]: { readonly carriers: readonly [P, ...Plane[]] } }[Plane];",
    'type Manifest = { readonly [K in "a" | "b" | "c"]: Pairing & { readonly owner: string } };',
    'const SHELL = { carriers: ["shell"] } as const;',
    "const SHELL_OWNED = { ...SHELL, x: 1 } as const;",
    'const SCOPE = { carriers: ["scope"] } as const;',
    'export const MANIFEST = { a: { owner: "o", ...SHELL_OWNED }, b: { owner: "o", ...SCOPE }, c: { owner: "o", carriers: ["root"] } } as const satisfies Manifest;',
  ].join("\n"),
};

test("the unions scan builds a member a Record entry read, a switch pass-through, an enumerated subset or a constant's property reaches", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, UNSPELLED_TREE);
  const found = report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`).toSorted((a, b) => a.localeCompare(b));
  expect(found).toEqual(["unbuilt ADJUSTMENTS.z_never", "unbuilt PLANES.unused_plane", "unbuilt SOURCES.dead", "unbuilt STAGES.idle"]);
  expect(report.enumerated).toEqual(["packages/a/src/sources.ts:THEMED"]);
});

// A tuple a lib key selection names lists property keys, never values: it is listed apart and none of its members is
// judged. `MODES` beside it is a value vocabulary and keeps its unbuilt member.
const KEYS_TREE = {
  "packages/a/src/props.ts": [
    "interface Props { readonly size: number; readonly tone: string; readonly label: string }",
    'const LOOK = ["size", "tone"] as const;',
    "type LookKey = (typeof LOOK)[number];",
    "export type Rest = Omit<Props, LookKey>;",
    'const PICKED = ["label", "tone"] as const;',
    'export type Picked = Pick<Props, Exclude<(typeof PICKED)[number], "tone">>;',
    'const JSON_FIELDS = ["tone"] as const;',
    "type JsonField = (typeof JSON_FIELDS)[number];",
    "export type Stored = Pick<Props, Exclude<keyof Props, JsonField>> & Record<JsonField, string>;",
    'const MODES = ["x", "y"] as const;',
    "type Mode = (typeof MODES)[number];",
    'export const mode: Mode = "x";',
  ].join("\n"),
  // A package's type named `Omit` is no lib key selection, so the tuple it takes is a value vocabulary.
  "packages/a/node_modules/omit-lib/package.json": JSON.stringify({ name: "omit-lib", types: "index.d.ts" }),
  "packages/a/node_modules/omit-lib/index.d.ts": "export type Omit<T, K> = { readonly kept: T; readonly dropped: K };",
  "packages/a/src/local-omit.ts": [
    'import type { Omit } from "omit-lib";',
    'const LOCAL = ["p", "q"] as const;',
    "type LocalKey = (typeof LOCAL)[number];",
    "export type Local = Omit<{ readonly p: 1 }, LocalKey>;",
  ].join("\n"),
};

test("the unions scan lists a tuple a Pick, Omit or keyof filter names as a key list and judges none of its members", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, KEYS_TREE);
  expect(report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`)).toEqual(["unbuilt LOCAL.p", "unbuilt LOCAL.q", "unbuilt MODES.y"]);
  expect(report.keyLists).toEqual(["packages/a/src/props.ts:JSON_FIELDS", "packages/a/src/props.ts:LOOK", "packages/a/src/props.ts:PICKED"]);
});

// A key selection may name more tuples than any fixed count: every one is a key list, however many the union holds.
test("an Omit whose key union names thousands of tuples lists every one of them as a key list", { timeout: 300_000 }, async ({ plantedTree }) => {
  const count = 2100;
  const names = Array.from({ length: count }, (_, at) => `K${String(at)}`);
  const report = await scanUnions(plantedTree, {
    "packages/a/src/many.ts": [
      "interface Props { readonly size: number }",
      ...names.map((name) => `const ${name} = ["size"] as const;`),
      `export type Rest = Omit<Props, ${names.map((name) => `(typeof ${name})[number]`).join(" | ")}>;`,
    ].join("\n"),
  });
  expect(report.keyLists).toHaveLength(count);
});

// A tuple only a product mapped type's key set names lists property keys: written inline, through an alias, or through an
// alias of an alias. Each is listed and none of its members is judged. A mapped key that is also a value vocabulary
// (`MODES`, a parameter's type too), a `Record` key (`DELTAS`: a table keyed by a vocabulary still owes each key a
// builder) and a whole `typeof` use (`WHOLE`) keep their unbuilt members.
const KEY_ONLY_TREE = {
  "packages/a/src/features.ts": [
    'const FEATURES = ["prefill", "effort"] as const;',
    "type Feature = (typeof FEATURES)[number];",
    "export type Defaults = { readonly [K in Feature]-?: string };",
    'export const DEFAULTS: Defaults = { prefill: "none", effort: "low" };',
    'const LIMITS = ["window", "output"] as const;',
    "type LimitKey = (typeof LIMITS)[number];",
    "type LimitName = LimitKey;",
    "export type Limits = { readonly [K in LimitName]: number } & { readonly [K in (typeof LIMITS)[number]]?: string };",
    'const MODES = ["fast", "slow"] as const;',
    "type Mode = (typeof MODES)[number];",
    "export type Speeds = { readonly [K in Mode]: number };",
    "export const speedOf = (speeds: Speeds, mode: Mode): number => speeds[mode];",
    'const DELTAS = ["role", "content"] as const;',
    "type DeltaKey = (typeof DELTAS)[number];",
    "export type Handling = Readonly<Record<DeltaKey, string>>;",
    'export const HANDLING: Handling = { role: "forwarded", content: "read" };',
    'const WHOLE = ["first", "second"] as const;',
    "export type Whole = typeof WHOLE;",
    // A mapped type that hands its keys on as values keeps its tuple a vocabulary: `keyof` its alias, its key parameter
    // in its value slot, and `keyof` the mapped type inline.
    'const ASKED = ["near", "far"] as const;',
    "type Asked = (typeof ASKED)[number];",
    "export type Reach = { readonly [K in Asked]: number };",
    "export const reachOf = (reach: Reach, key: keyof Reach): number => reach[key];",
    'const EVENTS = ["open", "close"] as const;',
    "type EventName = (typeof EVENTS)[number];",
    "export type Handlers = { readonly [K in EventName]: (name: K) => string };",
    'const SIDES = ["left", "right"] as const;',
    "export type Side = keyof { readonly [K in (typeof SIDES)[number]]: true };",
    // A key parameter that only indexes a lookup on a type with fixed members (`Shape[K]`) reads a property type and
    // hands no key on, so `STATED` lists keys. `TAGGED` also places its key parameter in a tuple, which hands each key on.
    // An identity mapped type hands the key back: `Echo<string>[K]` through its index signature, `Echo<"east" | "west">[K]`
    // through a fixed member typed by its own key.
    "interface Shape { readonly fill?: string; readonly stroke?: number; readonly tag?: string; readonly kind?: string }",
    'const STATED = ["fill", "stroke"] as const;',
    "type Stated = (typeof STATED)[number];",
    "export type StatedDefaults = { readonly [K in Stated]-?: Exclude<Shape[K], undefined> };",
    'const TAGGED = ["tag", "kind"] as const;',
    "type Tagged = (typeof TAGGED)[number];",
    "export type TaggedPairs = { readonly [K in Tagged]: readonly [K, Shape[K]] };",
    "type Echo<T extends string> = { readonly [P in T]: P };",
    'const ECHOED = ["up", "down"] as const;',
    "type Echoed = (typeof ECHOED)[number];",
    "export type EchoTable = { readonly [K in Echoed]: Echo<string>[K] };",
    'const MIRRORED = ["east", "west"] as const;',
    "type Mirrored = (typeof MIRRORED)[number];",
    'export type MirrorTable = { readonly [K in Mirrored]: Echo<"east" | "west">[K] };',
  ].join("\n"),
};

test("the unions scan lists a tuple only a product mapped type's key set names as a key list", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, KEY_ONLY_TREE);
  expect(report.keyLists).toEqual(["packages/a/src/features.ts:FEATURES", "packages/a/src/features.ts:LIMITS", "packages/a/src/features.ts:STATED"]);
  expect(report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`).toSorted((a, b) => a.localeCompare(b))).toEqual([
    "unbuilt ASKED.far",
    "unbuilt ASKED.near",
    "unbuilt DELTAS.content",
    "unbuilt DELTAS.role",
    "unbuilt ECHOED.down",
    "unbuilt ECHOED.up",
    "unbuilt EVENTS.close",
    "unbuilt EVENTS.open",
    "unbuilt MIRRORED.east",
    "unbuilt MIRRORED.west",
    "unbuilt MODES.fast",
    "unbuilt MODES.slow",
    "unbuilt SIDES.left",
    "unbuilt SIDES.right",
    "unbuilt TAGGED.kind",
    "unbuilt TAGGED.tag",
    "unbuilt WHOLE.first",
    "unbuilt WHOLE.second",
  ]);
});

// A type guard that narrows a raw string into the tuple lets outside input produce any member, so its members sort as
// parsed. A guard over an in-tree union narrows nothing from outside: `SHAPES` stays unbuilt.
const GUARD_TREE = {
  "packages/a/src/cli.ts": [
    'const COMMANDS = ["build", "pack"] as const;',
    "type Command = (typeof COMMANDS)[number];",
    "function isCommand(value: string | undefined): value is Command {",
    '  return value === "build" || value === "pack";',
    "}",
    "export const run = (argv: string | undefined): Command | null => (isCommand(argv) ? argv : null);",
    'const SHAPES = ["round", "square"] as const;',
    "type Shape = (typeof SHAPES)[number];",
    "type Drawn = { readonly shape: Shape } | { readonly other: true };",
    'export const isShaped = (node: Drawn): node is { readonly shape: Shape } => "shape" in node;',
  ].join("\n"),
};

test("the unions scan sorts a tuple a type guard narrows raw input into as parsed, and not one an in-tree guard narrows", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, GUARD_TREE);
  expect(report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`)).toEqual(["unbuilt SHAPES.round", "unbuilt SHAPES.square"]);
  expect(report.parsed.map(({ home, member, sources }) => `${home}.${member} ${sources.join(",")}`)).toEqual([
    "COMMANDS.build type guard packages/a/src/cli.ts:3",
    "COMMANDS.pack type guard packages/a/src/cli.ts:3",
  ]);
});

// The credit rules link only what the slot holds. A literal type of a sibling property is another vocabulary, whether the
// tuple satisfies an indexed access of the type or a property feeds its slot; and a switch over a value already typed by
// the tuple hands on nothing production built. Each tuple keeps the member only those forms reach.
const NARROW_TREE = {
  "packages/a/src/kinds.ts": [
    'export const KINDS = ["live", "legacy"] as const;',
    "export type Kind = (typeof KINDS)[number];",
    "export const take = (kind: Kind): Kind => kind;",
    'export const built = take("live");',
    "export function route(kind: Kind): Kind {",
    "  switch (kind) {",
    '    case "legacy":',
    "      return take(kind);",
    "    default:",
    "      return kind;",
    "  }",
    "}",
  ].join("\n"),
  "packages/a/src/jobs.ts": [
    'interface Job { readonly phase: "queued" | "done"; readonly result: "done" | "failed" }',
    'export const PHASES = ["queued", "done"] as const satisfies readonly Job["phase"][];',
    "export type Phase = (typeof PHASES)[number];",
    "export const takePhase = (phase: Phase): Phase => phase;",
    'export const queued = takePhase("queued");',
    'export const outcome: Job["result"] = "done";',
    'export const job: Job = { phase: "queued", result: "done" };',
  ].join("\n"),
  "packages/a/src/faces.ts": [
    'export const SPAN_KINDS = ["text", "dice"] as const;',
    "export type SpanKind = (typeof SPAN_KINDS)[number];",
    "export const takeKind = (kind: SpanKind): SpanKind => kind;",
    'interface Span { readonly kind: "text" | "dice"; readonly face: "dice" | "coin" }',
    "export const feed = (span: Span): SpanKind => takeKind(span.kind);",
    'export const t: Span = { kind: "text", face: "coin" };',
    'export const face: Span["face"] = "dice";',
  ].join("\n"),
};

test("the unions scan credits no member through a sibling property's literal types or a switch over the tuple's own type", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, NARROW_TREE);
  const found = report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`).toSorted((a, b) => a.localeCompare(b));
  expect(found).toEqual(["unbuilt KINDS.legacy", "unbuilt PHASES.done", "unbuilt SPAN_KINDS.dice"]);
});

// A literal handed whole into its slot through a `??` fallback builds the member there, even when the callee is
// overloaded: `unexpected` reaches the constructor's `kind` only as the right operand. `stale` is the twin: the same
// fallback into a plain `string` slot builds nothing, so it still reports.
const FALLBACK_TREE = {
  "packages/a/src/refused.ts": [
    'const KINDS = ["signedOut", "redirected", "unexpected", "stale"] as const;',
    "type Kind = (typeof KINDS)[number];",
    "class Refused {",
    "  readonly kind: Kind;",
    '  constructor(kind: Exclude<Kind, "redirected">, note: string);',
    '  constructor(kind: Extract<Kind, "redirected">, note: string, to: string);',
    "  constructor(kind: Kind, note: string) {",
    '    this.kind = note === "" ? kind : kind;',
    "  }",
    "}",
    'const KIND_OF: ReadonlyMap<number, Exclude<Kind, "redirected" | "unexpected" | "stale">> = new Map();',
    'export const refuse = (status: number): Refused => new Refused(KIND_OF.get(status) ?? "unexpected", "n");',
    'export const signedOut = (): Refused => new Refused("signedOut", "n");',
    'export const redirected = (): Refused => new Refused("redirected", "n", "u");',
    'export const note = (text: string | undefined): string => text ?? "stale";',
  ].join("\n"),
};

test("the unions scan builds a member a `??` fallback hands into its slot, and not one it hands into a string slot", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, FALLBACK_TREE);
  expect(report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`)).toEqual(["unbuilt KINDS.stale"]);
});

// A generic call infers its type parameter from the literal itself, so the slot the checker reports is the literal's
// own type. The vocabulary is the type parameter's constraint: `book` lands in `Knob.entity` through `define`'s
// constraint, and a library column whose name parameter extends `string` holds no tuple, so it builds neither
// `iteration` nor `card`. `quick` and `shelf` are controls: a constraint spelled from the tuple builds the one, and a
// descriptor typed by its own type parameter the other.
const INFERRED_TREE = {
  // A library, outside the production sources, as drizzle is in the real tree.
  "packages/a/lib/db.ts": "export declare function integer<TName extends string>(name: TName): { readonly name: TName };",
  "packages/a/src/presets.ts": [
    'const ENTITY_KINDS = ["book", "card", "shelf"] as const;',
    "type EntityKind = (typeof ENTITY_KINDS)[number];",
    'interface Knob { readonly kind: "entityRef"; readonly entity: EntityKind; readonly label: string }',
    "type KnobSchema = Readonly<Record<string, Knob>>;",
    "interface Def<T extends KnobSchema = KnobSchema> { readonly name: string; readonly knobs: T }",
    "const define = <T extends KnobSchema>(def: Def<T>): Def<T> => def;",
    'export const PRESET = define({ name: "p", knobs: { bookId: { kind: "entityRef", entity: "book", label: "Book" } } });',
    // The descriptor's own type parameter types the property, so the slot is read no further and rules no tuple out.
    'interface RefKnob<E extends EntityKind = EntityKind> { readonly kind: "ref"; readonly entity: E }',
    "const defineRefs = <const T extends Readonly<Record<string, RefKnob>>>(knobs: T): T => knobs;",
    'export const REFS = defineRefs({ shelfId: { kind: "ref", entity: "shelf" } });',
  ].join("\n"),
  "packages/a/src/modes.ts": [
    'import { integer } from "../lib/db.ts";',
    'const MODES = ["full", "iteration", "quick"] as const;',
    "type Mode = (typeof MODES)[number];",
    "export const take = (mode: Mode): Mode => mode;",
    "export const pick = <const M extends Mode>(mode: M): M => mode;",
    'export const built = [take("full"), pick("quick")];',
    'export const columns = [integer("iteration"), integer("card")];',
  ].join("\n"),
};

test("the unions scan reads a slot a generic call infers from the literal through the type parameter's constraint", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, INFERRED_TREE);
  const found = report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`).toSorted((a, b) => a.localeCompare(b));
  expect(found).toEqual(["unbuilt ENTITY_KINDS.card", "unbuilt MODES.iteration"]);
});

// A slot names a tuple only through a declaration that traces to it. Each tree keeps a twin tuple whose texts only
// such a slot writes, so a slot read as any tuple's, or as whatever tuple its type happens to equal, builds the twin's
// members.
const sortedRows = (report: Report): readonly string[] => report.unwired.map(({ home, member }) => `${home}.${member}`).toSorted((a, b) => a.localeCompare(b));

// A call's own type parameter is read through its explicit type argument or, inferred from the literal itself, through
// its constraint when that names one tuple. A constraint of `string` names none, so only `pick2<Pace>` builds `go`.
const TYPE_PARAMETER_TREE = {
  "packages/a/src/modes.ts": [
    'const MODES = ["full", "quick"] as const;',
    "type Mode = (typeof MODES)[number];",
    "export const pick = <const M extends Mode>(mode: M): M => mode;",
    'export const picked = pick("quick");',
    'const PACES = ["quick", "slow", "go"] as const;',
    "type Pace = (typeof PACES)[number];",
    "export const pace = (value: Pace): string => value;",
    'export const paced = pace("slow");',
    "export const pick2 = <N extends string>(name: N): N => name;",
    'export const named = pick2<Pace>("go");',
  ].join("\n"),
};

test("a type-parameter slot is read through its explicit type argument or its constraint", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, TYPE_PARAMETER_TREE))).toEqual(["MODES.full", "PACES.quick"]);
});

// A setter typed `Settings[K]` is read at the property its key argument selects: `"dark"` lands in `Theme` there, never
// in `Mode`, though the constraint `keyof Settings` reaches both.
const SETTER_TREE = {
  "packages/a/src/settings.ts": [
    'const THEMES = ["dark", "light"] as const;',
    "type Theme = (typeof THEMES)[number];",
    'const MODES = ["dark", "auto"] as const;',
    "type Mode = (typeof MODES)[number];",
    "interface Settings { theme: Theme; mode: Mode }",
    "export const set = <K extends keyof Settings>(key: K, value: Settings[K]): void => { void key; void value; };",
    'set("theme", "dark");',
  ].join("\n"),
};

test("a generic setter's value slot is read at the property its key argument selects", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, SETTER_TREE))).toEqual(["MODES.auto", "MODES.dark", "THEMES.light"]);
});

// A generic table's row type takes its tuples from the table's declared instantiation: `Floor<R, H>` inside
// `Recipes<Role, Host>`.
const GENERIC_TABLE_TREE = {
  "packages/a/src/tones.ts": [
    'const ROLES = ["solid", "tint"] as const;',
    "type Role = (typeof ROLES)[number];",
    'const HOSTS = ["card", "page"] as const;',
    "type Host = (typeof HOSTS)[number];",
    "interface Floor<R extends string, H extends string> { readonly role?: R; readonly host?: H }",
    "type Recipes<R extends string, H extends string> = Readonly<Record<R, { readonly floor: readonly Floor<R, H>[] }>>;",
    "export const RECIPES = {",
    "  solid: { floor: [] },",
    '  tint: { floor: [{ role: "solid", host: "card" }] },',
    "} as const satisfies Recipes<Role, Host>;",
    'const SURFACES = ["solid", "card"] as const;',
    "export const surface = (value: (typeof SURFACES)[number]): string => value;",
  ].join("\n"),
};

test("a generic table's row slot is read through the table's instantiation", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, GENERIC_TABLE_TREE))).toEqual(["HOSTS.page", "ROLES.tint", "SURFACES.card", "SURFACES.solid"]);
});

// A library declares the parameter: `push` takes the element type the receiver's annotation writes, `useState<Density>`
// its explicit type argument, the setter destructured from it the same call's, and an inferred `useState(start.pace)`
// the declared type of the argument it is inferred from. `SPACINGS` holds DENSITIES' exact members, which names
// neither: only the explicit type argument's declaration does. `useState("x1")` infers from a bare literal, so its
// setter's slot names no tuple.
const LIBRARY_PARAMETER_TREE = {
  "packages/a/lib/ui.ts": [
    "export type SetStateAction<S> = S | ((prev: S) => S);",
    "export declare function useState<S>(initial: S | (() => S)): [S, (next: SetStateAction<S>) => void];",
  ].join("\n"),
  "packages/a/src/shelf.ts": [
    'import { useState } from "../lib/ui.ts";',
    'const SHELVES = ["top", "low"] as const;',
    "type Shelf = (typeof SHELVES)[number];",
    "export const bag: Shelf[] = [];",
    'bag.push("top");',
    'const DENSITIES = ["dense", "roomy", "tight"] as const;',
    "type Density = (typeof DENSITIES)[number];",
    'export const [density, setDensity] = useState<Density>("dense");',
    'setDensity("roomy");',
    'const SPARES = ["top", "slow"] as const;',
    "export const spare = (value: (typeof SPARES)[number]): string => value;",
    'const PACES = ["slow", "fast"] as const;',
    "interface Start { readonly pace: (typeof PACES)[number] }",
    "export const begin = (start: Start): void => {",
    "  const [pace, setPace] = useState(start.pace);",
    '  setPace("slow");',
    "  void pace;",
    "};",
    'const GLYPHS = ["x1", "x2"] as const;',
    "export const glyph = (value: (typeof GLYPHS)[number]): string => value;",
    'export const [mark, setMark] = useState("x1");',
    'setMark("x2");',
    'const TONES = ["warm", "cold", "dim"] as const;',
    "interface ToneProps { readonly value: (typeof TONES)[number] }",
    "export function ToneGroup({ value }: ToneProps): void {",
    "  const [anchor, setAnchor] = useState(value);",
    '  setAnchor("cold");',
    "  void anchor;",
    "}",
  ].join("\n"),
  "packages/a/src/twin.ts": [
    'const SPACINGS = ["dense", "roomy", "tight"] as const;',
    "export const spacing = (value: (typeof SPACINGS)[number]): string => value;",
  ].join("\n"),
};

test("a library parameter is read through the receiver's annotation, an explicit type argument or the inferring argument's declaration", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, LIBRARY_PARAMETER_TREE))).toEqual([
    "DENSITIES.tight",
    "GLYPHS.x1",
    "GLYPHS.x2",
    "PACES.fast",
    "SHELVES.low",
    "SPACINGS.dense",
    "SPACINGS.roomy",
    "SPACINGS.tight",
    "SPARES.slow",
    "SPARES.top",
    "TONES.dim",
    "TONES.warm",
  ]);
});

// React's own typings: the setter is `Dispatch<SetStateAction<S>>`, an alias whose call signature is spelled with its
// own `A`, and `useState` has an overload. `setStage("open")` is a Stage and `setPhase("gone")` a Phase; the two
// tuples share both texts, so each setter must credit only its own state's tuple.
const REACT_TYPINGS = [
  "export type SetStateAction<S> = S | ((prevState: S) => S);",
  "export type Dispatch<A> = (value: A) => void;",
  "export declare function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];",
  "export declare function useState<S = undefined>(): [S | undefined, Dispatch<SetStateAction<S | undefined>>];",
].join("\n");

const REACT_SETTER_TREE = {
  "packages/a/lib/react.ts": REACT_TYPINGS,
  "packages/a/src/stage.ts": [
    'import { useState } from "../lib/react.ts";',
    'const STAGES = ["enter", "open", "gone"] as const;',
    "type Stage = (typeof STAGES)[number];",
    'const PHASES = ["idle", "open", "gone"] as const;',
    "type Phase = (typeof PHASES)[number];",
    "export function View(): void {",
    '  const [stage, setStage] = useState<Stage>("enter");',
    '  const [phase, setPhase] = useState<Phase>("idle");',
    '  setStage("open");',
    '  setPhase("gone");',
    "  void stage;",
    "  void phase;",
    "}",
  ].join("\n"),
};

test("a React state setter is read through the state's type argument, and credits only its own tuple", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, REACT_SETTER_TREE))).toEqual(["PHASES.open", "STAGES.gone"]);
});

// A JSX attribute is read through the props property it sets, directly or through a `{...}` expression. INSETS and
// GAPS share `block` and `none`; each attribute credits only the tuple its own prop is typed by.
const JSX_ATTRIBUTE_TREE = {
  "packages/a/src/pane.tsx": [
    'const INSETS = ["section", "block", "none"] as const;',
    "type Inset = (typeof INSETS)[number];",
    'const GAPS = ["block", "none", "wide"] as const;',
    "type Gap = (typeof GAPS)[number];",
    "interface PaneProps { readonly inset?: Inset }",
    "interface GapProps { readonly gap?: Gap }",
    "export function Pane({ inset }: PaneProps): unknown { return inset; }",
    "export function Spacer({ gap }: GapProps): unknown { return gap; }",
    'export const pane = <Pane inset="block" />;',
    'export const either = (wide: boolean): unknown => <Pane inset={wide ? "section" : "none"} />;',
    'export const spacer = <Spacer gap="wide" />;',
  ].join("\n"),
};

test("a JSX attribute is read through the props property it sets, and credits only that prop's tuple", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, JSX_ATTRIBUTE_TREE))).toEqual(["GAPS.block", "GAPS.none"]);
});

// A destructured default lands in the property the name destructures: `inset = "section"` is an Inset and
// `gap = "none"` a Gap, though the two tuples share both texts.
const DESTRUCTURED_DEFAULT_TREE = {
  "packages/a/src/pane.ts": [
    'const INSETS = ["section", "none", "block"] as const;',
    "type Inset = (typeof INSETS)[number];",
    'const GAPS = ["section", "none", "wide"] as const;',
    "type Gap = (typeof GAPS)[number];",
    "interface PaneProps { readonly inset?: Inset; readonly gap?: Gap }",
    'export function pane({ inset = "section", gap = "none" }: PaneProps): string { return inset + gap; }',
  ].join("\n"),
};

test("a destructured default is read through the property it destructures, and credits only that property's tuple", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  expect(sortedRows(await scanUnions(plantedTree, DESTRUCTURED_DEFAULT_TREE))).toEqual(["GAPS.section", "GAPS.wide", "INSETS.block", "INSETS.none"]);
});

// A tuple spells only itself: `SIZES`' `satisfies` names the keys of a schema built by a generic helper, whose body a
// slot reading cannot settle, and that link is the tuple's lineage, never its slot's. TWINS holds the same texts and
// stays unbuilt but for its own `tall`.
const SATISFIES_TUPLE_TREE = {
  ...ZOD_MODULE,
  "packages/a/src/sizes.ts": [
    'import { z } from "zod";',
    "function strictObject<S>(shape: S) { return z.object(shape); }",
    "const settingsSchema = strictObject({ square: z.number(), wide: z.number(), tall: z.number() });",
    "type Settings = z.infer<typeof settingsSchema>;",
    'const SIZES = ["square", "wide", "tall"] as const satisfies readonly (keyof Settings)[];',
    "type Size = (typeof SIZES)[number];",
    'const TWINS = ["square", "wide", "tall"] as const;',
    "type Twin = (typeof TWINS)[number];",
    "export const size = (value: Size): string => value;",
    "export const twin = (value: Twin): string => value;",
    'export const built = [size("wide"), twin("tall")];',
  ].join("\n"),
};

test("a tuple declared with a `satisfies` its slot cannot read is still the slot's tuple", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, SATISFIES_TUPLE_TREE))).toEqual(["SIZES.square", "SIZES.tall", "TWINS.square", "TWINS.wide"]);
});

// A destructured name reads the property its annotated holder declares: `level` in `{ level }: Gauge` is a Level, so
// the case and the comparison on it count for LEVELS. The same name destructured from an inline-typed holder traces
// to no tuple, so `"high"` counts for none.
const DESTRUCTURED_TREE = {
  "packages/a/src/gauge.ts": [
    'const LEVELS = ["low", "high", "max"] as const;',
    "type Level = (typeof LEVELS)[number];",
    "interface Gauge { readonly level: Level }",
    "export function rank({ level }: Gauge): number {",
    "  switch (level) {",
    '    case "low":',
    "      return 1;",
    "    default:",
    "      return 0;",
    "  }",
    "}",
    'export const isMax = ({ level }: Gauge): boolean => level === "max";',
    'export const isHigh = ({ level }: { readonly level: "low" | "high" | "max" }): boolean => level === "high";',
  ].join("\n"),
};

test("a destructured case or comparison subject reads its holder's annotated property, and an inline-typed one reads none", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, DESTRUCTURED_TREE);
  expect(report.unwired.map(({ home, member, cases, checks }) => ({ home, member, cases, checks }))).toEqual([
    { home: "LEVELS", member: "low", cases: ["packages/a/src/gauge.ts:6"], checks: [] },
    { home: "LEVELS", member: "high", cases: [], checks: [] },
    { home: "LEVELS", member: "max", cases: [], checks: ["packages/a/src/gauge.ts:12"] },
  ]);
});

// A product generic's type parameter is bound by the node that instantiates it, never by type identity: `Step`
// holds the same members as `Pace`, the default or constraint, so the two are one type, yet `Shelf<Step>` is a Step.
// Each tree writes `"a"` once through a `Step`-instantiated generic; `"b"` is built for both tuples directly.
const twinTree = (generic: string, use: string): Readonly<Record<string, string>> => ({
  "packages/a/src/twin.ts": [
    'const PACES = ["a", "b"] as const;',
    "type Pace = (typeof PACES)[number];",
    'const STEPS = ["a", "b"] as const;',
    "type Step = (typeof STEPS)[number];",
    "export const useP = (v: Pace): string => v;",
    'export const p = useP("b");',
    "export const useS = (v: Step): string => v;",
    'export const s = useS("b");',
    generic,
    use,
  ].join("\n"),
});

const TWIN_INSTANCES = {
  default: twinTree("interface Shelf<P extends string = Pace> { readonly pick: P }", 'export const shelf: Shelf<Step> = { pick: "a" };'),
  constraint: twinTree("interface Shelf<P extends Pace> { readonly pick: P }", 'export const shelf: Shelf<Step> = { pick: "a" };'),
  receiver: twinTree(
    "interface Rack<P extends string = Pace> { readonly take: (value: P) => void }",
    'export const stock = (rack: Rack<Step>): void => rack.take("a");',
  ),
};

for (const [shape, tree] of Object.entries(TWIN_INSTANCES)) {
  test(`a generic instantiated with its ${shape}'s twin credits the twin`, { timeout: 120_000 }, async ({ plantedTree }) => {
    expect(sortedRows(await scanUnions(plantedTree, tree))).toEqual(["PACES.a"]);
  });
}

// Slots read through the declaration they land in: an arrow body and a `return` under a typed variable, a library
// property through the call's explicit type argument, and a property assignment.
const DECLARED_TREE = {
  "packages/a/lib/config.ts": ["export interface Options<T> { readonly initial: T }", "export declare function configure<T>(options: Options<T>): T;"].join(
    "\n",
  ),
  "packages/a/src/paces.ts": [
    'import { configure } from "../lib/config.ts";',
    'const PACES = ["slow", "fast", "even", "idle", "late", "never"] as const;',
    "type Pace = (typeof PACES)[number];",
    'export const choose: () => Pace = () => "slow";',
    'export const later: () => Pace = function () { return "fast"; };',
    'export const configured = configure<Pace>({ initial: "even" });',
    "interface Panel { pace: Pace }",
    'export const idle = (panel: Panel): void => { panel.pace = "idle"; };',
    'export async function settle(): Promise<Pace> { return "late"; }',
    'const ECHOES = ["slow", "fast", "even", "idle", "late"] as const;',
    "export const echo = (value: (typeof ECHOES)[number]): string => value;",
  ].join("\n"),
};

test("a return, a library property and an assignment are read through the declaration they land in", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, DECLARED_TREE))).toEqual([
    "ECHOES.even",
    "ECHOES.fast",
    "ECHOES.idle",
    "ECHOES.late",
    "ECHOES.slow",
    "PACES.never",
  ]);
});

// A slot typed by an inline literal union names no tuple, even one whose members it spells exactly: a property
// assignment, a push onto an array typed so, and an arrow under a function type so. `calm` is the twin through a
// declared alias, which builds.
const INLINE_TREE = {
  "packages/a/src/inline.ts": [
    'const PACES = ["idle", "busy"] as const;',
    "export const pace = (value: (typeof PACES)[number]): string => value;",
    'interface Panel { pace: "idle" | "busy" }',
    'export const set = (panel: Panel): void => { panel.pace = "idle"; };',
    'export const bag: ("idle" | "busy")[] = [];',
    'bag.push("busy");',
    'export const choose: () => "idle" | "busy" = () => "idle";',
    'const MOODS = ["calm", "busy"] as const;',
    "interface Declared { mood: (typeof MOODS)[number] }",
    'export const calm = (panel: Declared): void => { panel.mood = "calm"; };',
  ].join("\n"),
};

test("a slot typed by an inline literal union builds no tuple's member, and one through a declared alias does", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  expect(sortedRows(await scanUnions(plantedTree, INLINE_TREE))).toEqual(["MOODS.busy", "PACES.busy", "PACES.idle"]);
});

// A subset spelled from the tuple traces to it (`Extract<Pace, "idle">`), and a union of two aliases credits each
// member to the tuple that holds it. A library container's type argument is no slot for a literal that is not its
// element: `"on"` in `Pace | Box<Mode>` is a Pace. A product generic used bare reads its default's declaration:
// `"slow"` through `Shelf` is a Pace.
const DERIVED_TREE = {
  "packages/a/lib/box.ts": "export interface Box<T> { readonly value: T }",
  "packages/a/src/derived.ts": [
    'import type { Box } from "../lib/box.ts";',
    'const PACES = ["idle", "busy", "calm", "on", "slow"] as const;',
    "type Pace = (typeof PACES)[number];",
    'const MODES = ["on", "off", "auto"] as const;',
    "type Mode = (typeof MODES)[number];",
    'export const takeIdle = (value: Extract<Pace, "idle">): string => value;',
    'export const idle = takeIdle("idle");',
    'export const either = (value: Pace | Mode): string => (typeof value === "string" ? value : "");',
    'export const eithers = [either("busy"), either("off")];',
    "export const boxed = (value: Pace | Box<Mode>): unknown => value;",
    'export const on = boxed("on");',
    "interface Shelf<P extends string = Pace> { readonly pick: (value: P) => void }",
    "export const shelve = (shelf: Shelf): void => {",
    '  shelf.pick("slow");',
    "};",
  ].join("\n"),
};

test("a derived subset and a union of aliases trace to their tuples, and a library container's argument does not", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  expect(sortedRows(await scanUnions(plantedTree, DERIVED_TREE))).toEqual(["MODES.auto", "MODES.on", "PACES.calm"]);
});

// A slot no declaration traces names no tuple: `ghost` lands in a type parameter nothing instantiates. `lit` beside it
// is built through a readable slot.
const UNREADABLE_TREE = {
  "packages/a/src/glows.ts": [
    'const GLOWS = ["ghost", "lit"] as const;',
    "type Glow = (typeof GLOWS)[number];",
    "export const glow = (value: Glow): Glow => value;",
    'export const lit = glow("lit");',
    'export function hold<T extends string>(take: (value: T | "ghost") => void): void {',
    '  take("ghost");',
    "}",
  ].join("\n"),
};

test("a literal in a slot whose tuple cannot be read builds nothing", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, UNREADABLE_TREE))).toEqual(["GLOWS.ghost"]);
});

// A module-private constant spread into rows a `.map` callback returns, and the whole array `satisfies` the row type
// written from a schema: `breakpoint` reaches `turns.format` there. `control` is the twin: only a callback whose callee
// returns a count carries it, so nothing builds it.
const MAPPED_TREE = {
  "packages/a/src/rows.ts": [
    'const FORMATS = ["control", "breakpoint"] as const;',
    "type Format = (typeof FORMATS)[number];",
    "interface Turns { readonly format?: Format; readonly on: boolean }",
    'interface Row { readonly provider: "x" | "y"; readonly turns: Turns }',
    'const EXPLICIT = { format: "breakpoint", on: true } as const;',
    "export const ROWS = [",
    '  ...(["x", "y"] as const).map((provider) => ({ provider, turns: EXPLICIT }) as const),',
    "] as const satisfies readonly Row[];",
    // The twin: this callee returns no list of the callback's type parameter, so the callback's value reaches no slot.
    'const HIDDEN = { format: "control", on: false } as const;',
    "const count = <U>(make: () => U): number => (make() === undefined ? 0 : 1);",
    "export const counted = count(() => ({ turns: HIDDEN }));",
  ].join("\n"),
};

test("the unions scan follows a constant a mapped row carries into the slot the array satisfies", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, MAPPED_TREE);
  expect(report.unwired.map(({ kind, home, member }) => `${kind} ${home}.${member}`)).toEqual(["unbuilt FORMATS.control"]);
});

// Two rows the unions judge confirmed as true findings, in their shapes: a member only a `Record` annotated with the
// tuple's type keys (`opening`), and a member no manifest row lists while a second vocabulary spells the same text
// (`dynamic`). Neither is built, and each keeps its key.
const TRUE_TREE = {
  "packages/a/src/turns.ts": [
    'const TURN_KINDS = ["send", "swipe", "opening"] as const;',
    "export type TurnKind = (typeof TURN_KINDS)[number];",
    "export interface Turn { readonly kind: TurnKind }",
    "export const OPENS_TAIL: Readonly<Record<TurnKind, boolean>> = { send: false, swipe: true, opening: true };",
    'export const turns: readonly Turn[] = [{ kind: "send" }, { kind: "swipe" }];',
  ].join("\n"),
  "packages/a/src/cascade.ts": [
    'const CASCADE_SOURCES = ["client-global", "dynamic", "inline"] as const;',
    "type CascadeSource = (typeof CASCADE_SOURCES)[number];",
    "interface Cascade { readonly selector: string; readonly sources: readonly CascadeSource[] }",
    'export const ROWS: readonly Cascade[] = [{ selector: "a", sources: ["client-global"] }, { selector: "b", sources: ["inline"] }];',
    'export const OBSERVED = ["dynamic", "inline"] as const;',
    "export const observe = (source: (typeof OBSERVED)[number]): string => source;",
    'export const seen = [observe("dynamic"), observe("inline")];',
  ].join("\n"),
};

test("the unions scan still reports the members the judge confirmed unbuilt: a Record-keyed-only member and one only a second vocabulary builds", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const report = await scanUnions(plantedTree, TRUE_TREE);
  expect(report.unwired.map(({ kind, home, member, keys }) => ({ kind, home, member, keys }))).toEqual([
    { kind: "unbuilt", home: "CASCADE_SOURCES", member: "dynamic", keys: [] },
    { kind: "unbuilt", home: "TURN_KINDS", member: "opening", keys: ["packages/a/src/turns.ts:4"] },
  ]);
});

// A row the ledger gives an item reports apart with it, whether the item is open or done, so a reviewed row never comes
// back as review work; a verdict whose item is done while its row still reports is to judge again, and one whose row no longer
// reports is not, since only a whole-tree run marks a row gone.
test("a judged row reports apart with its item, and a verdict whose item is done while its row reports is to judge again", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const files = { ...ORIGIN_TREE, ...JUDGED_WORK };
  const judged = plantJudged(await scanUnions(plantedTree, files), "KINDS_D.dopen", "KINDS_G.gshared", "unions");
  expect(judgedOutcome(await scanUnions(plantedTree, files, judged), "KINDS_D.dopen", "KINDS_G.gshared")).toEqual(
    judgedExpected("KINDS_D.dopen", "KINDS_G.gshared"),
  );
});

// An array literal's element is read at its position in the type its slot declares: a Map's entry is a key then a value,
// and a tuple type holds a vocabulary of its own at each index, written inline, through an alias, in a list of them, or
// as a rest element. Each pair of tuples shares both texts, so a literal read at every position would build the other's
// member.
const POSITION_TREE = {
  "packages/a/src/pairs.ts": [
    'const KEYS = ["alpha", "beta"] as const;',
    "type Key = (typeof KEYS)[number];",
    'const VALS = ["alpha", "beta"] as const;',
    "type Val = (typeof VALS)[number];",
    'export const table = new Map<Key, Val>([["alpha", "beta"]]);',
    'const PACES = ["idle", "busy"] as const;',
    "type Pace = (typeof PACES)[number];",
    'const MODES = ["idle", "busy"] as const;',
    "type Mode = (typeof MODES)[number];",
    'export const pair: readonly [Pace, Mode] = ["idle", "busy"];',
    'const FASTS = ["a", "b"] as const;',
    "type Fast = (typeof FASTS)[number];",
    'const SLOWS = ["a", "b"] as const;',
    "type Slow = (typeof SLOWS)[number];",
    "type Step = readonly [Fast, Slow];",
    'export const steps: readonly Step[] = [["a", "b"]];',
    'const LEADS = ["x", "y"] as const;',
    "type Lead = (typeof LEADS)[number];",
    'const TAILS = ["x", "y"] as const;',
    "type Tail = (typeof TAILS)[number];",
    'export const run: readonly [Lead, ...Tail[]] = ["x", "x", "y"];',
  ].join("\n"),
};

test("an array literal's element is read at its position in the tuple type or Map entry its slot declares", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, POSITION_TREE))).toEqual([
    "FASTS.b",
    "KEYS.beta",
    "LEADS.y",
    "MODES.idle",
    "PACES.busy",
    "SLOWS.a",
    "VALS.alpha",
  ]);
});

// A functional state updater returns the state's next value: `setStage((prev) => ...)` builds a Stage, and the twin
// Phase tuple, whose setter takes `() => "open"`, is credited only for its own.
const UPDATER_TREE = {
  "packages/a/lib/react.ts": [
    "export type SetStateAction<S> = S | ((prevState: S) => S);",
    "export type Dispatch<A> = (value: A) => void;",
    "export declare function useState<S>(initialState: S | (() => S)): [S, Dispatch<SetStateAction<S>>];",
  ].join("\n"),
  "packages/a/src/stage.ts": [
    'import { useState } from "../lib/react.ts";',
    'const STAGES = ["enter", "open", "gone"] as const;',
    "type Stage = (typeof STAGES)[number];",
    'const PHASES = ["enter", "open", "gone"] as const;',
    "type Phase = (typeof PHASES)[number];",
    "export function View(): void {",
    '  const [stage, setStage] = useState<Stage>("enter");',
    '  const [phase, setPhase] = useState<Phase>("enter");',
    '  setStage((prev) => (prev === "enter" ? "open" : "gone"));',
    '  setPhase(() => "open");',
    "  void stage;",
    "  void phase;",
    "}",
  ].join("\n"),
};

test("a functional state updater's returned value is read through the state's type argument", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, UPDATER_TREE))).toEqual(["PHASES.gone"]);
});

// An assignment to a library ref's `current` reads the library property's declared type under the ref's type argument,
// whether the ref is annotated or made by `useRef<Presence>(...)`. TWINS shares every text with PRESENCES and is
// assigned only through its own ref, so the `gone` that `held` writes through an annotated ref is no member of it.
const REF_TREE = {
  "packages/a/lib/react.ts": ["export interface RefObject<T> { current: T }", "export declare function useRef<T>(initial: T): RefObject<T>;"].join("\n"),
  "packages/a/src/dialog.ts": [
    'import type { RefObject } from "../lib/react.ts";',
    'import { useRef } from "../lib/react.ts";',
    'const PRESENCES = ["closed", "open", "gone"] as const;',
    "type Presence = (typeof PRESENCES)[number];",
    'const TWINS = ["closed", "open", "gone"] as const;',
    "type Twin = (typeof TWINS)[number];",
    "export function dialog(isOpen: boolean): void {",
    '  const shown = useRef<Presence>("closed");',
    '  shown.current = isOpen ? "open" : "closed";',
    '  const other = useRef<Twin>("closed");',
    '  other.current = "closed";',
    "}",
    'export const held = (box: RefObject<Presence>): void => { box.current = "gone"; };',
  ].join("\n"),
};

test("an assignment to a library ref's current value is read through the ref's type argument", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, REF_TREE))).toEqual(["TWINS.gone", "TWINS.open"]);
});

// An indexed access selects every property its index names, written as a union or through an alias of one:
// `Settings["theme" | "size"]` is a Theme or a Size and never a Mode. THEMES, MODES and SIZES all hold `dark`.
const keyIndexTree = (slot: string, keys: string): Readonly<Record<string, string>> => ({
  "packages/a/src/settings.ts": [
    'const THEMES = ["dark", "light"] as const;',
    "type Theme = (typeof THEMES)[number];",
    'const MODES = ["dark", "auto"] as const;',
    "type Mode = (typeof MODES)[number];",
    'const SIZES = ["dark", "tiny"] as const;',
    "type Size = (typeof SIZES)[number];",
    "interface Settings { theme: Theme; mode: Mode; size: Size }",
    keys,
    `export const pick = (value: ${slot}): string => value;`,
    'export const picked = [pick("dark"), pick("tiny")];',
  ].join("\n"),
});

for (const [shape, tree] of Object.entries({
  union: keyIndexTree('Settings["theme" | "size"]', ""),
  alias: keyIndexTree("Settings[Keys]", 'type Keys = "theme" | "size";'),
})) {
  test(`an indexed access over keys written as a ${shape} reads only the properties it selects`, { timeout: 120_000 }, async ({ plantedTree }) => {
    expect(sortedRows(await scanUnions(plantedTree, tree))).toEqual(["MODES.auto", "MODES.dark", "THEMES.light"]);
  });
}

// A setter keyed by a variable reads the property the variable's declared type selects, as a literal key does: `themeKey`
// is typed `"theme"` and the key of `retint` is a union that leaves out `mode`, whose MODES holds the `tiny` it writes.
const KEYED_SETTER_TREE = {
  "packages/a/src/settings.ts": [
    'const THEMES = ["dark", "light"] as const;',
    "type Theme = (typeof THEMES)[number];",
    'const MODES = ["dark", "auto", "tiny"] as const;',
    "type Mode = (typeof MODES)[number];",
    'const SIZES = ["dark", "tiny"] as const;',
    "type Size = (typeof SIZES)[number];",
    "interface Settings { theme: Theme; mode: Mode; size: Size }",
    "export const set = <K extends keyof Settings>(key: K, value: Settings[K]): void => { void key; void value; };",
    'const themeKey: "theme" = "theme";',
    'set(themeKey, "dark");',
    'export const retint = (key: "theme" | "size"): void => set(key, "tiny");',
  ].join("\n"),
};

test("a setter keyed by a typed variable reads the property that variable's type selects", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, KEYED_SETTER_TREE))).toEqual(["MODES.auto", "MODES.dark", "MODES.tiny", "SIZES.dark", "THEMES.light"]);
});

// A shorthand property hands an unannotated constant on to the property it names: `{ state }` reads `Query["state"]`.
// TWINS holds the same texts and is read by no property.
const SHORTHAND_TREE = {
  "packages/a/src/inbox.ts": [
    'const STATES = ["active", "dismissed"] as const;',
    "type State = (typeof STATES)[number];",
    'const TWINS = ["active", "dismissed"] as const;',
    "export const twin = (value: (typeof TWINS)[number]): string => value;",
    "interface Params { readonly state?: State }",
    "interface Query { readonly state: State; readonly limit: number }",
    "export const select = (query: Query): number => query.limit;",
    "export function list(params: Params): number {",
    '  const state = params.state ?? "active";',
    "  return select({ state, limit: 3 });",
    "}",
  ].join("\n"),
};

test("an unannotated constant handed on through a shorthand property credits that property's tuple", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, SHORTHAND_TREE))).toEqual(["STATES.dismissed", "TWINS.active", "TWINS.dismissed"]);
});

// An indexed access on a type no written member names reads the property by the declaration the checker finds on the type
// the access denotes: a schema-inferred type through a generic helper whose body the slot cannot read, and the element of an
// awaited return type. TWINS holds the same texts in both trees and is reached by neither access.
const SCHEMA_PROPERTY_TREE = {
  "node_modules/zod/package.json": JSON.stringify({ name: "zod", types: "index.d.ts" }),
  "node_modules/zod/index.d.ts": [
    "type Shape<S> = { [K in keyof S]: S[K] extends Schema<infer V> ? V : never };",
    "export interface Schema<T = unknown> { readonly _output: T; nullable(): Schema<T | null> }",
    "export declare namespace z {",
    "  type output<S> = S extends Schema<infer T> ? T : never;",
    "  type ZodType<T = unknown> = Schema<T>;",
    "}",
    "export declare const z: {",
    "  object<S>(shape: S): Schema<Shape<S>> & { readonly shape: S };",
    "  enum<const T extends readonly string[]>(values: T): Schema<T[number]>;",
    "  string(): Schema<string>;",
    "};",
  ].join("\n"),
  "packages/a/src/view.ts": [
    'import { z } from "zod";',
    'const SOURCES = ["url", "git", "showcase"] as const;',
    'const TWINS = ["url", "git", "showcase"] as const;',
    "function tagged<T extends string>(tag: T): z.ZodType<T> { void tag; return z.string() as unknown as z.ZodType<T>; }",
    'const viewSchema = z.object({ id: tagged("x"), updateSource: z.enum(SOURCES) });',
    "const twinSchema = z.object({ updateSource: z.enum(TWINS) });",
    "export type View = z.output<typeof viewSchema>;",
    "export type Twin = z.output<typeof twinSchema>;",
    'export const sourceFor = (): View["updateSource"] => "git";',
  ].join("\n"),
  "packages/a/src/fs.ts": [
    'const KINDS = ["file", "directory", "other"] as const;',
    "type Kind = (typeof KINDS)[number];",
    'const SHAPES = ["file", "directory", "other"] as const;',
    "type Shape = (typeof SHAPES)[number];",
    "interface Entry { readonly name: string; readonly kind: Kind }",
    "interface Dir { readonly list: () => Promise<readonly Entry[]> }",
    'type FsEntry = Awaited<ReturnType<Dir["list"]>>[number];',
    "export const shape = (value: Shape): string => value;",
    'export async function kindOf(path: string, dangling: FsEntry["kind"]): Promise<FsEntry["kind"]> {',
    '  return path === "x" ? "directory" : dangling;',
    "}",
    'export const dir = (path: string): Promise<FsEntry["kind"]> => kindOf(path, "other");',
  ].join("\n"),
};

test("an indexed access on a schema-inferred or awaited type reads the property's declaration the checker finds", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const report = await scanUnions(plantedTree, SCHEMA_PROPERTY_TREE);
  const rows = [...report.unwired, ...report.parsed].map(({ home, member }) => `${home}.${member}`).toSorted((a, b) => a.localeCompare(b));
  expect(rows).toEqual([
    "KINDS.file",
    "SHAPES.directory",
    "SHAPES.file",
    "SHAPES.other",
    "SOURCES.showcase",
    "SOURCES.url",
    "TWINS.git",
    "TWINS.showcase",
    "TWINS.url",
  ]);
});

// A property of a mapped type is its template, not the declaration of the property it maps: `Retyped` types every
// Settings key as a Pace, so `theme: "idle"` builds PACES.idle and no THEMES member, though THEMES holds `idle`.
const MAPPED_RETYPE_TREE = {
  "packages/a/src/settings.ts": [
    'const THEMES = ["idle", "calm"] as const;',
    "type Theme = (typeof THEMES)[number];",
    'const MODES = ["busy", "calm"] as const;',
    "type Mode = (typeof MODES)[number];",
    'const PACES = ["idle", "busy"] as const;',
    "type Pace = (typeof PACES)[number];",
    "interface Settings { theme: Theme; mode: Mode }",
    "type Retyped = { readonly [K in keyof Settings]: Pace };",
    'export const retyped: Retyped = { theme: "idle", mode: "busy" };',
  ].join("\n"),
};

test("a property of a mapped type reads the type's template and not the declaration it maps", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, MAPPED_RETYPE_TREE))).toEqual(["MODES.busy", "MODES.calm", "THEMES.calm", "THEMES.idle"]);
});

// A row type generic in its key reads the property the key names. The registry maps over the keys of `Other`, so the
// declaration of `theme` there is a string; its rows take their tuples from `Row<K>`, instantiated with each literal key.
// `dark` is in THEMES, MODES and KINDS, and the rows write it only in the theme's arms.
const KEYED_ROW_TREE = {
  "packages/a/src/manifest.ts": [
    'const THEMES = ["dark", "light", "dim"] as const;',
    "type Theme = (typeof THEMES)[number];",
    'const MODES = ["dark", "auto", "loud"] as const;',
    "type Mode = (typeof MODES)[number];",
    'const KINDS = ["dark", "other"] as const;',
    "type Kind = (typeof KINDS)[number];",
    "interface Settings { theme: Theme; mode: Mode }",
    "interface Other { theme: string; mode: string }",
    "type Row<K extends keyof Settings> = { readonly kind: Kind; readonly arms: readonly [Settings[K], Settings[K]] };",
    "type Manifest = { readonly [K in keyof Other]: Row<K> };",
    "export const MANIFEST = {",
    '  theme: { kind: "other", arms: ["dark", "light"] },',
    '  mode: { kind: "other", arms: ["auto", "loud"] },',
    "} as const satisfies Manifest;",
  ].join("\n"),
};

test("a row type generic in its key reads the property the key names, and credits only that property's tuple", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  expect(sortedRows(await scanUnions(plantedTree, KEYED_ROW_TREE))).toEqual(["KINDS.dark", "MODES.dark", "THEMES.dim"]);
});

// A mapped key reaches a generic template through its argument: `Solo`'s template names `Single<K>`, whose body indexes
// `Settings[K]`. THEMES and MODES share `dim`, written once, in the theme property.
const FORWARDED_KEY_TREE = {
  "packages/a/src/solo.ts": [
    'const THEMES = ["dim", "light"] as const;',
    "type Theme = (typeof THEMES)[number];",
    'const MODES = ["dim", "auto"] as const;',
    "type Mode = (typeof MODES)[number];",
    "interface Settings { theme: Theme; mode: Mode }",
    "interface Other { theme: string; mode: string }",
    "type Single<K extends keyof Settings> = Settings[K];",
    "type Solo = { readonly [K in keyof Other]: Single<K> };",
    'export const SOLO: Solo = { theme: "dim", mode: "auto" };',
  ].join("\n"),
};

test("a mapped key reaches a generic template's index through the type argument it is passed as", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, FORWARDED_KEY_TREE))).toEqual(["MODES.dim", "THEMES.light"]);
});

// `Extract<T, U>` keeps the members of `T` that `U` keeps, so a literal the slot takes is a member of `T` the selector kept,
// whether `U` writes it as a literal or names the type that holds it; every tuple `T` names credits it. TWINS holds the
// texts of every case and is in no slot.
const extractTree = (slot: string, takes: string): Readonly<Record<string, string>> => ({
  "packages/a/src/extract.ts": [
    'const PACES = ["idle", "busy"] as const;',
    "type Pace = (typeof PACES)[number];",
    'const MODES = ["busy", "on"] as const;',
    "type Mode = (typeof MODES)[number];",
    'const TWINS = ["idle", "busy", "on"] as const;',
    "export const twin = (value: (typeof TWINS)[number]): string => value;",
    `export const take = (value: ${slot}): string => value;`,
    `export const taken = [${takes}];`,
  ].join("\n"),
});

for (const [shape, tree, unwired] of [
  [
    "a literal and a type",
    extractTree('Extract<Pace | Mode, Mode | "idle">', 'take("idle"), take("on")'),
    ["MODES.busy", "PACES.busy", "TWINS.busy", "TWINS.idle", "TWINS.on"],
  ],
  ["a literal alone", extractTree('Extract<Pace, "idle">', 'take("idle")'), ["MODES.busy", "MODES.on", "PACES.busy", "TWINS.busy", "TWINS.idle", "TWINS.on"]],
  ["a type alone", extractTree("Extract<Pace | Mode, Mode>", 'take("busy")'), ["MODES.on", "PACES.idle", "TWINS.busy", "TWINS.idle", "TWINS.on"]],
] as const) {
  test(`an Extract whose selector is ${shape} credits the members of its first argument the selector keeps`, { timeout: 120_000 }, async ({ plantedTree }) => {
    expect(sortedRows(await scanUnions(plantedTree, tree))).toEqual(unwired);
  });
}

// A Map or Set typed only by the annotation its result is assigned to infers its type arguments from that annotation, so a
// literal in its entries is read through the annotation's written type arguments: the Map's key and value, the Set's
// element, through an alias, an inline `(typeof T)[number]` or a library `Exclude` of one. A twin tuple of the same texts
// that no annotation names, an annotation that spells an inline union and an unannotated Map stay uncredited.
const ANNOTATED_TREE = {
  "packages/a/src/annotated.ts": [
    'const CAUSES = ["deadline", "budget", "compile"] as const;',
    "type Cause = (typeof CAUSES)[number];",
    'const TWIN_CAUSES = ["deadline", "budget", "compile"] as const;',
    'export const BY_CODE: ReadonlyMap<unknown, Cause> = new Map([["x", "deadline"]]);',
    'const SORTS = ["asc", "desc", "none"] as const;',
    'export const BY_NAME: Map<(typeof SORTS)[number], string> = new Map([["asc", "up"]]);',
    'const LEVELS = ["low", "high", "off"] as const;',
    "type Level = (typeof LEVELS)[number];",
    'export const FINAL: ReadonlySet<Level> = new Set(["low"]);',
    'const SIZES = ["s", "m", "l"] as const;',
    "type Size = (typeof SIZES)[number];",
    'export const SOME: ReadonlyMap<number, Exclude<Size, "l">> = new Map([[1, "s"]]);',
    'const TWIN_SIZES = ["s", "m", "l"] as const;',
    'const WIDTHS = ["narrow", "wide"] as const;',
    'export const INLINE: ReadonlyMap<number, "narrow" | "wide"> = new Map([[1, "narrow"]]);',
    'const PLAINS = ["one", "two"] as const;',
    'export const PLAIN = new Map([[1, "one"]]);',
  ].join("\n"),
};

test("a Map or Set typed by its annotation credits the tuple the annotation's type arguments trace to, and no twin", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, ANNOTATED_TREE))).toEqual([
    "CAUSES.budget",
    "CAUSES.compile",
    "LEVELS.high",
    "LEVELS.off",
    "PLAINS.one",
    "PLAINS.two",
    "SIZES.l",
    "SIZES.m",
    "SORTS.desc",
    "SORTS.none",
    "TWIN_CAUSES.budget",
    "TWIN_CAUSES.compile",
    "TWIN_CAUSES.deadline",
    "TWIN_SIZES.l",
    "TWIN_SIZES.m",
    "TWIN_SIZES.s",
    "WIDTHS.narrow",
    "WIDTHS.wide",
  ]);
});

// An inferred generic call reads the descriptor its object fills through the interface reference the callee's parameter
// writes, not through the checker's instantiation: a one-member tuple's element type is a bare literal, so the
// instantiation names no tuple, and a twin tuple of the same text would be indistinguishable from it. `ENTITIES` and
// `SHELVES` are each filled through their own descriptor's written default; `TWINS` holds the same text and is named by
// nothing, so its row stays unbuilt.
const WRITTEN_REFERENCE_TREE = {
  "packages/a/src/presets.ts": [
    'const ENTITIES = ["book"] as const;',
    "type Entity = (typeof ENTITIES)[number];",
    'const SHELVES = ["book"] as const;',
    "type Shelf = (typeof SHELVES)[number];",
    'const TWINS = ["book"] as const;',
    "export const twin = (value: (typeof TWINS)[number]): string => value;",
    'interface RefKnob<E extends Entity = Entity> { readonly kind: "ref"; readonly entity: E }',
    'interface ShelfKnob<S extends Shelf = Shelf> { readonly kind: "shelf"; readonly entity: S }',
    'interface NumberKnob { readonly kind: "number"; readonly min: number }',
    "interface Descriptors { readonly ref: RefKnob; readonly shelf: ShelfKnob; readonly number: NumberKnob }",
    "type Descriptor = Descriptors[keyof Descriptors];",
    "type Schema = Readonly<Record<string, Descriptor>>;",
    "interface Def<T extends Schema = Schema> { readonly name: string; readonly knobs: T }",
    "const define = <const T extends Schema>(def: Def<T>): Def<T> => def;",
    'export const A = define({ name: "a", knobs: { bookId: { kind: "ref", entity: "book" } } });',
    'export const B = define({ name: "b", knobs: { shelfId: { kind: "shelf", entity: "book" } } });',
  ].join("\n"),
};

test("an inferred generic call reads a one-member tuple through the interface reference its parameter writes, and no twin", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, WRITTEN_REFERENCE_TREE))).toEqual(["TWINS.book"]);
});

// A mapped registry whose row type is a conditional over its key: the key reaches the row as a literal, which selects
// properties and spells no vocabulary, so a conditional that tests it (`"owner" extends ColumnOf<Name>`) and an `infer`
// type parameter in the same registry read nothing and rule no tuple out. The row's `scope` slot is spelled from
// `CLASSES` in the branch that names it; `TWIN_CLASSES` holds the same texts and no slot names it.
const CONDITIONAL_REGISTRY_TREE = {
  "packages/a/lib/db.ts": "export declare class Table<TColumns> { readonly _: { readonly name: string; readonly columns: TColumns } }",
  "packages/a/src/tenancy.ts": [
    'import type { Table } from "../lib/db.ts";',
    'const CLASSES = ["owner", "member", "link", "child", "none"] as const;',
    "type Class = (typeof CLASSES)[number];",
    'const TWIN_CLASSES = ["owner", "member", "link", "child", "none"] as const;',
    "export const twin = (value: (typeof TWIN_CLASSES)[number]): string => value;",
    "interface Schema { readonly users: Table<{ readonly id: 1; readonly owner: 1 }>; readonly rooms: Table<{ readonly id: 1 }>; readonly links: Table<{ readonly id: 1 }> }",
    "type TableName = { [Name in keyof Schema]: Schema[Name] extends Table<infer Columns> ? Name : never }[keyof Schema];",
    "type SqlNameOf<Name extends TableName> = Schema[Name] extends { readonly _: { readonly name: infer Sql } } ? Sql : never;",
    'type ColumnOf<Name extends TableName> = keyof Schema[Name]["_"]["columns"];',
    'const ROOM = "rooms" satisfies TableName;',
    'type Admitted<Name extends TableName> = "owner" extends ColumnOf<Name>',
    '  ? "owner"',
    '  : "id" extends ColumnOf<Name>',
    "    ? Name extends typeof ROOM",
    '      ? "member"',
    '      : Exclude<Class, "owner" | "member">',
    "    : never;",
    'type RowFor<Name extends TableName> = { readonly sqlName: SqlNameOf<Name>; readonly why: string } & (Admitted<Name> extends "owner"',
    '  ? { readonly scope: "owner"; readonly stamp: string }',
    "  : { readonly scope: Admitted<Name> });",
    "type Registry = { readonly [Name in TableName]: RowFor<Name> };",
    "export const REGISTRY = {",
    '  users: { sqlName: "users", scope: "owner", stamp: "s", why: "w" },',
    '  rooms: { sqlName: "rooms", scope: "member", why: "w" },',
    '  links: { sqlName: "links", scope: "link", why: "w" },',
    "} as const satisfies Registry;",
  ].join("\n"),
};

test("a mapped registry whose row is a conditional over its key credits the tuple its scope slot is spelled from", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, CONDITIONAL_REGISTRY_TREE))).toEqual([
    "CLASSES.child",
    "CLASSES.none",
    "CLASSES.owner",
    "TWIN_CLASSES.child",
    "TWIN_CLASSES.link",
    "TWIN_CLASSES.member",
    "TWIN_CLASSES.none",
    "TWIN_CLASSES.owner",
  ]);
});

// A tuple whose elements are constants, as the portable schema kinds and the provider adjustment kinds are: a read of the
// constant into the tuple's slot builds its member, from another file and through a property. A read into a plain
// string slot, a comparison and a same-text literal typed by another vocabulary build nothing, so `theme`, `seed` and
// `dry` keep reporting.
const CONSTANT_ELEMENT_TREE = {
  "packages/a/src/kinds.ts": [
    'export const BUNDLE_KIND = "orb.bundle";',
    'export const THEME_KIND = "orb.theme";',
    'export const SEED_KIND = "orb.seed";',
    "const SCHEMA_KINDS = [BUNDLE_KIND, THEME_KIND, SEED_KIND] as const;",
    "export type SchemaKind = (typeof SCHEMA_KINDS)[number];",
    "export const parseError = (kind: SchemaKind, reason: string): string => kind + reason;",
    'export const CODE = { wet: "wet_code", dry: "dry_code" } as const;',
    "const ADJUSTMENTS = [CODE.wet, CODE.dry] as const;",
    "export type Adjustment = (typeof ADJUSTMENTS)[number];",
    "export interface Notice { readonly adjustment: Adjustment }",
  ].join("\n"),
  "packages/a/src/reads.ts": [
    'import { BUNDLE_KIND, CODE, type Notice, parseError, SEED_KIND, THEME_KIND } from "./kinds.ts";',
    'export const failed = parseError(BUNDLE_KIND, "bad");',
    "export const notice: Notice = { adjustment: CODE.wet };",
    "export const label: string = THEME_KIND;",
    "export const isSeed = (kind: string): boolean => kind === SEED_KIND;",
    'export const other: { readonly code: "dry_code" } = { code: "dry_code" };',
  ].join("\n"),
};

test("a tuple element written as a constant is built where production reads the constant into the tuple's slot", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  expect(sortedRows(await scanUnions(plantedTree, CONSTANT_ELEMENT_TREE))).toEqual(["ADJUSTMENTS.dry_code", "SCHEMA_KINDS.orb.seed", "SCHEMA_KINDS.orb.theme"]);
});

// A package that cannot import another's tuple keeps a twin, and a value typed by the source tuple rides into the twin's
// slot: each text production builds in the source vocabulary builds the twin's member too. `error`, which nothing
// builds as a plugin level, stays unbuilt in both; a value typed by a tuple's own type, handed into its own slot,
// builds nothing.
const CROSSING_TREE = {
  "packages/a/src/plugin.ts": [
    'export const PLUGIN_LEVELS = ["info", "warn", "error"] as const;',
    "export type PluginLevel = (typeof PLUGIN_LEVELS)[number];",
    "export interface PluginLine { readonly level: PluginLevel; readonly message: string }",
    'export const lines = (): PluginLine[] => [{ level: "info", message: "a" }, { level: "warn", message: "b" }];',
  ].join("\n"),
  "packages/a/src/viewer.ts": [
    'const LINE_LEVELS = ["info", "warn", "error"] as const;',
    "export type LineLevel = (typeof LINE_LEVELS)[number];",
    "export interface Line { readonly text: string; readonly level: LineLevel }",
    "export const show = (line: Line): string => line.text;",
    'export const OWN = ["kept", "lost"] as const;',
    "export type Own = (typeof OWN)[number];",
    "export interface Holder { readonly own: Own }",
    "export const pass = (holder: Holder): Holder => ({ own: holder.own });",
  ].join("\n"),
  "packages/a/src/panel.ts": [
    'import { lines } from "./plugin.ts";',
    'import { show } from "./viewer.ts";',
    "export const panel = (): string[] => lines().map((line) => show({ text: line.message, level: line.level }));",
  ].join("\n"),
};

test("a value typed by another tuple builds the slot tuple's members that production builds in its own", { timeout: 120_000 }, async ({ plantedTree }) => {
  expect(sortedRows(await scanUnions(plantedTree, CROSSING_TREE))).toEqual(["LINE_LEVELS.error", "OWN.kept", "OWN.lost", "PLUGIN_LEVELS.error"]);
});
