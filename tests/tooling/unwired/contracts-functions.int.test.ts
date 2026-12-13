// The contracts function census in `pnpm unwired shapes` (tooling/src/unwired/graph/functions.ts header): each exported
// contracts function's consumer packages, server domains and server areas, from find-references over the whole merged
// program, and the one home the five-home rule gives it. Each planted function below is the control for one rule.
import { expect, test } from "@orb/testkit/tooling";
import { shapesGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

const RPG = "packages/contracts/src/rpg";
const TEXT = "packages/contracts/src/text";
const STATS = "packages/contracts/src/stats";
const DOMAIN = "packages/server/src/domain";
const FROM_DOMAIN = "../../../../../contracts/src";
const FROM_TRANSPORT = "../../../../contracts/src";
const FROM_CLIENT = "../../contracts/src";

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
    // one caller leaves and one stays: the staying caller keeps it in contracts
    "export const clampHp = (hp: number): number => Math.max(0, hp);",
    "export function healSheet(sheet: RpgSheet): RpgSheet {\n  return { hp: clampHp(sheet.hp + 1) + roundHp(sheet.hp) };\n}",
    // read only through a private helper whose one caller leaves: the helper is the closure, and the home passes through
    "export const truncHp = (hp: number): number => Math.trunc(hp);",
    "function roundHp(hp: number): number {\n  return truncHp(hp);\n}",
    // its own caller stays, so it stays and keeps what it calls
    "export const floorHp = (hp: number): number => Math.floor(hp) + clampHp(0);",
    "export function viewSheet(sheet: RpgSheet): string {\n  return String(floorHp(sheet.hp));\n}",
    // a value the client and the server read stays, so it keeps what it calls
    "export const absHp = (hp: number): number => Math.abs(hp);",
    "export const START_HP = absHp(-3);",
    // a value only the rpg domain reads leaves, and takes what it calls along
    "export const capHp = (hp: number): number => Math.min(9, hp);",
    "export const HP_LIMIT = capHp(12);",
    // a private table whose one reader leaves travels in its closure, with what its entries call
    "export const promptHp = (hp: number): string => String(hp);",
    "const SHEET_PROMPTS = [(hp: number): string => promptHp(hp)];",
    "export function buildPrompt(): string {\n  return String(SHEET_PROMPTS.length);\n}",
    // a type declaration stays, so it keeps what it reads
    "export const typedHp = (hp: number): number => hp;",
    "export type TypedHp = ReturnType<typeof typedHp>;",
    // the rpg domain and the server transport read it: rpg's, reached through rpg's door, so no planned file
    "export const sheetKey = (sheet: RpgSheet): string => keyPart(sheet);",
    // its home is rpg's through its one reader, but that reader stays this round, so it stays with it
    "export const keyPart = (sheet: RpgSheet): string => String(sheet.hp);",
    // the server transport alone reads it, and it sits in rpg's area: rpg owns it
    "export const sheetRoute = (sheet: RpgSheet): string => '/' + String(sheet.hp);",
    // two server domains read it, and it sits in rpg's area: rpg owns the injected op, though chat ranks lower
    "export function sheetLabel(sheet: RpgSheet): string {\n  return 'hp ' + String(sheet.hp);\n}",
    "export function unreadHelper(): number {\n  return 1;\n}",
  ].join("\n"),
  [`${RPG}/index.ts`]:
    'export { absHp, buildPrompt, keyPart, capHp, clampHp, floorHp, HP_LIMIT, healSheet, promptHp, repairSheet, sheetKey, sheetLabel, sheetRoute, START_HP, truncHp, typedHp, unreadHelper, viewSheet } from "./engine.ts";',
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
    // in an area no domain names, two server domains read it, and its text names both: a ruling picks the owner
    "export const pair = (sheet: RpgSheet, room: ChatRoom): string => room.name + String(sheet.hp);",
  ].join("\n"),
  "packages/contracts/src/chat/room.ts": "export interface ChatRoom {\n  readonly name: string;\n}",
  // it names chat's type, but its own file is stats' area: stats owns it
  [`${STATS}/spend.ts`]: ['import type { ChatRoom } from "../chat/room.ts";', "export const spendOf = (room: ChatRoom): number => room.name.length;"].join(
    "\n",
  ),
  [`${DOMAIN}/rpg/verbs/play.ts`]: [
    reads(FROM_DOMAIN, {
      "rpg/index.ts": ["buildPrompt", "healSheet", "HP_LIMIT", "repairSheet", "sheetKey", "sheetLabel", "START_HP", "typedHp", "viewSheet"],
      "text/trim.ts": ["lower", "squeeze"],
      "text/both.ts": ["pair"],
      "stats/spend.ts": ["spendOf"],
    }),
    'import type { ChatRoom } from "../../../../../contracts/src/chat/room.ts";',
    "declare const room: ChatRoom;",
    "export const played = [repairSheet({ hp: 1 }), healSheet({ hp: 1 }), viewSheet({ hp: 1 }), sheetLabel({ hp: 1 }), sheetKey({ hp: 1 }), buildPrompt(), HP_LIMIT, START_HP, typedHp(1), lower(squeeze('A')), pair({ hp: 1 }, room), spendOf(room)];",
  ].join("\n"),
  [`${DOMAIN}/chat/verbs/send.ts`]: [
    reads(FROM_DOMAIN, { "rpg/index.ts": ["sheetLabel"], "text/trim.ts": ["lower"], "text/both.ts": ["pair"], "stats/spend.ts": ["spendOf"] }),
    "export const sent = [sheetLabel({ hp: 2 }), lower('B'), pair({ hp: 2 }, { name: 'c' }), spendOf({ name: 'd' })];",
  ].join("\n"),
  // a stats domain folder, so stats is a domain name
  [`${DOMAIN}/stats/index.ts`]: "export const statsDomain = 1;",
  "packages/server/src/transport/trpc/sheet.ts": [
    reads(FROM_TRANSPORT, { "rpg/index.ts": ["sheetKey", "sheetRoute"] }),
    "export const routed = [sheetKey({ hp: 4 }), sheetRoute({ hp: 4 })];",
  ].join("\n"),
  "packages/client/src/view.ts": [
    reads(FROM_CLIENT, { "text/trim.ts": ["clientOnly", "squeeze"], "rpg/index.ts": ["START_HP", "viewSheet"] }),
    "export const shown = [clientOnly('a'), squeeze('b'), viewSheet({ hp: 3 }), START_HP];",
  ].join("\n"),
};

const keptName = (by: string): string => by.slice(by.lastIndexOf("/") + 1);

test("each contracts function gets its home from its whole-program consumers, and one-domain functions are planned", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await shapesGraph({ root, ledger: [] }, () => undefined);
  expect(report.functionsScope).toMatch(/^whole merged program: \d+ production files of \d+$/u);
  expect(
    report.functions
      .map(
        ({ kind, name, packages, domains, areas, keptBy, vocabulary, home, target }) =>
          `${kind} ${name} ${packages.join()}|${domains.join()}|${areas.join()}|${keptBy.map(keptName).join()}|${vocabulary.join()} ${home}:${target.join()}`,
      )
      .toSorted(),
  ).toEqual([
    "function absHp |||engine.ts:START_HP|rpg contracts:",
    "function buildPrompt server|rpg|||rpg package:rpg",
    "function capHp server|rpg|||rpg package:rpg",
    "function clampHp server|rpg||engine.ts:floorHp|rpg contracts:",
    "function clientOnly client|||| package:client",
    "function floorHp |||engine.ts:viewSheet|rpg contracts:",
    "function healSheet server|rpg|||rpg package:rpg",
    "function keyPart server|rpg|||rpg package:rpg",
    "function lower server|chat,rpg||| primitives:",
    "function pair server|chat,rpg|||chat,rpg needs-ruling:chat,rpg",
    "function promptHp server|rpg|||rpg package:rpg",
    "function repairSheet server|rpg|||rpg package:rpg",
    "function sheetKey server|rpg|transport||rpg package:rpg",
    "function sheetLabel server|chat,rpg|||rpg owner-injected:rpg",
    "function sheetRoute server||transport||rpg package:rpg",
    "function spendOf server|chat,rpg|||stats owner-injected:stats",
    "function squeeze client,server|rpg||| kit:",
    "function truncHp server|rpg|||rpg package:rpg",
    "function typedHp server|rpg||engine.ts:27|rpg contracts:",
    "function unreadHelper ||||rpg unread:",
    "function viewSheet client,server|rpg|||rpg contracts:",
    "value HP_LIMIT server|rpg|||rpg package:rpg",
    "value START_HP client,server|rpg|||rpg contracts:",
  ]);
  // a declaration that leaves with no planned file says why, so the plan's gaps stay visible
  expect(report.functions.flatMap(({ name, unplanned }) => (unplanned === null ? [] : [`${name}: ${unplanned}`])).toSorted()).toEqual([
    "clientOnly: planned later: no folder rule places a client module yet",
    "keyPart: planned later: packages/contracts/src/rpg/engine.ts:sheetKey stays this round and reads it",
    "lower: planned later: no folder rule places a primitives module yet",
    "pair: planned later: a ruling picks the owner among chat, rpg",
    "sheetKey: planned later: transport reads it, which reaches the domain only through its door",
    "sheetLabel: planned later: the owner implements it as an op the composition root wires",
    "sheetRoute: planned later: transport reads it, which reaches the domain only through its door",
    "spendOf: planned later: the owner implements it as an op the composition root wires",
    "squeeze: planned later: no folder rule places a kit module yet",
  ]);
  expect(report.functionPlan.moves).toEqual(
    ["repairSheet", "healSheet", "truncHp", "capHp", "HP_LIMIT", "promptHp", "buildPrompt"].map((name) => ({
      row: `${RPG}/engine.ts:${name}`,
      to: `${DOMAIN}/rpg/substrate/engine.ts`,
    })),
  );
});
