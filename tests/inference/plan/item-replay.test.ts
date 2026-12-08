// The provider-owned history items a turn sends back. A route takes back only items of its own origin, and encrypted
// reasoning only on the connection that produced it. Every kind of item that stays home is named in one warning with a
// count per reason, and the vendor is asked to encrypt this turn's reasoning only where a reasoning turn will be taken back.
// @subject packages/inference/src/plan/turns.ts
import type { ReasoningItemOrigin, RouteOrigin } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, reasoningItemOriginOf, routeOriginOf, WARNING_CODE } from "@orb/contracts/inference";
import type { Resolved } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { REPLAY_DROP_FIELD } from "#inference/contract/compose.ts";
import { planItemReplay } from "#inference/plan/turns.ts";
import { createRuntimeRoot } from "../roles/runtime.fixtures.ts";
import { EFFORT_REASONING, planRoute } from "./plan.fixtures.ts";

const CAPABILITY = { reasoning: EFFORT_REASONING };

/** The two routes the cases draw from: OpenAI's responses route (encrypted reasoning comes back) and Anthropic's Messages
 *  route (provider-executed items come back verbatim, reasoning items do not), each with its origin and a second
 *  connection's id for the same route. */
interface Routes {
  readonly openai: Resolved;
  readonly anthropic: Resolved;
  readonly openaiOrigin: RouteOrigin;
  readonly anthropicOrigin: RouteOrigin;
  readonly here: ReasoningItemOrigin;
  readonly elsewhere: ReasoningItemOrigin;
  readonly foreignReasoning: ReasoningItemOrigin;
}

async function routes(root: Awaited<ReturnType<typeof createRuntimeRoot>>): Promise<Routes> {
  const openai = (await planRoute(root, { providerId: OPENAI_PROVIDER_ID, api: "responses", capability: CAPABILITY })).connection;
  const anthropic = (await planRoute(root, { providerId: "anthropic", model: "claude-opus-5-5", capability: CAPABILITY })).connection;
  const sibling = (await planRoute(root, { providerId: OPENAI_PROVIDER_ID, api: "responses", model: "sibling-model", capability: CAPABILITY })).connection;
  return {
    openai,
    anthropic,
    openaiOrigin: routeOriginOf(openai.route),
    anthropicOrigin: routeOriginOf(anthropic.route),
    here: reasoningItemOriginOf(openai.route, openai.connectionId),
    elsewhere: reasoningItemOriginOf(openai.route, sibling.connectionId),
    foreignReasoning: reasoningItemOriginOf(anthropic.route, anthropic.connectionId),
  };
}

test("a route that takes a kind back keeps every item of its own origin and names nothing", async () => {
  await using root = await createRuntimeRoot();
  const r = await routes(root);
  const reasoning = planItemReplay(r.openai, { encryptedReasoning: [r.here, r.here], providerExecuted: [] }, true);
  expect(reasoning.warnings).toEqual([]);
  expect(reasoning.plan).toMatchObject({ requestEncryptedReasoning: true, encryptedReasoning: r.here });
  // OpenAI's responses route states no verbatim provider-item replay, so it takes back none of those.
  expect(reasoning.plan.providerItems).toBeNull();
  const executed = planItemReplay(r.anthropic, { encryptedReasoning: [], providerExecuted: [r.anthropicOrigin] }, true);
  expect(executed.warnings).toEqual([]);
  expect(executed.plan).toMatchObject({ providerItems: r.anthropicOrigin });
});

test("each reason an item stays home is counted in one warning per kind, in the order the items arrive", async () => {
  await using root = await createRuntimeRoot();
  const r = await routes(root);
  const { warnings } = planItemReplay(
    r.openai,
    { encryptedReasoning: [r.elsewhere, undefined, r.foreignReasoning, r.elsewhere, undefined, r.here], providerExecuted: [] },
    true,
  );
  expect(warnings).toEqual([
    {
      code: WARNING_CODE.requestFieldDropped,
      field: REPLAY_DROP_FIELD.encryptedReasoning,
      route: r.openai.route,
      message:
        "openai responses: history.encryptedReasoning was not sent: encrypted reasoning items: 2 from another connection to this route, whose key the vendor ties it to; 2 stored with no origin; 1 from anthropic anthropic-messages, which only that route takes back",
    },
  ]);
  const executed = planItemReplay(r.anthropic, { encryptedReasoning: [], providerExecuted: [r.openaiOrigin, undefined, r.anthropicOrigin] }, true);
  expect(executed.warnings).toEqual([
    {
      code: WARNING_CODE.requestFieldDropped,
      field: REPLAY_DROP_FIELD.providerExecuted,
      route: r.anthropic.route,
      message:
        "anthropic anthropic-messages: history.providerExecuted was not sent: calls and results of tools a provider ran: 1 from openai responses, which only that route takes back; 1 stored with no origin",
    },
  ]);
});

test("a route that takes a kind back from no one keeps nothing of it, says so for the items it was handed, and asks the vendor to encrypt nothing", async () => {
  await using root = await createRuntimeRoot();
  const r = await routes(root);
  const { plan, warnings } = planItemReplay(r.anthropic, { encryptedReasoning: [r.here], providerExecuted: [] }, true);
  expect(plan).toMatchObject({ requestEncryptedReasoning: false, encryptedReasoning: null });
  expect(warnings).toEqual([
    {
      code: WARNING_CODE.requestFieldDropped,
      field: REPLAY_DROP_FIELD.encryptedReasoning,
      route: r.anthropic.route,
      message:
        'anthropic anthropic-messages: history.encryptedReasoning was not sent: encrypted reasoning items: 1 from an earlier step, and this route takes none back (reasoningItemReplay "none")',
    },
  ]);
});

test("the vendor is asked to encrypt this turn's reasoning only when the turn reasons", async () => {
  await using root = await createRuntimeRoot();
  const { openai } = await routes(root);
  const census = { encryptedReasoning: [], providerExecuted: [] };
  expect(planItemReplay(openai, census, true).plan.requestEncryptedReasoning).toBe(true);
  expect(planItemReplay(openai, census, false).plan.requestEncryptedReasoning).toBe(false);
});
