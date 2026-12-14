// The ports census in `pnpm unwired all --lenses=shapes` (tooling/src/unwired/graph/ports.ts header): each server-to-server type in
// contracts and the ports-tier file the compose edge that carries it decides. Each planted type is the control for one
// rule.
import { expect, test } from "@orb/testkit/tooling";

import { graphTree, lensReport } from "./_planted.ts";

const CONTRACTS = "packages/contracts/src";
const DOMAIN = "packages/server/src/domain";
const COMPOSE = "packages/server/src/entry/compose";
const FROM_DOMAIN = "../../../../contracts/src";

// A domain service whose ops are typed by contracts types.
const service = (domain: string, ops: Readonly<Record<string, string>>, from: string): string =>
  [
    `import type { ${Object.values(ops).join(", ")} } from "${FROM_DOMAIN}/${from}";`,
    `export const ${domain}Service: { ${Object.entries(ops)
      .map(([op, type]) => `readonly ${op}: ${type}`)
      .join("; ")} } = {`,
    ...Object.keys(ops).map((op) => `  ${op}: () => "",`),
    "};",
  ].join("\n");

// A domain context whose slots are typed by contracts types.
const context = (name: string, slots: Readonly<Record<string, string>>, from: string): string =>
  [
    `import type { ${[...new Set(Object.values(slots))].join(", ")} } from "${FROM_DOMAIN}/${from}";`,
    `export interface ${name} {\n${Object.entries(slots)
      .map(([slot, type]) => `  readonly ${slot}: ${type};`)
      .join("\n")}\n}`,
  ].join("\n");

const TREE = {
  [`${CONTRACTS}/ops/index.ts`]: [
    // chat offers it to rpg, which ranks above: a use, chat's own op
    "export interface MembershipParams {\n  readonly roomId: string;\n}",
    "export type GetMembership = (params: MembershipParams) => string;",
    // two providers offer it on two use edges: two files, a ruling
    "export type ReadName = (id: string) => string;",
    // rpg offers it to chat, which ranks below: the tier table refuses the edge
    "export type SetPointer = (id: string) => string;",
    // the client reads it too: wire, never a port
    "export type CountWords = (text: string) => string;",
    // a contracts value the client and the server read stays, and keeps it
    "export type KeepSeat = (id: string) => string;",
    "export const SEAT_KEEPER: KeepSeat | null = null;",
    // two domains read it, no edge carries it and its area names no domain: the lowest reader's
    "export interface RoomRef {\n  readonly id: string;\n}",
    // a contracts function that leaves for chat reads it: it waits for that function
    "export interface RoomIdParams {\n  readonly roomId: string;\n}",
    "export const roomIdOf = (params: RoomIdParams): string => params.roomId;",
    // one domain reads it: no port, its reader's own type
    "export interface ChatOnly {\n  readonly id: string;\n}",
    // chat offers it to regex and character, both below: the refused use inverts into the lowest consumer's need
    "export type RequireHost = (id: string) => string;",
    // chat offers it to rpg above and to regex and world-info below, tied: regex's need by name, which rpg reaches
    "export type RequireMember = (id: string) => string;",
    // preset offers it to character at the same rank: the refused use inverts into character's need
    "export type ReadConfig = (id: string) => string;",
    // regex offers its own emit op to chat above it: a use, regex's own op
    "export type EmitNote = (id: string) => string;",
    // rpg and buddy tie at the bottom with no ruling
    "export interface Tied {\n  readonly id: string;\n}",
  ].join("\n"),
  // a ruled tie takes the file the ruling names
  [`${CONTRACTS}/role-clients/index.ts`]: "export interface StructuredOptions {\n  readonly id: string;\n}",
  // regex owns it and reads it not at all, but ranks below every reader: regex's own op
  [`${CONTRACTS}/regex/owned.ts`]: "export interface OwnedBelow {\n  readonly id: string;\n}",
  [`${DOMAIN}/rpg/tied.ts`]: [
    `import type { Tied } from "${FROM_DOMAIN}/ops/index.ts";`,
    `import type { StructuredOptions } from "${FROM_DOMAIN}/role-clients/index.ts";`,
    `import type { OwnedBelow } from "${FROM_DOMAIN}/regex/owned.ts";`,
    "export const rpgTied = (tied: Tied, options: StructuredOptions, owned: OwnedBelow): string => tied.id + options.id + owned.id;",
  ].join("\n"),
  [`${DOMAIN}/buddy/tied.ts`]: [
    `import type { Tied } from "${FROM_DOMAIN}/ops/index.ts";`,
    `import type { StructuredOptions } from "${FROM_DOMAIN}/role-clients/index.ts";`,
    `import type { OwnedBelow } from "${FROM_DOMAIN}/regex/owned.ts";`,
    "export const buddyTied = (tied: Tied, options: StructuredOptions, owned: OwnedBelow): string => tied.id + options.id + owned.id;",
  ].join("\n"),
  // regex owns it and every other reader ranks above: regex's own op
  [`${CONTRACTS}/regex/scripts.ts`]: "export interface ScriptCard {\n  readonly body: string;\n}",
  // rpg owns it and its other reader ranks below: a lower reader can only implement it, rpg's need
  [`${CONTRACTS}/rpg/answer.ts`]: "export interface RpgAnswer {\n  readonly text: string;\n}",
  // chat owns it, regex reads from below and rpg from above: one needs file serves both
  [`${CONTRACTS}/chat/visible.ts`]: "export interface VisibleRooms {\n  readonly ids: readonly string[];\n}",
  [`${DOMAIN}/chat/reads.ts`]: [
    `import type { ScriptCard } from "${FROM_DOMAIN}/regex/scripts.ts";`,
    `import type { RpgAnswer } from "${FROM_DOMAIN}/rpg/answer.ts";`,
    `import type { VisibleRooms } from "${FROM_DOMAIN}/chat/visible.ts";`,
    `import type { ChatOnly } from "${FROM_DOMAIN}/ops/index.ts";`,
    `import { roomIdOf, SEAT_KEEPER } from "${FROM_DOMAIN}/ops/index.ts";`,
    "export const chatReads = (card: ScriptCard, answer: RpgAnswer, rooms: VisibleRooms, only: ChatOnly): string => card.body + answer.text + rooms.ids.join() + only.id + roomIdOf({ roomId: 'r' }) + String(SEAT_KEEPER);",
  ].join("\n"),
  [`${DOMAIN}/regex/reads.ts`]: [
    `import type { ScriptCard } from "${FROM_DOMAIN}/regex/scripts.ts";`,
    `import type { VisibleRooms } from "${FROM_DOMAIN}/chat/visible.ts";`,
    "export const regexReads = (card: ScriptCard, rooms: VisibleRooms): string => card.body + rooms.ids.join();",
  ].join("\n"),
  [`${DOMAIN}/rpg/reads.ts`]: [
    `import type { RpgAnswer } from "${FROM_DOMAIN}/rpg/answer.ts";`,
    `import type { VisibleRooms } from "${FROM_DOMAIN}/chat/visible.ts";`,
    "export const rpgReads = (answer: RpgAnswer, rooms: VisibleRooms): string => answer.text + rooms.ids.join();",
  ].join("\n"),
  // preset declares a port character fills: an implement, preset's need
  [`${CONTRACTS}/preset/ports.ts`]: "export type CardPort = (id: string) => string;",
  [`${DOMAIN}/chat/service.ts`]: service(
    "chat",
    {
      getMembership: "GetMembership",
      readName: "ReadName",
      countWords: "CountWords",
      keepSeat: "KeepSeat",
      requireHost: "RequireHost",
      requireMember: "RequireMember",
    },
    "ops/index.ts",
  ),
  [`${DOMAIN}/preset/service.ts`]: service("preset", { readConfig: "ReadConfig" }, "ops/index.ts"),
  [`${DOMAIN}/chat/room.ts`]: `import type { RoomRef } from "${FROM_DOMAIN}/ops/index.ts";\nexport const roomOf = (ref: RoomRef): string => ref.id;`,
  [`${DOMAIN}/regex/service.ts`]: service("regex", { readName: "ReadName", emitNote: "EmitNote" }, "ops/index.ts"),
  [`${DOMAIN}/rpg/service.ts`]: service("rpg", { setPointer: "SetPointer" }, "ops/index.ts"),
  [`${DOMAIN}/rpg/room.ts`]: `import type { RoomRef } from "${FROM_DOMAIN}/ops/index.ts";\nexport const refOf = (id: string): RoomRef => ({ id });`,
  [`${DOMAIN}/character/service.ts`]: service("character", { readCard: "CardPort" }, "preset/ports.ts"),
  [`${DOMAIN}/rpg/context.ts`]: context(
    "RpgContext",
    { getMembership: "GetMembership", readName: "ReadName", countWords: "CountWords", keepSeat: "KeepSeat", requireMember: "RequireMember" },
    "ops/index.ts",
  ),
  [`${DOMAIN}/world-info/context.ts`]: context("WorldInfoContext", { requireMember: "RequireMember" }, "ops/index.ts"),
  [`${DOMAIN}/character/context.ts`]: context(
    "CharacterContext",
    { readName: "ReadName", requireHost: "RequireHost", readConfig: "ReadConfig" },
    "ops/index.ts",
  ),
  [`${DOMAIN}/regex/context.ts`]: context("RegexContext", { requireHost: "RequireHost", requireMember: "RequireMember" }, "ops/index.ts"),
  [`${DOMAIN}/chat/context.ts`]: context("ChatContext", { setPointer: "SetPointer", emitNote: "EmitNote" }, "ops/index.ts"),
  [`${DOMAIN}/preset/context.ts`]: context("PresetContext", { readCard: "CardPort" }, "preset/ports.ts"),
  "packages/client/src/words.ts": `import type { CountWords } from "../../contracts/src/ops/index.ts";\nexport const count: CountWords = (text) => text;`,
  "packages/client/src/seat.ts": `import { SEAT_KEEPER } from "../../contracts/src/ops/index.ts";\nexport const seat = SEAT_KEEPER;`,
  [`${COMPOSE}/root.ts`]: [
    ...["rpg", "character", "chat", "preset", "regex"].map(
      (domain) => `import type { ${domain.charAt(0).toUpperCase()}${domain.slice(1)}Context } from "../../domain/${domain}/context.ts";`,
    ),
    'import type { WorldInfoContext } from "../../domain/world-info/context.ts";',
    ...["chat", "regex", "rpg", "character", "preset"].map((domain) => `import { ${domain}Service } from "../../domain/${domain}/service.ts";`),
    "export const rpg: RpgContext = {",
    "  getMembership: chatService.getMembership,",
    "  readName: chatService.readName,",
    "  countWords: chatService.countWords,",
    "  keepSeat: chatService.keepSeat,",
    "  requireMember: chatService.requireMember,",
    "};",
    "export const worldInfo: WorldInfoContext = { requireMember: chatService.requireMember };",
    "export const character: CharacterContext = {",
    "  readName: regexService.readName,",
    "  requireHost: chatService.requireHost,",
    "  readConfig: presetService.readConfig,",
    "};",
    "export const regex: RegexContext = { requireHost: chatService.requireHost, requireMember: chatService.requireMember };",
    "export const chat: ChatContext = { setPointer: rpgService.setPointer, emitNote: regexService.emitNote };",
    "export const preset: PresetContext = { readCard: characterService.readCard };",
  ].join("\n"),
};

test("each server-to-server contracts type gets the ports-tier file its compose edges decide", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await lensReport("shapes", root);
  expect(
    report.ports
      .map(
        ({ name, to, blockedBy, options, edges }) =>
          `${name} ${to ?? blockedBy ?? ""}${options.length > 0 ? ` ${options.join(" | ")}` : ""} [${edges.join("; ")}]`,
      )
      .toSorted(),
  ).toEqual([
    "CardPort packages/server/src/ports/preset.needs.ts [preset:readCard <- character implement]",
    "ChatOnly one-reader packages/server/src/domain/chat/contract/ops.ts []",
    "EmitNote packages/server/src/ports/regex.ts [chat:emitNote <- regex use]",
    "GetMembership packages/server/src/ports/chat.ts [rpg:getMembership <- chat use]",
    "KeepSeat kept-by packages/contracts/src/ops/index.ts:SEAT_KEEPER [rpg:keepSeat <- chat use]",
    // the op's params travel with it: no edge names them
    "MembershipParams packages/server/src/ports/chat.ts []",
    "OwnedBelow packages/server/src/ports/regex.ts []",
    "ReadConfig packages/server/src/ports/character.needs.ts [character:readConfig <- preset refused-same-rank]",
    // two providers offer one op: the lower-ranked provider's file, which both reach downward
    "ReadName packages/server/src/ports/regex.ts [character:readName <- regex use; rpg:readName <- chat use]",
    "RequireHost packages/server/src/ports/regex.needs.ts [character:requireHost <- chat refused-upward; regex:requireHost <- chat refused-upward]",
    "RequireMember packages/server/src/ports/regex.needs.ts [regex:requireMember <- chat refused-upward; rpg:requireMember <- chat use; world-info:requireMember <- chat refused-upward]",
    "RoomIdParams reader-moves-first:packages/contracts/src/ops/index.ts:roomIdOf []",
    "RoomRef packages/server/src/ports/chat.ts []",
    "RpgAnswer packages/server/src/ports/rpg.needs.ts []",
    "ScriptCard packages/server/src/ports/regex.ts []",
    "SetPointer refused-edge [chat:setPointer <- rpg refused-until-split]",
    "StructuredOptions packages/server/src/ports/refinery.ts []",
    "Tied needs-ruling buddy | rpg []",
    "VisibleRooms packages/server/src/ports/chat.needs.ts []",
  ]);
  // the plan runs in DOMAIN_TIERS order: entities, then rooms, then features
  expect(report.portPlan.moves).toEqual([
    { row: `${CONTRACTS}/ops/index.ts:RequireHost`, to: "packages/server/src/ports/regex.needs.ts" },
    { row: `${CONTRACTS}/ops/index.ts:RequireMember`, to: "packages/server/src/ports/regex.needs.ts" },
    { row: `${CONTRACTS}/ops/index.ts:EmitNote`, to: "packages/server/src/ports/regex.ts" },
    { row: `${CONTRACTS}/ops/index.ts:ReadName`, to: "packages/server/src/ports/regex.ts" },
    { row: `${CONTRACTS}/regex/owned.ts:OwnedBelow`, to: "packages/server/src/ports/regex.ts" },
    { row: `${CONTRACTS}/regex/scripts.ts:ScriptCard`, to: "packages/server/src/ports/regex.ts" },
    { row: `${CONTRACTS}/ops/index.ts:ReadConfig`, to: "packages/server/src/ports/character.needs.ts" },
    { row: `${CONTRACTS}/preset/ports.ts:CardPort`, to: "packages/server/src/ports/preset.needs.ts" },
    { row: `${CONTRACTS}/chat/visible.ts:VisibleRooms`, to: "packages/server/src/ports/chat.needs.ts" },
    { row: `${CONTRACTS}/ops/index.ts:GetMembership`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/ops/index.ts:MembershipParams`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/ops/index.ts:RoomRef`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/role-clients/index.ts:StructuredOptions`, to: "packages/server/src/ports/refinery.ts" },
    { row: `${CONTRACTS}/rpg/answer.ts:RpgAnswer`, to: "packages/server/src/ports/rpg.needs.ts" },
  ]);
});

// Server-only types that read each other, which nothing outside the server and no staying contracts declaration reads:
// none keeps another in contracts, so each loop is planned as one group from every member's readers.
const CYCLE_TREE = {
  [`${CONTRACTS}/chat/membership.ts`]: [
    // chat and rpg read the first, chat alone the second: the second goes where the first does
    "export interface ChatMembership {\n  readonly resource: ChatResource;\n  readonly id: string;\n}",
    "export interface ChatResource {\n  readonly owner: ChatMembership;\n}",
    // chat reads one and rpg the other: the loop's readers are chat and rpg, so the pair is chat's to offer upward
    "export interface ParticipantRoleState {\n  readonly admitted: AdmittedMembership;\n}",
    "export interface AdmittedMembership {\n  readonly role: ParticipantRoleState;\n}",
    // chat alone reads the loop: chat's own types
    "export interface ToolExecutionData {\n  readonly step: ToolStep;\n}",
    "export interface ToolStep {\n  readonly data: ToolExecutionData;\n}",
    // the control: a contracts value the client and the server read stays, and holds the loop it reads
    "export interface KeptLoop {\n  readonly peer: KeptPeer;\n}",
    "export interface KeptPeer {\n  readonly loop: KeptLoop;\n}",
    "export const LOOP_KEEPER: KeptLoop | null = null;",
    // a one-way chain is no loop: chat alone reads the head, which stays chat's own
    "export interface ChainHead {\n  readonly tail: ChainTail;\n}",
    "export interface ChainTail {\n  readonly id: string;\n}",
  ].join("\n"),
  [`${DOMAIN}/chat/members.ts`]: [
    `import type { ChainHead, ChatMembership, ChatResource, KeptPeer, ParticipantRoleState, ToolExecutionData } from "${FROM_DOMAIN}/chat/membership.ts";`,
    "export const tailOf = (head: ChainHead): unknown => head.tail;",
    "export const memberOf = (resource: ChatResource): ChatMembership => resource.owner;",
    "export const roleOf = (state: ParticipantRoleState): unknown => state.admitted;",
    "export const stepOf = (data: ToolExecutionData): unknown => data.step;",
    "export const peerOf = (peer: KeptPeer): unknown => peer.loop;",
    `import { LOOP_KEEPER } from "${FROM_DOMAIN}/chat/membership.ts";`,
    "export const keeperOf = (): unknown => LOOP_KEEPER;",
  ].join("\n"),
  [`${DOMAIN}/rpg/members.ts`]: [
    `import type { AdmittedMembership, ChainTail, ChatMembership, KeptPeer } from "${FROM_DOMAIN}/chat/membership.ts";`,
    "export const chainOf = (tail: ChainTail): string => tail.id;",
    "export const seatOf = (member: ChatMembership): string => member.id;",
    "export const admittedOf = (admitted: AdmittedMembership): unknown => admitted.role;",
    "export const peerOf = (peer: KeptPeer): unknown => peer.loop;",
  ].join("\n"),
  "packages/client/src/loop.ts": `import { LOOP_KEEPER } from "../../contracts/src/chat/membership.ts";\nexport const loop = LOOP_KEEPER;`,
};

test("server-only types that only read each other plan out together; none keeps another with no anchor", { timeout: 120_000 }, async ({ plantedTree }) => {
  const report = await lensReport("shapes", await plantedTree(graphTree(CYCLE_TREE)));
  expect(
    report.ports.map(({ name, to, blockedBy, options }) => `${name} ${to ?? blockedBy ?? ""}${options.length > 0 ? ` ${options.join(" | ")}` : ""}`).toSorted(),
  ).toEqual([
    "AdmittedMembership packages/server/src/ports/chat.ts",
    "ChainHead one-reader packages/server/src/domain/chat/contract/membership.ts",
    `ChainTail kept-by ${CONTRACTS}/chat/membership.ts:ChainHead`,
    "ChatMembership packages/server/src/ports/chat.ts",
    "ChatResource packages/server/src/ports/chat.ts",
    `KeptLoop kept-by ${CONTRACTS}/chat/membership.ts:KeptPeer | ${CONTRACTS}/chat/membership.ts:LOOP_KEEPER`,
    `KeptPeer kept-by ${CONTRACTS}/chat/membership.ts:KeptLoop`,
    "ParticipantRoleState packages/server/src/ports/chat.ts",
    "ToolExecutionData one-reader packages/server/src/domain/chat/contract/membership.ts",
    "ToolStep one-reader packages/server/src/domain/chat/contract/membership.ts",
  ]);
});
