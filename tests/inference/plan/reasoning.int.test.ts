// The reasoning planner's spelling per chat api: what each route sends for the turn's thinking, and the off fallback a
// conflict row may choose. Each case pins the spelling a backend emits verbatim.
// @subject packages/inference/src/plan/reasoning.ts
import type { ChatApi, GenerationCapability, WarningCode } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { CarryReasoning, UserIntent } from "@orb/contracts/preset";
import { generationReadOf, resolveChat } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { planReasoning } from "#inference/plan/reasoning.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { BUDGET_REASONING, EFFORT_REASONING, planRoute } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

function plan<A extends ChatApi>(api: A, route: PlanRoute, params: UserIntent): ReturnType<typeof planReasoning<A>> {
  const knobs = resolveChat(params, generationReadOf(route.connection), { posture: "chat", wire: route.connection.wire });
  return planReasoning(api, route.connection, route.generation, { params, posture: "chat", terminalToolsAttached: false, knobs });
}

function codes(candidate: { readonly warnings: readonly { readonly code: string }[] }): readonly string[] {
  return candidate.warnings.map((warning) => warning.code);
}

/** One case per chat api, so a new api fails `tsc` until its spelling is pinned here. */
const SPELLING_CASES: { readonly [A in ChatApi]: (root: Root) => Promise<void> } = {
  "chat-completions": async (root) => {
    const vllm = await planRoute(root, { providerId: "vllm", capability: { reasoning: EFFORT_REASONING } });
    const [demanded, fallback] = plan("chat-completions", vllm, { effort: "high" });
    expect(demanded).toMatchObject({
      tag: "demanded",
      trait: "on",
      option: {
        spelling: {
          channel: "compatible",
          word: "high",
          budgetBody: {},
          templateOff: false,
          templateThinking: true,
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
          channel: "compatible",
          word: undefined,
          templateThinking: false,
          templateKwargs: { ["enable_thinking"]: false, ["preserve_reasoning"]: false },
          // The template must not think, so the row's budget rides at 0 beside the switch.
          budgetOff: "thinking_token_budget",
        },
      },
    });
    // A thinking switch the user's own body decides is theirs: no switch and no budget off ride beside it.
    const theirs = await planRoute(root, {
      providerId: "vllm",
      capability: { reasoning: EFFORT_REASONING },
      transport: { includeBody: { ["chat_template_kwargs"]: { ["enable_thinking"]: true } } },
    });
    expect(plan("chat-completions", theirs, { effort: "none" })[0].option.spelling).toMatchObject({
      templateKwargs: { ["preserve_reasoning"]: false },
      budgetOff: undefined,
    });

    // A budget the row names a field for rides under it.
    const budgetModel = await planRoute(root, { providerId: "vllm", capability: { reasoning: BUDGET_REASONING } });
    const budget = plan("chat-completions", budgetModel, { thinkingBudgetTokens: 2048 })[0];
    expect(budget).toMatchObject({
      trait: "manual-budget",
      option: { spelling: { channel: "compatible", word: undefined, budgetBody: { ["thinking_token_budget"]: 2048 } } },
    });

    // DeepSeek's switch is the effort word itself: an off says `none`.
    const deepseek = await planRoute(root, { providerId: "deepseek", capability: { reasoning: EFFORT_REASONING } });
    expect(plan("chat-completions", deepseek, { effort: "none" })[0]).toMatchObject({
      trait: "off",
      option: { spelling: { channel: "compatible", word: "none" } },
    });

    // OpenRouter's nested block: an off is `effort: "none"`, and it names the one replay without the block.
    const openRouter = await planRoute(root, { providerId: "openrouter", capability: { reasoning: EFFORT_REASONING } });
    const off = plan("chat-completions", openRouter, { effort: "none" })[0];
    expect(off.option.spelling).toEqual({
      channel: "openrouter",
      block: { effort: "none" },
      replay: {
        warning: { code: WARNING_CODE.reasoningMandatoryClamp, message: "reasoning is mandatory on this endpoint: the turn ran at the model's own effort" },
      },
    });
    expect(plan("chat-completions", openRouter, { effort: "high" })[0].option.spelling).toEqual({
      channel: "openrouter",
      block: { effort: "high" },
      replay: undefined,
    });
    // An unset effort sends no block, so the model runs at its own default rather than a hidden off.
    expect(plan("chat-completions", openRouter, {})[0]).toMatchObject({ trait: "unsent", option: { spelling: { channel: "openrouter", block: undefined } } });
  },
  responses: async (root) => {
    const vllm = await planRoute(root, { providerId: "vllm", capability: { reasoning: EFFORT_REASONING } });
    expect(plan("responses", vllm, { effort: "medium" })[0]).toMatchObject({ trait: "on", option: { spelling: { word: "medium" } } });
    // The row's thinking-budget field has no Responses arm, so the budget drops by name.
    const budgetModel = await planRoute(root, { providerId: "vllm", capability: { reasoning: BUDGET_REASONING } });
    const budget = plan("responses", budgetModel, { thinkingBudgetTokens: 2048 })[0];
    expect(budget.option.spelling).toEqual({ word: undefined });
    expect(budget.warnings).toContainEqual({
      code: WARNING_CODE.samplingKnobDropped,
      knob: "thinkingBudgetTokens",
      message: "thinkingBudgetTokens ignored: the /responses route has no thinking_token_budget field",
    });
  },
  "anthropic-messages": async (root) => {
    const budgetRoute = await planRoute(root, { providerId: "anthropic", model: "claude-opus-4-5-20251101", capability: { reasoning: BUDGET_REASONING } });
    const [manual] = plan("anthropic-messages", budgetRoute, { thinkingBudgetTokens: 2048 });
    expect(manual).toMatchObject({ trait: "manual-budget", option: { spelling: { thinking: { type: "enabled", budgetTokens: 2048 }, effort: undefined } } });

    const bound = await planRoute(root, {
      providerId: "anthropic",
      model: "claude-opus-4-5-20251101",
      capability: { reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high"], prefixBound: true } },
    });
    // A carried rung replays thinking, so a prefix-bound model is asked to drop a block whose prefix changed.
    expect(plan("anthropic-messages", bound, { effort: "medium", carryReasoning: "tool-chain" })[0].option.spelling).toEqual({
      thinking: { type: "adaptive", display: "summarized", blockBinding: { prefixMismatchBehavior: "drop_block" } },
      effort: "medium",
    });
    // The off rung replays no thinking, so no binding is asked for.
    expect(plan("anthropic-messages", bound, { effort: "medium", carryReasoning: "off" })[0].option.spelling).toEqual({
      thinking: { type: "adaptive", display: "summarized" },
      effort: "medium",
    });

    const betweenTools = await planRoute(root, {
      providerId: "anthropic",
      model: "claude-opus-4-5-20251101",
      capability: { reasoning: { mode: "adaptive", enabled: true, effortLevels: ["low", "medium", "high"], offMode: "between-tools" } },
    });
    expect(plan("anthropic-messages", betweenTools, { effort: "none" })[0]).toMatchObject({
      trait: "off",
      option: { spelling: { thinking: { type: "between_tools" }, effort: undefined } },
    });
  },
  "google-generative-ai": async (root) => {
    const budgetRoute = await planRoute(root, { providerId: "google", capability: { reasoning: BUDGET_REASONING } });
    expect(plan("google-generative-ai", budgetRoute, { thinkingBudgetTokens: 2048 })[0]).toMatchObject({
      trait: "manual-budget",
      option: { spelling: { thinkingConfig: { includeThoughts: true, thinkingBudget: 2048 } } },
    });
    const level = await planRoute(root, { providerId: "google", capability: { reasoning: EFFORT_REASONING } });
    expect(plan("google-generative-ai", level, { effort: "low" })[0].option.spelling).toEqual({
      thinkingConfig: { includeThoughts: true, thinkingLevel: "low" },
    });
    expect(plan("google-generative-ai", level, { effort: "none" })[0]).toMatchObject({
      trait: "off",
      option: { spelling: { thinkingConfig: { thinkingBudget: 0 } } },
    });
    // An effort above Gemini's levels sends `high` and says so; the SDK refuses any other word before the request leaves.
    const wide = await planRoute(root, { providerId: "google", capability: { reasoning: { ...EFFORT_REASONING, effortLevels: ["low", "high", "max"] } } });
    const [max] = plan("google-generative-ai", wide, { effort: "max" });
    expect(max.option.spelling).toEqual({ thinkingConfig: { includeThoughts: true, thinkingLevel: "high" } });
    expect(max.warnings).toEqual([{ code: WARNING_CODE.effortDropped, message: expect.stringContaining(`"max" sent as "high"`) }]);
    expect(plan("google-generative-ai", wide, { effort: "high" })[0]).toMatchObject({
      option: { spelling: { thinkingConfig: { thinkingLevel: "high" } } },
      warnings: [],
    });
  },
  "agent-sdk": async (root) => {
    const sub = await planRoute(root, {
      providerId: "claude-sub",
      model: "claude-opus-4-5-20251101",
      capability: {
        reasoning: { mode: "adaptive", enabled: true, effortLevels: ["minimal", "low", "medium", "high"], displayModes: ["summarized", "updates"] },
      },
    });
    const minimal = plan("agent-sdk", sub, { effort: "minimal", thinkingDisplay: "updates" })[0];
    expect(minimal.option.spelling).toEqual({ thinking: { type: "adaptive" }, effort: "low", disableThinking: false });
    expect(codes(minimal)).toContain(WARNING_CODE.displayDropped);
    expect(plan("agent-sdk", sub, { effort: "none" })[0].option.spelling).toEqual({
      thinking: { type: "disabled" },
      effort: undefined,
      disableThinking: undefined,
    });
  },
};

for (const [api, drive] of Object.entries(SPELLING_CASES)) {
  test(`the ${api} api spells the resolved reasoning exactly as its wire takes it`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("a mandatory model offers no off fallback, and a demanded off is the only candidate", async () => {
  await using root = await createRuntimeRoot();
  const mandatory = await planRoute(root, { providerId: "vllm", capability: { reasoning: { ...EFFORT_REASONING, mandatory: true } } });
  expect(plan("chat-completions", mandatory, { effort: "high" }).map((candidate) => candidate.tag)).toEqual(["demanded"]);
  const optional = await planRoute(root, { providerId: "vllm", capability: { reasoning: EFFORT_REASONING } });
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
    const route = await planRoute(root, { providerId: "vllm", capability: { reasoning } });
    const knobs = resolveChat(params, generationReadOf(route.connection), { posture: "chat", wire: route.connection.wire });
    expect(knobs.carryReasoning).toBe(rung);
    const carryWarnings = knobs.warnings.filter((entry) => "knob" in entry && entry.knob === "carryReasoning").map((entry) => entry.code);
    expect(carryWarnings).toEqual(warning === null ? [] : [warning]);
  });
}
