// `orb/closed-vocabulary` through the repository's resolved config: a kind, status or role projection that copies a
// closed string-literal union into a plain `string` slot is refused; a slot typed by the source vocabulary passes. The
// lookup-table, loose-read, absorbing-branch and hand-predicate shapes are refused beside the forms that keep the
// vocabulary. The fix cases run the rule's autofixes, the mechanical edits the fixes module builds.
// @subject tooling/src/eslint/closed-vocabulary.ts
// @subject tooling/src/eslint/closed-vocabulary-fixes.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import ts from "typescript";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { closedVocabularyRule } from "../../tooling/src/eslint/closed-vocabulary.ts";
import { resolvedConfig } from "./_eslint-config.ts";
import type { Link } from "./_library-link.ts";
import { LINKS, lintLinked, plantLinked } from "./_library-link.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/closed-vocabulary";
const SERVER_ROOT = "packages/server/src/domain/probe";
const FILE = "verbs/probe.ts";
const CONTRACT = "contract/vocab.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

// The first config calculation loads the whole repo config; it must not bill to a test's timeout.
beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, SERVER_ROOT, FILE));
}, 120_000);

const CONTRACT_SOURCE = [
  'export const PROBE_KINDS = ["draft", "sent"] as const;',
  "export type ProbeKind = (typeof PROBE_KINDS)[number];",
  'export type ProbeStatus = "open" | "closed";',
  'export const PROBE_MODES = ["draft", "sent", "held"] as const;',
  "export type ProbeMode = (typeof PROBE_MODES)[number];",
  "export interface ProbeRow {",
  "  readonly kind: ProbeKind;",
  "  readonly status: ProbeStatus;",
  "  readonly messageKind: ProbeKind;",
  "  readonly label: ProbeKind;",
  "  readonly type: ProbeKind;",
  "  readonly count: number;",
  "}",
].join("\n");

const PREAMBLE = [
  'import type { ProbeKind, ProbeMode, ProbeRow, ProbeStatus } from "../contract/vocab.ts";',
  'import { PROBE_MODES } from "../contract/vocab.ts";',
  "declare const mode: ProbeMode;",
  "declare const bag: Readonly<Record<string, number>>;",
  "export const keepModes = PROBE_MODES;",
  "declare const row: ProbeRow;",
  "declare const maybe: ProbeRow | undefined;",
  "export type Keep = ProbeKind | ProbeStatus | ProbeMode;",
].join("\n");

async function linted(scratch: string, source: string, root = SERVER_ROOT): Promise<{ readonly text: string; readonly found: readonly Linter.LintMessage[] }> {
  const text = `${PREAMBLE}\n${source}\n`;
  for (const [path, body] of [
    [join(root, CONTRACT), CONTRACT_SOURCE],
    [join(root, FILE), text],
  ] as const) {
    mkdirSync(dirname(join(scratch, path)), { recursive: true });
    writeFileSync(join(scratch, path), body);
  }
  const options: ts.CompilerOptions = {
    strict: true,
    exactOptionalPropertyTypes: true,
    target: ts.ScriptTarget.ESNext,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    allowImportingTsExtensions: true,
    noEmit: true,
    types: [],
  };
  const program = ts.createProgram({ rootNames: [CONTRACT, FILE].map((path) => join(scratch, root, path)), options });
  const file = program.getSourceFile(join(scratch, root, FILE));
  expect(file).toBeDefined();
  expect(program.getSemanticDiagnostics(file)).toEqual([]);
  const config = await resolvedConfig(eslint, join(ROOT, root, FILE));
  const found = new Linter({ cwd: scratch }).verify(
    text,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: { parser: tseslint.parser, parserOptions: { programs: [program], project: false, projectService: false } },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: join(scratch, root, FILE) },
  );
  expect(found).not.toContainEqual(expect.objectContaining({ fatal: true }));
  return { text, found: found.filter(({ ruleId }) => ruleId === RULE) };
}

async function findings(scratch: string, source: string): Promise<readonly string[]> {
  return (await linted(scratch, source)).found.map(({ message }) => message);
}

// The source after the one finding's fix, or undefined when the finding offers none.
async function fixedSource(scratch: string, source: string): Promise<string | undefined> {
  const { text, found } = await linted(scratch, source);
  expect(found).toHaveLength(1);
  const fix = found[0]?.fix;
  return fix === undefined ? undefined : `${text.slice(0, fix.range[0])}${fix.text}${text.slice(fix.range[1])}`.slice(PREAMBLE.length + 1).trim();
}

test.for([
  {
    name: "a property read into a string slot",
    source: "interface Wide { readonly kind: string }\nexport const out: Wide = { kind: row.kind };",
    field: "kind",
  },
  {
    name: "a shorthand copy into a string slot",
    source: "interface Wide { readonly status: string }\nconst { status } = row;\nexport const out: Wide = { status };",
    field: "status",
  },
  {
    name: "an element read into a string slot",
    source: 'interface Wide { readonly kind: string }\nexport const out: Wide = { kind: row["kind"] };',
    field: "kind",
  },
  {
    name: "a suffixed axis name",
    source: "interface Wide { readonly messageKind: string }\nexport const out: Wide = { messageKind: row.messageKind };",
    field: "messageKind",
  },
  {
    name: "an optional string slot fed an optional read",
    source: "interface Wide { readonly kind?: string | undefined }\nexport const out: Wide = { kind: maybe?.kind };",
    field: "kind",
  },
  {
    name: "a projection returned through a declared result type",
    source: "interface Wide { readonly status: string }\nexport function project(): Wide {\n  return { status: row.status };\n}",
    field: "status",
  },
])("refuses $name", async ({ source, field }, { scratch }) => {
  expect(await findings(scratch, source)).toEqual([`Derive the projected ${field} field from its closed source vocabulary.`]);
});

test.for([
  { name: "a slot typed by the source vocabulary", source: "interface Narrow { readonly kind: ProbeKind }\nexport const out: Narrow = { kind: row.kind };" },
  {
    name: "a slot typed by an indexed access on the source",
    source: 'interface Narrow { readonly status: ProbeRow["status"] }\nexport const out: Narrow = { status: row.status };',
  },
  { name: "a non-axis field", source: "interface Wide { readonly label: string }\nexport const out: Wide = { label: row.label };" },
  {
    name: "a value read from a differently named source field",
    source: "interface Wide { readonly kind: string }\nexport const out: Wide = { kind: row.type };",
  },
  {
    name: "a value that is not a closed union",
    source: "interface Wide { readonly kind: string }\ndeclare const loose: { readonly kind: string };\nexport const out: Wide = { kind: loose.kind };",
  },
  { name: "an object with no declared slot", source: "export const out = { kind: row.kind };" },
  {
    name: "a predicate that delegates to another built predicate",
    source:
      'const OPEN = ["draft", "sent"] as const;\nfunction isOpen(m: string): m is (typeof OPEN)[number] {\n  return (OPEN as readonly string[]).includes(m);\n}\nexport function isOpenMode(m: ProbeMode): m is "draft" | "sent" {\n  return m !== "held" && isOpen(m);\n}',
  },
  {
    name: "a predicate read from a schema's parse",
    source:
      'declare const OPEN_SCHEMA: { safeParse(value: unknown): { success: true; data: "draft" | "sent" } | { success: false; data?: undefined } };\nexport function isOpen(m: ProbeMode): m is "draft" | "sent" {\n  return OPEN_SCHEMA.safeParse(m).success;\n}',
  },
  {
    name: "a predicate read from a widened alias of a tuple",
    source:
      'const OPEN = ["draft", "sent"] as const;\nconst OPEN_TEXT: readonly string[] = OPEN;\nexport function isOpen(m: string): m is (typeof OPEN)[number] {\n  return OPEN_TEXT.includes(m);\n}',
  },
  {
    name: "a predicate that rules a collection's members out",
    source: 'const HELD = new Set<ProbeMode>(["held"]);\nexport function isMoving(m: ProbeMode): m is Exclude<ProbeMode, "held"> {\n  return !HELD.has(m);\n}',
  },
  {
    name: "a predicate whose membership conjunct comes first",
    source:
      'declare const wanted: ProbeMode;\nexport function isWanted(m: ProbeMode): m is Exclude<ProbeMode, "held"> {\n  return m !== "held" && m === wanted;\n}',
  },
  {
    name: "a predicate that narrows away only undefined",
    source: "export function isSet(m: ProbeMode | undefined): m is ProbeMode {\n  return m !== undefined && m.length > 0;\n}",
  },
  { name: "a branch whose arms yield prose, not a vocabulary's words", source: 'export const v: string = mode === "draft" ? "Draft it" : "Send it";' },
  { name: "a branch whose untested arm is the general case", source: 'export const v: ProbeStatus | null = mode === "draft" ? null : "open";' },
  { name: "a branch whose arms yield values of their own", source: 'export const v = mode === "draft" ? { n: 1 } : { n: 2 };' },
])("passes $name", async ({ source }, { scratch }) => {
  expect(await findings(scratch, source)).toEqual([]);
});

const PARTIAL = "This lookup table is Partial over a closed union of 3 members";
const STRING_TABLE = "This lookup table spells every key but is typed to take any string key.";
const LOOSE_READ = "`bag` takes any string key, but it is read by";
const BRANCH = "This branch on `mode` tests";
const PREDICATE = "This predicate narrows to 2 string literals by hand";

test.for([
  { name: "a Partial table over the union", source: "export const T: Partial<Record<ProbeMode, number>> = { draft: 1 };", prefix: PARTIAL },
  {
    name: "a Partial table under Readonly in a satisfies",
    source: "export const T = { draft: 1 } as const satisfies Readonly<Partial<Record<ProbeMode, number>>>;",
    prefix: PARTIAL,
  },
  { name: "an optional mapped table over the union", source: "export const T: { readonly [K in ProbeMode]?: number } = { draft: 1 };", prefix: PARTIAL },
  {
    name: "a Partial table through a local alias",
    source: "type Partly = Partial<Record<ProbeMode, number>>;\nexport const T: Partly = { sent: 2 };",
    prefix: PARTIAL,
  },
  {
    name: "a string-keyed table that spells its keys",
    source: "export const T: Readonly<Record<string, number>> = { draft: 1, sent: 2 };",
    prefix: STRING_TABLE,
  },
  { name: "a string-keyed record read by a union key", source: "export const n = bag[mode];", prefix: LOOSE_READ },
  {
    name: "a string-keyed record a call returns, read by a union key",
    source: "declare function bagOf(): Readonly<Record<string, number>>;\nexport const n = bagOf()[mode];",
    prefix: "`bagOf()` takes any string key, but it is read by",
  },
  { name: "a computed destructuring key on a string-keyed record", source: "const { [mode]: n } = bag;\nexport const out = n;", prefix: LOOSE_READ },
  {
    name: "a Partial table under an as cast",
    source: "export const T = { draft: 1 } as Partial<Record<ProbeMode, number>>;",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table in a let",
    source: "let T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nT = { sent: 2 };\nexport const n = T[mode];",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table nested in a declared literal",
    source: "export const C: { readonly rows: Partial<Record<ProbeMode, number>> } = { rows: { draft: 1 } };",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table whose keyof typeof is all of the union",
    source: "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const read = (k: keyof typeof T): number => T[k] ?? 0;",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table under satisfies whose typeof no keyof reads",
    source: "const T = { draft: 1 } as const satisfies Partial<Record<ProbeMode, number>>;\nexport type Row = typeof T;\nexport const n = T.draft;",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table enumerated and exported",
    source: "export const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const rows = Object.entries(T);",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table with one literal-key write",
    source: "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nT.draft = 2;\nexport const n = T[mode];",
    prefix: PARTIAL,
  },
  {
    name: "a Partial table with a delete in code nothing calls",
    source: "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport function unused(): void {\n  delete T.draft;\n}\nexport const n = T[mode];",
    prefix: PARTIAL,
  },
  {
    name: "a Readonly Partial table handed to Object.assign",
    source: "const T: Readonly<Partial<Record<ProbeMode, number>>> = { draft: 1 };\nObject.assign(T, {});\nexport const n = T[mode];",
    prefix: PARTIAL,
  },
  {
    name: "a Readonly string-keyed table handed to Object.assign",
    source: "const T: Readonly<Record<string, number>> = { draft: 1, sent: 2 };\nObject.assign(T, {});\nexport const t = T;",
    prefix: STRING_TABLE,
  },
  {
    name: "a string-keyed table with one more literal-key row written",
    source: 'const T: Record<string, number> = { draft: 1, sent: 2 };\nT["held"] = 3;\nexport const t = T;',
    prefix: STRING_TABLE,
  },
  {
    name: "an if that returns, followed by a return that absorbs two members",
    source: 'export function f(): ProbeStatus {\n  if (mode === "draft") {\n    return "open";\n  }\n  return "closed";\n}',
    prefix: BRANCH,
  },
  {
    name: "arms that assign one target",
    source: 'let t: ProbeStatus = "open";\nif (mode === "draft") {\n  t = "open";\n} else {\n  t = "closed";\n}\nexport const out = t;',
    prefix: BRANCH,
  },
  {
    name: "a ternary returned by an unannotated arrow",
    source: 'export const f = () => (mode === "draft" ? "open" : "closed");',
    prefix: BRANCH,
  },
  { name: "a string-keyed record read by a constant key", source: 'const KEY = "draft";\nexport const n = bag[KEY];', prefix: LOOSE_READ },
  {
    name: "an else that absorbs two members",
    source: 'export function f(): ProbeStatus {\n  if (mode === "draft") {\n    return "open";\n  } else {\n    return "closed";\n  }\n}',
    prefix: BRANCH,
  },
  {
    name: "a ternary whose alternate absorbs two members",
    source: 'export const v: ProbeStatus = mode === "draft" ? "open" : "closed";',
    prefix: BRANCH,
  },
  {
    name: "a negated ternary whose consequent absorbs two members",
    source: 'export const v: ProbeStatus = mode !== "draft" ? "open" : "closed";',
    prefix: BRANCH,
  },
  {
    name: "a hand-written predicate",
    source: 'export function isOpen(m: string): m is "draft" | "sent" {\n  return m === "draft" || m === "sent";\n}',
    prefix: PREDICATE,
  },
  {
    name: "a predicate that adds a member by hand beside a tuple read",
    source:
      'const OPEN = ["sent"] as const;\nexport function isOpen(m: ProbeMode): m is "draft" | "sent" {\n  return m === "draft" || OPEN.some((open) => open === m);\n}',
    prefix: PREDICATE,
  },
])("refuses $name", async ({ source, prefix }, { scratch }) => {
  expect(await findings(scratch, source)).toEqual([expect.stringContaining(prefix)]);
});

test.for([
  { name: "a total table over the union", source: "export const T: Readonly<Record<ProbeMode, number>> = { draft: 1, sent: 2, held: 3 };" },
  { name: "an empty Partial accumulator", source: "export const acc: Partial<Record<ProbeMode, number>> = {};" },
  {
    name: "a string-keyed accumulator the file fills after seeding it",
    source: 'const acc: Record<string, string> = { seed: "x", start: "y" };\ndeclare const key: string;\nacc[key] = "z";\nexport const out = acc;',
  },
  {
    name: "a Partial accumulator the file fills after seeding it",
    source: "const acc: Partial<Record<ProbeMode, number>> = { draft: 1 };\nacc[mode] = 2;\nexport const out = acc;",
  },
  {
    name: "a file-local Partial table the file only enumerates",
    source: "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const rows = Object.entries(T);",
  },
  {
    name: "a branch whose early-return arm yields prose",
    source: 'export function f(): string {\n  if (mode === "draft") {\n    return "Draft it";\n  }\n  return "Send it";\n}',
  },
  {
    name: "early returns that test the subject twice, a dispatch chain",
    source:
      'export function f(): ProbeStatus {\n  if (mode === "draft") {\n    return "open";\n  }\n  if (mode === "sent") {\n    return "closed";\n  }\n  return "open";\n}',
  },
  {
    name: "arms that assign different targets",
    source:
      'let a: ProbeStatus = "open";\nlet b: ProbeStatus = "open";\nif (mode === "draft") {\n  a = "closed";\n} else {\n  b = "closed";\n}\nexport const out = [a, b];',
  },
  { name: "a table that keeps its keys under satisfies", source: "export const T = { draft: 1, sent: 2 } satisfies Readonly<Record<string, number>>;" },
  {
    name: "a Partial table whose keys a type declares",
    source: "const T = { draft: 1 } as const satisfies Partial<Record<ProbeMode, number>>;\nexport type Drafted = keyof typeof T;\nexport const n = T.draft;",
  },
  { name: "a total table read by a union key", source: "declare const t: Readonly<Record<ProbeMode, number>>;\nexport const n = t[mode];" },
  { name: "a string-keyed record read by literal text", source: 'export const n = bag["draft"];' },
  { name: "a string-keyed record read by an open string", source: "declare const key: string;\nexport const n = bag[key];" },
  { name: "a write into a string-keyed record", source: "declare const out: Record<string, number>;\nout[mode] = 1;" },
  { name: "an open JSON object read by a typed key", source: "declare const body: Readonly<Record<string, unknown>>;\nexport const n = body[mode];" },
  {
    name: "a vendor namespace map of JSON objects read by a typed key",
    source:
      "type JsonValue = null | string | number | boolean | { readonly [key: string]: JsonValue | undefined } | JsonValue[];\ndeclare const metadata: Readonly<Record<string, Readonly<Record<string, JsonValue | undefined>>>>;\nexport const n = metadata[mode];",
  },
  { name: "an open JSON object built with spelled keys", source: "export const out: Record<string, unknown> = { draft: 1, sent: 2 };" },
  { name: "a branch on a two-member union", source: 'declare const side: "a" | "b";\nexport const v: ProbeStatus = side === "a" ? "open" : "closed";' },
  { name: "a branch whose untested arm is one member", source: 'export const v: ProbeStatus = mode === "draft" || mode === "sent" ? "open" : "closed";' },
  { name: "a dispatch chain of two tests", source: 'export const v: ProbeMode = mode === "draft" ? "sent" : mode === "sent" ? "held" : "draft";' },
  { name: "a branch on a runtime type", source: 'declare const value: unknown;\nexport const v: ProbeStatus = typeof value === "string" ? "open" : "closed";' },
  {
    name: "a membership question whose other arm yields nothing",
    source: 'declare const counts: Readonly<Record<ProbeMode, number>>;\nexport const v = mode === "draft" ? counts.draft : undefined;',
  },
  {
    name: "an if whose else returns nothing",
    source: 'export function f(): number | null {\n  if (mode === "held") {\n    return 1;\n  } else {\n    return null;\n  }\n}',
  },
  {
    name: "a predicate built from a tuple",
    source:
      'const OPEN = ["draft", "sent"] as const;\nexport function isOpen(m: string): m is (typeof OPEN)[number] {\n  return (OPEN as readonly string[]).includes(m);\n}',
  },
  {
    name: "a predicate built from a set of the tuple",
    source:
      'const OPEN = ["draft", "sent"] as const;\nconst OPEN_SET: ReadonlySet<string> = new Set<string>(OPEN);\nexport function isOpen(m: string): m is (typeof OPEN)[number] {\n  return OPEN_SET.has(m);\n}',
  },
  {
    name: "a predicate built from a table's own keys",
    source:
      'const RANK = { draft: 1, sent: 2 } as const;\nexport function isRanked(m: string): m is keyof typeof RANK {\n  return typeof m === "string" && Object.hasOwn(RANK, m);\n}',
  },
  {
    name: "a predicate that rules members out",
    source: 'export function isMoving(m: ProbeMode): m is Exclude<ProbeMode, "held"> {\n  return m !== "held";\n}',
  },
  {
    name: "a predicate read from a total table",
    source:
      'const MOVES = { draft: true, sent: true, held: false } as const satisfies Record<ProbeMode, boolean>;\nexport function isMoving(m: ProbeMode): m is Exclude<ProbeMode, "held"> {\n  return MOVES[m];\n}',
  },
])("passes $name", async ({ source }, { scratch }) => {
  expect(await findings(scratch, source)).toEqual([]);
});

test.for([
  {
    name: "a Partial table gains a null row per missing member",
    source: "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const n = T[mode] ?? 0;",
    after: "const T: Record<ProbeMode, number | null> = { draft: 1, sent: null, held: null };\nexport const n = T[mode] ?? 0;",
  },
  {
    name: "a Partial satisfies under Readonly keeps Readonly",
    source: "const T = { sent: 2 } as const satisfies Readonly<Partial<Record<ProbeMode, number>>>;\nexport const n = T.sent === 2;",
    after: "const T = { sent: 2, draft: null, held: null } as const satisfies Readonly<Record<ProbeMode, number | null>>;\nexport const n = T.sent === 2;",
  },
  {
    name: "an optional mapped table loses its question mark",
    source: "const T: { readonly [K in ProbeMode]?: number } = { draft: 1, };\nexport const n = T[mode] ?? 0;",
    after: "const T: { readonly [K in ProbeMode]: number | null } = { draft: 1, sent: null, held: null, };\nexport const n = T[mode] ?? 0;",
  },
  {
    name: "a `+?` mapped table loses both marks",
    source: "const T: { readonly [K in ProbeMode]+?: number } = { draft: 1 };\nexport const n = T[mode] ?? 0;",
    after: "const T: { readonly [K in ProbeMode]: number | null } = { draft: 1, sent: null, held: null };\nexport const n = T[mode] ?? 0;",
  },
  {
    name: "a reader's undefined test through a helper that returns the row becomes a null test",
    source:
      "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nconst rowOf = (k: ProbeMode) => T[k];\nexport const has = (k: ProbeMode): boolean => rowOf(k) !== undefined;",
    after:
      "const T: Record<ProbeMode, number | null> = { draft: 1, sent: null, held: null };\nconst rowOf = (k: ProbeMode) => T[k];\nexport const has = (k: ProbeMode): boolean => rowOf(k) !== null;",
  },
  {
    name: "a hand predicate reads the tuple its type derives from, by `some` where `includes` takes only members",
    source:
      'const OPEN = ["draft", "sent"] as const;\ntype Open = (typeof OPEN)[number];\nexport function isOpen(m: ProbeMode): m is Open {\n  return m === "draft" || m === "sent";\n}',
    after:
      'const OPEN = ["draft", "sent"] as const;\ntype Open = (typeof OPEN)[number];\nexport function isOpen(m: ProbeMode): m is Open {\n  return OPEN.some((member) => member === m);\n}',
  },
  {
    name: "a reader's undefined test on the row and on the const it is read into becomes a null test",
    source:
      "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nconst cell = T[mode];\nexport const n = cell === undefined ? 0 : 1;\nexport const has = T[mode] !== undefined;",
    after:
      "const T: Record<ProbeMode, number | null> = { draft: 1, sent: null, held: null };\nconst cell = T[mode];\nexport const n = cell === null ? 0 : 1;\nexport const has = T[mode] !== null;",
  },
])("fixes $name", async ({ source, after }, { scratch }) => {
  expect(await fixedSource(scratch, source)).toBe(after);
});

test.for([
  { name: "an exported Partial table another file may read", source: "export const T: Partial<Record<ProbeMode, number>> = { draft: 1 };" },
  {
    name: "a Partial table read inside typeof, whose answer a null row flips",
    source: 'const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const has = (k: ProbeMode): boolean => typeof T[k] !== "undefined";',
  },
  {
    name: "a Partial table whose row is passed to a call",
    source:
      "declare function shown(n: number | null | undefined): string;\nconst T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const s = shown(T[mode]);",
  },
  {
    name: "a Partial table whose row a ternary merges with its own undefined",
    source:
      "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const has = (k: ProbeMode, on: boolean): boolean => {\n  const v = on ? T[k] : undefined;\n  return v === undefined;\n};",
  },
  {
    name: "a Partial table whose row an `&&` merges with its left side",
    source:
      "declare const on: boolean;\nconst T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nconst v = on && T[mode];\nexport const has = v === undefined;",
  },
  {
    name: "a Partial table whose row a helper returns beside another value",
    source:
      'const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nfunction rowOf(k: ProbeMode) {\n  if (k === "held") {\n    return undefined;\n  }\n  return T[k];\n}\nexport const has = (k: ProbeMode): boolean => rowOf(k) !== undefined;',
  },
  {
    name: "a Partial table whose row an exported const hands on",
    source: "const T: Partial<Record<ProbeMode, number>> = { draft: 1 };\nexport const n = T[mode];",
  },
  {
    name: "a Partial table nested in a declared literal",
    source: "export const C: { readonly rows: Partial<Record<ProbeMode, number>> } = { rows: { draft: 1 } };",
  },
  {
    name: "a hand predicate that asks more than membership",
    source:
      'const OPEN = ["draft", "sent"] as const;\ntype Open = (typeof OPEN)[number];\nexport function isOpen(m: ProbeMode): m is Open {\n  return m.length > 4;\n}',
  },
  {
    name: "a hand predicate whose type names no tuple",
    source: 'export function isOpen(m: ProbeMode): m is "draft" | "sent" {\n  return m === "draft" || m === "sent";\n}',
  },
])("leaves $name to a hand fix", async ({ source }, { scratch }) => {
  expect(await fixedSource(scratch, source)).toBeUndefined();
});

// A slot a workspace package declares is the tree's own, though pnpm links the package through node_modules; a slot a
// dependency declares is the library's contract, wherever the store keeps its files.
const LINKED_PROBE = "app/probe.ts";
const LINKED_FINDINGS: Readonly<Record<Link, number>> = { workspace: 1, dependency: 0 };

test.for(LINKS)("a projection into a slot that a %s declares", async (link, { plantedTree }) => {
  const root = await plantLinked(
    plantedTree,
    link,
    { name: "@w/vocab", files: { "index.d.ts": "export interface Slot {\n  readonly kind: string;\n}" } },
    {
      [LINKED_PROBE]: [
        'import type { Slot } from "@w/vocab";',
        'type ProbeKind = "draft" | "sent";',
        "declare const row: { readonly kind: ProbeKind };",
        "export const slot: Slot = { kind: row.kind };",
      ].join("\n"),
    },
  );
  const found = lintLinked(root, LINKED_PROBE, { "closed-vocabulary": closedVocabularyRule });
  expect(found.map(({ ruleId, fatal }) => ({ ruleId, fatal }))).toEqual(
    Array.from({ length: LINKED_FINDINGS[link] }, () => ({ ruleId: RULE, fatal: undefined })),
  );
});

// A string-keyed table typed by a dependency's own type is the dependency's contract; one a workspace package types is
// the tree's.
const LIBRARY_TABLE_FINDINGS: Readonly<Record<Link, number>> = { workspace: 1, dependency: 0 };

test.for(LINKS)("a string-keyed table typed by a type that a %s declares", async (link, { plantedTree }) => {
  const root = await plantLinked(
    plantedTree,
    link,
    {
      name: "@w/markdown",
      files: { "index.d.ts": "export interface MarkdownProps {\n  readonly components?: { readonly [tag: string]: string } | undefined;\n}" },
    },
    {
      [LINKED_PROBE]: [
        'import type { MarkdownProps } from "@w/markdown";',
        'export const components: NonNullable<MarkdownProps["components"]> = { h1: "title", p: "body" };',
      ].join("\n"),
    },
  );
  const found = lintLinked(root, LINKED_PROBE, { "closed-vocabulary": closedVocabularyRule });
  expect(found.map(({ ruleId, fatal }) => ({ ruleId, fatal }))).toEqual(
    Array.from({ length: LIBRARY_TABLE_FINDINGS[link] }, () => ({ ruleId: RULE, fatal: undefined })),
  );
});

// A dependency type among a table's values leaves its keys ours: the table is judged wherever the value type lives.
test.for(LINKS)("a string-keyed table whose values a %s types", async (link, { plantedTree }) => {
  const root = await plantLinked(
    plantedTree,
    link,
    { name: "@w/icons", files: { "index.d.ts": "export interface Icon {\n  readonly glyph: string;\n}" } },
    {
      [LINKED_PROBE]: [
        'import type { Icon } from "@w/icons";',
        "declare const icon: Icon;",
        "export const glyphs: Readonly<Record<string, Icon>> = { sword: icon, shield: icon };",
      ].join("\n"),
    },
  );
  const found = lintLinked(root, LINKED_PROBE, { "closed-vocabulary": closedVocabularyRule });
  expect(found.map(({ ruleId, fatal }) => ({ ruleId, fatal }))).toEqual([{ ruleId: RULE, fatal: undefined }]);
});
