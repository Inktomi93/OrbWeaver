// The compose-edge census in `pnpm unwired all --lenses=shapes` (tooling/src/unwired/scans/shapes/compose-edges.ts header): each op a
// compose file hands one server domain from another, judged against DOMAIN_TIERS by who declares the op's type. Each
// planted slot is the control for one verdict, at the tier level and at the band level inside the entities tier.
import { expect, test } from "@orb/testkit/tooling";

import { graphTree, lensReport } from "./_planted.ts";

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
  // the spend ledger sits in the base tier, under chat
  ...offers("spend", ["RecordSpend"]),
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
    'import type { RecordSpend } from "../spend/contract/ops.ts";',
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
    ...["chat", "rpg", "preset", "character", "regex", "glossary", "search", "spend"].map(
      (domain) => `import { ${domain.replace("-", "")}Service } from "${FROM_COMPOSE}/${domain}/service.ts";`,
    ),
    "export const rpg: RpgContext = { getMembership: chatService.getMembership };",
    "export const chat: ChatContext = {",
    "  setPointer: rpgService.setPointer,",
    "  readWords: glossaryService.readWords,",
    "  recordSpend: spendService.recordSpend,",
    // a lower domain's own emit op, which the higher emitter uses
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
  const report = await lensReport("shapes", root);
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
    "chat:emitUserEvent <- regex entities/0 -> rooms/0 use",
    "chat:readWords <- glossary glossary (unplaced) -> rooms/0 unplaced",
    "chat:recordSpend <- spend base/0 -> rooms/0 use",
    // a feature's op would pass into chat's turn rows, never into its rooms remainder
    "chat:setPointer <- rpg features/0 -> rooms/0 refused-until-split chat/assembly/,chat/memory/,chat/engine/,chat/verbs/compaction.ts,chat/verbs/memory-search.ts,chat/verbs/memory-strikes.ts,chat/verbs/turn.ts",
    "preset:readCard <- character entities/1 -> entities/1 implement",
    // no split of preset or rpg makes a feature's op lawful in an entity
    "preset:setPointer <- rpg features/0 -> entities/1 refused-upward",
    "regex:readCharacter <- character entities/1 -> entities/0 refused-upward",
    "rpg:getMembership <- chat rooms/0 -> features/0 use",
  ]);
});

// preset's need in the ports tier, `ports/preset.needs.ts`, filled into preset from below, beside and above, and used by
// three other domains, each through a provider below it: only a user preset ranks strictly below may import the need.
const NEEDS_FILE = "packages/server/src/ports/preset.needs.ts";
const FROM_DOMAIN_TO_PORTS = "../../ports/preset.needs.ts";
const needService = (domain: string): string =>
  [
    `import type { CardNeed } from "${FROM_DOMAIN_TO_PORTS}";`,
    `export const ${domain}Service: { readonly readCard: CardNeed } = { readCard: (id) => id };`,
  ].join("\n");
const needContext = (name: string, slots: readonly string[]): string =>
  [
    `import type { CardNeed } from "${FROM_DOMAIN_TO_PORTS}";`,
    `export interface ${name} {\n${slots.map((slot) => `  readonly ${slot}: CardNeed;`).join("\n")}\n}`,
  ].join("\n");

const NEED_TREE = {
  [NEEDS_FILE]: "export type CardNeed = (id: string) => string;",
  ...Object.fromEntries(["character", "spend", "rpg"].map((domain) => [`${DOMAIN}/${domain}/service.ts`, needService(domain)])),
  [`${DOMAIN}/preset/context.ts`]: needContext("PresetContext", ["fromBelow", "fromBeside", "fromAbove"]),
  ...Object.fromEntries(
    [
      ["regex", "RegexContext"],
      ["character", "CharacterContext"],
      ["rpg", "RpgContext"],
    ].map(([domain = "", name = ""]) => [`${DOMAIN}/${domain}/context.ts`, needContext(name, ["readCard"])]),
  ),
  [`${COMPOSE}/root.ts`]: [
    ...["preset", "regex", "character", "rpg"].map(
      (domain) => `import type { ${domain.charAt(0).toUpperCase()}${domain.slice(1)}Context } from "${FROM_COMPOSE}/${domain}/context.ts";`,
    ),
    ...["character", "spend", "rpg"].map((domain) => `import { ${domain}Service } from "${FROM_COMPOSE}/${domain}/service.ts";`),
    "export const preset: PresetContext = { fromBelow: spendService.readCard, fromBeside: characterService.readCard, fromAbove: rpgService.readCard };",
    "export const regex: RegexContext = { readCard: spendService.readCard };",
    "export const character: CharacterContext = { readCard: spendService.readCard };",
    "export const rpg: RpgContext = { readCard: spendService.readCard };",
  ].join("\n"),
};

test("a use of another domain's need is refused unless the need's owner ranks strictly below the user; a fill passes at any rank", {
  timeout: 120_000,
}, async ({ plantedTree }) => {
  const root = await plantedTree(graphTree(NEED_TREE));
  const report = await lensReport("shapes", root);
  expect(
    report.composeEdges
      .map(({ slot, provider, tiers, verdict, need }) => `${slot} <- ${provider} ${tiers} ${verdict}${need === null ? "" : ` ${need.file} ${need.tiers}`}`)
      .toSorted(),
  ).toEqual([
    "character:readCard <- spend base/0 -> entities/1 refused-upward-need packages/server/src/ports/preset.needs.ts entities/1 -> entities/1",
    "preset:fromAbove <- rpg features/0 -> entities/1 implement",
    "preset:fromBelow <- spend base/0 -> entities/1 implement",
    "preset:fromBeside <- character entities/1 -> entities/1 implement",
    "regex:readCard <- spend base/0 -> entities/0 refused-upward-need packages/server/src/ports/preset.needs.ts entities/1 -> entities/0",
    "rpg:readCard <- spend base/0 -> features/0 use",
  ]);
});
