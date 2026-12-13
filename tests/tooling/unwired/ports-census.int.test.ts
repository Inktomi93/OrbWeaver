// The ports census in `pnpm unwired shapes` (tooling/src/unwired/graph/ports.ts header): each server-to-server type in
// contracts and the ports-tier file the compose edge that carries it decides. Each planted type is the control for one
// rule.
import { expect, test } from "@orb/testkit/tooling";
import { shapesGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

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
    { getMembership: "GetMembership", readName: "ReadName", countWords: "CountWords", keepSeat: "KeepSeat" },
    "ops/index.ts",
  ),
  [`${DOMAIN}/chat/room.ts`]: `import type { RoomRef } from "${FROM_DOMAIN}/ops/index.ts";\nexport const roomOf = (ref: RoomRef): string => ref.id;`,
  [`${DOMAIN}/regex/service.ts`]: service("regex", { readName: "ReadName" }, "ops/index.ts"),
  [`${DOMAIN}/rpg/service.ts`]: service("rpg", { setPointer: "SetPointer" }, "ops/index.ts"),
  [`${DOMAIN}/rpg/room.ts`]: `import type { RoomRef } from "${FROM_DOMAIN}/ops/index.ts";\nexport const refOf = (id: string): RoomRef => ({ id });`,
  [`${DOMAIN}/character/service.ts`]: service("character", { readCard: "CardPort" }, "preset/ports.ts"),
  [`${DOMAIN}/rpg/context.ts`]: context(
    "RpgContext",
    { getMembership: "GetMembership", readName: "ReadName", countWords: "CountWords", keepSeat: "KeepSeat" },
    "ops/index.ts",
  ),
  [`${DOMAIN}/character/context.ts`]: context("CharacterContext", { readName: "ReadName" }, "ops/index.ts"),
  [`${DOMAIN}/chat/context.ts`]: context("ChatContext", { setPointer: "SetPointer" }, "ops/index.ts"),
  [`${DOMAIN}/preset/context.ts`]: context("PresetContext", { readCard: "CardPort" }, "preset/ports.ts"),
  "packages/client/src/words.ts": `import type { CountWords } from "../../contracts/src/ops/index.ts";\nexport const count: CountWords = (text) => text;`,
  "packages/client/src/seat.ts": `import { SEAT_KEEPER } from "../../contracts/src/ops/index.ts";\nexport const seat = SEAT_KEEPER;`,
  [`${COMPOSE}/root.ts`]: [
    ...["rpg", "character", "chat", "preset"].map(
      (domain) => `import type { ${domain.charAt(0).toUpperCase()}${domain.slice(1)}Context } from "../../domain/${domain}/context.ts";`,
    ),
    ...["chat", "regex", "rpg", "character"].map((domain) => `import { ${domain}Service } from "../../domain/${domain}/service.ts";`),
    "export const rpg: RpgContext = {",
    "  getMembership: chatService.getMembership,",
    "  readName: chatService.readName,",
    "  countWords: chatService.countWords,",
    "  keepSeat: chatService.keepSeat,",
    "};",
    "export const character: CharacterContext = { readName: regexService.readName };",
    "export const chat: ChatContext = { setPointer: rpgService.setPointer };",
    "export const preset: PresetContext = { readCard: characterService.readCard };",
  ].join("\n"),
};

test("each server-to-server contracts type gets the ports-tier file its compose edges decide", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await shapesGraph({ root, ledger: [] }, () => undefined);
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
    "GetMembership packages/server/src/ports/chat.ts [rpg:getMembership <- chat use]",
    "KeepSeat kept-by packages/contracts/src/ops/index.ts:SEAT_KEEPER [rpg:keepSeat <- chat use]",
    // the op's params travel with it: no edge names them
    "MembershipParams packages/server/src/ports/chat.ts []",
    // two providers offer one op: the lower-ranked provider's file, which both reach downward
    "ReadName packages/server/src/ports/regex.ts [character:readName <- regex use; rpg:readName <- chat use]",
    "RoomIdParams reader-moves-first:packages/contracts/src/ops/index.ts:roomIdOf []",
    "RoomRef packages/server/src/ports/chat.ts []",
    "RpgAnswer packages/server/src/ports/rpg.needs.ts []",
    "ScriptCard packages/server/src/ports/regex.ts []",
    "SetPointer refused-edge [chat:setPointer <- rpg refused-until-split]",
    "VisibleRooms packages/server/src/ports/chat.needs.ts []",
  ]);
  // the plan runs in DOMAIN_TIERS order: entities, then rooms, then features
  expect(report.portPlan.moves).toEqual([
    { row: `${CONTRACTS}/ops/index.ts:ReadName`, to: "packages/server/src/ports/regex.ts" },
    { row: `${CONTRACTS}/regex/scripts.ts:ScriptCard`, to: "packages/server/src/ports/regex.ts" },
    { row: `${CONTRACTS}/preset/ports.ts:CardPort`, to: "packages/server/src/ports/preset.needs.ts" },
    { row: `${CONTRACTS}/chat/visible.ts:VisibleRooms`, to: "packages/server/src/ports/chat.needs.ts" },
    { row: `${CONTRACTS}/ops/index.ts:GetMembership`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/ops/index.ts:MembershipParams`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/ops/index.ts:RoomRef`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/rpg/answer.ts:RpgAnswer`, to: "packages/server/src/ports/rpg.needs.ts" },
  ]);
});
