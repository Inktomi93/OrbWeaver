// The compose-edge census in `pnpm unwired shapes` (tooling/src/unwired/graph/compose-edges.ts header): each op a
// compose file hands one server domain from another, judged against DOMAIN_TIERS by who declares the op's type. Each
// planted slot is the control for one verdict, at the tier level and at the band level inside the entities tier.
import { expect, test } from "@orb/testkit/tooling";
import { shapesGraph } from "../../../tooling/src/unwired/index.ts";
import { graphTree } from "./_planted.ts";

const DOMAIN = "packages/server/src/domain";
const COMPOSE = "packages/server/src/entry/compose";
const FROM_COMPOSE = "../../domain";

// A domain that offers `ops`: its own op types in `contract/ops.ts`, and a service of them.
const offers = (domain: string, ops: readonly string[]): Record<string, string> => ({
  [`${DOMAIN}/${domain}/contract/ops.ts`]: ops.map((op) => `export type ${op} = (id: string) => string;`).join("\n"),
  [`${DOMAIN}/${domain}/service.ts`]: [
    `import type { ${ops.join(", ")} } from "./contract/ops.ts";`,
    `export const ${domain.replace("-", "")}Service: { ${ops.map((op) => `readonly ${op.charAt(0).toLowerCase()}${op.slice(1)}: ${op}`).join("; ")} } = {`,
    ...ops.map((op) => `  ${op.charAt(0).toLowerCase()}${op.slice(1)}: (id) => id,`),
    "};",
  ].join("\n"),
});

const TREE = {
  ...offers("chat", ["GetMembership"]),
  ...offers("rpg", ["SetPointer"]),
  ...offers("preset", ["ReadPreset"]),
  ...offers("character", ["ReadCharacter"]),
  ...offers("regex", ["RunRegex"]),
  // no DOMAIN_TIERS row places this folder
  ...offers("glossary", ["ReadWords"]),
  ...offers("search", ["IndexCard"]),
  // stats still sits in one folder, though the table splits its ledger into a base row
  ...offers("stats", ["RecordSpend"]),
  // an event emitter's type lives on a bus, which no domain declares
  "packages/contracts/src/user-bus/index.ts": "export type EmitUserEvent = (userId: string) => void;",
  // preset declares a port of its own that character fills: an implement edge at the same rank
  [`${DOMAIN}/preset/contract/ports.ts`]: "export type CardPort = (id: string) => string;",
  [`${DOMAIN}/rpg/context.ts`]: [
    'import type { GetMembership } from "../chat/contract/ops.ts";',
    "export interface RpgContext {\n  readonly getMembership: GetMembership;\n}",
  ].join("\n"),
  [`${DOMAIN}/chat/context.ts`]: [
    'import type { SetPointer } from "../rpg/contract/ops.ts";',
    'import type { ReadWords } from "../glossary/contract/ops.ts";',
    'import type { RecordSpend } from "../stats/contract/ops.ts";',
    'import type { EmitUserEvent } from "../../../../contracts/src/user-bus/index.ts";',
    "export interface ChatContext {\n  readonly setPointer: SetPointer;\n  readonly readWords: ReadWords;\n  readonly recordSpend: RecordSpend;\n  readonly emitUserEvent: EmitUserEvent;\n  readonly roomId: string;\n}",
  ].join("\n"),
  [`${DOMAIN}/preset/context.ts`]: [
    'import type { CardPort } from "./contract/ports.ts";',
    'import type { SetPointer } from "../rpg/contract/ops.ts";',
    "export interface PresetContext {\n  readonly readCard: CardPort;\n  readonly setPointer: SetPointer;\n}",
  ].join("\n"),
  [`${DOMAIN}/character/context.ts`]: [
    'import type { ReadPreset } from "../preset/contract/ops.ts";',
    'import type { RunRegex } from "../regex/contract/ops.ts";',
    'import type { EmitUserEvent } from "../../../../contracts/src/user-bus/index.ts";',
    "export interface CharacterContext {\n  readonly readPreset: ReadPreset;\n  readonly runRegex: RunRegex;\n  readonly emitUserEvent: EmitUserEvent;\n}",
  ].join("\n"),
  [`${DOMAIN}/regex/context.ts`]: [
    'import type { ReadCharacter } from "../character/contract/ops.ts";',
    "export interface RegexContext {\n  readonly readCharacter: ReadCharacter;\n}",
  ].join("\n"),
  [`${COMPOSE}/root.ts`]: [
    'import type { RpgContext } from "../../domain/rpg/context.ts";',
    'import type { ChatContext } from "../../domain/chat/context.ts";',
    'import type { PresetContext } from "../../domain/preset/context.ts";',
    'import type { CharacterContext } from "../../domain/character/context.ts";',
    'import type { RegexContext } from "../../domain/regex/context.ts";',
    ...["chat", "rpg", "preset", "character", "regex", "glossary", "search", "stats"].map(
      (domain) => `import { ${domain.replace("-", "")}Service } from "${FROM_COMPOSE}/${domain}/service.ts";`,
    ),
    "export const rpg: RpgContext = { getMembership: chatService.getMembership };",
    "export const chat: ChatContext = {",
    "  setPointer: rpgService.setPointer,",
    "  readWords: glossaryService.readWords,",
    "  recordSpend: statsService.recordSpend,",
    // a lower domain's bus answering a higher emitter is no event a higher domain listens to
    "  emitUserEvent: regexService.runRegex,",
    // a plain id from another domain's service is data handed through, no edge
    "  roomId: rpgService.setPointer('room'),",
    "};",
    "export const preset: PresetContext = { readCard: characterService.readCharacter, setPointer: rpgService.setPointer };",
    "export const character: CharacterContext = { readPreset: presetService.readPreset, runRegex: regexService.runRegex, emitUserEvent: searchService.indexCard };",
    "export const regex: RegexContext = { readCharacter: characterService.readCharacter };",
  ].join("\n"),
};

test("each cross-domain op compose hands over is judged against the tier table at tier and band depth", { timeout: 120_000 }, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(TREE));
  const report = await shapesGraph({ root, ledger: [] }, () => undefined);
  expect(report.composeScope).toBe("whole merged program: 1 compose files");
  expect(
    report.composeEdges
      .map(({ slot, provider, tiers, verdict, awaits }) => `${slot} <- ${provider} ${tiers} ${verdict}${awaits.length > 0 ? ` ${awaits.join()}` : ""}`)
      .toSorted(),
  ).toEqual([
    "character:emitUserEvent <- search entities/1 -> entities/1 event",
    // a lower band of the entities tier into a higher one, and back
    "character:readPreset <- preset entities/1 -> entities/1 refused-same-rank",
    "character:runRegex <- regex entities/0 -> entities/1 use",
    "chat:emitUserEvent <- regex entities/0 -> rooms/0 refused-event",
    "chat:readWords <- glossary glossary (unplaced) -> rooms/0 unplaced",
    // the ledger op would pass from the base row the table splits stats into
    "chat:recordSpend <- stats aggregators/0 -> rooms/0 refused-until-split stats/write/",
    // a feature's op would pass into chat's turn rows, never into its rooms remainder
    "chat:setPointer <- rpg features/0 -> rooms/0 refused-until-split chat/assembly/,chat/memory/,chat/engine/,chat/verbs/compaction.ts,chat/verbs/memory-search.ts,chat/verbs/memory-strikes.ts,chat/verbs/turn.ts",
    "preset:readCard <- character entities/1 -> entities/1 implement",
    // no split of preset or rpg makes a feature's op lawful in an entity
    "preset:setPointer <- rpg features/0 -> entities/1 refused-upward",
    "regex:readCharacter <- character entities/1 -> entities/0 refused-upward",
    "rpg:getMembership <- chat rooms/0 -> features/0 use",
  ]);
});
