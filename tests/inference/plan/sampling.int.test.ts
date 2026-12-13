// The sampling planner per route carriage: which samplers ride the V4 options, which ride the body under the row's own
// spelling (keys, envelope, stage order), and which a route carries nowhere, each named in a drop warning. The carriage is
// route data, so two servers on one api that state different carriages each get their own plan.
// @subject packages/inference/src/plan/sampling.ts
import type { EndpointFeatures, ResolvedWarning, SamplerCarriage, SamplingRangeKnob } from "@orb/contracts/inference";
import {
  DEFAULT_SAMPLER_KEYS,
  OPENAI_PROVIDER_ID,
  OPENROUTER_PROVIDER_ID,
  VLLM_PROVIDER_ID,
  WARNING_CODE,
  WHOLE_CONTEXT_WINDOW,
} from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { ScrubbedWarning } from "#inference/contract/scrubbed.ts";
import type { SamplingValues, SpelledSampling } from "#inference/plan/sampling.ts";
import { knobRides, planSampling, samplerBodyKeys, spellSampling } from "#inference/plan/sampling.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { planRoute } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type ResolvedSampling = Parameters<typeof planSampling>[1];

/** Two samplers the V4 options model, `topK` (an option on some transports, a body field on others) and a local-server
 *  sampler no V4 option models. */
const MIXED: ResolvedSampling = { temperature: 0.7, topP: 0.9, topK: 40, minP: 0.05 };

function spell(route: PlanRoute, values: Partial<SamplingValues> & Pick<SamplingValues, "sampling">): SpelledSampling & { warnings: ScrubbedWarning[] } {
  const [planned] = planSampling(route.connection, values.sampling);
  const warnings: ScrubbedWarning[] = [];
  const spelled = spellSampling(planned.option, { thinking: false, ...values }, warnings);
  return { ...spelled, warnings };
}

/** The knob each drop warning names. Each message leads with the knob and says why, so a warning cannot name one
 *  knob and explain nothing. */
function dropped(warnings: readonly ResolvedWarning[]): readonly (string | undefined)[] {
  const drops = warnings.filter((warning) => warning.code === WARNING_CODE.samplingKnobDropped);
  for (const drop of drops) {
    expect(drop.message).toMatch(/^\w+( stages [\w, ]+)? ignored: \S/u);
  }
  return drops.map((warning) => ("knob" in warning ? warning.knob : undefined));
}

/** One case per carriage, so a new carriage fails `tsc` until it is pinned here. */
const CARRIAGE_CASES: { readonly [C in SamplerCarriage]: (root: Root) => Promise<void> } = {
  body: async (root) => {
    // The compatible transport drops a V4 `topK`, so it rides the body with the local-server samplers.
    const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
    expect(vllm.connection.features.samplerCarriage).toBe("body");
    const compatible = spell(vllm, { sampling: MIXED });
    expect(compatible.options).not.toHaveProperty("topK");
    expect(compatible.options).toMatchObject({ temperature: 0.7, topP: 0.9 });
    expect(compatible.body).toStrictEqual({ ["top_k"]: 40, ["min_p"]: 0.05 });
    expect(compatible.warnings).toEqual([]);

    // A row's envelope carries its samplers inside it, and a thinking turn asks the envelope to close its reasoning.
    const enveloped = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {}, declaredFeatures: { samplerEnvelope: "vllm-xargs" } });
    expect(spell(enveloped, { sampling: MIXED, thinking: true }).body).toStrictEqual({
      ["top_k"]: 40,
      ["vllm_xargs"]: { ["min_p"]: 0.05, ["close_thinking"]: true },
    });
    // Control: a turn that does not think sends no close.
    expect(spell(enveloped, { sampling: MIXED }).body).toStrictEqual({ ["top_k"]: 40, ["vllm_xargs"]: { ["min_p"]: 0.05 } });

    // A row's stage-order vocabulary spells the order; a row with none drops it by name.
    const ordered = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {}, declaredFeatures: { samplerOrderSpelling: "llama-cpp" } });
    expect(spell(ordered, { sampling: { samplerOrder: ["topK", "temperature"] } }).body).toStrictEqual({ samplers: ["top_k", "temperature"] });
    expect(dropped(spell(vllm, { sampling: { samplerOrder: ["topK", "temperature"] } }).warnings)).toEqual(["samplerOrder"]);

    // The OpenRouter row runs on the same compatible transport, so `top_k` rides its body too, never a call option.
    const openrouter = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, model: "vendor/plan-model", capability: {} });
    expect(openrouter.connection.features.samplerCarriage).toBe("body");
    const routed = spell(openrouter, { sampling: MIXED });
    expect(routed.options).not.toHaveProperty("topK");
    expect(routed.body).toStrictEqual({ ["top_k"]: 40, ["min_p"]: 0.05 });
  },
  options: async (root) => {
    // Two servers on the chat-completions api: the vLLM row carries a body, this one states an options-only carriage, so
    // `topK` and the local-server sampler drop by name here while the vLLM row sends them.
    const optionsOnly = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {}, declaredFeatures: { samplerCarriage: "options" } });
    expect(optionsOnly.connection.api).toBe("chat-completions");
    const spelled = spell(optionsOnly, { sampling: { ...MIXED, samplerOrder: ["temperature"] } });
    expect(spelled.options).not.toHaveProperty("topK");
    expect(spelled.options).toMatchObject({ temperature: 0.7, topP: 0.9 });
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["topK", "minP", "samplerOrder"]);
    // The envelope a route states rides on an options-only carriage too: min-p goes in it, topK still drops.
    const enveloped = await planRoute(root, {
      providerId: VLLM_PROVIDER_ID,
      capability: {},
      declaredFeatures: { samplerCarriage: "options", samplerEnvelope: "vllm-xargs" },
    });
    const carried = spell(enveloped, { sampling: MIXED });
    expect(carried.body).toStrictEqual({ ["vllm_xargs"]: { ["min_p"]: 0.05 } });
    expect(dropped(carried.warnings)).toEqual(["topK"]);
  },
  "options-with-top-k": async (root) => {
    const gemini = await planRoute(root, { providerId: "google", capability: {} });
    expect(gemini.connection.features.samplerCarriage).toBe("options-with-top-k");
    const spelled = spell(gemini, { sampling: { ...MIXED, seed: 3 } });
    expect(spelled.options).toMatchObject({ temperature: 0.7, topP: 0.9, topK: 40, seed: 3 });
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["minP"]);
  },
  "options-temperature-top-p": async (root) => {
    // The responses api's default: `@ai-sdk/openai`'s Responses converter sends only these two, so every other stated
    // sampler drops by name and the SDK is never handed one it would warn off.
    const openai = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, model: "gpt-6-luna", api: "responses", capability: {} });
    expect(openai.connection.features.samplerCarriage).toBe("options-temperature-top-p");
    const spelled = spell(openai, { sampling: { ...MIXED, frequencyPenalty: 0.1, seed: 3, stop: ["XYZ"] } });
    expect(spelled.options).toStrictEqual({ temperature: 0.7, topP: 0.9 });
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["topK", "minP", "frequencyPenalty", "seed", "stop"]);
  },
  "options-with-top-k-without-penalties": async (root) => {
    // A Messages server that is not Claude: `@ai-sdk/anthropic` sends `topK`, `stop` and both `temperature` and `topP`, and
    // drops the penalties and the seed. DeepSeek's own ids take the pair, so its row states the plain carriage.
    const deepseek = await planRoute(root, { providerId: "deepseek", model: "deepseek-flash", api: "anthropic-messages", capability: {} });
    expect(deepseek.connection.features.samplerCarriage).toBe("options-with-top-k-without-penalties");
    const spelled = spell(deepseek, { sampling: { ...MIXED, stop: ["XYZ"], frequencyPenalty: 0.1, seed: 3 } });
    expect(spelled.options).toMatchObject({ temperature: 0.7, topP: 0.9, topK: 40, stop: ["XYZ"] });
    for (const warnedOff of ["frequencyPenalty", "seed"] as const) {
      expect(spelled.options).not.toHaveProperty(warnedOff);
    }
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["minP", "frequencyPenalty", "seed"]);
    // OpenRouter's Messages route serves every text model and takes the pair for each, so a non-Claude id there sends
    // `topP` beside `temperature` (docs/law/openrouter-api-surface.md, Messages route).
    const routed = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, model: "vendor/plan-model", api: "anthropic-messages", capability: {} });
    expect(routed.connection.features.samplerCarriage).toBe("options-with-top-k-without-penalties");
    const both = spell(routed, { sampling: { temperature: 0.7, topP: 0.9 } });
    expect(both.options).toMatchObject({ temperature: 0.7, topP: 0.9 });
    expect(dropped(both.warnings)).toEqual([]);
  },
  "options-with-top-k-without-penalties-exclusive-top-p": async (root) => {
    // The Messages api's default: the vendor takes `temperature` or `top_p`, and the SDK ignores `topP` beside `temperature`,
    // so the plan withholds it by name. Alone, `topP` rides.
    const claude = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: {} });
    expect(claude.connection.features.samplerCarriage).toBe("options-with-top-k-without-penalties-exclusive-top-p");
    const spelled = spell(claude, { sampling: { ...MIXED, stop: ["XYZ"], frequencyPenalty: 0.1, seed: 3 } });
    expect(spelled.options).toMatchObject({ temperature: 0.7, topK: 40, stop: ["XYZ"] });
    expect(spelled.options.topP).toBeUndefined();
    for (const warnedOff of ["frequencyPenalty", "seed"] as const) {
      expect(spelled.options).not.toHaveProperty(warnedOff);
    }
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["topP", "minP", "frequencyPenalty", "seed"]);
    expect(spell(claude, { sampling: { topP: 0.9 } }).options.topP).toBe(0.9);
  },
  "options-with-body-penalties": async (root) => {
    // OpenRouter's Responses route: the SDK's Responses converter drops `topK` and both penalties, and the route takes all
    // three in the body, so they ride there; a sampler the route takes nowhere still drops by name.
    const route = await planRoute(root, { providerId: OPENROUTER_PROVIDER_ID, model: "vendor/plan-model", api: "responses", capability: {} });
    expect(route.connection.features.samplerCarriage).toBe("options-with-body-penalties");
    const spelled = spell(route, { sampling: { ...MIXED, frequencyPenalty: 0.1, presencePenalty: 0.2, seed: 3 } });
    expect(spelled.options).toStrictEqual({ temperature: 0.7, topP: 0.9 });
    for (const bodyKnob of ["topK", "frequencyPenalty", "presencePenalty"] as const satisfies readonly SamplingRangeKnob[]) {
      expect(spelled.options).not.toHaveProperty(bodyKnob);
    }
    expect(spelled.body).toStrictEqual({ ["top_k"]: 40, ["frequency_penalty"]: 0.1, ["presence_penalty"]: 0.2 });
    // The route takes no seed (docs/law/openrouter-api-surface.md, Responses route), so it drops by name.
    expect(dropped(spelled.warnings)).toEqual(["minP", "seed"]);
  },
  none: async (root) => {
    // The bundled runtime takes no sampler at all, so every stated one drops by name.
    const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: {} });
    expect(sub.connection.features.samplerCarriage).toBe("none");
    const spelled = spell(sub, { sampling: MIXED });
    expect(spelled.options).toEqual({});
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["temperature", "topP", "topK", "minP"]);
  },
};

for (const [carriage, drive] of Object.entries(CARRIAGE_CASES)) {
  test(`the sampling planner on the ${carriage} carriage`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("a knob rides exactly where the writer sends it, and is dropped exactly where the writer names the drop", async () => {
  await using root = await createRuntimeRoot();
  const enveloped = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {}, declaredFeatures: { samplerEnvelope: "vllm-xargs" } });
  const sampling: ResolvedSampling = { ...MIXED, repetitionPenalty: 1.1 };
  const [planned] = planSampling(enveloped.connection, sampling);
  const knobs = ["temperature", "topK", "minP", "repetitionPenalty"] as const satisfies readonly SamplingRangeKnob[];
  expect(knobs.map((knob) => knobRides(planned.option, knob))).toEqual([true, true, true, true]);
  const sent = spell(enveloped, { sampling });
  expect(sent.options).toMatchObject({ temperature: 0.7 });
  expect(sent.body).toStrictEqual({ ["top_k"]: 40, ["repetition_penalty"]: 1.1, ["vllm_xargs"]: { ["min_p"]: 0.05 } });
  expect(dropped(sent.warnings)).toEqual([]);
  // With its window set, the penalty moves into the envelope, exactly as the writer moves it.
  const windowed: ResolvedSampling = { repetitionPenalty: 1.1, repetitionPenaltyRange: 64 };
  const [withWindow] = planSampling(enveloped.connection, windowed);
  expect(knobRides(withWindow.option, "repetitionPenalty")).toBe(true);
  expect(spell(enveloped, { sampling: windowed }).body).toStrictEqual({
    ["vllm_xargs"]: { [DEFAULT_SAMPLER_KEYS.repetitionPenaltyRange]: 64, [DEFAULT_SAMPLER_KEYS.repetitionPenalty]: 1.1 },
  });
  // A route that takes no sampler rides none, and the writer names each drop.
  const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: {} });
  const [none] = planSampling(sub.connection, MIXED);
  expect(knobRides(none.option, "temperature")).toBe(false);
  expect(dropped(spell(sub, { sampling: MIXED }).warnings)).toContain("temperature");
  // A sampler the model is sent none of rides nowhere, even on a carriage whose options carry it.
  const withheld = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { unsentSamplers: ["temperature"] } });
  const [held] = planSampling(withheld.connection, MIXED);
  expect(knobRides(held.option, "temperature")).toBe(false);
  expect(knobRides(held.option, "topP")).toBe(true);
  expect(dropped(spell(withheld, { sampling: MIXED }).warnings)).toEqual(["temperature"]);
});

test("an off for a sampler the route sends nowhere loses nothing and is not named", async () => {
  await using root = await createRuntimeRoot();
  // vLLM here states no off for top-k, and on an options carriage top-k rides nowhere.
  const options = await planRoute(root, {
    providerId: VLLM_PROVIDER_ID,
    capability: { samplerSpellings: { topK: {} } },
    declaredFeatures: { samplerCarriage: "options" },
  });
  expect(dropped(spell(options, { sampling: { topK: 0 } }).warnings)).toEqual([]);
  // Only an off is silent there: a whole-context window the server has no spelling for is still named, ridden or not.
  expect(dropped(spell(options, { sampling: { repetitionPenaltyRange: WHOLE_CONTEXT_WINDOW } }).warnings)).toEqual(["repetitionPenaltyRange"]);
  // Control: on the body carriage the route sends top-k, so the off that cannot be spelled is named.
  const body = await planRoute(root, {
    providerId: VLLM_PROVIDER_ID,
    capability: { samplerSpellings: { topK: {} } },
    declaredFeatures: { samplerCarriage: "body" },
  });
  expect(dropped(spell(body, { sampling: { topK: 0 } }).warnings)).toEqual(["topK"]);
});

test("on an options carriage with an envelope the envelope's own knobs ride, and a word bias rides nowhere: the writer sends it in neither", async () => {
  await using root = await createRuntimeRoot();
  const enveloped = await planRoute(root, {
    providerId: VLLM_PROVIDER_ID,
    capability: {},
    declaredFeatures: { samplerCarriage: "options", samplerEnvelope: "vllm-xargs" },
  });
  const sampling: ResolvedSampling = { ...MIXED, logitBias: { "50256": -100 } };
  const [planned] = planSampling(enveloped.connection, sampling);
  expect(knobRides(planned.option, "minP")).toBe(true);
  expect(knobRides(planned.option, "topK")).toBe(false);
  expect(knobRides(planned.option, "logitBias")).toBe(false);
  const sent = spell(enveloped, { sampling });
  expect(sent.body).toStrictEqual({ ["vllm_xargs"]: { ["min_p"]: 0.05 } });
  expect(dropped(sent.warnings)).toEqual(["topK", "logitBias"]);
});

test("the sampling candidate is the one demanded plan, stated only where the turn states a sampler", async () => {
  await using root = await createRuntimeRoot();
  const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
  expect(planSampling(vllm.connection, {}).map((candidate) => [candidate.tag, candidate.trait])).toEqual([["demanded", "stock"]]);
  expect(planSampling(vllm.connection, { seed: 7 }).map((candidate) => [candidate.tag, candidate.trait])).toEqual([["demanded", "stated"]]);
  // An unset knob is no statement.
  expect(planSampling(vllm.connection, { temperature: undefined })[0].trait).toBe("stock");
});

/** A vLLM chat route whose row states these sampler features. */
function vllmRow(root: Root, declaredFeatures: NonNullable<Parameters<typeof planRoute>[1]["declaredFeatures"]>): Promise<PlanRoute> {
  return planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {}, declaredFeatures });
}

test("the envelope carries the bias as parallel lists and takes the repetition penalty only beside its window", async () => {
  await using root = await createRuntimeRoot();
  const enveloped = await vllmRow(root, { samplerEnvelope: "vllm-xargs" });
  // An envelope value cannot be an object, so the bias rides as id and value lists.
  expect(spell(enveloped, { sampling: { logitBias: { ["12"]: -5, ["40"]: 2 } } }).body).toStrictEqual({
    ["vllm_xargs"]: { ["bias_token_ids"]: [12, 40], ["bias_logprobs"]: [-5, 2] },
  });
  // A set window moves the penalty into the envelope beside it, since the server refuses both at once.
  expect(spell(enveloped, { sampling: { repetitionPenalty: 1.1, repetitionPenaltyRange: 64 } }).body).toStrictEqual({
    ["vllm_xargs"]: { ["repeat_last_n"]: 64, ["repetition_penalty"]: 1.1 },
  });
  // A window with no penalty moves the window alone.
  expect(spell(enveloped, { sampling: { repetitionPenaltyRange: 64 } }).body).toStrictEqual({
    ["vllm_xargs"]: { ["repeat_last_n"]: 64 },
  });
  // Control: without a window the penalty stays native, and an unset envelope sampler rides nowhere.
  expect(spell(enveloped, { sampling: { repetitionPenalty: 1.1, minP: undefined } }).body).toStrictEqual({ ["repetition_penalty"]: 1.1 });
});

test("a stage the row's vocabulary cannot spell drops by name while the rest ride", async () => {
  await using root = await createRuntimeRoot();
  const kobold = await vllmRow(root, { samplerOrderSpelling: "koboldcpp" });
  // Control: an order the vocabulary spells in full rides whole and warns nothing.
  const whole = spell(kobold, { sampling: { samplerOrder: ["topK", "temperature"] } });
  expect(whole.body).toStrictEqual({ ["sampler_order"]: [0, 5] });
  expect(whole.warnings).toEqual([]);
  const partial = spell(kobold, { sampling: { samplerOrder: ["dry", "topK", "temperature"] } });
  expect(partial.body).toStrictEqual({ ["sampler_order"]: [0, 5] });
  expect(dropped(partial.warnings)).toEqual(["samplerOrder"]);
  expect(partial.warnings[0]?.message).toContain("dry");
  // An order with no spellable stage sends no order key at all.
  expect(spell(kobold, { sampling: { samplerOrder: ["dry"] } }).body).toStrictEqual({});
});

test("the phrase ban rides where the row says: its own key, false bias keys, or the antislop proxy's fields", async () => {
  await using root = await createRuntimeRoot();
  const phrases = ["shivers", "ozone"];
  const listed = await vllmRow(root, {});
  // The shipped vLLM row spells the list under its own key.
  expect(spell(listed, { sampling: { bannedStrings: phrases } }).body).toStrictEqual({ ["bad_words"]: phrases });

  // A logit-bias-ban row bans each phrase as a `false` bias key, keeping the user's own bias entries.
  const biased = await vllmRow(root, { bannedStringsSpelling: "logit-bias-ban" });
  expect(spell(biased, { sampling: { bannedStrings: phrases, logitBias: { ["7"]: 3 } } }).body).toStrictEqual({
    ["logit_bias"]: { ["7"]: 3, shivers: false, ozone: false },
  });
  expect(spell(biased, { sampling: { bannedStrings: phrases } }).body).toStrictEqual({ ["logit_bias"]: { shivers: false, ozone: false } });

  // The antislop proxy takes the phrases and the slop list in its own fields, the room's names in the allow list.
  const proxy = await vllmRow(root, { antislop: true, bannedStringsSpelling: "logit-bias-ban" });
  const slop = { bannedStrings: phrases, slopList: "fantasy", slopStrength: 0.8 } as const;
  expect(spell(proxy, { sampling: slop, slopAllowNames: ["Mira"] }).body).toStrictEqual({
    ["banned_strings"]: phrases,
    ["slop_list"]: "fantasy",
    ["slop_strength"]: 0.8,
    ["slop_allow"]: ["Mira"],
  });
  // The room's names alone, with no slop list stated, send no allow list.
  expect(spell(proxy, { sampling: { bannedStrings: phrases }, slopAllowNames: ["Mira"] }).body).toStrictEqual({
    ["banned_strings"]: phrases,
  });
  // A turn that runs for no room sends no slop list, and a list with no strength sends none.
  expect(spell(proxy, { sampling: slop }).body).toStrictEqual({ ["banned_strings"]: phrases });
  expect(spell(proxy, { sampling: { slopList: "fantasy" }, slopAllowNames: ["Mira"] }).body).toStrictEqual({
    ["slop_list"]: "fantasy",
    ["slop_allow"]: ["Mira"],
  });
});

test("a sampler rides under the row's key and every alias, and the translating route sees each of them", async () => {
  await using root = await createRuntimeRoot();
  const features = { samplerKeys: { topK: "k" }, samplerAliases: { topK: ["top_k_alt"] }, samplerOrderSpelling: "llama-cpp" } satisfies EndpointFeatures;
  const aliased = await vllmRow(root, features);
  expect(spell(aliased, { sampling: { topK: 40 } }).body).toStrictEqual({ k: 40, ["top_k_alt"]: 40 });
  const keys = samplerBodyKeys(aliased.connection.features);
  expect([...keys].filter((key) => ["k", "top_k_alt", "samplers", "min_p"].includes(key)).toSorted()).toEqual(["k", "min_p", "samplers", "top_k_alt"]);
  // The row's key replaces the default spelling rather than adding to it, and a row with no order vocabulary has no order key.
  expect(keys.has("top_k")).toBe(false);
  const unordered = samplerBodyKeys((await vllmRow(root, {})).connection.features);
  const ordered = samplerBodyKeys((await vllmRow(root, { samplerOrderSpelling: "llama-cpp" })).connection.features);
  expect([...ordered].filter((key) => !unordered.has(key))).toEqual(["samplers"]);
  expect(unordered.size).toBe(ordered.size - 1);
});

test("an unset sampler is no statement, so an api that carries nothing names nothing for it", async () => {
  await using root = await createRuntimeRoot();
  const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: {} });
  expect(spell(sub, { sampling: { temperature: undefined, seed: 3 } }).warnings.map((warning) => ("knob" in warning ? warning.knob : undefined))).toEqual([
    "seed",
  ]);
});
