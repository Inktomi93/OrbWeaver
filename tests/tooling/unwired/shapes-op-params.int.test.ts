// An injected op's params earn no exception from the shapes scan: an op two server domains read lives in the server
// ports tier with its params (D367), so a contracts params type that coincides with another is a second home like any
// other. Pairs of two ops' params, their `extends` bases and a domain's restatement are all reported.
import { expect, test } from "@orb/testkit/tooling";

import { graphTree, lensReport } from "./_planted.ts";

const CONTRACTS = "packages/contracts/src";
const DOMAIN = "packages/server/src/domain";
const FROM = "../../../../../contracts/src";

const body = (first: string, second: string): string => `{\n  ${first}: string;\n  ${second}: string;\n}`;
const PAIR = ({ kind, home, member }: { readonly kind: string; readonly home: string; readonly member: string }): string => `${kind} ${home}~${member}`;
const opOver = (name: string, params: string): string => `export type ${name} = (params: ${params}) => Promise<void>;`;
const imports = (ops: Readonly<Record<string, string>>): string =>
  Object.entries(ops)
    .map(([path, name]) => `import type { ${name} } from "${FROM}/${path}";`)
    .join("\n");

test("two ops' coinciding params, their bases and a domain's restatement are all reported", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(
    graphTree({
      [`${CONTRACTS}/automation/index.ts`]: [`export interface ListRulesParams ${body("principal", "chatId")}`, opOver("ListRulesOp", "ListRulesParams")].join(
        "\n",
      ),
      [`${CONTRACTS}/automation/other.ts`]: [`export interface OtherParams ${body("principal", "chatId")}`, opOver("OtherOp", "OtherParams")].join("\n"),
      // the base of each seat params is a second home too
      [`${CONTRACTS}/chat/seat-ops.ts`]: [
        `export interface ScopedParams ${body("room", "actor")}`,
        "export interface SeatParams extends ScopedParams {\n  seat: string;\n}",
        opOver("SeatOp", "SeatParams"),
      ].join("\n"),
      [`${CONTRACTS}/chat/seat2-ops.ts`]: [
        `export interface Scoped2Params ${body("room", "actor")}`,
        "export interface Seat2Params extends Scoped2Params {\n  seat: string;\n}",
        opOver("Seat2Op", "Seat2Params"),
      ].join("\n"),
      // read by one domain alone
      [`${CONTRACTS}/automation/lone.ts`]: [`export interface LoneParams ${body("user", "game")}`, opOver("LoneOp", "LoneParams")].join("\n"),
      // the look-alikes sit outside any per-verb home, so nothing excuses their pairs
      [`${DOMAIN}/rpg/contract/context.ts`]: [
        `export interface RulesContext ${body("principal", "chatId")}`,
        `export interface RoomContext ${body("room", "actor")}`,
        `export interface LoneContext ${body("user", "game")}`,
      ].join("\n"),
      [`${DOMAIN}/automation/contract/service.ts`]: [
        imports({
          "automation/index.ts": "ListRulesOp",
          "automation/other.ts": "OtherOp",
          "automation/lone.ts": "LoneOp",
          "chat/seat-ops.ts": "SeatOp",
          "chat/seat2-ops.ts": "Seat2Op",
        }),
        "export interface AutomationService {",
        "  readonly listRules: ListRulesOp;\n  readonly other: OtherOp;\n  readonly lone: LoneOp;\n  readonly seat: SeatOp;\n  readonly seat2: Seat2Op;",
        "}",
      ].join("\n"),
      [`${DOMAIN}/roster-preset/contract/service.ts`]: [
        imports({
          "automation/index.ts": "ListRulesOp",
          "automation/other.ts": "OtherOp",
          "chat/seat-ops.ts": "SeatOp",
          "chat/seat2-ops.ts": "Seat2Op",
        }),
        "export interface RosterService {",
        "  readonly listRules: ListRulesOp;\n  readonly other: OtherOp;\n  readonly seat: SeatOp;\n  readonly seat2: Seat2Op;",
        "}",
      ].join("\n"),
    }),
  );
  const report = await lensReport("shapes", root);
  expect(report.deliberate.map(PAIR)).toEqual([]);
  expect(report.unwired.map(PAIR).toSorted()).toEqual([
    "restated ListRulesParams~OtherParams",
    "restated ListRulesParams~RulesContext",
    "restated LoneParams~LoneContext",
    "restated OtherParams~RulesContext",
    "restated Scoped2Params~RoomContext",
    "restated ScopedParams~RoomContext",
    "restated ScopedParams~Scoped2Params",
    "restated SeatParams~Seat2Params",
  ]);
});
