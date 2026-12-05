// The sampling planner per chat api: which samplers ride the V4 options, which ride the body under the row's own
// spelling (keys, envelope, stage order), and which an api carries nowhere, each named in a drop warning.
// @subject packages/inference-next/src/plan/sampling.ts
import type { ChatApi, EndpointFeatures, ResolvedWarning } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import type { SamplingValues, SpelledSampling } from "#inference-next/plan/sampling.ts";
import { planSampling, samplerBodyKeys, spellSampling } from "#inference-next/plan/sampling.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { planRoute } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;
type ResolvedSampling = Parameters<typeof planSampling>[2];

/** Two samplers the V4 options model, `topK` (an option on some transports, a body field on others) and a local-server
 *  sampler no V4 option models. */
const MIXED: ResolvedSampling = { temperature: 0.7, topP: 0.9, topK: 40, minP: 0.05 };

function spell(
  api: ChatApi,
  route: PlanRoute,
  values: Partial<SamplingValues> & Pick<SamplingValues, "sampling">,
): SpelledSampling & { warnings: ResolvedWarning[] } {
  const [planned] = planSampling(api, route.connection, values.sampling);
  const warnings: ResolvedWarning[] = [];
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

/** One case per chat api, so a new api fails `tsc` until its carriage is pinned here. */
const API_CASES: { readonly [A in ChatApi]: (root: Root) => Promise<void> } = {
  "chat-completions": async (root) => {
    // The compatible transport drops a V4 `topK`, so it rides the body with the local-server samplers.
    const vllm = await planRoute(root, { providerId: "vllm", capability: {} });
    const compatible = spell("chat-completions", vllm, { sampling: MIXED });
    expect(compatible.options).not.toHaveProperty("topK");
    expect(compatible.options).toMatchObject({ temperature: 0.7, topP: 0.9 });
    expect(compatible.body).toStrictEqual({ ["top_k"]: 40, ["min_p"]: 0.05 });
    expect(compatible.warnings).toEqual([]);
    // The openrouter transport spells `top_k` from the option, so the body leaves it out.
    const openrouter = await planRoute(root, { providerId: "openrouter", model: "vendor/plan-model", capability: {} });
    const routed = spell("chat-completions", openrouter, { sampling: MIXED });
    expect(routed.options).toMatchObject({ topK: 40 });
    expect(routed.body).toStrictEqual({ ["min_p"]: 0.05 });

    // A row's envelope carries its samplers inside it, and a thinking turn asks the envelope to close its reasoning.
    const enveloped = await planRoute(root, { providerId: "vllm", capability: {}, declaredFeatures: { samplerEnvelope: "vllm-xargs" } });
    expect(spell("chat-completions", enveloped, { sampling: MIXED, thinking: true }).body).toStrictEqual({
      ["top_k"]: 40,
      ["vllm_xargs"]: { ["min_p"]: 0.05, ["close_thinking"]: true },
    });
    // Control: a turn that does not think sends no close.
    expect(spell("chat-completions", enveloped, { sampling: MIXED }).body).toStrictEqual({ ["top_k"]: 40, ["vllm_xargs"]: { ["min_p"]: 0.05 } });

    // A row's stage-order vocabulary spells the order; a row with none drops it by name.
    const ordered = await planRoute(root, { providerId: "vllm", capability: {}, declaredFeatures: { samplerOrder: "llama-cpp" } });
    expect(spell("chat-completions", ordered, { sampling: { samplerOrder: ["topK", "temperature"] } }).body).toStrictEqual({
      samplers: ["top_k", "temperature"],
    });
    expect(dropped(spell("chat-completions", vllm, { sampling: { samplerOrder: ["topK", "temperature"] } }).warnings)).toEqual(["samplerOrder"]);
  },
  responses: async (root) => {
    // `/responses` has no body field for a sampler: `topK`, the local-server samplers and the order each drop by name.
    const openai = await planRoute(root, { providerId: "openai", model: "gpt-5.5", capability: {} });
    const spelled = spell("responses", openai, { sampling: { ...MIXED, samplerOrder: ["temperature"] } });
    expect(spelled.options).not.toHaveProperty("topK");
    expect(spelled.options).toMatchObject({ temperature: 0.7, topP: 0.9 });
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["topK", "minP", "samplerOrder"]);
  },
  "anthropic-messages": async (root) => {
    const claude = await planRoute(root, { providerId: "anthropic", model: "claude-opus-4-5-20251101", capability: {} });
    const spelled = spell("anthropic-messages", claude, { sampling: MIXED });
    expect(spelled.options).toMatchObject({ temperature: 0.7, topP: 0.9, topK: 40 });
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["minP"]);
  },
  "google-generative-ai": async (root) => {
    const gemini = await planRoute(root, { providerId: "google", capability: {} });
    const spelled = spell("google-generative-ai", gemini, { sampling: MIXED });
    expect(spelled.options).toMatchObject({ temperature: 0.7, topP: 0.9, topK: 40 });
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["minP"]);
  },
  "agent-sdk": async (root) => {
    // The bundled runtime takes no sampler at all, so every stated one drops by name.
    const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-4-5-20251101", capability: {} });
    const spelled = spell("agent-sdk", sub, { sampling: MIXED });
    expect(spelled.options).toEqual({});
    expect(spelled.body).toStrictEqual({});
    expect(dropped(spelled.warnings)).toEqual(["temperature", "topP", "topK", "minP"]);
  },
};

for (const [api, drive] of Object.entries(API_CASES)) {
  test(`the sampling planner on the ${api} api`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

test("the sampling candidate is the one demanded plan, stated only where the turn states a sampler", async () => {
  await using root = await createRuntimeRoot();
  const vllm = await planRoute(root, { providerId: "vllm", capability: {} });
  expect(planSampling("chat-completions", vllm.connection, {}).map((candidate) => [candidate.tag, candidate.trait])).toEqual([["demanded", "stock"]]);
  expect(planSampling("chat-completions", vllm.connection, { seed: 7 }).map((candidate) => [candidate.tag, candidate.trait])).toEqual([["demanded", "stated"]]);
  // An unset knob is no statement.
  expect(planSampling("chat-completions", vllm.connection, { temperature: undefined })[0].trait).toBe("stock");
});

/** A vLLM chat route whose row states these sampler features. */
function vllmRow(root: Root, declaredFeatures: NonNullable<Parameters<typeof planRoute>[1]["declaredFeatures"]>): Promise<PlanRoute> {
  return planRoute(root, { providerId: "vllm", capability: {}, declaredFeatures });
}

test("the envelope carries the bias as parallel lists and takes the repetition penalty only beside its window", async () => {
  await using root = await createRuntimeRoot();
  const enveloped = await vllmRow(root, { samplerEnvelope: "vllm-xargs" });
  // An envelope value cannot be an object, so the bias rides as id and value lists.
  expect(spell("chat-completions", enveloped, { sampling: { logitBias: { ["12"]: -5, ["40"]: 2 } } }).body).toStrictEqual({
    ["vllm_xargs"]: { ["bias_token_ids"]: [12, 40], ["bias_logprobs"]: [-5, 2] },
  });
  // A set window moves the penalty into the envelope beside it, since the server refuses both at once.
  expect(spell("chat-completions", enveloped, { sampling: { repetitionPenalty: 1.1, repetitionPenaltyRange: 64 } }).body).toStrictEqual({
    ["vllm_xargs"]: { ["repeat_last_n"]: 64, ["repetition_penalty"]: 1.1 },
  });
  // A window with no penalty moves the window alone.
  expect(spell("chat-completions", enveloped, { sampling: { repetitionPenaltyRange: 64 } }).body).toStrictEqual({
    ["vllm_xargs"]: { ["repeat_last_n"]: 64 },
  });
  // Control: without a window the penalty stays native, and an unset envelope sampler rides nowhere.
  expect(spell("chat-completions", enveloped, { sampling: { repetitionPenalty: 1.1, minP: undefined } }).body).toStrictEqual({ ["repetition_penalty"]: 1.1 });
});

test("a stage the row's vocabulary cannot spell drops by name while the rest ride", async () => {
  await using root = await createRuntimeRoot();
  const kobold = await vllmRow(root, { samplerOrder: "koboldcpp" });
  // Control: an order the vocabulary spells in full rides whole and warns nothing.
  const whole = spell("chat-completions", kobold, { sampling: { samplerOrder: ["topK", "temperature"] } });
  expect(whole.body).toStrictEqual({ ["sampler_order"]: [0, 5] });
  expect(whole.warnings).toEqual([]);
  const partial = spell("chat-completions", kobold, { sampling: { samplerOrder: ["dry", "topK", "temperature"] } });
  expect(partial.body).toStrictEqual({ ["sampler_order"]: [0, 5] });
  expect(dropped(partial.warnings)).toEqual(["samplerOrder"]);
  expect(partial.warnings[0]?.message).toContain("dry");
  // An order with no spellable stage sends no order key at all.
  expect(spell("chat-completions", kobold, { sampling: { samplerOrder: ["dry"] } }).body).toStrictEqual({});
});

test("the phrase ban rides where the row says: its own key, false bias keys, or the antislop proxy's fields", async () => {
  await using root = await createRuntimeRoot();
  const phrases = ["shivers", "ozone"];
  const listed = await vllmRow(root, {});
  // The shipped vLLM row spells the list under its own key.
  expect(spell("chat-completions", listed, { sampling: { bannedStrings: phrases } }).body).toStrictEqual({ ["bad_words"]: phrases });

  // A logit-bias-ban row bans each phrase as a `false` bias key, keeping the user's own bias entries.
  const biased = await vllmRow(root, { bannedStrings: "logit-bias-ban" });
  expect(spell("chat-completions", biased, { sampling: { bannedStrings: phrases, logitBias: { ["7"]: 3 } } }).body).toStrictEqual({
    ["logit_bias"]: { ["7"]: 3, shivers: false, ozone: false },
  });
  expect(spell("chat-completions", biased, { sampling: { bannedStrings: phrases } }).body).toStrictEqual({ ["logit_bias"]: { shivers: false, ozone: false } });

  // The antislop proxy takes the phrases and the slop list in its own fields, the room's names in the allow list.
  const proxy = await vllmRow(root, { antislop: true, bannedStrings: "logit-bias-ban" });
  const slop = { bannedStrings: phrases, slopList: "fantasy", slopStrength: 0.8 } as const;
  expect(spell("chat-completions", proxy, { sampling: slop, speakerNames: ["Mira"] }).body).toStrictEqual({
    ["banned_strings"]: phrases,
    ["slop_list"]: "fantasy",
    ["slop_strength"]: 0.8,
    ["slop_allow"]: ["Mira"],
  });
  // The room's names alone, with no slop list stated, send no allow list.
  expect(spell("chat-completions", proxy, { sampling: { bannedStrings: phrases }, speakerNames: ["Mira"] }).body).toStrictEqual({
    ["banned_strings"]: phrases,
  });
  // A turn that runs for no room sends no slop list, and a list with no strength sends none.
  expect(spell("chat-completions", proxy, { sampling: slop }).body).toStrictEqual({ ["banned_strings"]: phrases });
  expect(spell("chat-completions", proxy, { sampling: { slopList: "fantasy" }, speakerNames: ["Mira"] }).body).toStrictEqual({
    ["slop_list"]: "fantasy",
    ["slop_allow"]: ["Mira"],
  });
});

test("a sampler rides under the row's key and every alias, and the translating route sees each of them", async () => {
  await using root = await createRuntimeRoot();
  const features = { samplerKeys: { topK: "k" }, samplerAliases: { topK: ["top_k_alt"] }, samplerOrder: "llama-cpp" } satisfies EndpointFeatures;
  const aliased = await vllmRow(root, features);
  expect(spell("chat-completions", aliased, { sampling: { topK: 40 } }).body).toStrictEqual({ k: 40, ["top_k_alt"]: 40 });
  const keys = samplerBodyKeys(aliased.connection.features);
  expect([...keys].filter((key) => ["k", "top_k_alt", "samplers", "min_p"].includes(key)).toSorted()).toEqual(["k", "min_p", "samplers", "top_k_alt"]);
  // The row's key replaces the default spelling rather than adding to it, and a row with no order vocabulary has no order key.
  expect(keys.has("top_k")).toBe(false);
  const unordered = samplerBodyKeys((await vllmRow(root, {})).connection.features);
  const ordered = samplerBodyKeys((await vllmRow(root, { samplerOrder: "llama-cpp" })).connection.features);
  expect([...ordered].filter((key) => !unordered.has(key))).toEqual(["samplers"]);
  expect(unordered.size).toBe(ordered.size - 1);
});

test("an unset sampler is no statement, so an api that carries nothing names nothing for it", async () => {
  await using root = await createRuntimeRoot();
  const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-4-5-20251101", capability: {} });
  expect(
    spell("agent-sdk", sub, { sampling: { temperature: undefined, seed: 3 } }).warnings.map((warning) => ("knob" in warning ? warning.knob : undefined)),
  ).toEqual(["seed"]);
});
