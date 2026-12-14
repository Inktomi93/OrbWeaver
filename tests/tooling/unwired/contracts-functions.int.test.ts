// The contracts function census in `pnpm unwired all --lenses=shapes` (tooling/src/unwired/scans/shapes/functions.ts header): each exported
// contracts function's consumer packages, server domains and server areas, from find-references over the whole merged
// program, and the one home the five-home rule gives it. Each planted function below is the control for one rule.
import { expect, plantedTsconfig, test } from "@orb/testkit/tooling";
import { graphTree, LIB, lensReport, WORLD } from "./_planted.ts";

const RPG = "packages/contracts/src/rpg";
const TEXT = "packages/contracts/src/text";
const STATS = "packages/contracts/src/stats";
const DOMAIN = "packages/server/src/domain";
const FROM_DOMAIN = "../../../../../contracts/src";
const FROM_MODULE = "../../../../contracts/src";
const FROM_AREA = "../../../contracts/src";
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
    // a doc link reads nothing: the staying interface whose comment names it keeps nothing
    "export const linkedHp = (hp: number): number => hp + 2;",
    "/** A sheet as {@link linkedHp} scores it. */\nexport interface LinkedSheet {\n  readonly hp: number;\n}",
    // a private type whose one reader leaves travels in the closure, with the private function it names
    "export const noteHp = (hp: number): string => String(hp);",
    "function noteMember(hp: number): { readonly note: string } {\n  return { note: noteHp(hp) };\n}",
    "type NoteMember = ReturnType<typeof noteMember>;",
    "export function buildNotes(): readonly NoteMember[] {\n  return [noteMember(1)];\n}",
    // the rpg domain and server infra read it: infra ranks below the domain and cannot reach its door
    "export const cacheHp = (hp: number): number => hp;",
    // a primitives module nested in a directory with no door: the module is the directory that holds the door
    "export const nestedHp = (hp: number): number => hp;",
  ].join("\n"),
  [`${RPG}/index.ts`]:
    'export { absHp, buildNotes, buildPrompt, cacheHp, nestedHp, keyPart, capHp, clampHp, floorHp, HP_LIMIT, healSheet, linkedHp, noteHp, promptHp, repairSheet, sheetKey, sheetLabel, sheetRoute, START_HP, truncHp, typedHp, unreadHelper, viewSheet } from "./engine.ts";',
  [`${TEXT}/trim.ts`]: [
    // two packages and no domain's vocabulary, in an area kit does not admit: shared wire logic stays
    "export const squeeze = (value: string): string => value.trim();",
    // two server domains and no vocabulary: server primitives
    "export const lower = (value: string): string => value.toLowerCase();",
    // the client alone reads it, outside any feature: the client lib floor
    "export const clientOnly = (value: string): string => value.toUpperCase();",
    // one client feature alone reads it: that feature's lib
    "export const featureOnly = (value: string): string => value.repeat(2);",
    // one db module alone reads it
    "export const dbOnly = (value: string): string => value.padEnd(3);",
  ].join("\n"),
  "packages/contracts/src/inference/reads.ts": [
    // two inference areas read it: the lower one, which the higher may import
    "export const capOf = (value: number): number => value * 2;",
    // the server and inference compute it: shared wire logic stays in contracts
    "export const sharedCap = (value: number): number => value + 1;",
    // the type home alone reads it: the lowest area is the one its reader may import
    "export const contractCap = (value: number): number => value - 1;",
  ].join("\n"),
  // an engine in a product-named area: it names no contracts type and reads one kit module, so it extends that module
  "packages/contracts/src/identity/handle.ts": [
    'import { slugify } from "../../../kit/src/slug/index.ts";',
    "export const handleOf = (value: string): string => slugify(value);",
  ].join("\n"),
  "packages/kit/src/slug/index.ts": "export const slugify = (value: string): string => value.toLowerCase();",
  // a wire-meaning form: it names a contracts type, so two packages computing it keep it in contracts
  "packages/contracts/src/chat/label.ts": [
    'import type { ChatRoom } from "./room.ts";',
    "export const roomLabel = (room: ChatRoom): string => room.name;",
    // it reads a contracts value and names no type: a ruling picks
    'export const LABEL_MARK = "#";',
    "export const markLabel = (value: string): string => LABEL_MARK + value;",
    // a constant both packages read names no type and is no engine: wire vocabulary, it stays
    'export const LABEL_HEADER = "x-label";',
    // logic naming no type that chat, the domain its area names, computes itself: shared product logic, it stays
    "export const chatBadge = (count: number): string => String(count);",
  ].join("\n"),
  // the same shape the chat domain never reads, only the server entry: an engine, kit's
  "packages/contracts/src/chat/stamp.ts": "export const stampOf = (id: string): string => id;",
  // an engine no kit module reads, whose kit module a ruling named
  "packages/contracts/src/import/index.ts": "export const commonWrapper = (paths: readonly string[]): string => paths.join();",
  // read by the codecs of two domains: no domain names its area, so the shared serde lib holds it (D376)
  "packages/contracts/src/versioned/index.ts": "export const liftForward = (version: number): number => version + 1;",
  // read by the codecs of two domains in world-info's vocabulary, which ranks below both: world-info's codec (D376)
  "packages/contracts/src/world-info/codec.ts": "export const entryFields = (count: number): number => count;",
  [`${DOMAIN}/world-info/index.ts`]: "export const worldInfoDomain = 1;",
  // read by the codecs of two domains in rpg's vocabulary, which ranks above them: a codec cannot use it, so a ruling
  [`${RPG}/codec.ts`]: "export const rpgFields = (count: number): number => count;",
  // the session area is the sessions domain's vocabulary, though their names differ
  "packages/contracts/src/session/view.ts": "export const sessionView = (id: string): string => id;",
  [`${DOMAIN}/sessions/index.ts`]: "export const sessionsDomain = 1;",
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
      "rpg/index.ts": [
        "buildNotes",
        "buildPrompt",
        "cacheHp",
        "nestedHp",
        "healSheet",
        "HP_LIMIT",
        "linkedHp",
        "repairSheet",
        "sheetKey",
        "sheetLabel",
        "START_HP",
        "typedHp",
        "viewSheet",
      ],
      "text/trim.ts": ["lower", "squeeze"],
      "text/both.ts": ["pair"],
      "stats/spend.ts": ["spendOf"],
      "inference/reads.ts": ["sharedCap"],
      "identity/handle.ts": ["handleOf"],
      "chat/label.ts": ["roomLabel", "markLabel"],
    }),
    'import type { ChatRoom } from "../../../../../contracts/src/chat/room.ts";',
    "declare const room: ChatRoom;",
    "export const played = [repairSheet({ hp: 1 }), healSheet({ hp: 1 }), viewSheet({ hp: 1 }), sheetLabel({ hp: 1 }), sheetKey({ hp: 1 }), buildPrompt(), HP_LIMIT, START_HP, typedHp(1), lower(squeeze('A')), pair({ hp: 1 }, room), spendOf(room), linkedHp(1), buildNotes(), cacheHp(1), nestedHp(1), sharedCap(1), handleOf('h'), roomLabel(room), markLabel('n')];",
  ].join("\n"),
  [`${DOMAIN}/chat/verbs/send.ts`]: [
    reads(FROM_DOMAIN, {
      "rpg/index.ts": ["sheetLabel"],
      "text/trim.ts": ["lower"],
      "text/both.ts": ["pair"],
      "stats/spend.ts": ["spendOf"],
      "chat/label.ts": ["chatBadge"],
    }),
    "export const sent = [sheetLabel({ hp: 2 }), lower('B'), pair({ hp: 2 }, { name: 'c' }), spendOf({ name: 'd' }), chatBadge(2)];",
  ].join("\n"),
  // a stats domain folder, so stats is a domain name
  [`${DOMAIN}/stats/index.ts`]: "export const statsDomain = 1;",
  "packages/server/src/transport/trpc/sheet.ts": [
    reads(FROM_MODULE, { "rpg/index.ts": ["sheetKey", "sheetRoute"], "session/view.ts": ["sessionView"] }),
    "export const routed = [sheetKey({ hp: 4 }), sheetRoute({ hp: 4 }), sessionView('s')];",
  ].join("\n"),
  "packages/server/src/infra/cache/sheet.ts": [reads(FROM_MODULE, { "rpg/index.ts": ["cacheHp"] }), "export const cached = cacheHp(5);"].join("\n"),
  "packages/server/src/primitives/wire/st/index.ts": [reads(FROM_DOMAIN, { "rpg/index.ts": ["nestedHp"] }), "export const stWire = nestedHp(6);"].join("\n"),
  [`${DOMAIN}/chat/codec/index.ts`]: [
    reads(FROM_DOMAIN, { "versioned/index.ts": ["liftForward"], "rpg/codec.ts": ["rpgFields"], "world-info/codec.ts": ["entryFields"] }),
    "export const chatCodec = [liftForward(1), rpgFields(1), entryFields(1)];",
  ].join("\n"),
  [`${DOMAIN}/character/codec/index.ts`]: [
    reads(FROM_DOMAIN, { "versioned/index.ts": ["liftForward"], "rpg/codec.ts": ["rpgFields"], "world-info/codec.ts": ["entryFields"] }),
    "export const cardCodec = [liftForward(2), rpgFields(2), entryFields(2)];",
  ].join("\n"),
  "packages/server/src/entry/boot/stamp.ts": [
    reads(FROM_MODULE, { "chat/stamp.ts": ["stampOf"], "chat/label.ts": ["LABEL_HEADER"], "import/index.ts": ["commonWrapper"] }),
    "export const stamped = [stampOf('s'), LABEL_HEADER, commonWrapper(['a'])];",
  ].join("\n"),
  "packages/client/src/view.ts": [
    reads(FROM_CLIENT, {
      "text/trim.ts": ["clientOnly", "squeeze"],
      "rpg/index.ts": ["START_HP", "viewSheet"],
      "identity/handle.ts": ["handleOf"],
      "chat/label.ts": ["roomLabel", "markLabel", "LABEL_HEADER", "chatBadge"],
      "chat/stamp.ts": ["stampOf"],
      "import/index.ts": ["commonWrapper"],
    }),
    "export const shown = [clientOnly('a'), squeeze('b'), viewSheet({ hp: 3 }), START_HP, handleOf('H'), roomLabel({ name: 'r' }), markLabel('m'), LABEL_HEADER, chatBadge(1), stampOf('t'), commonWrapper(['b'])];",
  ].join("\n"),
  "packages/client/src/features/rpg/lib/meter.ts": [reads(FROM_DOMAIN, { "text/trim.ts": ["featureOnly"] }), "export const meter = featureOnly('m');"].join(
    "\n",
  ),
  // only the rpg schema file reads these: the tuple an enum column takes stays in contracts (D34), and the other value
  // lands in that schema file, never in a new one
  "packages/contracts/src/rpg/kinds.ts": 'export const CHECKPOINT_KINDS = ["bookmark"] as const;\nexport const CHECKPOINT_LIMIT = 3;',
  "packages/db/src/schema/rpg.ts": [
    reads(FROM_AREA, { "rpg/kinds.ts": ["CHECKPOINT_KINDS", "CHECKPOINT_LIMIT"] }),
    "const text = (name: string, options: { readonly enum: readonly string[] }): string => name + options.enum.join();",
    "export const rpgTable = { kind: text('kind', { enum: CHECKPOINT_KINDS }), limit: CHECKPOINT_LIMIT };",
  ].join("\n"),
  "packages/db/src/query/list.ts": [reads(FROM_AREA, { "text/trim.ts": ["dbOnly"] }), "export const listed = dbOnly('d');"].join("\n"),
  "packages/inference/src/plan/axis.ts": [reads(FROM_AREA, { "inference/reads.ts": ["capOf", "sharedCap"] }), "export const axis = capOf(sharedCap(1));"].join(
    "\n",
  ),
  "packages/inference/src/contract/resolved.ts": [reads(FROM_AREA, { "inference/reads.ts": ["contractCap"] }), "export const resolved = contractCap(3);"].join(
    "\n",
  ),
  "packages/inference/src/roles/pick.ts": [reads(FROM_AREA, { "inference/reads.ts": ["capOf"] }), "export const picked = capOf(2);"].join("\n"),
};

const keptName = (by: string): string => by.slice(by.lastIndexOf("/") + 1);

test("each contracts function gets its home from its whole-program consumers, and one-domain functions are planned", { timeout: 120_000 }, async ({
  plantedTree,
}) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await lensReport("shapes", root);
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
    "function buildNotes server|rpg|||rpg package:rpg",
    "function buildPrompt server|rpg|||rpg package:rpg",
    "function cacheHp server|rpg|infra||rpg package:rpg",
    "function capHp server|rpg|||rpg package:rpg",
    "function capOf inference|||| package:inference",
    "function chatBadge client,server|chat|||chat contracts:",
    "function clampHp server|rpg||engine.ts:floorHp|rpg contracts:",
    "function clientOnly client|||| package:client",
    "function commonWrapper client,server||entry|| kit:",
    "function contractCap inference|||| package:inference",
    "function dbOnly db|||| package:db",
    "function entryFields server|character,chat|||world-info owner-injected:world-info",
    "function featureOnly client|||| package:client",
    "function floorHp |||engine.ts:viewSheet|rpg contracts:",
    "function handleOf client,server|rpg||| kit:",
    "function healSheet server|rpg|||rpg package:rpg",
    "function keyPart server|rpg|||rpg package:rpg",
    "function liftForward server|character,chat||| primitives:",
    "function linkedHp server|rpg|||rpg package:rpg",
    "function lower server|chat,rpg||| primitives:",
    "function markLabel client,server|rpg|||chat contracts:",
    "function nestedHp server|rpg|primitives||rpg package:rpg",
    "function noteHp server|rpg|||rpg package:rpg",
    "function pair server|chat,rpg|||chat,rpg needs-ruling:chat,rpg",
    "function promptHp server|rpg|||rpg package:rpg",
    "function repairSheet server|rpg|||rpg package:rpg",
    "function roomLabel client,server|rpg|||chat contracts:",
    "function rpgFields server|character,chat|||rpg owner-injected:rpg",
    "function sessionView server||transport||sessions package:sessions",
    "function sharedCap inference,server|rpg||| kit:",
    "function sheetKey server|rpg|transport||rpg package:rpg",
    "function sheetLabel server|chat,rpg|||rpg owner-injected:rpg",
    "function sheetRoute server||transport||rpg package:rpg",
    "function spendOf server|chat,rpg|||stats owner-injected:stats",
    "function squeeze client,server|rpg||| kit:",
    "function stampOf client,server||entry||chat kit:",
    "function truncHp server|rpg|||rpg package:rpg",
    "function typedHp server|rpg||engine.ts:TypedHp|rpg contracts:",
    "function unreadHelper ||||rpg unread:",
    "function viewSheet client,server|rpg|||rpg contracts:",
    "value CHECKPOINT_KINDS db|||rpg.ts:3|rpg contracts:",
    "value CHECKPOINT_LIMIT db||||rpg package:db",
    "value HP_LIMIT server|rpg|||rpg package:rpg",
    "value LABEL_HEADER client,server||entry||chat contracts:",
    "value LABEL_MARK |||label.ts:markLabel|chat contracts:",
    "value START_HP client,server|rpg|||rpg contracts:",
  ]);
  // a declaration that leaves with no planned file says why, and one the law places in no single file lists the options
  expect(
    report.functions
      .flatMap(({ name, blockedBy, options }) => (blockedBy === null ? [] : [`${name}: ${blockedBy}${options.length > 0 ? ` ${options.join(" | ")}` : ""}`]))
      .toSorted(),
  ).toEqual([
    "pair: needs-ruling",
    // D376: a codec uses only a lower domain's codec, and rpg ranks above chat and character
    "rpgFields: needs-ruling packages/server/src/domain/rpg/codec/codec.ts",
    "sharedCap: needs-ruling a new kit module named for its job",
    "sheetLabel: ports-tier",
    "spendOf: ports-tier",
    "squeeze: needs-ruling a new kit module named for its job",
    // an engine the chat domain never computes, though chat's area holds it
    "stampOf: needs-ruling a new kit module named for its job",
  ]);
  // the checker's form decides kit against contracts: a contracts type keeps a row, a contracts value asks a ruling
  // that names it, and an engine reads only kit
  expect(
    report.functions
      .filter(({ name }) => ["handleOf", "markLabel", "roomLabel"].includes(name))
      .map(({ name, form }) => `${name} types=${form.types.join(",")} values=${form.values.join(",")} kit=${form.kit.join(",")}`)
      .toSorted(),
  ).toEqual(["handleOf types= values= kit=slug", "markLabel types= values=LABEL_MARK kit=", "roomLabel types=ChatRoom values= kit="]);
  expect(report.functionPlan.moves.map(({ row, to }) => `${row} -> ${to}`).toSorted()).toEqual([
    "packages/contracts/src/identity/handle.ts:handleOf -> packages/kit/src/slug/index.ts",
    // the kit module a ruling named, founded by the move
    "packages/contracts/src/import/index.ts:commonWrapper -> packages/kit/src/archive-paths/index.ts",
    "packages/contracts/src/inference/reads.ts:capOf -> packages/inference/src/plan/reads.ts",
    "packages/contracts/src/inference/reads.ts:contractCap -> packages/inference/src/contract/reads.ts",
    "packages/contracts/src/rpg/engine.ts:HP_LIMIT -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:buildNotes -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:buildPrompt -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:cacheHp -> packages/server/src/primitives/cache/engine.ts",
    "packages/contracts/src/rpg/engine.ts:capHp -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:healSheet -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:keyPart -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:linkedHp -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:nestedHp -> packages/server/src/primitives/wire/st/engine.ts",
    "packages/contracts/src/rpg/engine.ts:noteHp -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:promptHp -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:repairSheet -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:sheetKey -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:sheetRoute -> packages/server/src/domain/rpg/substrate/engine.ts",
    "packages/contracts/src/rpg/engine.ts:truncHp -> packages/server/src/domain/rpg/substrate/engine.ts",
    // the schema file that reads it, named for its producer domain
    "packages/contracts/src/rpg/kinds.ts:CHECKPOINT_LIMIT -> packages/db/src/schema/rpg.ts",
    "packages/contracts/src/session/view.ts:sessionView -> packages/server/src/domain/sessions/substrate/view.ts",
    "packages/contracts/src/text/trim.ts:clientOnly -> packages/client/src/lib/trim.ts",
    "packages/contracts/src/text/trim.ts:dbOnly -> packages/db/src/query/trim.ts",
    "packages/contracts/src/text/trim.ts:featureOnly -> packages/client/src/features/rpg/lib/trim.ts",
    "packages/contracts/src/text/trim.ts:lower -> packages/server/src/primitives/text/index.ts",
    // two domains' codecs read it and no domain names its area: the shared serde lib (D376)
    "packages/contracts/src/versioned/index.ts:liftForward -> packages/server/src/primitives/serde/lib/versioned.ts",
    "packages/contracts/src/world-info/codec.ts:entryFields -> packages/server/src/domain/world-info/codec/codec.ts",
  ]);
});

// The tool workspaces read contracts as a package does: a function the server and `tooling/` or `scripts/` read has two
// consumer packages and stays shared. The testkit reads through doors a move keeps, so its read keeps nothing: it is
// listed apart, and a function only the server and the testkit read still leaves.
const OUTSIDE = "packages/contracts/src/auth";
const OUTSIDE_TREE = {
  [WORLD]: plantedTsconfig({ lib: LIB, include: ["../*/src", "../../tooling", "../../scripts", "../../tests"] }),
  [`${OUTSIDE}/cookies.ts`]: [
    'export const cookieNameOf = (name: string): string => "orb." + name;',
    "export const bindHostOf = (host: string): string => host.trim();",
    "export const admitFunder = (id: string): string => id.toLowerCase();",
  ].join("\n"),
  [`${DOMAIN}/rpg/cookies.ts`]: [
    reads(FROM_MODULE, { "auth/cookies.ts": ["admitFunder", "bindHostOf", "cookieNameOf"] }),
    "export const rpgCookies = [cookieNameOf('a'), bindHostOf('h'), admitFunder('f')];",
  ].join("\n"),
  "tooling/src/snap/cookies.ts": [
    reads("../../../packages/contracts/src", { "auth/cookies.ts": ["cookieNameOf"] }),
    "export const snapCookie = cookieNameOf('s');",
  ].join("\n"),
  "scripts/bind.ts": [reads("../packages/contracts/src", { "auth/cookies.ts": ["bindHostOf"] }), "export const bound = bindHostOf(' h ');"].join("\n"),
  "tests/support/node/funder.ts": [
    reads("../../../packages/contracts/src", { "auth/cookies.ts": ["admitFunder"] }),
    "export const funder = admitFunder('t');",
  ].join("\n"),
};

test("tooling and scripts readers are consumer packages; a testkit reader is listed apart and keeps nothing", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await lensReport("shapes", await plantedTree(graphTree(OUTSIDE_TREE)));
  expect(
    report.functions
      .map(({ name, packages, home, tests, testkit }) => `${name} ${packages.join()} ${home} tests=${tests.join()} testkit=${testkit.join()}`)
      .toSorted(),
  ).toEqual([
    "admitFunder server package tests= testkit=tests/support/node/funder.ts",
    "bindHostOf scripts,server kit tests= testkit=",
    "cookieNameOf server,tooling kit tests= testkit=",
  ]);
});

// A module `let` two functions assign is one piece of state: an import is a read-only binding, so a writer can never
// leave the module that declares it. The client and the server call the reset, which stays, so the state and the other
// writer, which only the server calls, stay with it.
const VERSIONED = "packages/contracts/src/versioned";
const STATE_TREE = {
  [`${VERSIONED}/index.ts`]: [
    "export let droppedNames: readonly string[] = [];",
    "export function tolerantArray(items: readonly string[]): readonly string[] {\n  droppedNames = [];\n  return items;\n}",
    "export function defineVersionedConfig(version: number): number {\n  droppedNames = [String(version)];\n  return version;\n}",
    // the control: a function that only reads the state still follows its one reader package
    "export const droppedCount = (): number => droppedNames.length;",
  ].join("\n"),
  // the control: state only the server's writers touch keeps nothing, so it leaves with them
  [`${VERSIONED}/seen.ts`]: [
    "export let seenCount = 0;",
    "export function markSeen(): void {\n  seenCount += 1;\n}",
    "export function markRead(): void {\n  seenCount++;\n}",
  ].join("\n"),
  // a compound and an update write are writers too: the client keeps this state, so its writers stay with it
  [`${VERSIONED}/kept.ts`]: [
    "export let keptTotal = 0;",
    "export function addKept(n: number): void {\n  keptTotal += n;\n}",
    "export function bumpKept(): void {\n  keptTotal++;\n}",
  ].join("\n"),
  [`${DOMAIN}/rpg/config.ts`]: [
    reads(FROM_MODULE, {
      "versioned/index.ts": ["defineVersionedConfig", "droppedCount", "tolerantArray"],
      "versioned/seen.ts": ["markRead", "markSeen"],
      "versioned/kept.ts": ["addKept", "bumpKept"],
    }),
    "export const rpgConfig = [defineVersionedConfig(1), tolerantArray([]), droppedCount(), markSeen(), markRead(), addKept(1), bumpKept()];",
  ].join("\n"),
  "packages/client/src/config.ts": [
    reads(FROM_CLIENT, { "versioned/index.ts": ["tolerantArray"], "versioned/kept.ts": ["keptTotal"] }),
    "export const clientConfig = [tolerantArray([]), keptTotal];",
  ].join("\n"),
};

test("a function that assigns a module `let` stays where the state stays", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await lensReport("shapes", await plantedTree(graphTree(STATE_TREE)));
  expect(report.functions.map(({ name, home, keptBy }) => `${name} ${home} ${keptBy.map(keptName).join()}`).toSorted()).toEqual([
    "addKept contracts kept.ts:keptTotal",
    "bumpKept contracts kept.ts:keptTotal",
    "defineVersionedConfig contracts index.ts:droppedNames",
    "droppedCount package ",
    "droppedNames contracts index.ts:defineVersionedConfig,index.ts:tolerantArray",
    "keptTotal contracts kept.ts:addKept,kept.ts:bumpKept",
    "markRead package ",
    "markSeen package ",
    "seenCount package ",
    "tolerantArray contracts index.ts:droppedNames",
  ]);
});

// A caller's share is where it lands, not its home's name: a one-domain function a primitives file reads lands in
// primitives, below the domain door, so what it calls is read from primitives too and lands there with it, never in
// the domain a primitives file cannot import.
const PROSE = "packages/contracts/src/prose";
const LANDING_TREE = {
  [`${PROSE}/index.ts`]: [
    "export const resolveFrom = (text: string): string => text.trim();",
    "export const resolveText = (text: string): string => resolveFrom(text);",
    // the control: a caller that lands in the domain takes what it calls there
    "export const landFrom = (text: string): string => text.toLowerCase();",
    "export const landText = (text: string): string => landFrom(text);",
  ].join("\n"),
  [`${DOMAIN}/rpg/prose.ts`]: [
    reads(FROM_MODULE, { "prose/index.ts": ["landText", "resolveFrom", "resolveText"] }),
    "export const rpgProse = [resolveText('a'), resolveFrom('b'), landText('c')];",
  ].join("\n"),
  "packages/server/src/primitives/prose/read.ts": [reads(FROM_MODULE, { "prose/index.ts": ["resolveText"] }), "export const read = resolveText('p');"].join(
    "\n",
  ),
};

test("what a caller calls is read from where the caller lands", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await lensReport("shapes", await plantedTree(graphTree(LANDING_TREE)));
  expect(report.functions.map(({ name, to }) => `${name} -> ${to ?? ""}`).toSorted()).toEqual([
    "landFrom -> packages/server/src/domain/rpg/substrate/index.ts",
    "landText -> packages/server/src/domain/rpg/substrate/index.ts",
    "resolveFrom -> packages/server/src/primitives/prose/prose.ts",
    "resolveText -> packages/server/src/primitives/prose/prose.ts",
  ]);
});
