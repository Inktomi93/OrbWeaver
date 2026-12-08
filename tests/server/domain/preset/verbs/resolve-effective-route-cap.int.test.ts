// The preset readout resolves the output cap with the route the turn rides. On a route where a thinking budget adds to
// the cap, the budget comes out of the model's ceiling, so the cap the readout shows is the ceiling less the budget, not
// the preset's own number.
// @subject packages/server/src/domain/preset/verbs/resolve-effective.ts
// @subject packages/inference/src/plan/request.ts

import type { DeclaredCapability } from "@orb/contracts/inference";
import { builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, declaredRouteKeyOf } from "@orb/contracts/inference";
import { DEFAULT_PROMPT_CONFIG } from "@orb/contracts/preset";
import { present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { CORPUS_PROVIDER_ENDPOINT, CORPUS_TEXT_MODEL, createServerHarness } from "@orb/testkit/node/composed";

const CEILING = 8000;
const ASKED_CAP = 7000;
// The least budget the model thinks with, so it fits beside the asked cap untrimmed.
const BUDGET = 1024;
// The custom row's one chat route, which the declaration states its feature for.
const CHAT_ROUTE = declaredRouteKeyOf(present(builtinProvider(CUSTOM_OPENAI_PROVIDER_ID)?.routes[0]), "chat-completions");

test("a budget on a route where it adds to the cap leaves the readout the model's ceiling less the budget", async () => {
  await using root = await createServerHarness();
  const principal = await root.principalFor(root.ownerId);
  const signal = new AbortController().signal;
  const declared = (adds: boolean): DeclaredCapability => ({
    kind: "generation",
    generation: {
      input: ["text"],
      context: { window: 32_000 },
      output: { maxTokens: { min: 1, max: CEILING } },
      reasoning: { mode: "budget", enabled: true, budgetRange: { min: BUDGET, max: 4096 } },
    },
    server: { detectServer: false },
    routes: [{ route: CHAT_ROUTE, features: { thinkingBudgetAddsToCap: adds } }],
  });
  const bind = async (adds: boolean): Promise<void> => {
    const row = await root.services.connection.create({
      principal,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      declared: declared(adds),
    });
    await root.services.connection.setBinding({ principal, task: "chat", connectionId: row.id });
  };
  const preset = await root.services.preset.create({
    userId: root.ownerId,
    name: "Budgeted",
    kind: "custom",
    config: { ...DEFAULT_PROMPT_CONFIG, params: { maxOutputTokens: ASKED_CAP, thinkingBudgetTokens: BUDGET } },
  });
  const cap = async (): Promise<unknown> => (await root.services.preset.resolveEffective({ principal, id: preset.id, signal })).knobs.maxOutputTokens?.value;

  await bind(true);
  expect(await cap()).toBe(CEILING - BUDGET);
  // Positive control: on a route where the budget rides inside the cap, the preset's own number is the cap.
  await bind(false);
  expect(await cap()).toBe(ASKED_CAP);
});
