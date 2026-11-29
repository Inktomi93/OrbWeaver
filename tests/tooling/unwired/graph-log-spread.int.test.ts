// A pino log call reads each field of a scope object built for its line (D360): a spread of our builder's fresh literal,
// as `groupsLogFields` in packages/server/src/foundation/observability/logger.ts returns, or of a parameter every caller
// fills with a literal, as `readTornAsMiss` in packages/server/src/domain/assets/substrate/torn-entry.ts takes. A row or
// any other value spread whole rides the line and is not read.
import { expect, test } from "@orb/testkit/tooling";
import type { GraphScan } from "../../../tooling/src/unwired/index.ts";
import { MEMBER_BUCKETS } from "../../../tooling/src/unwired/index.ts";
import { GRAPH_SOURCE, graphScan, labelsIn, libraryModule } from "./_planted.ts";

const FILE = `${GRAPH_SOURCE}/log-spread.ts`;

// pino's own slot: the fields object is inferred into `T & LogFnFields`, so the value pairs with its own type and no
// send leaves it.
const PINO = libraryModule(
  [
    "export interface LogFnFields {}",
    "export interface LogFn { <T>(obj: [T] extends [object] ? T & LogFnFields : T, msg?: string): void }",
    "export interface Logger { readonly warn: LogFn }",
  ],
  "pino",
);

const bucketsIn = (scan: GraphScan): readonly string[] => MEMBER_BUCKETS.flatMap((bucket) => labelsIn(scan, bucket, FILE).map((label) => `${bucket} ${label}`));

test("a log call reads each field of a builder's literal or a literal-filled parameter it spreads, and no row it spreads", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    ...PINO,
    [FILE]: [
      'import type { Logger } from "pino";',
      "export function groupsFields(groups: readonly string[]): { readonly groups: string[]; readonly groupCount: number } {",
      "  return { groups: [...groups], groupCount: groups.length };",
      "}",
      'export const audit = (log: Logger, groups: readonly string[]): void => log.warn({ handle: "h", ...groupsFields(groups) }, "m");',
      'const cause = (failed: boolean): { readonly err?: string } => (failed ? { err: "e" } : {});',
      'export const skip = (log: Logger, failed: boolean): void => log.warn({ point: "p", ...cause(failed) }, "m");',
      "export type TornRef = { readonly assetId: string } | { readonly ownerId: string; readonly hash: string };",
      'const torn = (log: Logger, ref: TornRef): void => log.warn({ err: 1, ...ref }, "m");',
      'export const tornAsset = (log: Logger): void => torn(log, { assetId: "a" });',
      'export const tornBlob = (log: Logger): void => torn(log, { ownerId: "o", hash: "h" });',
      "export interface Row { readonly id: string; readonly body: string }",
      "declare const load: () => Row;",
      'export const dump = (log: Logger): string => { const row = load(); log.warn({ ...row }, "m"); return row.id; };',
      'export const fresh = (log: Logger): void => log.warn({ ...load() }, "m");',
      "export interface Scope { readonly ownerId: string; readonly task: string }",
      'const probe = (log: Logger, scope: Scope): void => log.warn({ err: 1, ...scope }, "m");',
      'export const literal = (log: Logger): void => probe(log, { ownerId: "o", task: "t" });',
      "declare const stored: Scope;",
      "export const passed = (log: Logger): void => probe(log, stored);",
    ].join("\n"),
  });
  // `Scope` is spread from a parameter one caller fills with a stored value, and `Row` rides whole: neither is read
  expect(bucketsIn(scan)).toEqual(["member-write-only Scope.ownerId", "member-write-only Scope.task", "member-untouched Row.body"]);
});

// A literal is built for the line only when each value it spreads is: a row wrapped by a helper that returns
// `{ ...row }`, or a stored value spread into the literal a caller hands, still dumps the value whole.
test("a literal that spreads a row or a stored value is no scope built for the line, through a builder or a parameter", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const scan = await graphScan(plantedTree, {
    ...PINO,
    [FILE]: [
      'import type { Logger } from "pino";',
      "export interface Row { readonly id: string; readonly body: string }",
      "declare const load: () => Row;",
      "const wrap = (row: Row) => ({ ...row });",
      'export const dump = (log: Logger): string => { const row = load(); log.warn({ ...wrap(row) }, "m"); return row.id; };',
      "export interface Scope { readonly ownerId: string; readonly task: string }",
      'const probe = (log: Logger, scope: Scope): void => log.warn({ err: 1, ...scope }, "m");',
      "declare const stored: Scope;",
      "export const passed = (log: Logger): void => probe(log, { ...stored });",
      // controls: a literal whose spreads are themselves built for the line still reads each field
      "export interface Cause { readonly err?: string }",
      'const cause = (failed: boolean): Cause => (failed ? { err: "e" } : {});',
      'const scoped = (failed: boolean) => ({ point: "p", ...cause(failed) });',
      'export const skip = (log: Logger, failed: boolean): void => log.warn({ ...scoped(failed) }, "m");',
      "export interface Pick { readonly at: string; readonly by: string }",
      'const picked = (log: Logger, pick: Pick): void => log.warn({ ...pick }, "m");',
      'export const named = (log: Logger, failed: boolean): void => picked(log, { at: "a", ...{ by: "b" }, ...cause(failed) });',
    ].join("\n"),
  });
  // nothing writes the stored scope's members, so once the dump credits no read they are untouched
  expect(bucketsIn(scan)).toEqual(["member-untouched Row.body", "member-untouched Scope.ownerId", "member-untouched Scope.task"]);
});
