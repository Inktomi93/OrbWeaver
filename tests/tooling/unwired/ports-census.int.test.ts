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
    // a staying contracts value reads it: it stays with that value
    "export type KeepSeat = (id: string) => string;",
    "export const SEAT_KEEPER: KeepSeat | null = null;",
    // two domains read it and no edge carries it
    "export interface RoomRef {\n  readonly id: string;\n}",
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
    "GetMembership packages/server/src/ports/chat.ts [rpg:getMembership <- chat use]",
    "KeepSeat kept-by packages/contracts/src/ops/index.ts:SEAT_KEEPER [rpg:keepSeat <- chat use]",
    // the op's params travel with it: no edge names them
    "MembershipParams packages/server/src/ports/chat.ts []",
    "ReadName needs-ruling packages/server/src/ports/chat.ts | packages/server/src/ports/regex.ts [character:readName <- regex use; rpg:readName <- chat use]",
    "RoomRef needs-ruling chat | rpg []",
    "SetPointer refused-edge [chat:setPointer <- rpg refused-until-split]",
  ]);
  // the plan runs in DOMAIN_TIERS order: an entity's needs before a room's ops
  expect(report.portPlan.moves).toEqual([
    { row: `${CONTRACTS}/preset/ports.ts:CardPort`, to: "packages/server/src/ports/preset.needs.ts" },
    { row: `${CONTRACTS}/ops/index.ts:GetMembership`, to: "packages/server/src/ports/chat.ts" },
    { row: `${CONTRACTS}/ops/index.ts:MembershipParams`, to: "packages/server/src/ports/chat.ts" },
  ]);
});
