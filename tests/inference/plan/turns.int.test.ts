// The turns planner per prefill mode: how a trailing assistant row rides, where an authored chain of thought may ride
// with it, and which routes refuse the turn outright. The mode is route data, so two servers on one api that state
// different modes each get their own plan.
// @subject packages/inference/src/plan/turns.ts
import type { ModelInfoApi, PrefillMode } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { composeTurn } from "#inference/plan/compose.ts";
import type { TurnsAsk } from "#inference/plan/turns.ts";
import { agentSdkTurn, NATIVE_PREFILL_REFUSED, planTurns } from "#inference/plan/turns.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { askOf, PREFILL_TURNS, planRoute } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

const SEED = "(She answers short.)";
const TRAILING: TurnsAsk = { endsOnAssistant: true, prefillReasoning: undefined };
const SEEDED: TurnsAsk = { endsOnAssistant: true, prefillReasoning: SEED };
const CLOSED_SEEDED: TurnsAsk = { endsOnAssistant: false, prefillReasoning: SEED };

function plan(route: PlanRoute, ask: TurnsAsk): ReturnType<typeof planTurns> {
  return planTurns(route.connection, ask);
}

function warningCodes(proposal: ReturnType<typeof planTurns>): readonly string[] {
  return proposal.ok ? proposal.candidates.flatMap((candidate) => candidate.warnings.map((warning) => warning.code)) : [];
}

/** One case per prefill mode, so a new mode fails `tsc` until its turns are pinned here. */
const TURN_CASES: { readonly [M in PrefillMode]: (root: Root) => Promise<void> } = {
  "continue-final-message": async (root) => {
    const vllm = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { turns: PREFILL_TURNS } });
    expect(vllm.connection.features.prefill).toBe("continue-final-message");
    expect(plan(vllm, TRAILING)).toEqual({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "continue-final-message" } }, trait: "continue-final-message", warnings: [] },
        { tag: "fallback", option: { stamp: { kind: "none" } }, trait: "plain-trailing-row", warnings: [] },
      ],
    });
    // A prefill key the user's own body settles is their decision: no stamp is a candidate, and the server continues the
    // row it is sent.
    const theirs = await planRoute(root, {
      providerId: VLLM_PROVIDER_ID,
      capability: { turns: PREFILL_TURNS },
      transport: { excludeBody: ["continue_final_message"] },
    });
    expect(plan(theirs, TRAILING)).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", trait: "server-continued-row" },
        { tag: "fallback", trait: "plain-trailing-row" },
      ],
    });
    // A model that takes no prefill cannot continue the row: the continuation is the demanded candidate and the plain
    // row its fallback, so the loss is a fallback a conflict row names.
    const noPrefill = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: {} });
    expect(plan(noPrefill, TRAILING)).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", trait: "continue-uncarried" },
        { tag: "fallback", trait: "plain-trailing-row" },
      ],
    });
  },
  "prefix-flag": async (root) => {
    // A second server on the chat-completions api that states the prefix flag: the stamp carries the seed, and its plain
    // fallback drops the seed by name.
    const prefix = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { turns: PREFILL_TURNS }, declaredFeatures: { prefill: "prefix-flag" } });
    expect(prefix.connection.api).toBe("chat-completions");
    expect(plan(prefix, SEEDED)).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "prefix-flag", seed: SEED } }, trait: "prefix-flag", warnings: [] },
        { tag: "fallback", option: { stamp: { kind: "none" } }, trait: "plain-trailing-row", warnings: [{ code: WARNING_CODE.prefillReasoningDropped }] },
      ],
    });
    // A messages array the user owns is never stamped.
    const owned = await planRoute(root, {
      providerId: VLLM_PROVIDER_ID,
      capability: { turns: PREFILL_TURNS },
      declaredFeatures: { prefill: "prefix-flag" },
      transport: { includeBody: { messages: [{ role: "user", content: "Their own row." }] } },
    });
    expect(plan(owned, TRAILING)).toMatchObject({
      ok: true,
      candidates: [{ tag: "demanded", option: { stamp: { kind: "none" } }, trait: "plain-trailing-row" }],
    });
    // A closed turn stamps nothing and has no continuation to lose; a seed there drops by name.
    const closed = plan(prefix, CLOSED_SEEDED);
    expect(closed).toMatchObject({ ok: true, candidates: [{ tag: "demanded", trait: "closed" }] });
    expect(warningCodes(closed)).toEqual([WARNING_CODE.prefillReasoningDropped]);
  },
  deliver: async (root) => {
    // The row is sent and the server continues it: nothing to stamp. The plain row is its fallback, which a route that
    // refuses a prefill beside tools takes (the `prefill-stamp-with-tools` row).
    const deliver = await planRoute(root, { providerId: VLLM_PROVIDER_ID, capability: { turns: PREFILL_TURNS }, declaredFeatures: { prefill: "deliver" } });
    expect(plan(deliver, TRAILING)).toEqual({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "none" } }, trait: "server-continued-row", warnings: [] },
        { tag: "fallback", option: { stamp: { kind: "none" } }, trait: "plain-trailing-row", warnings: [] },
      ],
    });
  },
  none: async (root) => {
    const llama = await planRoute(root, { providerId: "llama-cpp", capability: { turns: PREFILL_TURNS } });
    expect(llama.connection.features.prefill).toBe("none");
    expect(plan(llama, SEEDED)).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", trait: "server-continued-row", warnings: [{ code: WARNING_CODE.prefillReasoningDropped }] },
        { tag: "fallback", trait: "plain-trailing-row", warnings: [{ code: WARNING_CODE.prefillReasoningDropped }] },
      ],
    });
  },
  native: async (root) => {
    const refusing = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: {} });
    expect(plan(refusing, TRAILING)).toEqual({
      ok: false,
      reasons: [NATIVE_PREFILL_REFUSED],
    });
    // Control: a closed turn on the same model plans.
    expect(plan(refusing, { endsOnAssistant: false, prefillReasoning: undefined })).toMatchObject({ ok: true, candidates: [{ trait: "closed" }] });
    const prefill = await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: { turns: PREFILL_TURNS } });
    const proposal = plan(prefill, SEEDED);
    expect(proposal).toMatchObject({ ok: true, candidates: [{ tag: "demanded", trait: "native-prefill" }] });
    expect(warningCodes(proposal)).toEqual([WARNING_CODE.prefillReasoningDropped]);
    // The Gemini api plans the same mode the same way.
    const google = await planRoute(root, { providerId: "google", capability: {} });
    expect(plan(google, TRAILING)).toMatchObject({ ok: false });
    const geminiPrefill = await planRoute(root, { providerId: "google", capability: { turns: PREFILL_TURNS } });
    expect(plan(geminiPrefill, TRAILING)).toMatchObject({ ok: true, candidates: [{ trait: "native-prefill", warnings: [] }] });
  },
  uncarried: async (root) => {
    // The responses api continues no trailing row; the seed has no row to ride, and says so under the plain fallback.
    const responses = await planRoute(root, { providerId: OPENAI_PROVIDER_ID, model: "gpt-6-luna", api: "responses", capability: { turns: PREFILL_TURNS } });
    expect(responses.connection.api).toBe("responses");
    const proposal = plan(responses, SEEDED);
    expect(proposal).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "none" } }, trait: "continue-uncarried" },
        { tag: "fallback", option: { stamp: { kind: "none" } }, trait: "plain-trailing-row" },
      ],
    });
    expect(warningCodes(proposal)).toEqual([WARNING_CODE.prefillReasoningDropped]);
    // DeepSeek's plain chat route is the same mode on the chat-completions api: the prefix flag lives on its `/beta` route.
    const plainChat = await planRoute(root, { providerId: "deepseek", model: "deepseek-flash", capability: { turns: PREFILL_TURNS } });
    expect([plainChat.connection.api, plainChat.connection.route.path]).toEqual(["chat-completions", null]);
    expect(plan(plainChat, TRAILING)).toMatchObject({ ok: true, candidates: [{ trait: "continue-uncarried" }, { trait: "plain-trailing-row" }] });
    // Control: a turn with no trailing row has no continuation to lose.
    expect(plan(responses, { endsOnAssistant: false, prefillReasoning: undefined })).toMatchObject({
      ok: true,
      candidates: [{ tag: "demanded", trait: "closed" }],
    });
  },
  "sdk-frames": async (root) => {
    const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-5-5", capability: {} });
    // The table's arm and the runner's own call answer alike: the SDK owns the prompt, so a seed has no channel.
    const closed = { tag: "demanded", option: { stamp: { kind: "none" } }, trait: "closed", warnings: [{ code: WARNING_CODE.prefillReasoningDropped }] };
    expect(plan(sub, CLOSED_SEEDED)).toMatchObject({ ok: true, candidates: [closed] });
    expect(agentSdkTurn(sub.connection, CLOSED_SEEDED)).toMatchObject([closed]);
  },
};

for (const [mode, drive] of Object.entries(TURN_CASES)) {
  test(`the ${mode} prefill mode plans a trailing assistant row and a stated seed as its route carries them`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}

// A local server's row names no continue stamp (`prefill: "none"`), and a model on it that takes a prefill continues a trailing
// row as it is. Nothing is lost, so the row is demanded plain, with no fallback and no warning.
const STAMPLESS_SERVERS = ["llama-cpp", "koboldcpp", "ollama", "lm-studio"] as const satisfies readonly ModelInfoApi[];

test.for(STAMPLESS_SERVERS)("%s: a trailing row on a model that takes a prefill rides plain and loses nothing", async (providerId) => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId, capability: { turns: PREFILL_TURNS } });
  // The control: the row states no stamp, so it is the row and not the model that leaves the stamp out.
  expect(route.connection.features.prefill).toBe("none");
  const turn = composeTurn("chat-completions", route.connection, route.generation, askOf(route, { endsOnAssistant: true }));
  expect(turn).toMatchObject({ ok: true, fallbacks: [] });
  expect(turn.ok ? turn.warnings.map((warning) => warning.code) : []).not.toContain(WARNING_CODE.prefillContinuationLost);
  // The same server with a model that takes no prefill does lose the continuation, and says so.
  const noPrefill = await planRoute(root, { providerId, capability: {} });
  const lost = composeTurn("chat-completions", noPrefill.connection, noPrefill.generation, askOf(noPrefill, { endsOnAssistant: true }));
  expect(lost).toMatchObject({ ok: true, fallbacks: [{ row: "continue-uncarried", warning: WARNING_CODE.prefillContinuationLost }] });
});
