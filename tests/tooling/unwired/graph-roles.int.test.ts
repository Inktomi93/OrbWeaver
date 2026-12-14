// The owner rulings the site-role reader and the analysis hold (tooling/src/unwired/engine/roles.ts header, analyse.ts
// header): a bump writes and reads only where its value is used, a logical assignment reads and writes, an escape is a
// send that a flow carries on as a send, and what another world does to a member only annotates it.
import { expect, test } from "@orb/testkit/tooling";
import { OUTSIDE_NOTES } from "../../../tooling/src/unwired/engine/analyse.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, WORLD } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/roles.ts`;
const source = (lines: readonly string[]): Record<string, string> => ({ [FILE]: lines.join("\n") });

test("a bump whose value is discarded only writes; one whose value is used reads too, and ??= always reads", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface C { n: number; m: number; w: number; k: number; q: number; z?: number }",
      "export const c: C = { n: 0, m: 0, w: 0, k: 0, q: 0 };",
      "export const step = (): void => {",
      "  c.n++;",
      "  c.m += 1;",
      "  for (let i = 0; i < 1; c.w++) {",
      "    i++;",
      "  }",
      "  c.z ??= 1;",
      "};",
      "export const next = (): number => c.k++;",
      "export const grown = (): number => (c.q += 1);",
    ]),
  );
  expect(labelsIn(scan, "member-write-only", FILE)).toEqual(["C.n", "C.m", "C.w"]);
});

// A computed key takes the role its position gives, as a named access does: a store and a discarded bump only write,
// through a key the checker types as literals and through a key a caller passes. `R` is the control a plain read reads.
test("a computed-key store or discarded bump only writes the members its key names; a computed-key read reads them", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface S { a: number; b: number }",
      "export interface B { a: number; b: number }",
      "export interface R { a: number; b: number }",
      "export interface P { a: number; b: number }",
      "export const s: S = { a: 0, b: 0 };",
      "export const b: B = { a: 0, b: 0 };",
      "export const r: R = { a: 0, b: 0 };",
      "export const p: P = { a: 0, b: 0 };",
      'declare function pick(): "a" | "b";',
      "const key = pick();",
      "export const store = (): void => {",
      "  s[key] = 1;",
      "  b[key] += 1;",
      "};",
      "export const read = (): number => r[key];",
      "const put = (at: keyof P): void => {",
      "  p[at] = 1;",
      "};",
      'put("a");',
    ]),
  );
  expect(labelsIn(scan, "member-write-only", FILE)).toEqual(["S.a", "S.b", "B.a", "B.b", "P.a", "P.b"]);
});

// A destructuring assignment's key reads the source's member; the slot it names is the store. `O.b` is the control the
// pattern does not name.
test("a destructuring-assignment pattern's key reads the source member", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface O { readonly a: string; readonly b: string }",
      'export const o: O = { a: "1", b: "2" };',
      "export const taken = (): string => {",
      '  let local = "";',
      "  ({ a: local } = o);",
      "  return local;",
      "};",
    ]),
  );
  expect(labelsIn(scan, "member-write-only", FILE)).toEqual(["O.b"]);
});

// A nested pattern, an array element's pattern and a for-of target read the members at their path: `I.a`, `R.a` and
// `Q.a`. Each `b` is the control no pattern names.
test("a nested, array-element or for-of destructuring key reads the member at its path", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface I { readonly a: string; readonly b: string }",
      "export interface O { readonly inner: I }",
      "export interface R { readonly a: string; readonly b: string }",
      "export interface Q { readonly a: string; readonly b: string }",
      'export const o: O = { inner: { a: "1", b: "2" } };',
      'export const rows: readonly R[] = [{ a: "1", b: "2" }];',
      'export const list: readonly Q[] = [{ a: "1", b: "2" }];',
      "export const taken = (): string => {",
      '  let local = "";',
      "  ({ inner: { a: local } } = o);",
      "  [{ a: local }] = rows;",
      "  for ({ a: local } of list) {",
      "    break;",
      "  }",
      "  return local;",
      "};",
    ]),
  );
  expect(labelsIn(scan, "member-write-only", FILE)).toEqual(["I.b", "R.b", "Q.b"]);
});

// `json` takes `unknown`, so `wrap` sends its `Slot` whole, and `go` hands a `Val` into that slot: the send carries
// to `Val.a` as a send, never a read. `Val.b`, which the slot does not name, is only written.
test("an escape carried across a flow stays a send on the member it reaches", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface Slot { readonly a: string }",
      "export interface Val { readonly a: string; readonly b: string }",
      "declare function json(value: unknown): string;",
      "const wrap = (slot: Slot): string => json(slot);",
      "export const go = (value: Val): string => wrap(value);",
      'export const made: Val = { a: "1", b: "2" };',
    ]),
  );
  expect(labelsIn(scan, "member-sent-only", FILE)).toEqual(["Slot.a", "Val.a"]);
  expect(labelsIn(scan, "member-write-only", FILE)).toEqual(["Val.b"]);
});

// The planted probe file sits outside the product: its read of `T.a` and its key use of `U.a` leave both write-only, each noted
// with what the other world did. `T.b` is the control nothing outside touches.
test("a read or a key use outside the product only annotates a product member", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...source([
      "export interface T { readonly a: string; readonly b: string }",
      'export const t: T = { a: "1", b: "2" };',
      "export interface U { readonly a: string }",
      'export const u: U = { a: "1" };',
    ]),
    "tsconfig.world-browser.json": JSON.stringify({ extends: `./${WORLD}`, include: ["probe.ts"] }),
    "probe.ts": [`import { t, type U } from "./${FILE}";`, "export const seen = t.a;", 'export type Keyed = U["a"];'].join("\n"),
  });
  const notes = scan.analysis["member-write-only"]
    .filter(({ label }) => label.startsWith(`${FILE}:`))
    .map(({ label, note }) => [label.slice(FILE.length + 1), note]);
  expect(notes).toEqual([
    ["T.a", expect.stringContaining(OUTSIDE_NOTES.read)],
    ["T.b", expect.stringMatching(/^written at /u)],
    ["U.a", expect.stringContaining(OUTSIDE_NOTES.key)],
  ]);
});

// Snap drives the product as its user does, so its read of `Shown.seen` is a product read; the same read from any other
// tool leaves `Shown.other` write-only with the outside note.
test("a member read only by snap counts as read; one read only by another tool stays write-only", { timeout: 120_000 }, async ({ plantedTree }) => {
  const snapProbe = "tooling/src/snap/probe.ts";
  const auditProbe = "tooling/src/audit/probe.ts";
  const scan = await graphScan(plantedTree, {
    ...source(["export interface Shown { readonly seen: string; readonly other: string }", 'export const shown: Shown = { seen: "s", other: "o" };']),
    "tsconfig.world-browser.json": JSON.stringify({ extends: `./${WORLD}`, include: [snapProbe, auditProbe] }),
    [snapProbe]: `import { shown } from "../../../${FILE}";\nexport const seen = shown.seen;`,
    [auditProbe]: `import { shown } from "../../../${FILE}";\nexport const other = shown.other;`,
  });
  const notes = scan.analysis["member-write-only"]
    .filter(({ label }) => label.startsWith(`${FILE}:`))
    .map(({ label, note }) => [label.slice(FILE.length + 1), note]);
  expect(notes).toEqual([["Shown.other", expect.stringContaining(OUTSIDE_NOTES.read)]]);
});

// `__orb` is the dev bridge: our own `declare global` publishes it, and outside agents pick from what it publishes by
// name, so every member `Bridge` declares is read, whoever reads it in the tree (D360). `Installed.dropped`, which the
// installed value holds and the contract does not declare, is published too and read the same way. `Plain.p`, never
// published, stays write-only with the outside note.
test("a value published on the dev bridge is read through every member it holds", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, {
    ...source([
      "export interface Bridge { readonly foo: string; readonly bar: string; readonly direct: string; readonly scripted: string }",
      "export interface Installed extends Bridge { readonly dropped: string }",
      "declare global {",
      "  var __orb: Bridge | undefined;",
      "}",
      "export const install = (bridge: Installed): void => {",
      "  globalThis.__orb = bridge;",
      "};",
      'export const made: Installed = { foo: "f", bar: "b", direct: "d", scripted: "s", dropped: "x" };',
      "export interface Plain { readonly p: string }",
      'export const plain: Plain = { p: "1" };',
    ]),
    "tsconfig.world-browser.json": JSON.stringify({ extends: `./${WORLD}`, include: ["probe.ts"] }),
    "probe.ts": [
      `import { made, plain } from "./${FILE}";`,
      "export const seen = globalThis.__orb?.foo;",
      "export const shown = plain.p;",
      "export const imported = made.direct;",
      'export const script = "window.__orb.scripted";',
    ].join("\n"),
  });
  const judged = (bucket: "member-sent-only" | "member-write-only"): readonly (readonly [string, string | null])[] =>
    scan.analysis[bucket].filter(({ label }) => label.startsWith(`${FILE}:`)).map(({ label, note }) => [label.slice(FILE.length + 1), note]);
  expect(judged("member-sent-only")).toEqual([]);
  expect(judged("member-write-only")).toEqual([["Plain.p", expect.stringContaining(OUTSIDE_NOTES.read)]]);
});

// A computed key at the end of a script's chain reads every member below it, through what a member's call returns.
// `Door` is declared on the global and never published, so only the scripts read it; `Door.unread` is the control no
// script names.
const DOOR = [
  "export interface Leaf { readonly used: number; readonly spare: number }",
  "export interface Far { readonly farSpare: number }",
  "export interface Mid { readonly leaf: Leaf; readonly load: () => Promise<Far>; readonly extra: string }",
  "export interface Door { readonly other: Mid; readonly unread: string }",
  "declare global {",
  "  var __chainDoor: Door | undefined;",
  "}",
];

test("a computed key in a script's template after a global's chain reads every member below it", { timeout: 120_000 }, async ({ plantedTree }) => {
  // biome-ignore lint/suspicious/noTemplateCurlyInString: the case is template source the scan reads.
  const template = "export const script = `globalThis.__chainDoor.other.${key}`;";
  const scan = await graphScan(plantedTree, source([...DOOR, "declare const key: string;", template]));
  expect(labelsIn(scan, "member-untouched", FILE)).toEqual(["Door.unread"]);
});

test("a computed key at a script chain's end reads what its members' calls return", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(plantedTree, source([...DOOR, 'export const script = "window.__chainDoor.other[k]";']));
  expect(labelsIn(scan, "member-untouched", FILE)).toEqual(["Door.unread"]);
});

// A `typeof a.x` query names the member by key, as `T["x"]` does: a touch, never a read. `A.y` is the control nothing
// names, and `B.x` shares `A.x`'s name with no query.
test("a member a typeof query names is touched; a member of the same name on another type is not", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface A { readonly x: string; readonly y: string }",
      "export interface B { readonly x: string }",
      "export declare const a: A;",
      "export declare const b: B;",
      "export type Queried = typeof a.x;",
      "export type Whole = typeof b;",
    ]),
  );
  expect(labelsIn(scan, "member-untouched", FILE)).toEqual(["A.y", "B.x"]);
});

// A getter or setter in an object literal typed as `I` fills `I`'s member as a method does: it writes the member, and a
// read of the member reads it. `I.unseen` is the control no one reads; it takes the write and no more. A getter in a
// literal no slot types is code, not stored data: it behaves as a method key does and stays untouched: `box.spare`.
test("a getter or setter in a typed object literal writes the member it fills", { timeout: 120_000 }, async ({ plantedTree }) => {
  const scan = await graphScan(
    plantedTree,
    source([
      "export interface I { readonly seen?: number; readonly unseen?: number; value?: number }",
      "let stored = 0;",
      "export const made: I = {",
      "  get seen(): number {",
      "    return 1;",
      "  },",
      "  get unseen(): number {",
      "    return 2;",
      "  },",
      "  set value(next: number) {",
      "    stored = next;",
      "  },",
      "};",
      "export const n = made.seen;",
      "export const box = {",
      "  get spare(): number {",
      "    return 3;",
      "  },",
      "};",
    ]),
  );
  expect({
    readOnly: labelsIn(scan, "member-read-only", FILE),
    writeOnly: labelsIn(scan, "member-write-only", FILE),
    untouched: labelsIn(scan, "member-untouched", FILE),
  }).toEqual({ readOnly: [], writeOnly: ["I.unseen", "I.value"], untouched: ["box.spare"] });
});
