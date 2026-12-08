// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// A Claude id on the direct wire states the window, output ceiling and thinking its vendor publishes for it, with no
// model list held: the curated rows alone carry them when the list has not answered.
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

type Limits = Pick<GenerationCapability["reasoning"], "mode" | "enabled" | "effortLevels" | "mandatory" | "defaultEnabled"> & {
  readonly window: number;
  readonly output: number;
};

/** The Models API's `max_input_tokens`, `max_tokens`, thinking types and efforts for each id, as listed on the direct
 *  wire (`docs/law/anthropic-api-surface-replies.md`). Haiku 4.5 and Opus 4.5 are the controls the 4.6 and 5.5 rows
 *  must not reach. */
const DIRECT_LIMITS: readonly (readonly [string, Limits])[] = [
  [
    "claude-haiku-5-5",
    {
      window: 1_000_000,
      output: 128_000,
      mode: "adaptive",
      enabled: true,
      effortLevels: ["low", "medium", "high", "xhigh", "max"],
      mandatory: false,
      defaultEnabled: true,
    },
  ],
  [
    "claude-opus-4-6",
    { window: 1_000_000, output: 128_000, mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high", "max"], defaultEnabled: false },
  ],
  [
    "claude-sonnet-4-6",
    { window: 1_000_000, output: 128_000, mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high", "max"], defaultEnabled: false },
  ],
  ["claude-haiku-4-5-20251001", { window: 200_000, output: 64_000, mode: "budget", enabled: true }],
  ["claude-opus-4-5-20251101", { window: 200_000, output: 64_000, mode: "budget", enabled: true, effortLevels: ["low", "medium", "high", "max"] }],
];

test.for(DIRECT_LIMITS)("%s states its published window, output ceiling and thinking on the direct wire", async ([model, limits]) => {
  await using root = await createRuntimeRoot(OFFLINE);
  const resolved = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model })).capability);
  const { window, output, ...reasoning } = limits;
  expect({ window: resolved.context.window, output: resolved.output.maxTokens.max }).toEqual({ window, output });
  expect(resolved.reasoning).toMatchObject(reasoning);
});

test("Haiku 5.5, Fable 5.2 and Opus 4.8 take a slotted system row on the direct wire and OpenRouter, and all but Haiku 5.5 a tail row", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const turnsOf = async (providerId: "anthropic" | typeof OPENROUTER_PROVIDER_ID, model: string): Promise<readonly [boolean, boolean]> => {
    const turns = present(generation((await wireConnection(root, { task: "chat", providerId, model })).capability).turns);
    return [turns.historySystemRows, turns.midConversationSystem];
  };
  expect(await turnsOf("anthropic", "claude-haiku-5-5")).toEqual([true, false]);
  expect(await turnsOf("anthropic", "claude-fable-5-2")).toEqual([true, true]);
  expect(await turnsOf("anthropic", "claude-opus-4-8")).toEqual([true, true]);
  // OpenRouter keeps the row in place upstream and obeys it the same way on both.
  expect(await turnsOf(OPENROUTER_PROVIDER_ID, "anthropic/claude-haiku-5.5")).toEqual([true, false]);
  expect(await turnsOf(OPENROUTER_PROVIDER_ID, "anthropic/claude-fable-5.2")).toEqual([true, true]);
  expect(await turnsOf(OPENROUTER_PROVIDER_ID, "anthropic/claude-opus-4.8")).toEqual([true, true]);
  // Control: Sonnet 4.6 400s any system row.
  expect(await turnsOf("anthropic", "claude-sonnet-4-6")).toEqual([false, false]);
});
