// One turn's axes composed together: each conflict row is a case that drives a real route into it, and the property
// walks the product of routes and asks to show that every turn either composes to a combination no row matches, with
// each fallback named by the row that required it, or refuses naming what collided.
// @subject packages/inference-next/src/plan/compose.ts
import type { ChatApi, Wire } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { ProviderError } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import fc from "fast-check";
import type { ComposedTurn, ComposeRefusal, ConflictRowId } from "#inference-next/contract/compose.ts";
import { COMPOSE_AXES } from "#inference-next/contract/compose.ts";
import { SCHEMA_REJECTED_DETAIL } from "#inference-next/contract/errors.ts";
import type { ComposeAsk } from "#inference-next/plan/compose.ts";
import { CONFLICT_ROWS, composeRefusalError, composeTurn, fallbackWarning, rowMatches, rowsFor, structuredFitFor } from "#inference-next/plan/compose.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { ANSWER_FORMAT, askOf, BUDGET_REASONING, EFFORT_REASONING, FORCED, LOOKUP_TOOL, PREFILL_TURNS, planRoute, ROUTE_LABEL } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

const HIGH = { effort: "high" } satisfies UserIntent;
const OFF = { effort: "none" } satisfies UserIntent;
const BUDGET = { thinkingBudgetTokens: 2048 } satisfies UserIntent;

function composed(turn: ComposedTurn<ChatApi> | ComposeRefusal): ComposedTurn<ChatApi> {
  if (!turn.ok) {
    throw new Error(`the turn refused: ${JSON.stringify(turn)}`);
  }
  return turn;
}

function refusal(turn: ComposedTurn<ChatApi> | ComposeRefusal): ComposeRefusal {
  if (turn.ok) {
    throw new Error("the turn composed where a refusal was expected");
  }
  return turn;
}

function vllm(root: Root, transport?: Parameters<typeof planRoute>[1]["transport"]): Promise<PlanRoute> {
  return planRoute(root, {
    providerId: "vllm",
    capability: { reasoning: EFFORT_REASONING, turns: PREFILL_TURNS },
    ...(transport === undefined ? {} : { transport }),
  });
}

function claude(root: Root, capability: Parameters<typeof planRoute>[1]["capability"]): Promise<PlanRoute> {
  return planRoute(root, { providerId: "anthropic", model: "claude-opus-4-5-20251101", capability });
}

/** A route whose tool calls need reasoning off, its structured carriers limited to `carriers`. */
function reasoningOffTools(root: Root, carriers: readonly ("schema" | "json-object")[]): Promise<PlanRoute> {
  return planRoute(root, {
    providerId: "openai",
    capability: {
      reasoning: EFFORT_REASONING,
      tools: { parallel: true, requiresReasoningOff: true },
      output: { maxTokens: { min: 1, max: 8192 }, structured: [...carriers], modalities: ["text"] },
    },
  });
}

/** One case per conflict row, keyed by the row id, so a new row fails `tsc` until it has a case here. Each case drives a
 *  real route into the row and pins what the row decided, beside a control on the same route that the row leaves alone. */
const ROW_CASES: { readonly [Id in ConflictRowId]: (root: Root) => Promise<void> } = {
  "prefill-stamp-with-tools": async (root) => {
    const route = await vllm(root);
    const turn = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { endsOnAssistant: true, tools: [LOOKUP_TOOL] })));
    expect(turn.turns).toEqual({ stamp: { kind: "none" }, betaRoute: false });
    expect(turn.fallbacks).toEqual([
      {
        axis: "turns",
        row: "prefill-stamp-with-tools",
        warning: WARNING_CODE.prefillSuppressedByTools,
        demanded: "continue-final-message",
        chosen: "plain-trailing-row",
      },
    ]);
    expect(turn.warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.prefillSuppressedByTools }));
    // Control: the same row with no tools, or an empty tool list, stamps the continuation.
    for (const tools of [undefined, []]) {
      const untooled = composed(
        composeTurn(
          "chat-completions",
          route.connection,
          route.generation,
          askOf(route, { endsOnAssistant: true, params: OFF, ...(tools === undefined ? {} : { tools }) }),
        ),
      );
      expect([untooled.turns.stamp, untooled.fallbacks]).toEqual([{ kind: "continue-final-message" }, []]);
    }
  },
  "prefill-suppresses-thinking": async (root) => {
    const route = await vllm(root);
    const turn = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { endsOnAssistant: true, params: HIGH })));
    expect(turn.turns.stamp).toEqual({ kind: "continue-final-message" });
    expect(turn.chosen.reasoning).toEqual({ tag: "fallback", trait: "off" });
    expect(turn.reasoning.spelling).toMatchObject({ channel: "compatible", word: undefined, templateThinking: false });
    expect(turn.fallbacks).toEqual([
      { axis: "reasoning", row: "prefill-suppresses-thinking", warning: WARNING_CODE.reasoningDroppedForPrefill, demanded: "on", chosen: "off" },
    ]);
    // Control: a thinking switch the user's own body decides is theirs, so the interlock does not hold on that route.
    const theirs = await vllm(root, { includeBody: { ["chat_template_kwargs"]: { ["enable_thinking"]: true } } });
    const kept = composed(composeTurn("chat-completions", theirs.connection, theirs.generation, askOf(theirs, { endsOnAssistant: true, params: HIGH })));
    expect(kept.turns.stamp).toEqual({ kind: "continue-final-message" });
    expect(kept.chosen.reasoning).toEqual({ tag: "demanded", trait: "on" });
  },
  "manual-thinking-forced-choice": async (root) => {
    const route = await claude(root, { reasoning: BUDGET_REASONING });
    const turn = composed(
      composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { params: BUDGET, tools: [LOOKUP_TOOL], toolChoice: FORCED })),
    );
    expect(turn.chosen.reasoning).toEqual({ tag: "demanded", trait: "manual-budget" });
    expect(turn.structured.toolChoice).toEqual({ mode: "auto" });
    expect(turn.fallbacks).toEqual([
      { axis: "tools", row: "manual-thinking-forced-choice", warning: WARNING_CODE.toolChoiceDowngraded, demanded: "forced", chosen: "offered" },
    ]);
    // Control: adaptive thinking keeps the forced choice.
    const adaptive = await claude(root, {});
    const forced = composed(
      composeTurn("anthropic-messages", adaptive.connection, adaptive.generation, askOf(adaptive, { params: HIGH, tools: [LOOKUP_TOOL], toolChoice: FORCED })),
    );
    expect(forced.structured.toolChoice).toEqual(FORCED);
  },
  "manual-thinking-forced-carrier": async (root) => {
    const capability = {
      reasoning: BUDGET_REASONING,
      output: { maxTokens: { min: 1, max: 8192 }, structured: ["json-object" as const], modalities: ["text" as const] },
    };
    const route = await claude(root, capability);
    const turn = composed(composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { params: BUDGET, formats: [ANSWER_FORMAT] })));
    expect(turn.structured.responseFormat?.vehicle).toBe("offered-tool");
    expect(turn.fallbacks).toEqual([
      {
        axis: "structured",
        row: "manual-thinking-forced-carrier",
        warning: WARNING_CODE.toolChoiceDowngraded,
        demanded: "forced-tool",
        chosen: "offered-tool",
      },
    ]);
    // Control: with thinking off the payload keeps its forced tool.
    const off = composed(composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { params: OFF, formats: [ANSWER_FORMAT] })));
    expect(off.structured.responseFormat?.vehicle).toBe("forced-tool");
  },
  "prefill-native-format": async (root) => {
    const route = await claude(root, { turns: PREFILL_TURNS });
    const turn = composed(
      composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { endsOnAssistant: true, params: OFF, formats: [ANSWER_FORMAT] })),
    );
    expect(turn.structured.responseFormat?.vehicle).toBe("forced-tool");
    expect(turn.fallbacks).toEqual([
      { axis: "structured", row: "prefill-native-format", warning: WARNING_CODE.sdkCompatibility, demanded: "native", chosen: "forced-tool" },
    ]);
    // Control: a closed turn keeps the native format.
    const closed = composed(composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { formats: [ANSWER_FORMAT] })));
    expect(closed.structured.responseFormat?.vehicle).toBe("response-format");
  },
  "prefill-native-format-with-tools": async (root) => {
    const route = await claude(root, { turns: PREFILL_TURNS });
    // The payload may give up the native format, but no tool carrier rides beside the caller's own tools, so the turn
    // refuses with the cause the client maps.
    const refused = refusal(
      composeTurn(
        "anthropic-messages",
        route.connection,
        route.generation,
        askOf(route, { endsOnAssistant: true, params: OFF, formats: [ANSWER_FORMAT], tools: [LOOKUP_TOOL] }),
      ),
    );
    expect(refused).toMatchObject({
      collisions: [{ row: "prefill-native-format-with-tools", axes: ["turns", "structured", "tools"] }],
      violations: [{ kind: "no-vehicle", cause: "tools-with-prefill" }],
    });
    // Control: the same tools on a closed turn keep the native format beside them.
    const closed = composed(
      composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { formats: [ANSWER_FORMAT], tools: [LOOKUP_TOOL] })),
    );
    expect(closed.structured.responseFormat?.vehicle).toBe("response-format");
  },
  "prefill-with-thinking": async (root) => {
    const route = await claude(root, { turns: PREFILL_TURNS, reasoning: BUDGET_REASONING });
    const turn = composed(composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { endsOnAssistant: true, params: BUDGET })));
    expect(turn.chosen.reasoning).toEqual({ tag: "fallback", trait: "off" });
    expect(turn.fallbacks).toEqual([
      { axis: "reasoning", row: "prefill-with-thinking", warning: WARNING_CODE.reasoningDroppedForPrefill, demanded: "manual-budget", chosen: "off" },
    ]);
    expect(turn.warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.reasoningDroppedForPrefill }));
    // A model that cannot turn thinking off has nothing to give way, so the turn refuses naming both axes.
    const mandatory = await claude(root, { turns: PREFILL_TURNS, reasoning: { ...BUDGET_REASONING, mandatory: true } });
    const refused = refusal(
      composeTurn("anthropic-messages", mandatory.connection, mandatory.generation, askOf(mandatory, { endsOnAssistant: true, params: BUDGET })),
    );
    expect(refused).toMatchObject({ collisions: [{ row: "prefill-with-thinking", axes: ["turns", "reasoning"] }], violations: [] });
    // Control: a closed turn keeps its budget, and a prefill on a turn whose thinking is off gives nothing up.
    const closed = composed(composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { params: BUDGET })));
    expect(closed.chosen.reasoning).toEqual({ tag: "demanded", trait: "manual-budget" });
    const plain = composed(composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { endsOnAssistant: true, params: OFF })));
    expect([plain.chosen.reasoning, plain.fallbacks]).toEqual([{ tag: "demanded", trait: "off" }, []]);
  },
  "reasoning-forbids-tools": async (root) => {
    const route = await reasoningOffTools(root, ["schema"]);
    const refused = refusal(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { params: HIGH, tools: [LOOKUP_TOOL] })));
    expect(refused).toEqual({
      ok: false,
      refused: [],
      collisions: [{ row: "reasoning-forbids-tools", axes: ["reasoning", "tools"], reason: "tool calls on this API route require reasoning off" }],
      violations: [{ kind: "no-vehicle", mode: route.connection.features.structuredMode, cause: "tools-with-reasoning" }],
    });
    const error = composeRefusalError(refused, route.connection, ROUTE_LABEL);
    expect(error).toBeInstanceOf(ProviderError);
    expect(error).toMatchObject({ kind: "invalid", retryable: false, model: route.connection.model, detail: SCHEMA_REJECTED_DETAIL });
    expect(error.violations).toEqual(refused.violations);
    expect(error.message).toMatch(/reasoning × tools: tool calls on this API route require reasoning off/u);
    // Control: the same tools with reasoning off compose.
    const off = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { params: OFF, tools: [LOOKUP_TOOL] })));
    expect(off.structured.tools).toMatchObject([{ name: LOOKUP_TOOL.name }]);
  },
  "reasoning-forbids-tool-carriers": async (root) => {
    const route = await reasoningOffTools(root, ["json-object"]);
    const refused = refusal(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { params: HIGH, formats: [ANSWER_FORMAT] })));
    expect(refused).toMatchObject({
      collisions: [{ row: "reasoning-forbids-tool-carriers", axes: ["reasoning", "structured"] }],
      violations: [{ kind: "no-vehicle", cause: "tools-with-reasoning" }],
    });
    expect(composeRefusalError(refused, route.connection, ROUTE_LABEL).detail).toBe(SCHEMA_REJECTED_DETAIL);
    // Control: with reasoning off the payload rides its forced tool.
    const off = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { params: OFF, formats: [ANSWER_FORMAT] })));
    expect(off.structured.responseFormat?.vehicle).toBe("forced-tool");
  },
  "tools-uncarried-offered": async (root) => {
    const toolless = await planRoute(root, { providerId: "vllm", capability: { tools: undefined } });
    const turn = composed(composeTurn("chat-completions", toolless.connection, toolless.generation, askOf(toolless, { tools: [LOOKUP_TOOL] })));
    expect(turn.structured.tools).toBeUndefined();
    expect(turn.chosen.tools).toEqual({ tag: "fallback", trait: "absent" });
    expect(turn.fallbacks).toEqual([
      { axis: "tools", row: "tools-uncarried-offered", warning: WARNING_CODE.sdkUnsupportedTool, demanded: "offered", chosen: "absent" },
    ]);
    expect(turn.warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.sdkUnsupportedTool }));
    // Control: a route that carries tools keeps them, with nothing given up.
    const carrying = await vllm(root);
    const kept = composed(composeTurn("chat-completions", carrying.connection, carrying.generation, askOf(carrying, { params: OFF, tools: [LOOKUP_TOOL] })));
    expect([kept.structured.tools?.map((tool) => tool.name), kept.fallbacks]).toEqual([[LOOKUP_TOOL.name], []]);
  },
  "tools-uncarried-required": async (root) => {
    const toolless = await planRoute(root, { providerId: "vllm", capability: { tools: undefined } });
    // A forced choice and terminal declarations are both turns that cannot go without their tools.
    for (const ask of [
      { tools: [LOOKUP_TOOL], toolChoice: FORCED },
      { tools: [LOOKUP_TOOL], terminalToolsAttached: true },
    ]) {
      const refused = refusal(composeTurn("chat-completions", toolless.connection, toolless.generation, askOf(toolless, ask)));
      expect(refused).toMatchObject({
        collisions: [{ row: "tools-uncarried-required", axes: ["tools"] }],
        violations: [{ kind: "no-vehicle", cause: "tools-unsupported" }],
      });
      expect(composeRefusalError(refused, toolless.connection, ROUTE_LABEL).detail).toBe(SCHEMA_REJECTED_DETAIL);
    }
    // Control: the same terminal declarations on a route that carries tools compose, as required tools.
    const carrying = await vllm(root);
    const terminal = composed(
      composeTurn(
        "chat-completions",
        carrying.connection,
        carrying.generation,
        askOf(carrying, { params: OFF, tools: [LOOKUP_TOOL], terminalToolsAttached: true }),
      ),
    );
    expect(terminal.chosen.tools).toEqual({ tag: "demanded", trait: "required" });
  },
  "continue-uncarried": async (root) => {
    // The Responses route cannot continue a trailing row: it rides plain, and the fallback says the continuation was lost.
    const route = await vllm(root);
    const turn = composed(composeTurn("responses", route.connection, route.generation, askOf(route, { endsOnAssistant: true, params: OFF })));
    expect(turn.turns).toEqual({ stamp: { kind: "none" }, betaRoute: false });
    expect(turn.chosen.turns).toEqual({ tag: "fallback", trait: "plain-trailing-row" });
    expect(turn.fallbacks).toEqual([
      { axis: "turns", row: "continue-uncarried", warning: WARNING_CODE.prefillContinuationLost, demanded: "continue-uncarried", chosen: "plain-trailing-row" },
    ]);
    expect(turn.warnings).toContainEqual(expect.objectContaining({ code: WARNING_CODE.prefillContinuationLost }));
    // Controls: the same turn on the route that stamps the continuation gives nothing up, and a closed turn on the
    // Responses route has no continuation to lose.
    const continued = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { endsOnAssistant: true, params: OFF })));
    expect([continued.turns.stamp, continued.fallbacks]).toEqual([{ kind: "continue-final-message" }, []]);
    expect(composed(composeTurn("responses", route.connection, route.generation, askOf(route, { params: OFF }))).fallbacks).toEqual([]);
  },
};

for (const [row, drive] of Object.entries(ROW_CASES)) {
  test(`conflict row ${row}: the turn takes the row's fallback or refusal, and a turn outside the row is left alone`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("a route whose model takes no prefill refuses a trailing assistant row before any other axis is planned", async () => {
  await using root = await createRuntimeRoot();
  const route = await claude(root, {});
  const refused = composeTurn("anthropic-messages", route.connection, route.generation, askOf(route, { endsOnAssistant: true }));
  expect(refused).toEqual({
    ok: false,
    refused: [{ axis: "turns", reasons: ["the delivered history ends on an assistant row, and this model does not accept assistant message prefill"] }],
    collisions: [],
    violations: [],
  });
  // A planner's own refusal carries its reasons and no schema detail: nothing about the payload was refused.
  const error = composeRefusalError(refusal(refused), route.connection, ROUTE_LABEL);
  expect(error).toMatchObject({ kind: "invalid", retryable: false, model: route.connection.model, detail: undefined });
  expect(error.message).toContain("this model does not accept assistant message prefill");
});

test("the vLLM interlock holds only where the server would be told off: a mandatory model and a thinking switch the user's body owns keep thinking on a prefill", async () => {
  await using root = await createRuntimeRoot();
  const ask = { endsOnAssistant: true, params: HIGH } as const;
  const mandatory = await planRoute(root, { providerId: "vllm", capability: { reasoning: { ...EFFORT_REASONING, mandatory: true }, turns: PREFILL_TURNS } });
  const theirs = await vllm(root, { includeBody: { ["chat_template_kwargs"]: { ["enable_thinking"]: true } } });
  for (const route of [mandatory, theirs]) {
    const turn = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, ask)));
    expect([turn.chosen.reasoning, turn.fallbacks]).toEqual([{ tag: "demanded", trait: "on" }, []]);
  }
  // Control: the stock route gives thinking up for the continuation.
  const stock = await vllm(root);
  const turn = composed(composeTurn("chat-completions", stock.connection, stock.generation, askOf(stock, ask)));
  expect(turn.chosen.reasoning).toEqual({ tag: "fallback", trait: "off" });
});

test("a strict caller tool rides the beta route beside a plain turn, and a tool that is not strict does not", async () => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId: "deepseek", capability: {} });
  const strict = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { tools: [{ ...LOOKUP_TOOL, strict: true }] })));
  // The turn itself stamps nothing, so the strict tool alone moves the route.
  expect([strict.turns.betaRoute, strict.betaRoute]).toEqual([false, true]);
  const loose = composed(composeTurn("chat-completions", route.connection, route.generation, askOf(route, { tools: [{ ...LOOKUP_TOOL, strict: false }] })));
  expect(loose.betaRoute).toBe(false);
});

test("the structured fit previews the carrier a payload would ride through the same rows a turn composes", async () => {
  await using root = await createRuntimeRoot();
  const native = await vllm(root);
  expect(structuredFitFor(native.connection, ANSWER_FORMAT, false)).toEqual({ ok: true, native: true });
  // A route whose only carrier is a forced tool: off, the payload rides it; on, the reasoning row leaves it none.
  const toolOnly = await reasoningOffTools(root, ["json-object"]);
  expect(structuredFitFor(toolOnly.connection, ANSWER_FORMAT, true)).toEqual({ ok: true, native: false });
  const on = structuredFitFor(toolOnly.connection, ANSWER_FORMAT, false);
  expect(on).toMatchObject({ ok: false, violations: expect.arrayContaining([expect.objectContaining({ kind: "no-vehicle", cause: "tools-with-reasoning" })]) });
});

// ── the completeness property ───────────────────────────────────────────────────────────────────────────────────

interface Profile {
  readonly api: ChatApi;
  readonly route: PlanRoute;
}

/** The routes the product walks: every row family's route, one of each kind of prefill, and a plain hosted route. */
async function profiles(root: Root): Promise<readonly Profile[]> {
  return [
    { api: "chat-completions", route: await vllm(root) },
    {
      api: "chat-completions",
      route: await planRoute(root, { providerId: "deepseek", capability: { reasoning: EFFORT_REASONING, turns: PREFILL_TURNS } }),
    },
    { api: "anthropic-messages", route: await claude(root, { reasoning: BUDGET_REASONING, turns: PREFILL_TURNS }) },
    { api: "anthropic-messages", route: await claude(root, { turns: PREFILL_TURNS }) },
    { api: "chat-completions", route: await reasoningOffTools(root, ["schema"]) },
    { api: "chat-completions", route: await reasoningOffTools(root, ["json-object"]) },
    { api: "google-generative-ai", route: await planRoute(root, { providerId: "google", capability: { reasoning: EFFORT_REASONING } }) },
    { api: "chat-completions", route: await planRoute(root, { providerId: "openrouter", capability: { reasoning: EFFORT_REASONING } }) },
  ];
}

const PARAMS = [{}, HIGH, OFF, BUDGET] as const satisfies readonly UserIntent[];
const TOOLS = ["none", "offered", "forced"] as const;

interface Draw {
  readonly profile: number;
  readonly params: (typeof PARAMS)[number];
  readonly tools: (typeof TOOLS)[number];
  readonly format: boolean;
  readonly endsOnAssistant: boolean;
}

function askFor(profile: Profile, draw: Draw): ComposeAsk {
  return askOf(profile.route, {
    params: draw.params,
    endsOnAssistant: draw.endsOnAssistant,
    ...(draw.format ? { formats: [ANSWER_FORMAT] } : {}),
    ...(draw.tools === "none" ? {} : { tools: [LOOKUP_TOOL] }),
    ...(draw.tools === "forced" ? { toolChoice: FORCED } : {}),
  });
}

const OUTCOMES = ["composed", "fell-back", "refused"] as const;
type Outcome = (typeof OUTCOMES)[number];

interface Checked {
  readonly outcome: Outcome;
  /** Each broken invariant, named; an empty list is a legal turn. */
  readonly broken: readonly string[];
}

/** The invariants every turn holds: a composed turn matches no row on its route, each axis it moved off its demanded
 *  candidate is named once by a row that lets that axis give way, and each such fallback is told; a refusal names its
 *  planner's reasons, the axes of every row that collided, or the structured violations. */
function checkTurn(wire: Wire, route: PlanRoute, turn: ComposedTurn<ChatApi> | ComposeRefusal): Checked {
  if (!turn.ok) {
    const named =
      turn.refused.some((entry) => entry.reasons.length > 0) || turn.collisions.some((collision) => collision.axes.length > 1) || turn.violations.length > 0;
    return { outcome: "refused", broken: named ? [] : ["a refusal that names nothing"] };
  }
  const traits = {
    turns: turn.chosen.turns.trait,
    reasoning: turn.chosen.reasoning.trait,
    structured: turn.chosen.structured.trait,
    tools: turn.chosen.tools.trait,
    sampling: turn.chosen.sampling.trait,
    cache: turn.chosen.cache.trait,
  };
  const matched = rowsFor(wire, route)
    .filter((row) => rowMatches(row, traits))
    .map((row) => `the chosen combination matches row ${row.id}`);
  const moved = COMPOSE_AXES.filter((axis) => turn.chosen[axis].tag === "fallback").join(",");
  const named = turn.fallbacks.map((fallback) => fallback.axis).join(",");
  const unjustified = turn.fallbacks.flatMap((fallback) => {
    const row = CONFLICT_ROWS.find((candidate) => candidate.id === fallback.row);
    const yields = row?.yields.some((axis) => axis === fallback.axis) === true;
    const warning = fallbackWarning(fallback);
    const told = turn.warnings.some((sent) => sent.code === warning.code && sent.message === warning.message);
    return [
      ...(yields ? [] : [`${fallback.axis} gave way under ${fallback.row}, which does not yield it`]),
      ...(told ? [] : [`${fallback.axis}'s fallback is not told`]),
    ];
  });
  return {
    outcome: moved.length > 0 ? "fell-back" : "composed",
    broken: [...matched, ...(moved === named ? [] : [`moved ${moved} but named ${named}`]), ...unjustified],
  };
}

const PRODUCT_SHAPE = PARAMS.flatMap((params) =>
  TOOLS.flatMap((tools) => [false, true].flatMap((format) => [false, true].map((endsOnAssistant) => ({ params, tools, format, endsOnAssistant })))),
);

test("every turn over the product of routes and asks composes legally with each fallback named, or refuses naming what collided", async () => {
  await using root = await createRuntimeRoot();
  const routes = await profiles(root);
  // Positive control for the invariant's row check: every row matches a combination built from its own traits.
  for (const row of CONFLICT_ROWS) {
    const traits = {
      turns: row.when.turns?.[0] ?? "closed",
      reasoning: row.when.reasoning?.[0] ?? "unsent",
      structured: row.when.structured?.[0] ?? "none",
      tools: row.when.tools?.[0] ?? "absent",
      sampling: row.when.sampling?.[0] ?? "stock",
      cache: row.when.cache?.[0] ?? "none",
    };
    expect(rowMatches(row, traits)).toBe(true);
  }
  const draws = fc.record({
    profile: fc.integer({ min: 0, max: routes.length - 1 }),
    params: fc.constantFrom(...PARAMS),
    tools: fc.constantFrom(...TOOLS),
    format: fc.boolean(),
    endsOnAssistant: fc.boolean(),
  });
  fc.assert(
    fc.property(draws, (draw) => {
      const profile = routes[draw.profile];
      if (profile === undefined) {
        throw new Error(`no profile at ${draw.profile}`);
      }
      const checked = checkTurn(
        profile.route.connection.wire,
        profile.route,
        composeTurn(profile.api, profile.route.connection, profile.route.generation, askFor(profile, draw)),
      );
      expect(checked.broken).toEqual([]);
    }),
  );
  // The exhaustive walk: the same product, every cell, and the sample reaches all three outcomes.
  const walked = routes.flatMap((profile, index) =>
    PRODUCT_SHAPE.map((shape) =>
      checkTurn(
        profile.route.connection.wire,
        profile.route,
        composeTurn(profile.api, profile.route.connection, profile.route.generation, askFor(profile, { ...shape, profile: index })),
      ),
    ),
  );
  expect(walked.flatMap((checked) => checked.broken)).toEqual([]);
  expect(OUTCOMES.filter((outcome) => !walked.some((checked) => checked.outcome === outcome))).toEqual([]);
});
