// The contracts function census in `pnpm unwired shapes` (tooling/src/unwired/graph/functions.ts header): each exported
// contracts function's consumer packages and server domains, from find-references over the whole merged program, and
// the one home the five-home rule gives it. Each planted function below is the control for one home.
import { expect, test } from "@orb/testkit/tooling";
import { shapesGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

const RPG = "packages/contracts/src/rpg";
const TEXT = "packages/contracts/src/text";
const DOMAIN = "packages/server/src/domain";
const CONTRACTS_FROM_DOMAIN = "../../../../../contracts/src";
const CONTRACTS_FROM_CLIENT = "../../contracts/src";

const reads = (from: string, names: Readonly<Record<string, readonly string[]>>): string =>
  Object.entries(names)
    .map(([path, imported]) => `import { ${imported.join(", ")} } from "${from}/${path}";`)
    .join("\n");

const TREE = {
  [`${RPG}/sheet.ts`]: "export interface RpgSheet {\n  readonly hp: number;\n}",
  [`${RPG}/engine.ts`]: [
    'import type { RpgSheet } from "./sheet.ts";',
    // the server's rpg domain alone reads it, and only through the area's barrel
    "export function repairSheet(sheet: RpgSheet): RpgSheet {\n  return { hp: Math.max(0, sheet.hp) };\n}",
    // read by a contracts function that leaves with it, so it leaves too
    "export const clampHp = (hp: number): number => Math.max(0, hp);",
    "export function healSheet(sheet: RpgSheet): RpgSheet {\n  return { hp: clampHp(sheet.hp + 1) };\n}",
    // read by a contracts function that stays, so contracts is one of its packages and it stays
    "export const floorHp = (hp: number): number => Math.floor(hp);",
    "export function viewSheet(sheet: RpgSheet): string {\n  return String(floorHp(sheet.hp));\n}",
    // two server domains read it and it names rpg's type: rpg owns it, though chat ranks lower
    "export function sheetLabel(sheet: RpgSheet): string {\n  return 'hp ' + String(sheet.hp);\n}",
    "export function unreadHelper(): number {\n  return 1;\n}",
  ].join("\n"),
  [`${RPG}/index.ts`]: 'export { clampHp, floorHp, healSheet, repairSheet, sheetLabel, unreadHelper, viewSheet } from "./engine.ts";',
  [`${TEXT}/trim.ts`]: [
    // two packages and no domain's vocabulary: kit
    "export const squeeze = (value: string): string => value.trim();",
    // two server domains and no vocabulary: server primitives
    "export const lower = (value: string): string => value.toLowerCase();",
    // the client alone reads it: the planted one-consumer function
    "export const clientOnly = (value: string): string => value.toUpperCase();",
  ].join("\n"),
  [`${TEXT}/both.ts`]: [
    'import type { RpgSheet } from "../rpg/sheet.ts";',
    'import type { ChatRoom } from "../chat/room.ts";',
    // two server domains, vocabulary of both: a ruling picks the owner
    "export const pair = (sheet: RpgSheet, room: ChatRoom): string => room.name + String(sheet.hp);",
  ].join("\n"),
  "packages/contracts/src/chat/room.ts": "export interface ChatRoom {\n  readonly name: string;\n}",
  [`${DOMAIN}/rpg/verbs/play.ts`]: [
    reads(CONTRACTS_FROM_DOMAIN, { "rpg/index.ts": ["healSheet", "repairSheet", "sheetLabel", "viewSheet"], "text/trim.ts": ["lower", "squeeze"] }),
    reads(CONTRACTS_FROM_DOMAIN, { "text/both.ts": ["pair"] }),
    'import type { ChatRoom } from "../../../../../contracts/src/chat/room.ts";',
    "declare const room: ChatRoom;",
    "export const played = [repairSheet({ hp: 1 }), healSheet({ hp: 1 }), viewSheet({ hp: 1 }), sheetLabel({ hp: 1 }), lower(squeeze('A')), pair({ hp: 1 }, room)];",
  ].join("\n"),
  [`${DOMAIN}/chat/verbs/send.ts`]: [
    reads(CONTRACTS_FROM_DOMAIN, { "rpg/index.ts": ["sheetLabel"], "text/trim.ts": ["lower"], "text/both.ts": ["pair"] }),
    "export const sent = [sheetLabel({ hp: 2 }), lower('B'), pair({ hp: 2 }, { name: 'c' })];",
  ].join("\n"),
  "packages/client/src/view.ts": [
    reads(CONTRACTS_FROM_CLIENT, { "text/trim.ts": ["clientOnly", "squeeze"], "rpg/index.ts": ["viewSheet"] }),
    "export const shown = [clientOnly('a'), squeeze('b'), viewSheet({ hp: 3 })];",
  ].join("\n"),
};

test("each contracts function gets its home from its whole-program consumers, and one-domain functions are planned", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await shapesGraph({ root, ledger: [] }, () => undefined);
  expect(report.functionsScope).toMatch(/^whole merged program: \d+ production files of \d+$/u);
  expect(
    report.functions
      .map(
        ({ name, packages, domains, vocabulary, home, target }) => `${name} ${packages.join()}|${domains.join()}|${vocabulary.join()} ${home}:${target.join()}`,
      )
      .toSorted(),
  ).toEqual([
    "clampHp server|rpg|rpg package:rpg",
    "clientOnly client|| package:client",
    "floorHp contracts||rpg contracts:",
    "healSheet server|rpg|rpg package:rpg",
    "lower server|chat,rpg| primitives:",
    "pair server|chat,rpg|chat,rpg needs-ruling:chat,rpg",
    "repairSheet server|rpg|rpg package:rpg",
    "sheetLabel server|chat,rpg|rpg owner-injected:rpg",
    "squeeze client,server|rpg| kit:",
    "unreadHelper ||rpg unread:",
    "viewSheet client,server|rpg|rpg contracts:",
  ]);
  expect(report.functionPlan.moves).toEqual([
    { row: `${RPG}/engine.ts:repairSheet`, to: `${DOMAIN}/rpg/substrate/engine.ts` },
    { row: `${RPG}/engine.ts:clampHp`, to: `${DOMAIN}/rpg/substrate/engine.ts` },
    { row: `${RPG}/engine.ts:healSheet`, to: `${DOMAIN}/rpg/substrate/engine.ts` },
  ]);
});
