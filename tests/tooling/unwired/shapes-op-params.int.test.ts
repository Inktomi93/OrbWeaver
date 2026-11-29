// D367: a params type a contracts op names, and a base such a type extends, is the one home of its op's shape once two
// server domains read the op. Two ops whose params coincide are two homes of two concepts, so that pair is deliberate. A
// domain's own type that restates one of them is the second copy the Decision forbids, and an op one domain alone reads
// has no credit: each stays reported, the controls this case holds.
import { expect, test } from "@orb/testkit/tooling";
import { shapesGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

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

test("two ops' coinciding params are deliberate; a domain's restatement and a one-domain op's params are reported", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree({
      [`${CONTRACTS}/automation/index.ts`]: [`export interface ListRulesParams ${body("principal", "chatId")}`, opOver("ListRulesOp", "ListRulesParams")].join(
        "\n",
      ),
      [`${CONTRACTS}/automation/other.ts`]: [`export interface OtherParams ${body("principal", "chatId")}`, opOver("OtherOp", "OtherParams")].join("\n"),
      // the base of each seat params is credited through `extends`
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
      // read by one domain alone, so no credit
      [`${CONTRACTS}/automation/lone.ts`]: [`export interface LoneParams ${body("user", "game")}`, opOver("LoneOp", "LoneParams")].join("\n"),
      // the look-alikes sit outside any per-verb home, so only a credit could excuse their pairs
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
  const report = await shapesGraph({ root, deliberate: [], distinct: [] }, () => undefined);
  expect(report.deliberate.map(PAIR).toSorted()).toEqual([
    "restated ListRulesParams~OtherParams",
    "restated ScopedParams~Scoped2Params",
    "restated SeatParams~Seat2Params",
  ]);
  expect(report.unwired.map(PAIR).toSorted()).toEqual([
    "restated ListRulesParams~RulesContext",
    "restated LoneParams~LoneContext",
    "restated OtherParams~RulesContext",
    "restated Scoped2Params~RoomContext",
    "restated ScopedParams~RoomContext",
  ]);
});
