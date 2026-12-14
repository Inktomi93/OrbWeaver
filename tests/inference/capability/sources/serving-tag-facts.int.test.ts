// A router's serving tag decides which model facts its id reads. A tag that only routes or bills the base model reads
// the base model's own facts; a tag that serves it with a stated change reads them with the change; any other tag reads
// none of them, and the resolve says so. Each case folds a router connection with no model list loaded, so the facts
// come from the shipped rows alone.
// @subject packages/inference/src/capability/sources/serving-tags.ts
// @subject packages/inference/src/capability/sources/rows.ts
// @subject packages/inference/src/capability/sources/measured/loader.ts

import type { GenerationCapability, ProviderId } from "@orb/contracts/inference";
import { LITEROUTER_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { resolvedFor } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, RUNTIME_KEY } from "../../roles/runtime.fixtures.ts";

const OPENROUTER: ProviderId = providerIdSchema.parse(OPENROUTER_PROVIDER_ID);
const LITEROUTER: ProviderId = providerIdSchema.parse(LITEROUTER_PROVIDER_ID);
const NANOGPT: ProviderId = providerIdSchema.parse(NANOGPT_PROVIDER_ID);

interface Folded {
  readonly generation: GenerationCapability;
  readonly unknownTags: readonly (string | undefined)[];
}

// A `providerId` connection to `model` resolved for chat while every model list answers 503: its leading route's
// generation facts, and the tags the resolve named as unknown.
async function foldedOn(providerId: ProviderId, model: string): Promise<Folded> {
  await using root = await createRuntimeRoot({ providerFetch: () => Promise.resolve(Response.json({ error: "unavailable" }, { status: 503 })) });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: providerId, key: RUNTIME_KEY });
  const row = await root.services.connection.create({ principal, providerId, credentialId: credential.id, baseUrl: null, model });
  const { resolved, warnings } = await root.services.connection.resolve({
    reach: "full",
    signal: new AbortController().signal,
    principal,
    task: "chat",
    connectionId: row.id,
  });
  const chat = resolvedFor(resolved, "chat");
  if (chat.capability.kind !== "generation") {
    throw new Error(`${model} folded no generation model`);
  }
  return {
    generation: chat.capability.generation,
    unknownTags: warnings.flatMap((warning) => (warning.code === WARNING_CODE.servingTagUnknown ? [warning.key] : [])),
  };
}

// The facts the Anthropic table states for a Claude 4.5 model on every route: the pair it refuses together and the
// samplers it refuses while thinking.
function claudeRefusals(generation: GenerationCapability): unknown {
  return { exclusive: generation.exclusiveSamplers ?? [], offOnly: generation.reasoning.offOnlySamplers ?? [] };
}

test("a LiteRouter pay-as-you-go id reads the base model's own facts", async () => {
  const [tagged, base] = await Promise.all([foldedOn(LITEROUTER, "claude-haiku-4.5:payg"), foldedOn(LITEROUTER, "claude-haiku-4.5")]);
  expect(claudeRefusals(tagged.generation)).toEqual(claudeRefusals(base.generation));
  // The control: the base model states both refusals, so equal is not equally empty.
  expect(claudeRefusals(base.generation)).toEqual({ exclusive: [["temperature", "topP"]], offOnly: ["temperature", "topK"] });
  expect(tagged.unknownTags).toEqual([]);
});

test("a NanoGPT thinking id reads the base model's facts and thinks without being asked", async () => {
  const [tagged, base] = await Promise.all([foldedOn(NANOGPT, "anthropic/claude-sonnet-4.5:thinking"), foldedOn(NANOGPT, "anthropic/claude-sonnet-4.5")]);
  expect(claudeRefusals(tagged.generation)).toEqual(claudeRefusals(base.generation));
  expect(claudeRefusals(base.generation)).toEqual({ exclusive: [["temperature", "topP"]], offOnly: [] });
  // The control: the base model thinks only when a turn asks.
  expect([tagged.generation.reasoning.defaultEnabled, base.generation.reasoning.defaultEnabled]).toEqual([true, false]);
});

test("a NanoGPT tag that carries a parameter is read by its head, and the parameter decides what it states", async () => {
  const model = "anthropic/claude-sonnet-4.5";
  const tags = ["reasoning-effort/high", "reasoning-effort/none", "thinking:8192", "online/exa-deep"];
  const folds = await Promise.all([model, ...tags.map((tag) => `${model}:${tag}`)].map(async (id) => foldedOn(NANOGPT, id)));
  const [base, ...tagged] = folds;
  if (base === undefined) {
    throw new Error("the base model folded nothing");
  }
  // Each reads the base model's own facts, and none is named unknown.
  expect(tagged.map(({ generation }) => claudeRefusals(generation))).toEqual(tags.map(() => claudeRefusals(base.generation)));
  expect(tagged.flatMap(({ unknownTags }) => unknownTags)).toEqual([]);
  expect(tagged.map(({ generation }) => [generation.reasoning.defaultEffort, generation.reasoning.defaultEnabled])).toEqual([
    ["high", base.generation.reasoning.defaultEnabled],
    [base.generation.reasoning.defaultEffort, false],
    [base.generation.reasoning.defaultEffort, true],
    [base.generation.reasoning.defaultEffort, base.generation.reasoning.defaultEnabled],
  ]);
  // The control: the base model states neither default the tags change.
  expect([base.generation.reasoning.defaultEffort, base.generation.reasoning.defaultEnabled]).not.toContain("high");
});

test("a NanoGPT effort tag of none turns off reasoning a model starts by default", async () => {
  const [base, tagged] = await Promise.all([
    foldedOn(NANOGPT, "anthropic/claude-sonnet-5.5"),
    foldedOn(NANOGPT, "anthropic/claude-sonnet-5.5:reasoning-effort/none"),
  ]);
  // The base model reasons by default, so the tag's default is its own statement.
  expect([base.generation.reasoning.defaultEnabled, tagged.generation.reasoning.defaultEnabled]).toEqual([true, false]);
});

test("under a NanoGPT thinking tag the measured reasoning facts the overlay does not state still hold", async () => {
  // Kimi K2.7 Code's measured rows state its replay and that it always reasons; the overlay states only the switch.
  const [base, tagged] = await Promise.all([foldedOn(NANOGPT, "moonshotai/kimi-k2.7-code"), foldedOn(NANOGPT, "moonshotai/kimi-k2.7-code:thinking")]);
  const measured = ({ reasoning }: GenerationCapability): unknown => ({ replay: reasoning.replay, mandatory: reasoning.mandatory });
  expect(measured(tagged.generation)).toEqual({ replay: "text", mandatory: true });
  expect(measured(base.generation)).toEqual(measured(tagged.generation));
  // The control: the overlay's own cell holds, which the base model does not state.
  expect([base.generation.reasoning.defaultEnabled, tagged.generation.reasoning.defaultEnabled]).toEqual([undefined, true]);
});

test("a NanoGPT parameter its head does not take, or a provider tag, reads none of the base model's facts", async () => {
  // The law lists no provider names, so `:<provider>` cannot be told from any other word.
  for (const tag of ["reasoning-effort/turbo", "thinking:deep", "deepinfra"]) {
    const tagged = await foldedOn(NANOGPT, `anthropic/claude-sonnet-4.5:${tag}`);
    expect({ refusals: claudeRefusals(tagged.generation), tags: tagged.unknownTags }).toEqual({ refusals: { exclusive: [], offOnly: [] }, tags: [tag] });
  }
});

test("a LiteRouter budget variant runs at its budget, never past the model's native window", async () => {
  const tags = ["free", "free:32k-context", "metered:32k-context", "256k-context", "payg"];
  const windows = await Promise.all(tags.map(async (tag) => (await foldedOn(LITEROUTER, `claude-haiku-4.5:${tag}`)).generation.context.window));
  // The 256k budget is wider than the model's 200k window, which the native-window `payg` variant shows.
  expect(Object.fromEntries(tags.map((tag, at) => [tag, windows[at]]))).toEqual({
    free: 5000,
    ["free:32k-context"]: 32_000,
    ["metered:32k-context"]: 32_000,
    ["256k-context"]: 200_000,
    payg: 200_000,
  });
});

test("a tag the router's table does not say serves the base model reads none of its facts, and the resolve names the tag", async () => {
  // OpenRouter's own catalog variants, whose change from the base model no source states.
  for (const tag of ["extended", "thinking"]) {
    const tagged = await foldedOn(OPENROUTER, `anthropic/claude-sonnet-4.5:${tag}`);
    expect({ refusals: claudeRefusals(tagged.generation), tags: tagged.unknownTags }).toEqual({ refusals: { exclusive: [], offOnly: [] }, tags: [tag] });
  }
});

test("Claude Opus 4.1 and Sonnet 4.5 refuse temperature with top-p on OpenRouter as the retired direct models did", async () => {
  const folds = await Promise.all(["anthropic/claude-opus-4.1", "anthropic/claude-sonnet-4.5"].map(async (model) => foldedOn(OPENROUTER, model)));
  expect(folds.map(({ generation }) => generation.exclusiveSamplers ?? [])).toEqual([[["temperature", "topP"]], [["temperature", "topP"]]]);
  // The control: Sonnet 4, which took the pair, refuses nothing together.
  expect((await foldedOn(OPENROUTER, "anthropic/claude-sonnet-4")).generation.exclusiveSamplers ?? []).toEqual([]);
});
