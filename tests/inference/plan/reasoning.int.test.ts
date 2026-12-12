// The reasoning planner's spelling per reasoning channel: what each route sends for the turn's thinking, and the off
// fallback a conflict row may choose. The channel is route data, so two servers on one api that state different channels
// each get their own spelling, and a channel the api's body has no field for refuses the turn by name. Each case pins
// the spelling a backend emits verbatim.
// @subject packages/inference/src/plan/reasoning.ts
import type { ChatApi, EffortLevel, GenerationCapability, ReasoningChannel, ReasoningTrait, WarningCode } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import { generationReadOf, resolveChat } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ReasoningOption } from "#inference/contract/compose.ts";
import { ANTHROPIC_EFFORTS } from "#inference/contract/compose.ts";
import {
  channelRefusal,
  demandedReasoningOf,
  effortClampedMessage,
  effortDroppedMessage,
  MANDATORY_REPLAY_WARNING,
  planReasoning,
} from "#inference/plan/reasoning.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { BUDGET_REASONING, EFFORT_REASONING, planRoute } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

function propose<A extends ChatApi>(api: A, route: PlanRoute, params: UserIntent, terminalToolsAttached = false): ReturnType<typeof planReasoning<A>> {
  const knobs = resolveChat(params, generationReadOf(route.connection), { posture: "chat", route: route.connection });
  return planReasoning(api, route.connection, route.generation, { params, posture: "chat", terminalToolsAttached, knobs });
}

/** The candidates of a route that carries its channel; a refusal fails the case with its reasons. */
function plan<A extends ChatApi>(
  api: A,
  route: PlanRoute,
  params: UserIntent,
  terminalToolsAttached = false,
): readonly {
  readonly tag: string;
  readonly option: ReasoningOption<A>;
  readonly trait: ReasoningTrait;
  readonly warnings: readonly { readonly code: string }[];
}[] {
  const proposal = propose(api, route, params, terminalToolsAttached);
  if (!proposal.ok) {
    throw new Error(`the reasoning planner refused: ${proposal.reasons.join("; ")}`);
  }
  return proposal.candidates;
}

function first<A extends ChatApi>(api: A, route: PlanRoute, params: UserIntent, terminalToolsAttached = false): ReturnType<typeof plan<A>>[number] {
  const [candidate] = plan(api, route, params, terminalToolsAttached);
  if (candidate === undefined) {
    throw new Error("the reasoning planner proposed no candidate");
  }
  return candidate;
}

function codes(candidate: { readonly warnings: readonly { readonly code: string }[] }): readonly string[] {
  return candidate.warnings.map((warning) => warning.code);
}

/** One case per reasoning channel, so a new channel fails `tsc` until its spelling is pinned here. */
const SPELLING_CASES: { readonly [C in ReasoningChannel]: (root: Root) => Promise<void> } = {
  "effort-word": async (root) => {
    const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: EFFORT_REASONING } });
    expect(vllm.connection.features.reasoningChannel).toBe("effort-word");
    const [demanded, fallback] = plan("chat-completions", vllm, { effort: "high" });
    expect(demanded).toMatchObject({
      tag: "demanded",
      trait: "on",
      option: {
        spelling: {
          channel: "effort-word",
          word: "high",
          budgetBody: {},
          templateOff: false,
          // The default carry rung is off, so the template is also told not to replay prior thinking.
          templateKwargs: { ["enable_thinking"]: true, ["preserve_reasoning"]: false },
          budgetOff: undefined,
          nativeThink: undefined,
        },
      },
    });
    // The fallback is the template's off: the kwarg is the off on this row, so no `none` word contradicts it.
    expect(fallback).toMatchObject({
      tag: "fallback",
      trait: "off",
      option: {
        spelling: {
          channel: "effort-word",
          word: undefined,
          templateKwargs: { ["enable_thinking"]: false, ["preserve_reasoning"]: false },
          // The template must not think, so the row's budget rides at 0 beside the switch.
          budgetOff: "thinking_token_budget",
        },
      },
    });
    // A thinking switch the user's own body decides is theirs: no switch and no budget off ride beside it.
    const theirs = await planRoute(root, {
      providerId: VLLM_PROVIDER_ID,
      capability: { reasoning: EFFORT_REASONING },
      transport: { includeBody: { ["chat_template_kwargs"]: { ["enable_thinking"]: true } } },
    });
    expect(first("chat-completions", theirs, { effort: "none" }).option.spelling).toMatchObject({
      templateKwargs: { ["preserve_reasoning"]: false },
      budgetOff: undefined,
    });

    // A budget the row names a field for rides under it.
    const budgetModel = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: BUDGET_REASONING } });
    expect(first("chat-completions", budgetModel, { thinkingBudgetTokens: 2048 })).toMatchObject({
      trait: "manual-budget",
      option: { spelling: { channel: "effort-word", word: undefined, budgetBody: { ["thinking_token_budget"]: 2048 } } },
    });

    // DeepSeek's switch is the effort word itself: an off says `none`.
    const deepseek = await planRoute(root, { providerId: "deepseek", model: "deepseek-flash", capability: { reasoning: EFFORT_REASONING } });
    expect(first("chat-completions", deepseek, { effort: "none" })).toMatchObject({
      trait: "off",
      option: { spelling: { channel: "effort-word", word: "none" } },
    });

    // The vLLM responses route spells the same channel on its own api, from its own route entry: the word, and the
    // budget field that entry states.
    const responses = await planRoute(root, { providerId: VLLM_PROVIDER_ID, api: "responses", capability: { reasoning: EFFORT_REASONING } });
    expect(responses.connection.api).toBe("responses");
    expect(first("responses", responses, { effort: "medium" })).toMatchObject({
      trait: "on",
      option: { spelling: { channel: "effort-word", word: "medium" } },
    });
    const responsesBudget = await planRoute(root, { providerId: VLLM_PROVIDER_ID, api: "responses", capability: { reasoning: BUDGET_REASONING } });
    expect(first("responses", responsesBudget, { thinkingBudgetTokens: 2048 }).option.spelling).toMatchObject({
      channel: "effort-word",
      budgetBody: { ["thinking_token_budget"]: 2048 },
    });
  },
  "openrouter-block": async (root) => {
    // OpenRouter's nested block: an off is `effort: "none"`, and it names the one replay without the block.
    const openRouter = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, capability: { reasoning: EFFORT_REASONING } });
    expect(openRouter.connection.api).toBe("chat-completions");
    expect(first("chat-completions", openRouter, { effort: "none" }).option.spelling).toEqual({
      channel: "openrouter-block",
      block: { effort: "none" },
      replay: {
        warning: { code: WARNING_CODE.reasoningMandatoryClamp, message: MANDATORY_REPLAY_WARNING },
      },
    });
    expect(first("chat-completions", openRouter, { effort: "high" }).option.spelling).toEqual({
      channel: "openrouter-block",
      block: { effort: "high" },
      replay: undefined,
    });
    // An unset effort sends no block, so the model runs at its own default rather than a hidden off.
    expect(first("chat-completions", openRouter, {})).toMatchObject({
      trait: "unsent",
      option: { spelling: { channel: "openrouter-block", block: undefined } },
    });
    // A model that is off by default has no "own default" to run at: Reasoning on, effort unset, sends the model's default effort.
    const offByDefault = await planRoute(root, {
      providerId: OPENROUTER_PROVIDER_ID,
      capability: { reasoning: { ...EFFORT_REASONING, defaultEnabled: false, defaultEffort: "medium" } },
    });
    expect(first("chat-completions", offByDefault, {})).toMatchObject({
      trait: "on",
      option: { spelling: { channel: "openrouter-block", block: { effort: "medium" } } },
    });
    expect(first("chat-completions", offByDefault, { effort: "none" }).option.spelling).toMatchObject({ block: { effort: "none" } });

    // A level past the top the model lists runs at that top on either channel, and the move is warned where the knobs resolve.
    const narrowLevels: readonly EffortLevel[] = ["low", "medium"];
    const narrow: GenerationCapability["reasoning"] = { mode: "effort", enabled: true, effortLevels: [...narrowLevels] };
    const narrowRouter = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, capability: { reasoning: narrow } });
    const narrowWord = await planRoute(root, { providerId: "deepseek", model: "deepseek-flash", capability: { reasoning: narrow } });
    for (const route of [narrowRouter, narrowWord]) {
      const knobs = resolveChat({ effort: "high" }, generationReadOf(route.connection), { posture: "chat", route: route.connection });
      expect(knobs.warnings).toContainEqual({
        code: WARNING_CODE.effortClamped,
        message: effortClampedMessage("high", "medium", narrowLevels),
        appliedEffort: "medium",
      });
    }
    // The house default an adaptive model runs at when the preset states no effort is not the user's, so a model that
    // does not list it moves unannounced; the same level stated is still told.
    const adaptiveNarrow = await planRoute(root, {
      providerId: "deepseek",
      model: "deepseek-flash",
      capability: { reasoning: { ...narrow, mode: "adaptive" } },
    });
    const adaptiveRead = generationReadOf(adaptiveNarrow.connection);
    const unstated = resolveChat({}, adaptiveRead, { posture: "chat", route: adaptiveNarrow.connection });
    expect(unstated.warnings).toEqual([]);
    expect(unstated.reasoning).toMatchObject({ mode: "adaptive", effort: "medium" });
    const statedHigh = resolveChat({ effort: "high" }, adaptiveRead, { posture: "chat", route: adaptiveNarrow.connection });
    expect(statedHigh.warnings).toContainEqual({
      code: WARNING_CODE.effortClamped,
      message: effortClampedMessage("high", "medium", narrowLevels),
      appliedEffort: "medium",
    });
    expect(first("chat-completions", narrowRouter, { effort: "high" }).option.spelling).toMatchObject({
      channel: "openrouter-block",
      block: { effort: "medium" },
    });
    expect(first("chat-completions", narrowWord, { effort: "high" }).option.spelling).toMatchObject({ channel: "effort-word", word: "medium" });
    // Control: a level inside the listed span that the model skips has no single nearest level, so it still drops.
    const gapped: readonly EffortLevel[] = ["low", "high"];
    const gappedRoute = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, capability: { reasoning: { ...narrow, effortLevels: [...gapped] } } });
    const gappedKnobs = resolveChat({ effort: "medium" }, generationReadOf(gappedRoute.connection), { posture: "chat", route: gappedRoute.connection });
    expect(gappedKnobs.warnings).toContainEqual({ code: WARNING_CODE.effortDropped, message: effortDroppedMessage("medium", gapped) });

    // A responses route that states this channel names a field its body does not have: the turn is refused by name.
    const misfit = await planRoute(root, {
      providerId: VLLM_PROVIDER_ID,
      api: "responses",
      capability: { reasoning: EFFORT_REASONING },
      declaredFeatures: { reasoningChannel: "openrouter-block" },
    });
    expect(misfit.connection.features.reasoningChannel).toBe("openrouter-block");
    expect(propose("responses", misfit, { effort: "high" })).toEqual({
      ok: false,
      reasons: [channelRefusal(misfit.connection)],
    });
  },
  "anthropic-thinking": async (root) => {
    const budgetRoute = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: { reasoning: BUDGET_REASONING } });
    expect(first("anthropic-messages", budgetRoute, { thinkingBudgetTokens: 2048 })).toMatchObject({
      trait: "manual-budget",
      option: { spelling: { channel: "anthropic-thinking", thinking: { type: "enabled", budgetTokens: 2048 }, effort: undefined } },
    });

    const bound = await planRoute(root, {
      providerId: "anthropic",
      model: "claude-opus-5-5",
      capability: { reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high"], prefixBound: true } },
    });
    // A carried rung replays thinking, so a prefix-bound model is asked to drop a block whose prefix changed.
    expect(first("anthropic-messages", bound, { effort: "medium", carryReasoning: "tool-chain" }).option.spelling).toEqual({
      channel: "anthropic-thinking",
      thinking: { type: "adaptive", display: "summarized", blockBinding: { prefixMismatchBehavior: "drop_block" } },
      effort: "medium",
    });
    // The off rung replays no thinking, so no binding is asked for.
    expect(first("anthropic-messages", bound, { effort: "medium", carryReasoning: "off" }).option.spelling).toEqual({
      channel: "anthropic-thinking",
      thinking: { type: "adaptive", display: "summarized" },
      effort: "medium",
    });

    const betweenTools = await planRoute(root, {
      providerId: "anthropic",
      // Opus 4.5 stays: the case demands thinking off, which the later Claude ids refuse as mandatory.
      model: "claude-opus-4-5-20251101",
      capability: { reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high"], offMode: "between-tools" } },
    });
    expect(first("anthropic-messages", betweenTools, { effort: "none" })).toMatchObject({
      trait: "off",
      option: { spelling: { thinking: { type: "between_tools" }, effort: undefined } },
    });

    // A second server on the Messages api: DeepSeek's `/anthropic` route spells the same channel for a model that is no
    // Claude, from the route entry and the model's own capability alone.
    const deepseek = await planRoute(root, {
      providerId: "deepseek",
      model: "deepseek-flash",
      api: "anthropic-messages",
      capability: { reasoning: { mode: "adaptive", enabled: true, effortLevels: ["high", "max"] } },
    });
    expect([deepseek.connection.api, deepseek.connection.route.path]).toEqual(["anthropic-messages", "/anthropic"]);
    expect(first("anthropic-messages", deepseek, { effort: "high" })).toMatchObject({
      trait: "on",
      option: { spelling: { channel: "anthropic-thinking", thinking: { type: "adaptive" }, effort: "high" } },
    });
  },
  "google-thinking-config": async (root) => {
    const budgetRoute = await planRoute(root, { providerId: "google", capability: { reasoning: BUDGET_REASONING } });
    expect(first("google-generative-ai", budgetRoute, { thinkingBudgetTokens: 2048 })).toMatchObject({
      trait: "manual-budget",
      option: { spelling: { thinkingConfig: { includeThoughts: true, thinkingBudget: 2048 } } },
    });
    const level = await planRoute(root, { providerId: "google", capability: { reasoning: EFFORT_REASONING } });
    expect(first("google-generative-ai", level, { effort: "low" }).option.spelling).toEqual({
      channel: "google-thinking-config",
      thinkingConfig: { includeThoughts: true, thinkingLevel: "low" },
    });
    expect(first("google-generative-ai", level, { effort: "none" })).toMatchObject({
      trait: "off",
      option: { spelling: { thinkingConfig: { thinkingBudget: 0 } } },
    });
    // An effort with no Google word sends the nearest level and says so; the SDK refuses any other word before the request leaves.
    const wide = await planRoute(root, { providerId: "google", capability: { reasoning: { ...EFFORT_REASONING, effortLevels: ["low", "high", "max"] } } });
    const max = first("google-generative-ai", wide, { effort: "max" });
    expect(max.option.spelling).toEqual({ channel: "google-thinking-config", thinkingConfig: { includeThoughts: true, thinkingLevel: "xhigh" } });
    expect(max.warnings).toEqual([{ code: WARNING_CODE.effortClamped, message: expect.stringContaining(`"max" sent as "xhigh"`), appliedEffort: "xhigh" }]);
    expect(first("google-generative-ai", wide, { effort: "high" })).toMatchObject({
      option: { spelling: { thinkingConfig: { thinkingLevel: "high" } } },
      warnings: [],
    });
    // A cell that lists no levels is held to the ones every Gemini thinking model takes: Gemini 3 and Carbon answer 400 to
    // `xhigh`, and Gemini 4 to `minimal`.
    const unlisted = await planRoute(root, { providerId: "google", capability: { reasoning: { mode: "effort", enabled: true } } });
    const xhigh = first("google-generative-ai", unlisted, { effort: "xhigh" });
    expect(xhigh.option.spelling).toEqual({ channel: "google-thinking-config", thinkingConfig: { includeThoughts: true, thinkingLevel: "high" } });
    expect(xhigh.warnings).toEqual([{ code: WARNING_CODE.effortClamped, message: expect.stringContaining(`"xhigh" sent as "high"`), appliedEffort: "high" }]);
    expect(first("google-generative-ai", unlisted, { effort: "minimal" }).option.spelling).toMatchObject({ thinkingConfig: { thinkingLevel: "low" } });
    expect(first("google-generative-ai", unlisted, { effort: "medium" })).toMatchObject({
      option: { spelling: { thinkingConfig: { thinkingLevel: "medium" } } },
      warnings: [],
    });
  },
  "agent-sdk-thinking": async (root) => {
    const sub = await planRoute(root, {
      providerId: "claude-sub",
      // Opus 4.5 stays: the case demands thinking off, which the later Claude ids refuse as mandatory.
      model: "claude-opus-4-5-20251101",
      capability: {
        reasoning: { mode: "adaptive", enabled: true, effortLevels: ["minimal", "low", "medium", "high"], displayModes: ["summarized", "updates"] },
      },
    });
    // A display the channel cannot carry is dropped by name.
    const minimal = first("agent-sdk", sub, { effort: "minimal", thinkingDisplay: "updates" });
    expect(minimal.option.spelling).toEqual({ channel: "agent-sdk-thinking", thinking: { type: "adaptive" }, effort: "low", disableThinking: false });
    expect(codes(minimal)).toContain(WARNING_CODE.displayDropped);
    // A minimal effort rides as low and says so; the SDK's own vocabulary has no minimal. A turn that stated no effort has nothing to say.
    const unlisted = await planRoute(root, {
      providerId: "claude-sub",
      model: "claude-unlisted-levels",
      capability: { reasoning: { mode: "adaptive", enabled: true } },
    });
    const unlistedMinimal = first("agent-sdk", unlisted, { effort: "minimal" });
    expect(unlistedMinimal.option.spelling).toMatchObject({ effort: "low" });
    expect(unlistedMinimal.warnings).toEqual([
      { code: WARNING_CODE.effortClamped, message: expect.stringContaining(`"minimal" sent as "low"`), appliedEffort: "low" },
    ]);
    // The catalog's own default is minimal, so an unstated effort resolves to minimal and rides as low; the turn never asked,
    // so it carries no clamp warning (the guard on `effortAsked`).
    const defaulted = await planRoute(root, {
      providerId: "claude-sub",
      model: "claude-minimal-default",
      capability: { reasoning: { mode: "effort", enabled: true, effortLevels: ["minimal", "low"], defaultEffort: "minimal" } },
    });
    const unstated = first("agent-sdk", defaulted, {});
    expect(unstated.option.spelling).toMatchObject({ effort: "low" });
    expect(unstated.warnings).toEqual([]);
    expect(first("agent-sdk", sub, { effort: "none" }).option.spelling).toEqual({
      channel: "agent-sdk-thinking",
      thinking: { type: "disabled" },
      effort: undefined,
      disableThinking: undefined,
    });
  },
};

for (const [channel, drive] of Object.entries(SPELLING_CASES)) {
  test(`the ${channel} channel spells the resolved reasoning exactly as its wire takes it`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("a thinking display the route's reasoning field cannot carry is dropped by name, and a route that carries it sends it", async () => {
  await using root = await createRuntimeRoot();
  const adaptive: GenerationCapability["reasoning"] = {
    mode: "adaptive",
    enabled: true,
    effortLevels: ["low", "medium", "high"],
    displayModes: ["summarized", "omitted"],
  };
  const ask: UserIntent = { effort: "medium", thinkingDisplay: "summarized" };
  // One model's capability on two servers: the effort word has no display field, the Messages thinking block has one.
  const effortWord = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: adaptive } });
  const dropped = first("chat-completions", effortWord, ask);
  expect(dropped.warnings).toContainEqual({ code: WARNING_CODE.displayDropped, message: expect.stringMatching(/\S/u) });
  const messages = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: { reasoning: adaptive } });
  const carried = first("anthropic-messages", messages, ask);
  expect(carried.option.spelling).toMatchObject({ thinking: { type: "adaptive", display: "summarized" } });
  expect(codes(carried)).not.toContain(WARNING_CODE.displayDropped);
  // The hide is honoured by the executor's drop on every route, so a route with no field for it reports nothing ignored.
  expect(codes(first("chat-completions", effortWord, { effort: "medium", thinkingDisplay: "omitted" }))).not.toContain(WARNING_CODE.displayDropped);
  // The control: a turn that asks no display is told nothing on the route that has no field for one.
  expect(codes(first("chat-completions", effortWord, { effort: "medium" }))).not.toContain(WARNING_CODE.displayDropped);
});

test("a hidden display rides OpenRouter's block as exclude and Google's config as no thoughts, at any effort", async () => {
  await using root = await createRuntimeRoot();
  const hideable: GenerationCapability["reasoning"] = { ...EFFORT_REASONING, displayModes: ["omitted"] };
  const hide: UserIntent = { effort: "high", thinkingDisplay: "omitted" };
  const openRouter = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, capability: { reasoning: hideable } });
  const routed = first("chat-completions", openRouter, hide);
  expect(routed.option.spelling).toMatchObject({ channel: "openrouter-block", block: { effort: "high", exclude: true } });
  expect(codes(routed)).not.toContain(WARNING_CODE.displayDropped);
  // A preset with no effort runs the catalog default, and the hide rides beside it.
  const defaulted = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, capability: { reasoning: { ...hideable, defaultEffort: "medium" } } });
  expect(first("chat-completions", defaulted, { thinkingDisplay: "omitted" }).option.spelling).toMatchObject({ block: { effort: "medium", exclude: true } });
  const google = await planRoute(root, { providerId: "google", capability: { reasoning: hideable } });
  const native = first("google-generative-ai", google, hide);
  expect(native.option.spelling).toEqual({ channel: "google-thinking-config", thinkingConfig: { includeThoughts: false, thinkingLevel: "high" } });
  expect(codes(native)).not.toContain(WARNING_CODE.displayDropped);
  // Control: a turn that asks no display keeps the thoughts and sends no exclude.
  expect(first("chat-completions", openRouter, { effort: "high" }).option.spelling).toMatchObject({ block: { effort: "high" } });
  expect(first("chat-completions", openRouter, { effort: "high" }).option.spelling).not.toMatchObject({ block: { effort: "medium", exclude: true } });
  expect(first("google-generative-ai", google, { effort: "high" }).option.spelling).toMatchObject({ thinkingConfig: { includeThoughts: true } });
});

test("the Anthropic wire drops a stated effort it cannot spell by name, and spells every effort it can", async () => {
  await using root = await createRuntimeRoot();
  const levels: GenerationCapability["reasoning"] = { mode: "adaptive", enabled: true, effortLevels: ["minimal", "low", "medium", "high", "xhigh", "max"] };
  const route = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: { reasoning: levels } });
  const [demanded] = plan("anthropic-messages", route, { effort: "minimal" });
  expect(demanded?.option.spelling).toMatchObject({ channel: "anthropic-thinking", thinking: { type: "adaptive" }, effort: undefined });
  expect(demanded?.warnings).toEqual([
    { code: WARNING_CODE.effortDropped, message: 'turn effort "minimal" ignored: the anthropic wire spells low | medium | high | xhigh | max' },
  ]);
  // Control: each word the wire spells rides as stated and warns of nothing.
  for (const effort of ANTHROPIC_EFFORTS) {
    expect(first("anthropic-messages", route, { effort })).toMatchObject({ option: { spelling: { effort } }, warnings: [] });
  }
});

test("a mandatory clamp lands on the lowest level the route's channel spells, so the Agent SDK never clamps to a word it respells", async () => {
  await using root = await createRuntimeRoot();
  const capability: Partial<GenerationCapability> = {
    reasoning: { mode: "adaptive", enabled: true, mandatory: true, effortLevels: ["minimal", "low", "high"] },
  };
  const sdk = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability });
  const sdkKnobs = resolveChat({ effort: "none" }, generationReadOf(sdk.connection), { posture: "chat", route: sdk.connection });
  expect(sdkKnobs.reasoning).toMatchObject({ enabled: true, effort: "low" });
  // The control: a channel that spells every level clamps to the model's own lowest.
  const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability });
  const vllmKnobs = resolveChat({ effort: "none" }, generationReadOf(vllm.connection), { posture: "chat", route: vllm.connection });
  expect(vllmKnobs.reasoning).toMatchObject({ enabled: true, effort: "minimal" });
});

test("a mandatory model offers no off fallback, and a demanded off is the only candidate", async () => {
  await using root = await createRuntimeRoot();
  const mandatory = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: { ...EFFORT_REASONING, mandatory: true } } });
  expect(plan("chat-completions", mandatory, { effort: "high" }).map((candidate) => candidate.tag)).toEqual(["demanded"]);
  const optional = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: EFFORT_REASONING } });
  expect(plan("chat-completions", optional, { effort: "high" }).map((candidate) => candidate.tag)).toEqual(["demanded", "fallback"]);
  expect(plan("chat-completions", optional, { effort: "none" }).map((candidate) => candidate.tag)).toEqual(["demanded"]);
});

/** Each step of the reasoning carry ruling (D373): the carry the turn runs and the warning that names a step it gave up. */
const CARRY_STEPS = [
  {
    step: "a carry the user left unset stays off and asks nothing",
    reasoning: { ...EFFORT_REASONING, replay: "text" },
    params: { effort: "high" },
    rung: "off",
    warning: null,
  },
  {
    step: "a conversation carry on a text-replay route replays prior turns",
    reasoning: { ...EFFORT_REASONING, replay: "text" },
    params: { effort: "high", carryReasoning: "conversation" },
    rung: "conversation",
    warning: null,
  },
  {
    step: "a turn with reasoning off has no thinking to carry",
    reasoning: { ...EFFORT_REASONING, replay: "text" },
    params: { effort: "none", carryReasoning: "conversation" },
    rung: "off",
    warning: WARNING_CODE.samplingKnobDropped,
  },
  {
    step: "a route whose replay is none takes no thinking back",
    reasoning: { ...EFFORT_REASONING, replay: "none" },
    params: { effort: "high", carryReasoning: "conversation" },
    rung: "off",
    warning: WARNING_CODE.samplingKnobDropped,
  },
  {
    step: "a prefix-bound model on a route that cannot survive a prefix edit carries the tool chain only",
    reasoning: { ...EFFORT_REASONING, replay: "signed", prefixBound: true },
    params: { effort: "high", carryReasoning: "conversation" },
    rung: "tool-chain",
    warning: WARNING_CODE.carryReasoningDowngraded,
  },
  {
    step: "a prefix-bound model on a route that survives a prefix edit replays prior turns",
    reasoning: { ...EFFORT_REASONING, replay: "signed", prefixBound: true, prefixEditSafe: true },
    params: { effort: "high", carryReasoning: "conversation" },
    rung: "conversation",
    warning: null,
  },
] as const satisfies readonly {
  readonly step: string;
  readonly reasoning: GenerationCapability["reasoning"];
  readonly params: UserIntent;
  readonly rung: CarryReasoning;
  readonly warning: WarningCode | null;
}[];

for (const { step, reasoning, params, rung, warning } of CARRY_STEPS) {
  test(`the reasoning carry: ${step}`, async () => {
    await using root = await createRuntimeRoot();
    const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning } });
    const knobs = resolveChat(params, generationReadOf(route.connection), { posture: "chat", route: route.connection });
    expect(knobs.carryReasoning).toBe(rung);
    const carryWarnings = knobs.warnings.filter((entry) => "knob" in entry && entry.knob === "carryReasoning").map((entry) => entry.code);
    expect(carryWarnings).toEqual(warning === null ? [] : [warning]);
  });
}

test("Ollama's think is the level the model names, true where it names none and the turn is told, and bare true for an on/off model switched on with no word", async () => {
  await using root = await createRuntimeRoot();
  const named = await planRoute(root, { providerId: "ollama", capability: { reasoning: EFFORT_REASONING } });
  expect(named.connection.features.nativeChat).toBe("ollama");
  const think = (route: PlanRoute, params: UserIntent): unknown => {
    const { option } = first("chat-completions", route, params);
    return option.spelling.channel === "effort-word" ? option.spelling.nativeThink : undefined;
  };
  expect(think(named, { effort: "medium" })).toMatchObject({ leveled: { value: "medium" } });
  // A model whose row names no levels takes plain on, and the turn that asked for a level is told.
  const levelless = await planRoute(root, { providerId: "ollama", capability: { reasoning: { mode: "effort", enabled: true } } });
  expect(think(levelless, { effort: "high" })).toEqual({
    bare: undefined,
    leveled: {
      value: true,
      warning: { code: WARNING_CODE.effortDropped, message: 'effort "high" sent as on: Ollama states no thinking level for this model, so it runs its own' },
    },
  });
  // A turn that states no effort stays silent: nothing was asked, so nothing was dropped.
  expect(think(levelless, {})).toEqual({ bare: undefined, leveled: { value: true } });
  // An on/off-only model (no levels) asked to think rides bare `true` beside the leveled one.
  const onOff = await planRoute(root, { providerId: "ollama", capability: { reasoning: { mode: "effort", enabled: true, effortLevels: [] } } });
  expect(think(onOff, { effort: "high" })).toMatchObject({ bare: true });
  // Control: a route that is not Ollama's native chat carries no think plan at all.
  const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: EFFORT_REASONING } });
  expect(think(vllm, { effort: "medium" })).toBeUndefined();
});

test("a budget on an effort-word route whose row names no budget field is dropped by name, and rides where it names one", async () => {
  await using root = await createRuntimeRoot();
  const unnamed = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, capability: { reasoning: BUDGET_REASONING } });
  expect(unnamed.connection.features.reasoningBudgetField).toBeUndefined();
  const dropped = first("chat-completions", unnamed, { thinkingBudgetTokens: 2048 });
  expect(dropped.option.spelling).toMatchObject({ channel: "effort-word", budgetBody: {} });
  expect(dropped.warnings).toEqual([
    {
      code: WARNING_CODE.samplingKnobDropped,
      knob: "thinkingBudgetTokens",
      message: "thinkingBudgetTokens ignored: this endpoint's row spells no reasoning-budget field",
    },
  ]);
  const named = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: BUDGET_REASONING } });
  expect(first("chat-completions", named, { thinkingBudgetTokens: 2048 })).toMatchObject({
    option: { spelling: { budgetBody: { ["thinking_token_budget"]: 2048 } } },
    warnings: [],
  });
});

test("a route whose channel its api cannot hold is refused by the demanded read with the planner's reasons", async () => {
  await using root = await createRuntimeRoot();
  const misfit = await planRoute(root, {
    providerId: OPENAI_PROVIDER_ID,
    capability: { reasoning: EFFORT_REASONING },
    declaredFeatures: { reasoningChannel: "openrouter-block" },
  });
  const knobs = resolveChat({}, generationReadOf(misfit.connection), { posture: "chat", route: misfit.connection });
  expect(() =>
    demandedReasoningOf("anthropic-messages", misfit.connection, misfit.generation, { params: {}, posture: "chat", terminalToolsAttached: false, knobs }),
  ).toThrow(
    expect.objectContaining({
      kind: "uncomposable",
      retryable: false,
      message: "this route names the openrouter-block reasoning channel, which its request body has no field for",
    }),
  );
});

test("a model that is off by default, switched on with no effort set, turns the template's thinking on beside the effort it sends", async () => {
  await using root = await createRuntimeRoot();
  const offByDefault = { reasoning: { ...EFFORT_REASONING, defaultEnabled: false } };
  const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: offByDefault });
  const { option, trait } = first("chat-completions", vllm, {});
  expect(option.spelling).toMatchObject({ channel: "effort-word", templateKwargs: { ["enable_thinking"]: true } });
  expect(trait).toBe("on");
  // Control: a model that thinks by default leaves its own switch alone on an unset turn.
  const onByDefault = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: { ...EFFORT_REASONING, defaultEnabled: true } } });
  expect(first("chat-completions", onByDefault, {}).option.spelling).toMatchObject({ templateKwargs: {} });
});

test("a terminal-tools turn on a row with no template switch reads unsent, because its wire carries no off", async () => {
  await using root = await createRuntimeRoot();
  const row = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, capability: { reasoning: EFFORT_REASONING } });
  const turn = first("chat-completions", row, {}, true);
  expect(turn.option.spelling).toMatchObject({ channel: "effort-word", word: undefined, templateOff: false, templateKwargs: {}, budgetOff: undefined });
  expect(turn.trait).toBe("unsent");
});
