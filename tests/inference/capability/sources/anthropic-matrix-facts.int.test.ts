// @subject packages/inference/src/capability/sources/curated/anthropic.ts
// Claude facts the model matrix measured (docs/law/model-matrix-anthropic.md): a forced choice OpenRouter's Anthropic
// upstream serves for Haiku 5.5 over the list's refusal, PDF input on the direct Messages wire and nowhere else,
// Mythos Preview's own limits, and the stop list the Mythos models take.
// Model ids: each case names the matrix row it reads, so earlier-generation and shut-down ids stay beside the current ones; moving a case to the newest id would read a different row.
import type { Capability, GenerationCapability } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, requireGenerationRead } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { statesKnob } from "@orb/contracts/preset";
import type { ChatHistoryMessage } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { RecordedRequest } from "@orb/testkit/node/helpers";
import { anthropicSse, anthropicTextReply, capabilityReadOf, recordRequest, transcriptConnection } from "@orb/testkit/node/helpers";
import { ADAPTIVE_DEFAULT_EFFORT } from "#inference/contract/resolve.ts";
import { statedOnRoutes } from "#inference/contract/resolved.ts";
import { attachmentVerdictOf } from "#inference/roles/attachment-fit.ts";
import { routerHost, SONNET_5_5 } from "../../catalog/openrouter-upstreams.fixtures.ts";
import { createRuntimeRoot, RUNTIME_KEY, wireConnection } from "../../roles/runtime.fixtures.ts";

const OFFLINE = { providerFetch: (): Promise<Response> => Promise.reject(new Error("the capability read must not reach the network")) };
const PDF = "application/pdf";
/** The recorded Sonnet 5.5 row lists no `parallel_tool_calls`, so neither model states parallel calls. */
const PARALLEL_STATED = false;

function generation(capability: Capability): GenerationCapability {
  if (capability.kind !== "generation") {
    throw new Error(`the connection resolved as ${capability.kind}`);
  }
  return capability.generation;
}

test("Haiku 5.5 on OpenRouter takes a forced and a named choice over a list that refuses both", async () => {
  // The recorded Sonnet 5.5 answer refuses `required` and a named function on every upstream, as the list does for Haiku 5.5.
  const haiku = { ...SONNET_5_5, row: { ...SONNET_5_5.row, id: "anthropic/claude-haiku-5.5" } };
  const host = routerHost([haiku, SONNET_5_5]);
  await using root = await createRuntimeRoot({ providerFetch: host.fetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const toolsOf = async (model: string): Promise<GenerationCapability["tools"]> => {
    const created = await root.services.connection.create({ principal, providerId: OPENROUTER_PROVIDER_ID, credentialId: credential.id, baseUrl: null, model });
    const read = requireGenerationRead(
      capabilityReadOf(
        await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal }),
      ),
    );
    return read.generation.tools;
  };
  const haikuTools = await toolsOf(haiku.row.id);
  expect(haikuTools).toMatchObject({ requiredChoice: true, namedChoice: true });
  // Control: the list's refusal stands for Sonnet 5.5, whose upstream 400s both.
  const sonnetTools = await toolsOf(SONNET_5_5.row.id);
  expect(sonnetTools).toMatchObject({ requiredChoice: false, namedChoice: false });
  // The probe measured the choices only: the parallel fact stays the list's, as on the sibling.
  expect(haikuTools?.parallel).toBe(PARALLEL_STATED);
  expect(sonnetTools?.parallel).toBe(PARALLEL_STATED);
});

test("a PDF rides the direct Messages wire, and Mythos Preview and the OpenRouter route state no file input", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const direct = await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-opus-5-5" });
  expect(generation(direct.capability).input).toEqual(["text", "image", "file"]);
  expect(attachmentVerdictOf(direct, PDF)).toBe("carried");
  const preview = await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-mythos-preview" });
  expect(generation(preview.capability).input).toEqual(["text", "image"]);
  expect(attachmentVerdictOf(preview, PDF)).toBe("withheld");
  const relayed = await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-opus-5.5" });
  expect(generation(relayed.capability).input).not.toContain("file");
});

test("Mythos Preview states its own window, output ceiling, thinking and cache minimum", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const preview = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-mythos-preview" })).capability);
  expect({ window: preview.context.window, output: preview.output.maxTokens.max, cacheMinTokens: preview.turns?.cacheMinTokens }).toEqual({
    window: 1_000_000,
    output: 128_000,
    cacheMinTokens: 2048,
  });
  expect(preview.reasoning).toMatchObject({ mode: "adaptive", enabled: true, mandatory: true, effortLevels: ["low", "medium", "high", "max"] });
});

const ASK: ChatHistoryMessage = { role: "user", content: [{ type: "text", text: "Reply with the word ok." }] };

/** The request a direct Messages turn sends on `model` with the preset's `params`. */
async function requestSentOn(model: string, params: UserIntent = {}): Promise<RecordedRequest> {
  const recorded: RecordedRequest[] = [];
  await using root = await createRuntimeRoot({
    providerFetch: async (input, init) => {
      recorded.push(await recordRequest(input, init));
      return anthropicSse(anthropicTextReply(model));
    },
  });
  const connection = await wireConnection(root, { task: "chat", providerId: "anthropic", model });
  await root.app.runtime.executor.runChatTurn({
    signal: new AbortController().signal,
    connection: transcriptConnection(connection),
    params: await root.app.runtime.wordedIntent(connection, params, null),
    systemPrompt: { static: "You are terse.", dynamic: "" },
    history: [ASK],
  });
  const [sent] = recorded;
  if (sent === undefined) {
    throw new Error("the turn reached no endpoint");
  }
  return sent;
}

test.for(["claude-mythos-5", "claude-mythos-5-1", "claude-mythos-5-2"])("%s sends a preset's stop list and none of the samplers it refuses", async (model) => {
  const { body } = await requestSentOn(model, { stop: ["END"], temperature: 0.5, topP: 0.9 });
  expect(body["stop_sequences"]).toEqual(["END"]);
  expect(body).not.toHaveProperty("temperature");
  expect(body).not.toHaveProperty("top_p");
});

/** The `thinking` field and the `output_config.effort` of the request a direct Messages turn sends on `model` when the
 *  preset states no effort. */
async function thinkingSentOn(model: string): Promise<{ readonly thinking: unknown; readonly effort: unknown }> {
  const { body } = await requestSentOn(model);
  const outputConfig = body["output_config"];
  const effort = typeof outputConfig === "object" && outputConfig !== null && !Array.isArray(outputConfig) ? outputConfig["effort"] : undefined;
  return { thinking: body["thinking"], effort };
}

test("Opus 4.7 and 4.8 state that they think only when asked, and a turn with no effort still runs the house adaptive default", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  for (const model of ["claude-opus-4-7", "claude-opus-4-8"]) {
    const reasoning = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model })).capability).reasoning;
    expect(reasoning, model).toMatchObject({ mode: "adaptive", defaultEnabled: false });
    // The owner's house default outranks the model's own: an adaptive model with no stated effort runs at the house effort.
    expect(await thinkingSentOn(model), model).toMatchObject({ thinking: { type: "adaptive" }, effort: ADAPTIVE_DEFAULT_EFFORT });
  }
});

test("Opus 4.6 and Sonnet 4.6 think adaptively, so a turn with no effort runs the house default", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  for (const model of ["claude-opus-4-6", "claude-sonnet-4-6"]) {
    const reasoning = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model })).capability).reasoning;
    expect(reasoning, model).toMatchObject({ mode: "adaptive", defaultEnabled: false, effortLevels: ["low", "medium", "high", "max"] });
    expect(await thinkingSentOn(model), model).toMatchObject({ thinking: { type: "adaptive" }, effort: ADAPTIVE_DEFAULT_EFFORT });
  }
  // Control: Opus 4.5 keeps its extended-thinking budget, which the shared 4.5 and 4.6 row must not move.
  const opus45 = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-opus-4-5" })).capability).reasoning;
  expect(opus45.mode).toBe("budget");
});

test.for(["claude-opus-4-5", "claude-sonnet-4-5"])("%s with Reasoning on and no effort sends extended thinking, never thinking disabled", async (model) => {
  await using root = await createRuntimeRoot(OFFLINE);
  const reasoning = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model })).capability).reasoning;
  expect(reasoning, model).toMatchObject({ mode: "budget" });
  expect((await requestSentOn(model)).body["thinking"], model).toMatchObject({ type: "enabled" });
});

test("a stored effort the editor hides on Sonnet 4.5 does not size the thinking budget (D68)", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const { capability } = await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-sonnet-4-5" });
  const sonnet45 = generation(capability);
  // The editor hides Effort here, so the stored value must not reach the turn.
  expect(statesKnob(sonnet45, "effort")).toBe(false);
  const budgetFor = async (params: UserIntent): Promise<unknown> => {
    const thinking = (await requestSentOn("claude-sonnet-4-5", statedOnRoutes(params, [sonnet45]))).body["thinking"];
    return typeof thinking === "object" && thinking !== null && !Array.isArray(thinking) ? thinking["budget_tokens"] : undefined;
  };
  const unset = await budgetFor({});
  expect(unset).toEqual(expect.any(Number));
  expect(await budgetFor({ effort: "low" })).toBe(unset);
});

const UPDATES_BETA = "thinking-display-updates-2026-08-18";

test.for(["claude-fable-5", "claude-fable-5-1", "claude-fable-5-2", "claude-mythos-5-1", "claude-mythos-5-2", "claude-opus-5-5"])(
  "%s sends the progress-updates display a preset asks for, under its beta",
  async (model) => {
    const sent = await requestSentOn(model, { thinkingDisplay: "updates" });
    expect(sent.body["thinking"]).toMatchObject({ type: "adaptive", display: "updates" });
    expect(sent.headers["anthropic-beta"]).toContain(UPDATES_BETA);
  },
);

test("Opus 5, which the docs do not name, sends no progress-updates display", async () => {
  const sent = await requestSentOn("claude-opus-5", { thinkingDisplay: "updates" });
  expect(sent.body["thinking"]).not.toMatchObject({ display: "updates" });
  expect(sent.headers["anthropic-beta"] ?? "").not.toContain(UPDATES_BETA);
});

test("the 4.5 and 4.6 generations take temperature or top-p but not both, beside top-k, and the later models take only stop", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  for (const model of ["claude-sonnet-4-6", "claude-opus-4-5"]) {
    const facts = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model })).capability);
    expect(facts.sampling).toMatchObject({ temperature: { min: 0, max: 1 }, topP: { min: 0, max: 1 }, topK: { min: 0, max: 100_000 }, stop: true });
    expect(facts.exclusiveSamplers).toEqual([["temperature", "topP"]]);
    expect(facts.reasoning.offOnlySamplers).toEqual(["temperature", "topK"]);
  }
  const opus = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-opus-5" })).capability);
  expect(Object.keys(opus.sampling)).toEqual(["stop"]);
});

test("a Claude 3.x id states no pair of its own on a route whose SDK sends both, and the Messages SDK's pair on its wire", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  // Claude 3.7 Sonnet took temperature beside top_p; the Messages SDK drops top_p beside temperature on any `claude-` id.
  const onMessages = generation((await wireConnection(root, { task: "chat", providerId: "anthropic", model: "claude-3-7-sonnet-20250219" })).capability);
  expect(onMessages.exclusiveSamplers).toEqual([["temperature", "topP"]]);
  // The SDK reads any id holding `claude-` as Claude, a Bedrock-style prefix included.
  const prefixed = generation(
    (await wireConnection(root, { task: "chat", providerId: "anthropic", model: "us.anthropic.claude-3-7-sonnet-20250219-v1:0" })).capability,
  );
  expect(prefixed.exclusiveSamplers).toEqual([["temperature", "topP"]]);
  const onChat = generation(
    (await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-3.7-sonnet", api: "chat-completions" }))
      .capability,
  );
  expect(onChat.exclusiveSamplers).toBeUndefined();
  const haiku45 = generation(
    (await wireConnection(root, { task: "chat", providerId: OPENROUTER_PROVIDER_ID, model: "anthropic/claude-haiku-4.5", api: "chat-completions" })).capability,
  );
  expect(haiku45.exclusiveSamplers).toEqual([["temperature", "topP"]]);
});

test("the Claude runtime caps the window at 200k, takes no sampler, and keeps Opus 4.8's slotted system rows and Sonnet 5.5's thinking", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const onRuntime = async (model: string): Promise<GenerationCapability> =>
    generation((await wireConnection(root, { task: "chat", providerId: "claude-sub", model })).capability);
  const opus48 = await onRuntime("claude-opus-4-8");
  expect({ window: opus48.context.window, sampling: opus48.sampling, prefixEditSafe: opus48.reasoning.prefixEditSafe }).toEqual({
    window: 200_000,
    sampling: {},
    prefixEditSafe: true,
  });
  expect({ midConversationSystem: opus48.turns?.midConversationSystem, floor: opus48.turns?.roleHandlingFloor }).toEqual({
    midConversationSystem: true,
    floor: "slotted",
  });
  expect((await onRuntime("claude-sonnet-5-5")).reasoning.mandatory).toBe(true);
});

test("a system row clears at the next user turn on the direct wire for the models that take one, and not before 4.8", async () => {
  await using root = await createRuntimeRoot(OFFLINE);
  const clearAt = async (providerId: string, model: string): Promise<boolean | undefined> =>
    generation((await wireConnection(root, { task: "chat", providerId, model })).capability).turns?.clearAt;
  expect([await clearAt("anthropic", "claude-opus-5"), await clearAt("anthropic", "claude-haiku-5-5")]).toEqual([true, true]);
  // The controls: Haiku 4.5 refuses any system row, and the Claude runtime builds its own requests.
  expect([await clearAt("anthropic", "claude-haiku-4-5"), await clearAt("claude-sub", "claude-opus-5")]).toEqual([undefined, undefined]);
});

test("OpenRouter's Claude route marks a block under the cache minimum, since the router drops nothing", async () => {
  await using root = await createRuntimeRoot({ providerFetch: routerHost([SONNET_5_5]).fetch });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER_PROVIDER_ID, key: RUNTIME_KEY });
  const created = await root.services.connection.create({
    principal,
    providerId: OPENROUTER_PROVIDER_ID,
    credentialId: credential.id,
    baseUrl: null,
    model: SONNET_5_5.row.id,
  });
  const read = requireGenerationRead(
    capabilityReadOf(await root.services.connection.capabilities({ reach: "full", principal, connectionId: created.id, signal: new AbortController().signal })),
  );
  expect(read.generation.turns).toMatchObject({ promptCacheFormat: "cache-control", marksUnderCacheMinimum: true });
});
