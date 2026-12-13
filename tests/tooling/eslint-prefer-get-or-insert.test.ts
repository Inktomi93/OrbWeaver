// orb/prefer-get-or-insert refuses a hand-rolled read-or-insert on a Map or WeakMap, and passes each spelling whose block
// would change meaning inside the insert's callback, a map that may hold `undefined` read by `get`, and a receiver with
// no `getOrInsert`.
import { join } from "node:path";
import { expect, test } from "@orb/testkit/tooling";
import { ESLint, Linter } from "eslint";
import tseslint from "typescript-eslint";
import { beforeAll } from "vitest";
import { resolvedConfig } from "./_eslint-config.ts";
import { programForSource } from "./_typescript-program.ts";

const ROOT = join(import.meta.dirname, "../..");
const RULE = "orb/prefer-get-or-insert";
const PROBE = "packages/server/src/probe/get-or-insert-probe.ts";
const eslint = new ESLint({ flags: ["unstable_native_nodejs_ts_config"], cwd: ROOT });

beforeAll(async () => {
  await eslint.calculateConfigForFile(join(ROOT, PROBE));
}, 120_000);

// The server's own compiler options over one probe file, so the lib that declares `getOrInsert` is the real one.
const SERVER_CONFIG = "packages/server/tsconfig.json";

const DECLARATIONS = [
  "declare const byId: Map<string, number>;",
  "declare const maybe: Map<string, number | undefined>;",
  "declare const nullable: Map<string, number | null>;",
  "declare const lists: Map<string, number[]>;",
  "declare const fallback: number;",
  "declare const weak: WeakMap<object, number>;",
  "declare const owner: object;",
  "declare const key: string;",
  "declare const other: string;",
  "declare const reached: string[];",
  "declare const flag: boolean;",
  "declare function load(id: string): Promise<number>;",
  "declare class Table { get(id: string): number | undefined; has(id: string): boolean; set(id: string, value: number): void }",
  "declare const table: Table;",
].join("\n");

async function findings(body: string): Promise<readonly Linter.LintMessage[]> {
  const fileName = join(ROOT, PROBE);
  const source = `${DECLARATIONS}\n${body}\n`;
  const config = await resolvedConfig(eslint, fileName);
  const found = new Linter({ cwd: ROOT }).verify(
    source,
    {
      files: ["**/*.ts"],
      plugins: config.plugins,
      languageOptions: {
        parser: tseslint.parser,
        parserOptions: { project: false, projectService: false, programs: [programForSource(ROOT, SERVER_CONFIG, fileName, source)] },
      },
      rules: { [RULE]: config.rules[RULE] ?? "off" },
    },
    { filename: fileName },
  );
  expect(
    found.find(({ fatal }) => fatal === true),
    body,
  ).toBeUndefined();
  return found.filter(({ ruleId }) => ruleId === RULE);
}

test.for([
  ["a has-guarded set", "if (!byId.has(key)) { byId.set(key, 1); }"],
  ["a has-guarded set with no block", "if (!byId.has(key)) byId.set(key, 1);"],
  ["a has-guarded set built first", "if (!byId.has(key)) { const value = key.length; byId.set(key, value); }"],
  ["a has-guarded set on a WeakMap", "if (!weak.has(owner)) { weak.set(owner, 1); }"],
  [
    "a has-guarded set whose producer returns inside a nested function",
    "if (!byId.has(key)) { const size = () => { return key.length; }; byId.set(key, size()); }",
  ],
  [
    "a get then an undefined-guarded set",
    "export function read(): number { let value = byId.get(key); if (value === undefined) { value = key.length; byId.set(key, value); } return value; }",
  ],
  [
    "a get then a reversed undefined guard",
    "export function read(): number { let value = byId.get(key); if (undefined === value) { value = 1; byId.set(key, value); } return value; }",
  ],
  ["a defaulted get then a set", "export function read(): number { const value = byId.get(key) ?? 0; byId.set(key, value); return value; }"],
  ["a defaulted get that sets in a sequence", "export const value = byId.get(key) ?? (byId.set(key, 0), 0);"],
  ["a sequence that stores and returns one binding", "export const value = byId.get(key) ?? (byId.set(key, fallback), fallback);"],
  // A constraint that rules out `undefined` and `null` keeps the generic map's stored values present.
  [
    "a defaulted get on a map whose type parameter is constrained to objects",
    "export function read<T extends object>(map: Map<string, T>, build: () => T): T { const value = map.get(key) ?? build(); map.set(key, value); return value; }",
  ],
] as const)("refuses %s", async ([, body]) => {
  expect((await findings(body)).map(({ message }) => message)).toEqual([expect.stringContaining("getOrInsert")]);
});

test.for([
  ["the getOrInsert spelling", "export const value = byId.getOrInsert(key, 1);"],
  ["a has guard with an else", "if (!byId.has(key)) { byId.set(key, 1); } else { reached.push(key); }"],
  ["a has guard that does more after the set", "if (!byId.has(key)) { byId.set(key, 1); reached.push(key); }"],
  ["a has guard whose set takes another key", "if (!byId.has(key)) { byId.set(other, 1); }"],
  [
    "a has guard that awaits its value",
    "export async function read(): Promise<void> { if (!byId.has(key)) { const value = await load(key); byId.set(key, value); } }",
  ],
  ["a has guard that returns before its set", "export function read(): void { if (!byId.has(key)) { if (flag) { return; } byId.set(key, 1); } }"],
  ["a has guard whose producer touches the map", "if (!byId.has(key)) { byId.clear(); byId.set(key, 1); }"],
  [
    "a get guard on a map that may hold undefined",
    "export function read(): number | undefined { let value = maybe.get(key); if (value === undefined) { value = 1; maybe.set(key, value); } return value; }",
  ],
  [
    "a get guard read by truthiness",
    "export function read(): number { let value = byId.get(key); if (!value) { value = 1; byId.set(key, value); } return value; }",
  ],
  ["a has-guarded set on a class with no getOrInsert", "if (!table.has(key)) { table.set(key, 1); }"],
  ["a defaulted get with no set", "export const value = byId.get(key) ?? 0;"],
  [
    "a defaulted get whose default awaits",
    "export async function read(): Promise<number> { const value = byId.get(key) ?? (await load(key)); byId.set(key, value); return value; }",
  ],
  [
    "a defaulted get whose default touches the map",
    "export function read(): number { const value = byId.get(key) ?? byId.size; byId.set(key, value); return value; }",
  ],
  // `??` reads a stored `null` as absent and overwrites it, where the insert would hand the `null` back.
  [
    "a defaulted get on a map that may hold null",
    "export function read(): number | null { const value = nullable.get(key) ?? 0; nullable.set(key, value); return value; }",
  ],
  ["a sequence default on a map that may hold null", "export const value = nullable.get(key) ?? (nullable.set(key, 0), 0);"],
  // Two `[]` are two arrays: the map keeps one and the caller gets the other.
  ["a sequence that stores one fresh array and returns another", "export const value = lists.get(key) ?? (lists.set(key, []), []);"],
  // An unconstrained type parameter may be instantiated with `undefined`, which the insert would keep and hand back.
  [
    "a get guard on a map of an unconstrained type parameter",
    "export function read<T>(map: Map<string, T>, build: () => T): T | undefined { let value = map.get(key); if (value === undefined) { value = build(); map.set(key, value); } return value; }",
  ],
  [
    "a defaulted get on a map of an unconstrained type parameter",
    "export function read<T>(map: Map<string, T>, build: () => T): T { const value = map.get(key) ?? build(); map.set(key, value); return value; }",
  ],
  [
    "a sequence on a map of an unconstrained type parameter",
    "export function read<T>(map: Map<string, T>, value: T): T { return map.get(key) ?? (map.set(key, value), value); }",
  ],
  [
    "a defaulted get on a map whose type parameter's constraint admits undefined",
    "export function read<T extends number | undefined>(map: Map<string, T>, build: () => T): T { const value = map.get(key) ?? build(); map.set(key, value); return value; }",
  ],
] as const)("passes %s", async ([, body]) => {
  expect(await findings(body)).toEqual([]);
});
