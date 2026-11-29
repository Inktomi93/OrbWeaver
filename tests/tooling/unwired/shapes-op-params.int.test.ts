// D367: a params type a contracts op names, and a base such a type extends, is the one home of that shape once two
// server domains read the op. A look-alike of it is the op's own params and not a second home, so the pair is deliberate.
// An op one domain alone reads keeps its pair reported, the control each case holds.
import { expect, test } from "@orb/testkit/tooling";
import { shapesGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

const CONTRACTS = "packages/contracts/src";
const DOMAIN = "packages/server/src/domain";

const body = (first: string, second: string): string => `{\n  ${first}: string;\n  ${second}: string;\n}`;

const PAIR = ({ kind, home, member }: { readonly kind: string; readonly home: string; readonly member: string }): string => `${kind} ${home}~${member}`;

test("an op's params and their base are credited when two domains read the op, and a one-domain op's are reported", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(
    graphTree({
      [`${CONTRACTS}/automation/index.ts`]: [
        `export interface ListRulesParams ${body("principal", "chatId")}`,
        "export type ListRulesOp = (params: ListRulesParams) => Promise<readonly string[]>;",
      ].join("\n"),
      [`${CONTRACTS}/automation/lone.ts`]: [
        `export interface LoneParams ${body("user", "game")}`,
        "export type LoneOp = (params: LoneParams) => Promise<void>;",
      ].join("\n"),
      [`${CONTRACTS}/chat/seat-ops.ts`]: [
        `export interface ScopedParams ${body("room", "actor")}`,
        "export interface SeatParams extends ScopedParams {\n  seat: string;\n}",
        "export type SeatOp = (params: SeatParams) => Promise<void>;",
      ].join("\n"),
      // The look-alikes sit outside any per-verb home, so only the credit can excuse their pairs.
      [`${DOMAIN}/rpg/contract/context.ts`]: [
        `export interface RulesContext ${body("principal", "chatId")}`,
        `export interface LoneContext ${body("user", "game")}`,
        `export interface RoomContext ${body("room", "actor")}`,
      ].join("\n"),
      [`${DOMAIN}/automation/contract/service.ts`]: [
        `import type { ListRulesOp } from "../../../../../contracts/src/automation/index.ts";`,
        `import type { LoneOp } from "../../../../../contracts/src/automation/lone.ts";`,
        `import type { SeatOp } from "../../../../../contracts/src/chat/seat-ops.ts";`,
        "export interface AutomationService {\n  readonly listRules: ListRulesOp;\n  readonly lone: LoneOp;\n  readonly seat: SeatOp;\n}",
      ].join("\n"),
      [`${DOMAIN}/roster-preset/contract/service.ts`]: [
        `import type { ListRulesOp } from "../../../../../contracts/src/automation/index.ts";`,
        `import type { SeatOp } from "../../../../../contracts/src/chat/seat-ops.ts";`,
        "export interface RosterService {\n  readonly listRules: ListRulesOp;\n  readonly seat: SeatOp;\n}",
      ].join("\n"),
    }),
  );
  const report = await shapesGraph({ root, deliberate: [], distinct: [] }, () => undefined);
  expect(report.deliberate.map(PAIR).toSorted()).toEqual(["restated ListRulesParams~RulesContext", "restated ScopedParams~RoomContext"]);
  expect(report.unwired.map(PAIR)).toEqual(["restated LoneParams~LoneContext"]);
});
