// Every state tool's input is one object of named fields, built by the planes' own constrainers: on one write group
// each tool's schema is byte-identical to its plane's entry in the constrained extraction schema, and on several groups
// `update_party` takes a batch whose entries are the per-group branches. A batch call folds, drops and records entry by
// entry, exactly as the same writes sent as separate calls, and one bad entry never makes its good siblings unusable.
// Each structured shape describes `update_party` as the grammar it sends addresses it.
// @subject packages/server/src/domain/rpg/substrate/extraction.ts
// @subject packages/server/src/domain/rpg/substrate/extraction-prompt.ts

import type { ExtractionRefs, RpgToolCall } from "@orb/contracts/rpg";
import { rpgExtractionSchema, rpgGameConfigSchema } from "@orb/contracts/rpg";
import { projectJsonSchema } from "@orb/kit/json-schema";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import {
  constrainExtractionSchema,
  isUsableToolCall,
  recordToolCalls,
  strippedToolCallKeys,
  toolCallsToExtraction,
} from "#server/domain/rpg/substrate/extraction.ts";
import { buildStructuredRoundTools, buildToolRoundWireTools } from "#server/domain/rpg/substrate/extraction-prompt.ts";

const ONE_GROUP: ExtractionRefs = {
  actorRefs: ["player", "Mira"],
  trackerWriteGroups: [{ targetRefs: ["player", "Mira"], deltaKeys: ["grit"], setKeys: ["mood"] }],
  gameTrackerKeys: { deltaKeys: ["doom"], setKeys: ["omen"] },
  conditionNames: ["Bleeding"],
  establishScene: { location: true, timeOfDay: true, presentCast: true },
};

const TWO_GROUPS: ExtractionRefs = {
  ...ONE_GROUP,
  trackerWriteGroups: [
    { targetRefs: ["player"], deltaKeys: ["grit"], setKeys: [] },
    { targetRefs: ["Mira"], deltaKeys: [], setKeys: ["mood"] },
  ],
};

/** Each wire tool and the extraction plane whose entry it offers: `update_scene` is the plane itself, the rest an entry. */
const TOOL_PLANES = [
  { tool: "update_party", plane: "party", entry: true },
  { tool: "update_inventory", plane: "inventory", entry: true },
  { tool: "update_scene", plane: "scene", entry: false },
  { tool: "set_tracker", plane: "trackers", entry: true },
  { tool: "upsert_quest", plane: "quests", entry: true },
  { tool: "add_journal_entry", plane: "journal", entry: true },
] as const;

const objectNode = z.looseObject({ properties: z.record(z.string(), z.unknown()) });

function wireTools(refs: ExtractionRefs): ReadonlyMap<string, Record<string, unknown>> {
  const tools = buildToolRoundWireTools(refs, rpgGameConfigSchema.parse({}), {});
  return new Map(tools.map((tool) => [tool.name, tool.inputSchema]));
}

function planeEntry(refs: ExtractionRefs, plane: string, entry: boolean): unknown {
  const node = objectNode.parse(constrainExtractionSchema(projectJsonSchema(rpgExtractionSchema), refs)).properties[plane];
  return entry ? z.object({ items: z.unknown() }).parse(node).items : node;
}

/** The Messages API's tool contract: `input_schema.type` is `"object"` and no union stands at the root. */
function vendorAcceptsRoot(schema: Record<string, unknown>): boolean {
  return schema["type"] === "object" && !("oneOf" in schema) && !("anyOf" in schema) && !("allOf" in schema);
}

test("on one write group every state tool's input is byte-identical to its plane's entry in the constrained extraction schema", () => {
  const tools = wireTools(ONE_GROUP);
  for (const { tool, plane, entry } of TOOL_PLANES) {
    expect(JSON.stringify(tools.get(tool)), tool).toBe(JSON.stringify(planeEntry(ONE_GROUP, plane, entry)));
  }
  // The flat entry, stated: an object root whose target and tracker keys are this call's refs.
  expect(tools.get("update_party")).toMatchObject({
    type: "object",
    properties: {
      targetRef: { enum: ["player", "Mira"] },
      trackerDeltas: { items: { properties: { key: { enum: ["grit"] } } } },
      trackerSets: { items: { properties: { key: { enum: ["mood"] } } } },
    },
  });
  expect(tools.get("update_party")).not.toHaveProperty("properties.party");
});

test("on two write groups update_party takes a batch of per-group branches under an object root, and the other tools keep their plane's entry", () => {
  const tools = wireTools(TWO_GROUPS);
  const party = tools.get("update_party");
  expect(party).toMatchObject({
    type: "object",
    required: ["party"],
    properties: {
      party: {
        type: "array",
        minItems: 1,
        items: {
          anyOf: [
            { properties: { targetRef: { enum: ["player"] }, trackerDeltas: { items: { properties: { key: { enum: ["grit"] } } } } } },
            { properties: { targetRef: { enum: ["Mira"] }, trackerSets: { items: { properties: { key: { enum: ["mood"] } } } } } },
          ],
        },
      },
    },
  });
  // The branch pinning survives: the player's branch offers no state arm, Mira's no resource arm.
  expect(party).not.toHaveProperty("properties.party.items.anyOf.0.properties.trackerSets");
  expect(party).not.toHaveProperty("properties.party.items.anyOf.1.properties.trackerDeltas");
  for (const [name, schema] of tools) {
    expect(vendorAcceptsRoot(schema), name).toBe(true);
  }
  for (const { tool, plane, entry } of TOOL_PLANES.filter((row) => row.tool !== "update_party")) {
    expect(JSON.stringify(tools.get(tool)), tool).toBe(JSON.stringify(planeEntry(TWO_GROUPS, plane, entry)));
  }
  // The extraction schema's own party entry is the same union, as `anyOf`: the Anthropic grammar refuses `oneOf`.
  expect(planeEntry(TWO_GROUPS, "party", true)).toMatchObject({ anyOf: [{}, {}] });
  expect(planeEntry(TWO_GROUPS, "party", true)).not.toHaveProperty("oneOf");
});

const PLAYER_ENTRY = { targetRef: "player", trackerDeltas: [{ key: "grit", delta: -2 }] };
const MIRA_ENTRY = { targetRef: "Mira", trackerSets: [{ key: "mood", value: "steeled" }] };

function call(name: string, args: unknown): RpgToolCall {
  return { name, arguments: JSON.stringify(args) };
}

test("a batch update_party call folds each entry as its own write", () => {
  const extraction = toolCallsToExtraction([call("update_party", { party: [PLAYER_ENTRY, MIRA_ENTRY] })]);
  expect(extraction.party).toEqual([PLAYER_ENTRY, MIRA_ENTRY]);
  // Positive control: the same writes sent as two flat calls fold to the same planes.
  expect(toolCallsToExtraction([call("update_party", PLAYER_ENTRY), call("update_party", MIRA_ENTRY)]).party).toEqual([PLAYER_ENTRY, MIRA_ENTRY]);
});

test("a batch with one bad entry records that entry dropped and the good one applied, and a key beside the batch is named as stripped", () => {
  const recorded = recordToolCalls([call("update_party", { party: [PLAYER_ENTRY, { trackerSets: [{ key: "mood", value: "x" }] }], status: "winded" })]);
  expect(recorded.map((row) => row.verdict)).toEqual(["applied", "dropped"]);
  expect(recorded[1]?.issues.join("\n")).toContain("targetRef");
  expect(strippedToolCallKeys([call("update_party", { party: [PLAYER_ENTRY], status: "winded" })])).toEqual(["update_party.status"]);
  // An empty batch stays one call, so its loss is recorded rather than vanishing.
  expect(recordToolCalls([call("update_party", { party: [] })]).map((row) => row.verdict)).toEqual(["dropped"]);
});

test("a batch with one bad entry is a usable call, and a call with no entry that parses is not", () => {
  expect(isUsableToolCall(call("update_party", { party: [PLAYER_ENTRY, { trackerDeltas: [{ key: "grit", delta: -1 }] }] }))).toBe(true);
  expect(isUsableToolCall(call("update_party", { party: [{ trackerDeltas: [{ key: "grit", delta: -1 }] }] }))).toBe(false);
  expect(isUsableToolCall(call("update_party", { trackerDeltas: [{ key: "grit", delta: -1 }] }))).toBe(false);
  expect(isUsableToolCall(call("update_party", PLAYER_ENTRY))).toBe(true);
  expect(isUsableToolCall(call("cast_spell", PLAYER_ENTRY))).toBe(false);
});

test("a flat update_party that also carries a stray party array keeps its own write, and the stray key is named as stripped", () => {
  const stray = call("update_party", { ...PLAYER_ENTRY, party: [MIRA_ENTRY] });
  expect(toolCallsToExtraction([stray]).party).toEqual([PLAYER_ENTRY]);
  expect(strippedToolCallKeys([stray])).toEqual(["update_party.party"]);
  expect(recordToolCalls([stray]).map((row) => row.verdict)).toEqual(["applied"]);
});

test("the patch shape describes update_party as the flat entry it addresses, and the union shape is the tool round's own list", () => {
  const config = rpgGameConfigSchema.parse({});
  const shapes = buildStructuredRoundTools(TWO_GROUPS, config, {});
  const describe = (tools: readonly { readonly name: string; readonly description: string }[]): Record<string, string> =>
    Object.fromEntries(tools.map((tool) => [tool.name, tool.description]));
  expect(JSON.stringify(shapes.union)).toBe(JSON.stringify(buildToolRoundWireTools(TWO_GROUPS, config, {})));
  // The flat render: a one-group game's descriptions, which differ from a batched one only in the party example.
  expect(describe(shapes.patch)).toEqual(describe(buildToolRoundWireTools(ONE_GROUP, config, {})));
  expect(describe(shapes.patch)["update_party"]).not.toBe(describe(shapes.union)["update_party"]);
  // The patch shape still reads the batch schema (`partyBatchEntrySchema` reads through it); only the prose changes.
  expect(shapes.patch.find((tool) => tool.name === "update_party")?.inputSchema).toMatchObject({
    type: "object",
    properties: { party: { items: { anyOf: [{ properties: { targetRef: { enum: ["player"] } } }, { properties: { targetRef: { enum: ["Mira"] } } }] } } },
  });
});

test("no_changes takes a closed object of no fields, byte for byte as before", () => {
  const noChanges = buildToolRoundWireTools(ONE_GROUP, rpgGameConfigSchema.parse({}), {}).find((tool) => tool.name === "no_changes");
  expect(JSON.stringify(noChanges?.inputSchema)).toBe(JSON.stringify({ type: "object", properties: {}, additionalProperties: false }));
});
