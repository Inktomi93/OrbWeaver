// The turns planner per chat api: how a trailing assistant row rides, where an authored chain of thought may ride with
// it, and which routes refuse the turn outright.
// @subject packages/inference-next/src/plan/turns.ts
import type { ChatApi, ModelInfoApi } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { composeTurn } from "#inference-next/plan/compose.ts";
import type { TurnsAsk } from "#inference-next/plan/turns.ts";
import { agentSdkTurn, planTurns } from "#inference-next/plan/turns.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import type { PlanRoute } from "./plan.fixtures.ts";
import { askOf, PREFILL_TURNS, planRoute } from "./plan.fixtures.ts";

type Root = Awaited<ReturnType<typeof createRuntimeRoot>>;

const SEED = "(She answers short.)";
const TRAILING: TurnsAsk = { endsOnAssistant: true, prefillReasoning: undefined };
const SEEDED: TurnsAsk = { endsOnAssistant: true, prefillReasoning: SEED };

function plan(api: ChatApi, route: PlanRoute, ask: TurnsAsk): ReturnType<typeof planTurns> {
  return planTurns(api, route.connection, route.generation, ask);
}

function warningCodes(proposal: ReturnType<typeof planTurns>): readonly string[] {
  return proposal.ok ? proposal.candidates.flatMap((candidate) => candidate.warnings.map((warning) => warning.code)) : [];
}

/** One case per chat api, so a new api fails `tsc` until its turns are pinned here. */
const TURN_CASES: { readonly [A in ChatApi]: (root: Root) => Promise<void> } = {
  "chat-completions": async (root) => {
    const vllm = await planRoute(root, { providerId: "vllm", capability: { turns: PREFILL_TURNS } });
    expect(plan("chat-completions", vllm, TRAILING)).toEqual({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "continue-final-message" }, betaRoute: false }, trait: "continue-final-message", warnings: [] },
        { tag: "fallback", option: { stamp: { kind: "none" }, betaRoute: false }, trait: "plain-trailing-row", warnings: [] },
      ],
    });
    // A prefill key the user's own body settles is their decision: no stamp is a candidate.
    const theirs = await planRoute(root, { providerId: "vllm", capability: { turns: PREFILL_TURNS }, transport: { excludeBody: ["continue_final_message"] } });
    expect(plan("chat-completions", theirs, TRAILING)).toMatchObject({ ok: true, candidates: [{ tag: "demanded", trait: "plain-trailing-row" }] });

    // The prefix-flag stamp carries the seed and rides the beta route; its plain fallback drops the seed by name.
    const deepseek = await planRoute(root, { providerId: "deepseek", capability: { turns: PREFILL_TURNS } });
    const seeded = plan("chat-completions", deepseek, SEEDED);
    expect(seeded).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "prefix-flag", seed: SEED }, betaRoute: true }, trait: "prefix-flag", warnings: [] },
        {
          tag: "fallback",
          option: { stamp: { kind: "none" }, betaRoute: false },
          trait: "plain-trailing-row",
          warnings: [{ code: WARNING_CODE.prefillReasoningDropped }],
        },
      ],
    });
    // A messages array the user owns is never stamped, yet still rides the beta route, where their own prefix row answers.
    const owned = await planRoute(root, {
      providerId: "deepseek",
      capability: { turns: PREFILL_TURNS },
      transport: { includeBody: { messages: [{ role: "user", content: "Their own row." }] } },
    });
    expect(plan("chat-completions", owned, TRAILING)).toMatchObject({
      ok: true,
      candidates: [{ tag: "demanded", option: { stamp: { kind: "none" }, betaRoute: true }, trait: "plain-trailing-row" }],
    });
    // A model that takes no prefill cannot continue the row: the continuation is the demanded candidate and the plain
    // row its fallback, so the loss is a fallback a conflict row names.
    const noPrefill = await planRoute(root, { providerId: "vllm", capability: {} });
    expect(plan("chat-completions", noPrefill, TRAILING)).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", trait: "continue-uncarried" },
        { tag: "fallback", trait: "plain-trailing-row" },
      ],
    });
    // A closed turn stamps nothing and has no continuation to lose; a seed there drops by name.
    const closed = plan("chat-completions", deepseek, { endsOnAssistant: false, prefillReasoning: SEED });
    expect(closed).toMatchObject({ ok: true, candidates: [{ tag: "demanded", trait: "closed" }] });
    expect(warningCodes(closed)).toEqual([WARNING_CODE.prefillReasoningDropped]);
  },
  responses: async (root) => {
    const vllm = await planRoute(root, { providerId: "vllm", capability: { turns: PREFILL_TURNS } });
    const proposal = plan("responses", vllm, SEEDED);
    expect(proposal).toMatchObject({
      ok: true,
      candidates: [
        { tag: "demanded", option: { stamp: { kind: "none" }, betaRoute: false }, trait: "continue-uncarried" },
        { tag: "fallback", option: { stamp: { kind: "none" }, betaRoute: false }, trait: "plain-trailing-row" },
      ],
    });
    // The seed has no row to ride, and says so under the fallback that sends the row plain.
    expect(warningCodes(proposal)).toEqual([WARNING_CODE.prefillReasoningDropped]);
    // Control: a turn with no trailing row has no continuation to lose.
    expect(plan("responses", vllm, { endsOnAssistant: false, prefillReasoning: undefined })).toMatchObject({
      ok: true,
      candidates: [{ tag: "demanded", trait: "closed" }],
    });
  },
  "anthropic-messages": async (root) => {
    const refusing = await planRoute(root, { providerId: "anthropic", model: "claude-opus-4-5-20251101", capability: {} });
    expect(plan("anthropic-messages", refusing, TRAILING)).toEqual({
      ok: false,
      reasons: ["the delivered history ends on an assistant row, and this model does not accept assistant message prefill"],
    });
    // Control: a closed turn on the same model plans.
    expect(plan("anthropic-messages", refusing, { endsOnAssistant: false, prefillReasoning: undefined })).toMatchObject({
      ok: true,
      candidates: [{ trait: "closed" }],
    });
    const prefill = await planRoute(root, { providerId: "anthropic", model: "claude-opus-4-5-20251101", capability: { turns: PREFILL_TURNS } });
    const proposal = plan("anthropic-messages", prefill, SEEDED);
    expect(proposal).toMatchObject({ ok: true, candidates: [{ tag: "demanded", trait: "native-prefill" }] });
    expect(warningCodes(proposal)).toEqual([WARNING_CODE.prefillReasoningDropped]);
  },
  "google-generative-ai": async (root) => {
    const google = await planRoute(root, { providerId: "google", capability: {} });
    expect(plan("google-generative-ai", google, TRAILING)).toEqual({ ok: false, reasons: ["assistant prefill is unsupported"] });
    const prefill = await planRoute(root, { providerId: "google", capability: { turns: PREFILL_TURNS } });
    expect(plan("google-generative-ai", prefill, TRAILING)).toMatchObject({ ok: true, candidates: [{ trait: "native-prefill", warnings: [] }] });
  },
  "agent-sdk": async (root) => {
    const sub = await planRoute(root, { providerId: "claude-sub", model: "claude-opus-4-5-20251101", capability: {} });
    // The table's arm and the runner's own call answer alike: the SDK owns the prompt, so a seed has no channel.
    const closed = {
      tag: "demanded",
      option: { stamp: { kind: "none" }, betaRoute: false },
      trait: "closed",
      warnings: [{ code: WARNING_CODE.prefillReasoningDropped }],
    };
    expect(plan("agent-sdk", sub, { endsOnAssistant: false, prefillReasoning: SEED })).toMatchObject({ ok: true, candidates: [closed] });
    expect(agentSdkTurn(sub.connection, { endsOnAssistant: false, prefillReasoning: SEED })).toMatchObject([closed]);
  },
};

// A local server's row names no continue stamp (`prefill: "none"`), and a model on it that takes a prefill continues a trailing
// row as it is. Nothing is lost, so the row is demanded plain, with no fallback and no warning.
const STAMPLESS_SERVERS = ["llama-cpp", "koboldcpp", "ollama", "lm-studio"] as const satisfies readonly ModelInfoApi[];

test.for(STAMPLESS_SERVERS)("%s: a trailing row on a model that takes a prefill rides plain and loses nothing", async (providerId) => {
  await using root = await createRuntimeRoot();
  const route = await planRoute(root, { providerId, capability: { turns: PREFILL_TURNS } });
  // The control: the row states no stamp, so it is the row and not the model that leaves the stamp out.
  expect(route.connection.features.prefill).toBe("none");
  expect(plan("chat-completions", route, SEEDED)).toMatchObject({
    ok: true,
    candidates: [{ tag: "demanded", trait: "plain-trailing-row", warnings: [{ code: WARNING_CODE.prefillReasoningDropped }] }],
  });
  const turn = composeTurn("chat-completions", route.connection, route.generation, askOf(route, { endsOnAssistant: true }));
  expect(turn).toMatchObject({ ok: true, fallbacks: [] });
  expect(turn.ok ? turn.warnings.map((warning) => warning.code) : []).not.toContain(WARNING_CODE.prefillContinuationLost);
  // The same server with a model that takes no prefill does lose the continuation, and says so.
  const noPrefill = await planRoute(root, { providerId, capability: {} });
  const lost = composeTurn("chat-completions", noPrefill.connection, noPrefill.generation, askOf(noPrefill, { endsOnAssistant: true }));
  expect(lost).toMatchObject({ ok: true, fallbacks: [{ row: "continue-uncarried", warning: WARNING_CODE.prefillContinuationLost }] });
});

for (const [api, drive] of Object.entries(TURN_CASES)) {
  test(`the ${api} api plans a trailing assistant row and a stated seed as its route carries them`, async () => {
    expect.hasAssertions();
    await using root = await createRuntimeRoot();
    await drive(root);
  });
}
