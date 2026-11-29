// A table handed to a slot typed by a mapped type over literal keys, as `vocabulary={STATE_BADGE}` hands a badge table
// to `StatusChip`'s `Readonly<Record<S, StatusEntry>>` in packages/client/src/components/status-chip.tsx: the mapped
// members declare nothing and stand for the template, so each entry fills the template and the reader's reads through
// it read the table's members. A member the template does not name, or one nothing reads, stays judged.
import { expect, test } from "@orb/testkit/tooling";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, JSX_NAMESPACE, labelsIn, libraryModule } from "./_planted.ts";

const CHIP = `${GRAPH_SOURCE}/chip.tsx`;
const BADGES = `${GRAPH_SOURCE}/badges.tsx`;
const ENTRY = "interface StatusEntry { readonly label: string; readonly tone: string }";
const BADGE_ENTRY = "{ readonly label: string; readonly tone: string; readonly hint: string }";
const BADGE_ROWS = ['  off: { label: "Off", tone: "neutral", hint: "h" },', '  on: { label: "On", tone: "success", hint: "h" },', "};"];
const STATE = 'type State = "off" | "on";';
const READS_ENTRY = ["  const { label, tone } = vocabulary[status];", "  return label + tone;", "}"];

interface MappedCase {
  readonly chip: readonly string[];
  readonly badges: readonly string[];
  readonly files?: Readonly<Record<string, string>>;
  readonly expected: readonly string[];
}

const CASES: Readonly<Record<string, MappedCase>> = {
  "a generic component's Readonly<Record> prop": {
    chip: [
      ENTRY,
      "export type StatusVocabulary<S extends string> = Readonly<Record<S, StatusEntry>>;",
      "interface ChipProps<S extends string> { readonly vocabulary: StatusVocabulary<S>; readonly status: NoInfer<S> }",
      "export function Chip<S extends string>({ vocabulary, status }: ChipProps<S>): string {",
      ...READS_ENTRY,
    ],
    badges: [
      'import { Chip } from "./chip.tsx";',
      STATE,
      `const BADGE: Record<State, ${BADGE_ENTRY}> = {`,
      ...BADGE_ROWS,
      "export const view = (state: State): unknown => <Chip status={state} vocabulary={BADGE} />;",
    ],
    expected: ["member-write-only BADGE.hint"],
  },
  "a Partial<Record> parameter": {
    chip: [
      ENTRY,
      "export function chip<S extends string>(vocabulary: Partial<Record<S, StatusEntry>>, status: NoInfer<S>): string {",
      "  const entry = vocabulary[status];",
      '  return entry === undefined ? "" : entry.label + entry.tone;',
      "}",
    ],
    badges: [
      'import { chip } from "./chip.tsx";',
      STATE,
      `const BADGE: Record<State, ${BADGE_ENTRY}> = {`,
      ...BADGE_ROWS,
      "export const view = (state: State): string => chip(BADGE, state);",
    ],
    expected: ["member-write-only BADGE.hint"],
  },
  "a Pick<Record> parameter": {
    chip: [
      ENTRY,
      'type Wide = "off" | "on" | "gone";',
      'export function chip(vocabulary: Pick<Record<Wide, StatusEntry>, "off" | "on">, status: "off" | "on"): string {',
      ...READS_ENTRY,
    ],
    badges: [
      'import { chip } from "./chip.tsx";',
      STATE,
      `const BADGE: Record<State, ${BADGE_ENTRY}> = {`,
      ...BADGE_ROWS,
      "export const view = (state: State): string => chip(BADGE, state);",
    ],
    expected: ["member-write-only BADGE.hint"],
  },
  "a homomorphic mapped type over an interface": {
    chip: [
      ENTRY,
      "export interface Axis { readonly off: unknown; readonly on: unknown }",
      "export function chip(vocabulary: { readonly [K in keyof Axis]: StatusEntry }, status: keyof Axis): string {",
      ...READS_ENTRY,
    ],
    badges: [
      'import { type Axis, chip } from "./chip.tsx";',
      `const BADGE: { readonly [K in keyof Axis]: ${BADGE_ENTRY} } = {`,
      ...BADGE_ROWS,
      "export const view = (state: keyof Axis): string => chip(BADGE, state);",
    ],
    expected: ["member-write-only BADGE.hint"],
  },
  "a homomorphic mapped type over a Record": {
    chip: [
      ENTRY,
      'export type Axis = Record<"off" | "on", unknown>;',
      "export function chip(vocabulary: { readonly [K in keyof Axis]: StatusEntry }, status: keyof Axis): string {",
      ...READS_ENTRY,
    ],
    badges: [
      'import { type Axis, chip } from "./chip.tsx";',
      `const BADGE: { readonly [K in keyof Axis]: ${BADGE_ENTRY} } = {`,
      ...BADGE_ROWS,
      "export const view = (state: keyof Axis): string => chip(BADGE, state);",
    ],
    expected: ["member-write-only BADGE.hint"],
  },
  "an intersection of Records whose entries differ": {
    chip: [ENTRY, "export function chip<S extends string>(vocabulary: Readonly<Record<S, StatusEntry>>, status: NoInfer<S>): string {", ...READS_ENTRY],
    badges: [
      'import { chip } from "./chip.tsx";',
      STATE,
      "interface OffEntry { readonly label: string; readonly tone: string; readonly hint: string }",
      "interface OnEntry { readonly label: string; readonly tone: string; readonly glyph: string }",
      'const BADGE: Record<"off", OffEntry> & Record<"on", OnEntry> = {',
      '  off: { label: "Off", tone: "neutral", hint: "h" },',
      '  on: { label: "On", tone: "success", glyph: "g" },',
      "};",
      "export const view = (state: State): string => chip(BADGE, state);",
    ],
    expected: ["member-write-only OffEntry.hint", "member-write-only OnEntry.glyph"],
  },
  "a Record handed to a library slot that names its entries' fields": {
    chip: [],
    files: libraryModule([
      "export interface LibEntry { readonly label: string }",
      "export interface LibTable { readonly off: LibEntry; readonly on: LibEntry }",
      "export declare function show(table: LibTable): void;",
    ]),
    badges: [
      'import { show } from "lib";',
      STATE,
      "const BADGE: Record<State, { readonly label: string; readonly hint: string }> = {",
      '  off: { label: "Off", hint: "h" },',
      '  on: { label: "On", hint: "h" },',
      "};",
      "export const view = (): void => show(BADGE);",
    ],
    expected: ["member-write-only BADGE.hint"],
  },
  "control: a template member nothing reads": {
    chip: [
      ENTRY,
      "export function chip<S extends string>(vocabulary: Readonly<Record<S, StatusEntry>>, status: NoInfer<S>): string {",
      "  return vocabulary[status].label;",
      "}",
    ],
    badges: [
      'import { chip } from "./chip.tsx";',
      STATE,
      `const BADGE: Record<State, ${BADGE_ENTRY}> = {`,
      ...BADGE_ROWS,
      "export const view = (state: State): string => chip(BADGE, state);",
    ],
    expected: ["member-write-only BADGE.tone", "member-write-only BADGE.hint"],
  },
  "control: a generic that hands its entries on unread": {
    chip: [
      "interface Named { readonly label: string }",
      "export function pick<S extends string>(vocabulary: Readonly<Record<S, Named>>, status: NoInfer<S>): boolean {",
      "  const entry: Named | undefined = vocabulary[status];",
      "  return entry !== undefined;",
      "}",
    ],
    badges: [
      'import { pick } from "./chip.tsx";',
      STATE,
      `const BADGE: Record<State, ${BADGE_ENTRY}> = {`,
      ...BADGE_ROWS,
      "export const view = (state: State): unknown => pick(BADGE, state);",
    ],
    expected: ["member-write-only BADGE.label", "member-write-only BADGE.tone", "member-write-only BADGE.hint"],
  },
};

for (const [name, { chip, badges, files, expected }] of Object.entries(CASES)) {
  test(name, { timeout: 120_000 }, async ({ plantedTree }) => {
    const scan = await graphScan(plantedTree, {
      [`${GRAPH_SOURCE}/jsx.d.ts`]: JSX_NAMESPACE,
      ...(chip.length === 0 ? {} : { [CHIP]: chip.join("\n") }),
      [BADGES]: badges.join("\n"),
      ...files,
    });
    expect(MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, BADGES).map((label) => `${bucket} ${label}`))).toEqual(expected);
  });
}
