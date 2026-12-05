// The tools planner per wire: which caller tools ride under which choice, the forced choice's `auto` fallback, a choice
// the model refuses giving way loudly, and what each wire does with tools its route cannot carry.
// @subject packages/inference-next/src/plan/tools.ts
import type { Wire } from "@orb/contracts/inference";
import { providerIdSchema, WARNING_CODE } from "@orb/contracts/inference";
import { forcesToolRound, ProviderError } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import type { ToolsProposal } from "#inference-next/contract/compose.ts";
import { SCHEMA_REJECTED_DETAIL } from "#inference-next/contract/errors.ts";
import { composeRefusalError, composeTurn } from "#inference-next/plan/compose.ts";
import type { ToolsAsk } from "#inference-next/plan/tools.ts";
import { planTools } from "#inference-next/plan/tools.ts";
import { createRuntimeRoot, generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { askOf, FORCED, LOOKUP_TOOL, planRoute, ROUTE_LABEL } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

const TOOLS = [LOOKUP_TOOL];
const NAMED = { mode: "tool", name: LOOKUP_TOOL.name } as const;

function accepted(proposal: ToolsProposal): Extract<ToolsProposal, { readonly ok: true }>["candidates"] {
  if (!proposal.ok) {
    throw new Error(`the tools planner refused: ${proposal.reasons.join("; ")}`);
  }
  return proposal.candidates;
}

function plan(route: PlanRoute, ask: ToolsAsk): ToolsProposal {
  return planTools(route.connection, ask);
}

/** The refusal a route that cannot carry tools gives: the cause the client maps, and its description as the reason. */
function expectRefused(proposal: ToolsProposal): void {
  if (proposal.ok) {
    throw new Error("the tools planner accepted tools a toolless route cannot carry");
  }
  expect(proposal.violations).toMatchObject([{ kind: "no-vehicle", cause: "tools-unsupported" }]);
  expect(proposal.reasons).toHaveLength(proposal.violations.length);
}

/** One case per wire that carries a chat turn, so a new one fails `tsc` until its tools carriage is pinned. The
 *  in-process `local-light` wire serves embeddings only, so no chat route reaches the planner there. */
const WIRE_CASES: { readonly [W in Exclude<Wire, "local-light">]: (root: Root) => Promise<void> } = {
  "openai-compat": async (root) => {
    const route = await planRoute(root, { providerId: "vllm", capability: {} });
    // No tools rides nothing and no choice, even when the ask states one: a choice with no tools is refused upstream.
    expect(accepted(plan(route, {}))).toEqual([{ tag: "demanded", option: { tools: undefined, choice: undefined }, trait: "absent", warnings: [] }]);
    expect(accepted(plan(route, { tools: [], toolChoice: FORCED }))).toEqual([
      { tag: "demanded", option: { tools: undefined, choice: undefined }, trait: "absent", warnings: [] },
    ]);
    // Offered tools with no stated choice let the model decide.
    expect(accepted(plan(route, { tools: TOOLS }))).toEqual([
      { tag: "demanded", option: { tools: TOOLS, choice: { mode: "auto" } }, trait: "offered", warnings: [] },
    ]);
    // A forced choice the model takes is demanded, with `auto` behind it for a conflict row to pick.
    expect(accepted(plan(route, { tools: TOOLS, toolChoice: FORCED }))).toEqual([
      { tag: "demanded", option: { tools: TOOLS, choice: FORCED }, trait: "forced", warnings: [] },
      { tag: "fallback", option: { tools: TOOLS, choice: { mode: "auto" } }, trait: "offered", warnings: [] },
    ]);
    expect(accepted(plan(route, { tools: TOOLS, toolChoice: { mode: "none" } }))[0]).toMatchObject({
      option: { tools: TOOLS, choice: { mode: "none" } },
      trait: "offered",
    });
    // A model with no function tools refuses the turn, naming the cause the client maps.
    const toolless = await planRoute(root, { providerId: "vllm", capability: { tools: undefined } });
    expectRefused(plan(toolless, { tools: TOOLS }));
    // Control: the same toolless route with no tools composes.
    expect(plan(toolless, {}).ok).toBe(true);
  },
  "anthropic-messages": async (root) => {
    const route = await planRoute(root, { providerId: "anthropic", model: "claude-opus-4-5-20251101", capability: {} });
    expect(accepted(plan(route, { tools: TOOLS, toolChoice: NAMED })).map((candidate) => [candidate.tag, candidate.trait, candidate.option.choice])).toEqual([
      ["demanded", "forced", NAMED],
      ["fallback", "offered", { mode: "auto" }],
    ]);
    // An id no curated row names, so the declared capability is the whole answer.
    const toolless = await planRoute(root, { providerId: "anthropic", capability: { tools: undefined } });
    expectRefused(plan(toolless, { tools: TOOLS }));
  },
  "google-generative-ai": async (root) => {
    // Google sends the turn without tools its model cannot take, and says so, where every other wire refuses.
    const toolless = await planRoute(root, { providerId: "google", capability: { tools: undefined } });
    expect(accepted(plan(toolless, { tools: TOOLS, toolChoice: FORCED }))).toEqual([
      {
        tag: "demanded",
        option: { tools: undefined, choice: undefined },
        trait: "absent",
        warnings: [{ code: WARNING_CODE.sdkUnsupportedTool, message: expect.stringMatching(/\S/u) }],
      },
    ]);
    // Control: a Google model that takes tools carries them.
    const route = await planRoute(root, { providerId: "google", capability: {} });
    expect(accepted(plan(route, { tools: TOOLS }))[0]).toMatchObject({ option: { tools: TOOLS, choice: { mode: "auto" } }, trait: "offered", warnings: [] });
  },
  "agent-sdk": async (root) => {
    // The runtime mounts tools as an MCP server it drives itself, so no request carries a caller `tools[]` array.
    const route = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-4-5-20251101", capability: {} });
    expectRefused(plan(route, { tools: TOOLS }));
    expect(plan(route, {}).ok).toBe(true);
  },
};

for (const [wire, drive] of Object.entries(WIRE_CASES)) {
  test(`the tools planner on the ${wire} wire`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("a choice the model cannot carry gives way in the planner, loudly, with no fallback for compose to weigh", async () => {
  await using root = await createRuntimeRoot();
  const unforced = await planRoute(root, { providerId: "vllm", capability: { tools: { parallel: true, requiredChoice: false, namedChoice: false } } });
  expect(accepted(plan(unforced, { tools: TOOLS, toolChoice: FORCED }))).toEqual([
    {
      tag: "demanded",
      option: { tools: TOOLS, choice: { mode: "auto" } },
      trait: "offered",
      warnings: [{ code: WARNING_CODE.toolChoiceDowngraded, message: expect.stringContaining('"required"') }],
    },
  ]);
  expect(accepted(plan(unforced, { tools: TOOLS, toolChoice: NAMED }))[0].warnings).toEqual([
    // The payload names the choice that gave way.
    { code: WARNING_CODE.toolChoiceDowngraded, message: expect.stringContaining('"tool:lookup"') },
  ]);
  // A server that takes `required` but not a named tool keeps the one and downgrades the other.
  const unnamed = await planRoute(root, { providerId: "vllm", capability: { tools: { parallel: true, namedChoice: false } } });
  expect(accepted(plan(unnamed, { tools: TOOLS, toolChoice: FORCED }))[0]).toMatchObject({ option: { choice: FORCED }, trait: "forced" });
  expect(accepted(plan(unnamed, { tools: TOOLS, toolChoice: NAMED }))).toMatchObject([{ option: { choice: { mode: "auto" } }, trait: "offered" }]);
  // A `none` the server cannot carry withholds the tools, since offered tools would stay callable.
  const noNone = await planRoute(root, { providerId: "vllm", capability: { tools: { parallel: true, noneChoice: false } } });
  expect(accepted(plan(noNone, { tools: TOOLS, toolChoice: { mode: "none" } }))).toEqual([
    {
      tag: "demanded",
      option: { tools: undefined, choice: undefined },
      trait: "absent",
      warnings: [{ code: WARNING_CODE.toolChoiceDowngraded, message: expect.stringContaining('"none"') }],
    },
  ]);
  // Controls: the forced forms the same server does take keep their choice.
  expect(accepted(plan(noNone, { tools: TOOLS, toolChoice: FORCED }))[0].option.choice).toEqual(FORCED);
  expect(accepted(plan(noNone, { tools: TOOLS, toolChoice: { mode: "auto" } }))).toEqual([
    { tag: "demanded", option: { tools: TOOLS, choice: { mode: "auto" } }, trait: "offered", warnings: [] },
  ]);
});

test("a tools refusal reaches the turn as the structured violation the client maps", async () => {
  await using root = await createRuntimeRoot();
  const toolless = await planRoute(root, { providerId: "vllm", capability: { tools: undefined } });
  const refused = composeTurn("chat-completions", toolless.connection, toolless.generation, askOf(toolless, { tools: TOOLS }));
  expect(refused).toMatchObject({ ok: false, refused: [{ axis: "tools" }], violations: [{ cause: "tools-unsupported" }] });
  if (refused.ok) {
    throw new Error("the toolless route composed a tools turn");
  }
  const error = composeRefusalError(refused, toolless.connection, ROUTE_LABEL);
  expect(error).toBeInstanceOf(ProviderError);
  expect(error).toMatchObject({ kind: "invalid", detail: SCHEMA_REJECTED_DETAIL });
});

test("a forced round asks the tools planner: a toolless route and a model that refuses forcing both say no", async () => {
  await using root = await createRuntimeRoot();
  const chat = (capability: Parameters<typeof generationCapability>[0]): ReturnType<typeof wireConnection<"chat">> =>
    wireConnection(root, { task: "chat", providerId: providerIdSchema.parse("vllm"), model: "plan-model", capability: generationCapability(capability) });
  expect(forcesToolRound(await chat({ tools: undefined }), TOOLS)).toBe(false);
  expect(forcesToolRound(await chat({ tools: { parallel: true, requiredChoice: false } }), TOOLS)).toBe(false);
  // Control: a model that takes a forced choice goes out forced.
  expect(forcesToolRound(await chat({}), TOOLS)).toBe(true);
});
