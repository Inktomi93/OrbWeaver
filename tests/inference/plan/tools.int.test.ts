// The tools planner per wire: which caller tools ride under which choice, the forced choice's `auto` fallback, a choice
// the model refuses giving way loudly, the one rule every wire answers tools its route cannot carry with, and the
// parallel switch each wire carries or names as ignored.
// @subject packages/inference/src/plan/tools.ts
import type { ChatApi, ParallelToolControl, Wire } from "@orb/contracts/inference";
import { providerIdSchema, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { forcesToolRound, ownText, ProviderError } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import type { ToolsOption, ToolsProposal } from "#inference/contract/compose.ts";
import { SCHEMA_REJECTED_DETAIL } from "#inference/contract/errors.ts";
import { CONFLICT_ROWS, composeRefusalError, composeTurn } from "#inference/plan/compose.ts";
import type { ToolsAsk } from "#inference/plan/tools.ts";
import { noToolToForceReason, planParallelControl, planTools } from "#inference/plan/tools.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { askOf, BUDGET_REASONING, EFFORT_REASONING, FORCED, LOOKUP_TOOL, planRoute, ROUTE_LABEL } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type Provider = Parameters<typeof planRoute>[1]["providerId"];

const TOOLS = [LOOKUP_TOOL];
const NAMED = { type: "tool", toolName: LOOKUP_TOOL.name } as const;
const BUDGET = { thinkingBudgetTokens: 2048 } satisfies UserIntent;
const ONE_AT_A_TIME = { advanced: { parallelToolCalls: false } } satisfies UserIntent;
const PARALLEL_STORED = { advanced: { parallelToolCalls: true } } satisfies UserIntent;

function accepted(proposal: ToolsProposal): Extract<ToolsProposal, { readonly ok: true }>["candidates"] {
  if (!proposal.ok) {
    throw new Error(`the tools planner refused: ${proposal.reasons.join("; ")}`);
  }
  return proposal.candidates;
}

/** The forced choice an ask states; an ask that names none cannot reach the refusal this reads. */
function forcedChoice(choice: ToolsAsk["toolChoice"]): Parameters<typeof noToolToForceReason>[0] {
  if (choice?.type === "required" || choice?.type === "tool") {
    return choice;
  }
  throw new Error("the ask states no forced choice");
}

function plan(route: PlanRoute, ask: ToolsAsk): ToolsProposal {
  return planTools(route.connection, ask);
}

/** One case per wire that carries a chat turn, so a new one fails `tsc` until its tools carriage is pinned. The
 *  in-process `local-light` wire serves embeddings only, so no chat route reaches the planner there. Each wire names a
 *  provider row, a model the planner reads no curated cell of, and the api its turns compose on. */
const CHAT_WIRES: { readonly [W in Exclude<Wire, "local-light">]: { readonly provider: Provider; readonly model?: string; readonly api: ChatApi } } = {
  "openai-compat": { provider: VLLM_PROVIDER_ID, api: "chat-completions" },
  "anthropic-messages": { provider: "anthropic", api: "anthropic-messages" },
  "google-generative-ai": { provider: "google", api: "google-generative-ai" },
  "agent-sdk": { provider: "claude-sub", api: "agent-sdk" },
};

const WIRE_NAMES = ["openai-compat", "anthropic-messages", "google-generative-ai", "agent-sdk"] as const satisfies readonly (keyof typeof CHAT_WIRES)[];

// A model with no function tools, so the route cannot carry the caller's tools on any wire. The agent-sdk wire mounts
// tools as an MCP server it drives itself, so no request carries a caller `tools[]` array even where the model takes tools.
const toolless = (root: Root, wire: keyof typeof CHAT_WIRES): Promise<PlanRoute> =>
  planRoute(root, {
    providerId: CHAT_WIRES[wire].provider,
    ...(CHAT_WIRES[wire].model === undefined ? {} : { model: CHAT_WIRES[wire].model }),
    capability: { tools: undefined },
  });

test.for(WIRE_NAMES)("on the %s wire an offered set its route cannot carry is withdrawn with a warning, never refused", async (wire) => {
  await using root = await createRuntimeRoot();
  const route = await toolless(root, wire);
  const { api } = CHAT_WIRES[wire];
  // The planner demands the set as asked and keeps the withdrawal behind it for a conflict row to justify.
  expect(accepted(plan(route, { tools: TOOLS })).map((candidate) => [candidate.tag, candidate.trait, candidate.option.tools])).toEqual([
    ["demanded", "offered", TOOLS],
    ["fallback", "absent", undefined],
  ]);
  const turn = composeTurn(api, route.connection, route.generation, askOf(route, { tools: TOOLS }));
  expect(turn).toMatchObject({
    ok: true,
    chosen: { tools: { tag: "fallback", trait: "absent" } },
    fallbacks: [{ axis: "tools", row: "tools-uncarried-offered", warning: WARNING_CODE.sdkUnsupportedTool, demanded: "offered", chosen: "absent" }],
  });
  expect(turn.ok ? turn.structured.tools : "refused").toBeUndefined();
  const withdrawn = CONFLICT_ROWS.find((row) => row.id === "tools-uncarried-offered");
  expect(turn.ok ? turn.warnings : []).toContainEqual({
    code: WARNING_CODE.sdkUnsupportedTool,
    message: expect.stringContaining(withdrawn?.reason ?? "no row"),
  });
  // An offered set under `none` asks for no call at all, so it goes the same way.
  expect(composeTurn(api, route.connection, route.generation, askOf(route, { tools: TOOLS, toolChoice: { type: "none" } })).ok).toBe(true);
  // Control: the same turn with no tools gives nothing up.
  expect(composeTurn(api, route.connection, route.generation, askOf(route, {}))).toMatchObject({ ok: true, fallbacks: [] });
});

test.for(WIRE_NAMES)(
  "on the %s wire a forced choice, or terminal declarations, on a route that cannot carry tools refuse the turn with the cause",
  async (wire) => {
    await using root = await createRuntimeRoot();
    const route = await toolless(root, wire);
    const { api } = CHAT_WIRES[wire];
    for (const ask of [
      { tools: TOOLS, toolChoice: FORCED },
      { tools: TOOLS, toolChoice: NAMED },
      { tools: TOOLS, terminalToolsAttached: true },
    ]) {
      const refused = composeTurn(api, route.connection, route.generation, askOf(route, ask));
      expect(refused).toMatchObject({
        ok: false,
        collisions: [{ row: "tools-uncarried-required", axes: ["tools"] }],
        violations: [{ kind: "no-vehicle", cause: "tools-unsupported" }],
      });
      if (refused.ok) {
        throw new Error(`the ${wire} wire composed a turn it cannot do without tools for`);
      }
      const error = composeRefusalError(refused, route.connection, ownText`${ROUTE_LABEL}`);
      expect(error).toBeInstanceOf(ProviderError);
      expect(error).toMatchObject({ kind: "uncomposable", detail: SCHEMA_REJECTED_DETAIL });
    }
    // Control: the wire's route that carries tools composes the same forced ask.
    const carrying = await planRoute(root, { providerId: CHAT_WIRES[wire].provider, capability: wire === "agent-sdk" ? {} : { tools: { parallel: true } } });
    expect(planTools(carrying.connection, { tools: TOOLS, toolChoice: FORCED }).ok).toBe(true);
  },
);

test("a row that gives a forced choice up never justifies dropping the tools of a route that cannot carry them", async () => {
  await using root = await createRuntimeRoot();
  // Manual thinking refuses a forced choice, and `manual-thinking-forced-choice` lets the choice fall to `auto`; on a
  // route with no tools that must not turn into withdrawing the tools: a forced round with no tools is refused.
  const route = await planRoute(root, {
    providerId: "anthropic",
    capability: { reasoning: BUDGET_REASONING, tools: undefined },
  });
  const refused = composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { params: BUDGET, tools: TOOLS, toolChoice: FORCED }));
  expect(refused).toMatchObject({
    ok: false,
    collisions: expect.arrayContaining([expect.objectContaining({ row: "tools-uncarried-required" })]),
    violations: [{ cause: "tools-unsupported" }],
  });
  // Control: the same manual-thinking route that carries tools still gives the choice up to `auto`.
  const carrying = await planRoute(root, { providerId: "anthropic", capability: { reasoning: BUDGET_REASONING } });
  expect(
    composeTurn("anthropic-messages", carrying.connection, carrying.generation, askOf(carrying, { params: BUDGET, tools: TOOLS, toolChoice: FORCED })),
  ).toMatchObject({ ok: true, fallbacks: [{ row: "manual-thinking-forced-choice" }] });
});

test("a route that carries tools sends them under the choice the caller stated", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
  const option = (tools: ToolsOption["tools"], choice: ToolsOption["choice"]): ToolsOption => ({ tools, choice, terminal: false, parallelOff: false });
  // No tools rides nothing and no choice, even when the ask states a choice that forces nothing.
  expect(accepted(plan(route, {}))).toEqual([{ tag: "demanded", option: option(undefined, undefined), trait: "absent", warnings: [] }]);
  expect(accepted(plan(route, { tools: [], toolChoice: { type: "none" } }))).toEqual([
    { tag: "demanded", option: option(undefined, undefined), trait: "absent", warnings: [] },
  ]);
  // Offered tools with no stated choice let the model decide.
  expect(accepted(plan(route, { tools: TOOLS }))).toEqual([{ tag: "demanded", option: option(TOOLS, { type: "auto" }), trait: "offered", warnings: [] }]);
  // A forced choice the model takes is demanded, with `auto` behind it for a conflict row to pick.
  expect(accepted(plan(route, { tools: TOOLS, toolChoice: FORCED }))).toEqual([
    { tag: "demanded", option: option(TOOLS, FORCED), trait: "forced", warnings: [] },
    { tag: "fallback", option: option(TOOLS, { type: "auto" }), trait: "offered", warnings: [] },
  ]);
  expect(accepted(plan(route, { tools: TOOLS, toolChoice: { type: "none" } }))[0]).toMatchObject({
    option: { tools: TOOLS, choice: { type: "none" } },
    trait: "offered",
  });
});

test("a forced choice with no tool to force is refused with its reason, on every wire", async () => {
  await using root = await createRuntimeRoot();
  for (const wire of WIRE_NAMES) {
    const route = await planRoute(root, { providerId: CHAT_WIRES[wire].provider, capability: {} });
    for (const ask of [{ toolChoice: FORCED }, { tools: [], toolChoice: FORCED }, { tools: [], toolChoice: NAMED }]) {
      const refused = plan(route, ask);
      expect(refused).toEqual({ ok: false, reasons: [noToolToForceReason(forcedChoice(ask.toolChoice))] });
      const turn = composeTurn(CHAT_WIRES[wire].api, route.connection, route.generation, askOf(route, ask));
      expect(turn).toMatchObject({ ok: false, refused: [{ axis: "tools" }] });
    }
  }
  // Control: a choice that forces nothing, with no tools, rides nothing and the turn composes.
  const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
  expect(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { tools: [], toolChoice: { type: "auto" } })).ok).toBe(true);
});

test("a choice the model cannot carry gives way in the planner, loudly, with no fallback for compose to weigh", async () => {
  await using root = await createRuntimeRoot();
  const unforced = await planRoute(root, {
    providerId: VLLM_PROVIDER_ID,
    capability: { tools: { parallel: true, requiredChoice: false, namedChoice: false } },
  });
  expect(accepted(plan(unforced, { tools: TOOLS, toolChoice: FORCED }))).toEqual([
    {
      tag: "demanded",
      option: { tools: TOOLS, choice: { type: "auto" }, terminal: false, parallelOff: false },
      trait: "offered",
      warnings: [{ code: WARNING_CODE.toolChoiceDowngraded, message: expect.stringContaining('"required"') }],
    },
  ]);
  expect(accepted(plan(unforced, { tools: TOOLS, toolChoice: NAMED }))[0].warnings).toEqual([
    // The payload names the choice that gave way.
    { code: WARNING_CODE.toolChoiceDowngraded, message: expect.stringContaining('"tool:lookup"') },
  ]);
  // A server that takes `required` but not a named tool keeps the one and downgrades the other.
  const unnamed = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { tools: { parallel: true, namedChoice: false } } });
  expect(accepted(plan(unnamed, { tools: TOOLS, toolChoice: FORCED }))[0]).toMatchObject({ option: { choice: FORCED }, trait: "forced" });
  expect(accepted(plan(unnamed, { tools: TOOLS, toolChoice: NAMED }))).toMatchObject([{ option: { choice: { type: "auto" } }, trait: "offered" }]);
  // A `none` the server cannot carry withholds the tools, since offered tools would stay callable.
  const noNone = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { tools: { parallel: true, noneChoice: false } } });
  expect(accepted(plan(noNone, { tools: TOOLS, toolChoice: { type: "none" } }))).toEqual([
    {
      tag: "demanded",
      option: { tools: undefined, choice: undefined, terminal: false, parallelOff: false },
      trait: "absent",
      warnings: [{ code: WARNING_CODE.toolChoiceDowngraded, message: expect.stringContaining('"none"') }],
    },
  ]);
  // Controls: the forced forms the same server does take keep their choice.
  expect(accepted(plan(noNone, { tools: TOOLS, toolChoice: FORCED }))[0].option.choice).toEqual(FORCED);
  expect(accepted(plan(noNone, { tools: TOOLS, toolChoice: { type: "auto" } }))[0]).toMatchObject({
    option: { tools: TOOLS, choice: { type: "auto" } },
    trait: "offered",
  });
});

/** One case per parallel control a route states, so a new control fails `tsc` until it is pinned here. The control is
 *  route data: two servers on the chat-completions api that state different controls each get their own answer. */
const PARALLEL_CASES: { readonly [C in ParallelToolControl]: (root: Root) => Promise<void> } = {
  "field-where-honoured": async (root) => {
    const route = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
    expect(route.connection.features.parallelToolControl).toBe("field-where-honoured");
    expect(accepted(plan(route, { tools: TOOLS, params: ONE_AT_A_TIME }))[0]).toMatchObject({ option: { parallelOff: true }, warnings: [] });
    // A server that does not read the field is not sent it, and the turn says so.
    const unread = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { tools: { parallel: true, parallelControl: false } } });
    expect(accepted(plan(unread, { tools: TOOLS, params: ONE_AT_A_TIME }))[0]).toMatchObject({
      option: { parallelOff: false },
      warnings: [{ code: WARNING_CODE.samplingKnobDropped, knob: "parallelToolCalls" }],
    });
    // Controls: a stored `true` is the endpoint's own default, and no tools means nothing to limit.
    expect(accepted(plan(route, { tools: TOOLS, params: PARALLEL_STORED }))[0]).toMatchObject({ option: { parallelOff: false }, warnings: [] });
    expect(accepted(plan(unread, { tools: TOOLS, params: PARALLEL_STORED }))[0]).toMatchObject({ option: { parallelOff: false }, warnings: [] });
    expect(accepted(plan(route, { params: ONE_AT_A_TIME }))[0]).toMatchObject({ option: { tools: undefined, parallelOff: false }, warnings: [] });
  },
  field: async (root) => {
    const route = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: {} });
    expect(route.connection.features.parallelToolControl).toBe("field");
    expect(accepted(plan(route, { tools: TOOLS, params: ONE_AT_A_TIME }))[0]).toMatchObject({ option: { parallelOff: true }, warnings: [] });
    expect(accepted(plan(route, { tools: TOOLS, params: PARALLEL_STORED }))[0]).toMatchObject({ option: { parallelOff: false }, warnings: [] });
    expect(accepted(plan(route, { tools: TOOLS }))[0]).toMatchObject({ option: { parallelOff: false }, warnings: [] });
  },
  "parallel-only": async (root) => {
    const route = await planRoute(root, { providerId: "google", capability: {} });
    expect(route.connection.features.parallelToolControl).toBe("parallel-only");
    expect(accepted(plan(route, { tools: TOOLS, params: ONE_AT_A_TIME }))[0]).toMatchObject({
      option: { parallelOff: false },
      warnings: [{ code: WARNING_CODE.samplingKnobDropped, knob: "parallelToolCalls" }],
    });
    // Control: a stored `true` is nothing to ignore on a route whose own behaviour it is.
    expect(accepted(plan(route, { tools: TOOLS, params: PARALLEL_STORED }))[0]).toMatchObject({ option: { parallelOff: false }, warnings: [] });
  },
  none: async (root) => {
    // DeepSeek's chat route is a second server on the chat-completions api that ignores the field
    // (docs/law/deepseek-api-surface.md), so a one-at-a-time ask is not sent there and the turn says so, while the vLLM
    // case above sends it.
    const deepseek = await planRoute(root, { providerId: "deepseek", model: "deepseek-flash", capability: {} });
    expect([deepseek.connection.api, deepseek.connection.features.parallelToolControl]).toEqual(["chat-completions", "none"]);
    expect(accepted(plan(deepseek, { tools: TOOLS, params: ONE_AT_A_TIME }))[0]).toMatchObject({
      option: { parallelOff: false },
      warnings: [{ code: WARNING_CODE.samplingKnobDropped, knob: "parallelToolCalls" }],
    });
    // The agent runtime mounts its tools itself, so the runner asks the planner's switch directly, and any stated value is
    // named as ignored.
    const { connection } = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: {} });
    for (const params of [ONE_AT_A_TIME, PARALLEL_STORED]) {
      expect(planParallelControl(connection, params)).toEqual({
        off: false,
        warnings: [{ code: WARNING_CODE.samplingKnobDropped, knob: "parallelToolCalls", message: expect.stringMatching(/\S/u) }],
      });
    }
    expect(planParallelControl(connection, {})).toEqual({ off: false, warnings: [] });
  },
};

for (const [control, drive] of Object.entries(PARALLEL_CASES)) {
  test(`the tools planner owns the one-at-a-time switch on a route whose control is ${control}`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("a withdrawn set carries no parallel warning: the switch governs only tools that ride", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: "google", capability: { tools: undefined } });
  const turn = composeTurn("google-generative-ai", route.connection, route.generation, askOf(route, { tools: TOOLS, params: ONE_AT_A_TIME }));
  expect(turn.ok ? turn.warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobDropped) : "refused").toEqual([]);
});

test("a forced round asks the tools planner: a toolless route and a model that refuses forcing both say no", async () => {
  await using root = await createRuntimeRoot();
  const chat = (capability: Parameters<typeof generationCapability>[0]): ReturnType<typeof wireConnection<"chat">> =>
    wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse(VLLM_PROVIDER_ID),
      model: "plan-model",
      capability: generationCapability(capability),
    });
  expect(forcesToolRound(await chat({ tools: undefined }), TOOLS, {})).toBe(false);
  expect(forcesToolRound(await chat({ tools: { parallel: true, requiredChoice: false } }), TOOLS, {})).toBe(false);
  // No tool to force is no forced round.
  expect(forcesToolRound(await chat({}), [], {})).toBe(false);
  // Control: a model that takes a forced choice goes out forced.
  expect(forcesToolRound(await chat({}), TOOLS, {})).toBe(true);
});

test("a forced round judges the turn composed with the round's own params: thinking on withdraws the forced choice", async () => {
  await using root = await createRuntimeRoot();
  // DeepSeek's chat route holds a required choice only while the model does not think (`thinking-forced-choice`).
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse("deepseek"),
    model: "deepseek-flash",
    capability: generationCapability({ reasoning: EFFORT_REASONING }),
  });
  expect(forcesToolRound(connection, TOOLS, { effort: "high" })).toBe(false);
  expect(forcesToolRound(connection, TOOLS, { effort: "none" })).toBe(true);
});
