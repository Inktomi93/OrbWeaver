// What a preset's controls can do on a connection: each control carried where some offered route's own planners carry
// it, with that route's offer, and refused with the addressed route's cause where none does.
// @subject packages/inference/src/plan/preset-carriage.ts
import type { ProviderDefInput } from "@orb/contracts/inference";
import { DEFAULT_SAMPLER_KEYS, DIALECT, providerIdSchema, VLLM_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { UserIntent } from "@orb/contracts/preset";
import { cachePolicyContextOf, presetCarriageOf, resolveChat } from "@orb/inference";
import { makeGenerationRead, makeOutputRoute } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, generationCapability, RUNTIME_ENDPOINT, wireConnection } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { EFFORT_REASONING, PREFILL_TURNS, planRoute } from "./plan.fixtures.ts";

const TEMPERATURE = { min: 0, max: 2 };
const MIN_P = { min: 0, max: 1 };
const TOP_K = { min: 0, max: 500 };
const SAMPLERS = { temperature: TEMPERATURE, minP: MIN_P, topK: TOP_K };
const HIGH = { effort: "high" } satisfies UserIntent;
/** The vLLM row's chat route, which a "sent as" edit is declared on. */
const VLLM_CHAT = { wire: "openai-compat", api: "chat-completions", path: null } as const;

function carriageOf(route: PlanRoute, params: UserIntent = {}): ReturnType<typeof presetCarriageOf>["carriage"] {
  return presetCarriageOf(route.connection, params, cachePolicyContextOf(route.connection, false), new Set()).carriage;
}

test("an own server's chat route carries every sampler its model states, each at the model's range and under the key it rides", async () => {
  await using root = await createRuntimeRoot();
  const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { reasoning: EFFORT_REASONING, sampling: SAMPLERS } });
  const { controls, axes } = carriageOf(vllm, HIGH);
  expect([controls.temperature, controls.minP, controls.topK]).toEqual([
    { status: "carried", offer: { kind: "range", range: TEMPERATURE, server: { sentAs: DEFAULT_SAMPLER_KEYS.temperature, route: VLLM_CHAT } } },
    { status: "carried", offer: { kind: "range", range: MIN_P, server: { sentAs: DEFAULT_SAMPLER_KEYS.minP, route: VLLM_CHAT } } },
    { status: "carried", offer: { kind: "range", range: TOP_K, server: { sentAs: DEFAULT_SAMPLER_KEYS.topK, route: VLLM_CHAT } } },
  ]);
  // A sampler the model does not state is refused for that, not for the route.
  expect(controls.typicalP).toEqual({ status: "refused", code: "model-unstated" });
  expect(axes.reasoning).toEqual({ status: "carried", tag: "demanded", trait: "on" });
});

test("a hosted route whose protocol has no field for a sampler refuses it although the model states it", async () => {
  await using root = await createRuntimeRoot();
  const claude = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: { sampling: SAMPLERS } });
  const { controls } = carriageOf(claude);
  expect(controls.temperature.status).toBe("carried");
  expect(controls.topK.status).toBe("carried");
  expect(controls.minP).toEqual({ status: "refused", code: "route-drops" });
  // The same model on an own server's chat route carries it, so the refusal is the route's, not the model's.
  const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { sampling: SAMPLERS } });
  expect(carriageOf(vllm).controls.minP.status).toBe("carried");
});

test("on an auto connection a control shows when any offered route carries it: DeepSeek's reasoning seed rides its /beta route", async () => {
  await using root = await createRuntimeRoot();
  const auto = await planRoute(root, { providerId: "deepseek", model: "deepseek-flash", capability: { reasoning: EFFORT_REASONING, turns: PREFILL_TURNS } });
  const paths = auto.connection.routes?.map((offered) => offered.route.path);
  expect(paths).toContain("/beta");
  // The addressed route is the plain chat route, which carries no seed of its own.
  expect(auto.connection.route.path).not.toBe("/beta");
  expect(carriageOf(auto).controls.reasoningSeed).toEqual({ status: "carried", offer: { kind: "plain" } });

  // Pinned to the plain base's chat api alone, no offered route seeds, so the control is refused with that route's cause.
  const anthropic = await planRoute(root, {
    providerId: "deepseek",
    model: "deepseek-flash",
    api: "anthropic-messages",
    capability: { reasoning: EFFORT_REASONING, turns: PREFILL_TURNS },
  });
  expect(carriageOf(anthropic).controls.reasoningSeed).toEqual({ status: "refused", code: "model-unstated" });
});

/** One server with three chat routes in row order, and only the last stamps a prefix continue, so only it can seed. */
const SEED_LAST: ProviderDefInput = {
  id: "seed-last",
  label: "Seed last",
  auth: "apiKey",
  baseUrl: RUNTIME_ENDPOINT,
  catalog: "url",
  metered: false,
  routes: [
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"], features: { prefill: "uncarried" } },
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["responses"] },
    { wire: WIRE.openaiCompat, dialect: DIALECT.openaiCompatible, apis: ["chat-completions"], path: "/beta", features: { prefill: "prefix-flag" } },
  ],
};

/** A connection on that server; `prefill` says whether its model continues a trailing assistant row. */
async function seedLast(root: Awaited<ReturnType<typeof createRuntimeRoot>>, prefill: boolean): Promise<PlanRoute["connection"]> {
  return await wireConnection(root, {
    task: "chat",
    providerId: providerIdSchema.parse(SEED_LAST.id),
    model: "seed-model",
    api: "auto",
    capability: generationCapability({ reasoning: EFFORT_REASONING, ...(prefill ? { turns: PREFILL_TURNS } : {}) }),
  });
}

test("a control the third route alone carries is carried, past two earlier routes that refuse it", async () => {
  await using root = await createRuntimeRoot();
  await (await root.internalCallerFor(root.ownerId)).connection.createAdminProvider({ provider: SEED_LAST });
  const connection = await seedLast(root, true);
  expect(connection.routes?.map((offered) => [offered.api, offered.route.path])).toEqual([
    ["chat-completions", null],
    ["responses", null],
    ["chat-completions", "/beta"],
  ]);
  expect(presetCarriageOf(connection, {}, cachePolicyContextOf(connection, false), new Set()).carriage.controls.reasoningSeed).toEqual({
    status: "carried",
    offer: { kind: "plain" },
  });

  // Control: a model that takes no prefill seeds on no route, so the addressed route's refusal stands.
  const noPrefill = await seedLast(root, false);
  expect(presetCarriageOf(noPrefill, {}, cachePolicyContextOf(noPrefill, false), new Set()).carriage.controls.reasoningSeed).toEqual({
    status: "refused",
    code: "model-unstated",
  });
});

test("a control whose axis the planner refuses is refused for the axis, and the axes name the refusal", async () => {
  await using root = await createRuntimeRoot();
  const misfit = await planRoute(root, {
    providerId: VLLM_PROVIDER_ID,
    api: "responses",
    capability: { reasoning: EFFORT_REASONING },
    declaredFeatures: { reasoningChannel: "openrouter-block" },
  });
  const { controls, axes } = carriageOf(misfit, HIGH);
  expect(axes.reasoning).toEqual({ status: "refused", codes: ["planner-refused"] });
  expect(axes.tools).toEqual({ status: "blocked" });
  expect(controls.effort).toEqual({ status: "refused", code: "axis-refused" });
  // A control on a blocked axis is refused for the block, not for the axis it never reached.
  expect(controls.parallelToolCalls).toEqual({ status: "refused", code: "axis-blocked" });
});

// A route whose request has no verbosity field (`verbosityField`) empties the levels a row states, so the screen offers no
// control the turn would drop, and a turn that asks names the drop. Each case pins the one route it reads. A declared
// `verbosityField: true` cannot open a field the wire's request does not spell, and Google's OpenAI-compatible route
// carries none until a probe shows the layer honouring it.
const NO_DECLARATION = {};
const DECLARES_FIELD = { verbosityField: true };
test.for([
  { providerId: "anthropic", model: "claude-opus-5-5", api: "anthropic-messages", declared: NO_DECLARATION, offered: false },
  { providerId: "anthropic", model: "claude-opus-5-5", api: "anthropic-messages", declared: DECLARES_FIELD, offered: false },
  { providerId: "google", model: "gemini-3.8-flash", api: "google-generative-ai", declared: NO_DECLARATION, offered: false },
  { providerId: "google", model: "gemini-3.8-flash", api: "google-generative-ai", declared: DECLARES_FIELD, offered: false },
  { providerId: "google", model: "gemini-3.8-flash", api: "chat-completions", declared: NO_DECLARATION, offered: false },
  { providerId: "google", model: "gemini-3.8-flash", api: "chat-completions", declared: DECLARES_FIELD, offered: true },
  { providerId: VLLM_PROVIDER_ID, model: undefined, api: "chat-completions", declared: NO_DECLARATION, offered: true },
  { providerId: VLLM_PROVIDER_ID, model: undefined, api: "chat-completions", declared: { verbosityField: false }, offered: false },
] as const)(
  "a verbosity the row states is offered on $providerId $api ($declared) only if its route has a verbosity field: $offered",
  async ({ providerId, model, api, declared, offered }) => {
    await using root = await createRuntimeRoot();
    const route = await planRoute(root, {
      providerId,
      api,
      ...(model === undefined ? {} : { model }),
      capability: { verbosity: ["low", "high"] },
      declaredFeatures: declared,
    });
    expect(carriageOf(route, { verbosity: "low" }).controls.verbosity.status === "carried").toBe(offered);
    // The turn reads the same folded capability, so it drops the level the screen does not offer.
    const knobs = resolveChat({ verbosity: "low" }, makeGenerationRead(route.generation), { route: makeOutputRoute(api) });
    expect(knobs.warnings.filter((warning) => warning.code === WARNING_CODE.verbosityDropped)).toHaveLength(offered ? 0 : 1);
  },
);
