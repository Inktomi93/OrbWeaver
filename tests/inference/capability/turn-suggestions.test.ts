// @subject packages/inference/src/capability/floor.ts
// @subject packages/contracts/src/inference/providers.ts
// A row that names no server of its own takes its turn cells from the connection's declaration: a curated row only
// suggests. A dated probe was measured against the route it is matched to, so it applies, and a shipped row for a named
// server keeps its cells.
import {
  builtinProvider,
  CUSTOM_OPENAI_PROVIDER_ID,
  capabilityOverrideSchema,
  declaresTurns,
  providerIdSchema,
  VLLM_PROVIDER_ID,
} from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { suggestedTurns } from "#inference/capability/floor.ts";
import { synthesizeCapability } from "#inference/capability/synthesize.ts";

const CURATED = capabilityOverrideSchema.parse({
  generation: { turns: { midConversationSystem: false, historySystemRows: false, roleHandlingFloor: "strict" } },
});
const MEASURED = capabilityOverrideSchema.parse({ generation: { turns: { midConversationSystem: true } } });
const DECLARED = { generation: { turns: { roleHandlingFloor: "none" as const } } };

test("a curated turn cell is a suggestion, and a measured or declared one over it is not", () => {
  const { record } = synthesizeCapability("generation", { curated: [CURATED], measured: [MEASURED], declared: [DECLARED], catalogRead: false });
  // The measured row beats the curated one on the mid-conversation cell and the declaration beats it on the floor.
  expect(suggestedTurns(record)).toEqual(["historySystemRows"]);
  // The control: with only the curated row, every cell it states is the suggestion.
  const curatedOnly = synthesizeCapability("generation", { curated: [CURATED], catalogRead: false }).record;
  expect(suggestedTurns(curatedOnly)).toEqual(["midConversationSystem", "historySystemRows", "roleHandlingFloor"]);
});

test("a shipped row for a named server keeps its turn cells, and a row that names none takes them from the declaration", () => {
  const custom = builtinProvider(providerIdSchema.parse(CUSTOM_OPENAI_PROVIDER_ID));
  const vllm = builtinProvider(providerIdSchema.parse(VLLM_PROVIDER_ID));
  if (custom === undefined || vllm === undefined) {
    throw new Error("a shipped endpoint row is missing");
  }
  expect(declaresTurns(custom, custom.features ?? {})).toBe(true);
  expect(declaresTurns(vllm, vllm.features ?? {})).toBe(false);
  // An admin's endpoint row names no server, so its turns are the connection's; a hosted row is never an own server.
  const authored = { id: providerIdSchema.parse("acme-box"), auth: "endpoint" as const };
  expect(declaresTurns(authored, {})).toBe(true);
  expect(declaresTurns({ ...authored, auth: "apiKey" as const }, {})).toBe(false);
  // The row's own statement outranks the default, in both directions.
  expect(declaresTurns(vllm, { declaredTurns: true })).toBe(true);
  expect(declaresTurns(authored, { declaredTurns: false })).toBe(false);
});
