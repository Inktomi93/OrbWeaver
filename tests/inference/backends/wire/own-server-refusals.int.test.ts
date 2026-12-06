// @subject packages/inference/src/resolve/behave-as.ts
// @subject packages/inference/src/backends/wire/own-server-refusals.ts
// A stated own-server opt-in is carried or refused by name on every wire, never dropped in silence (D359). A vLLM row
// that declares the `vllm-xargs` envelope sends it, with the knob it carries, on each api vLLM serves: chat completions,
// Responses and Messages. A wire whose runner writes no sampler body, or a metered service, sends no envelope and raises
// `own_server_features_ignored` naming the feature. Each case reads the body the root's wire capture recorded.
import type { ChatApi, ProviderId, Wire } from "@orb/contracts/inference";
import { CHAT_APIS, providerIdSchema, VLLM_PROVIDER_ID, WARNING_CODE } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { expect, test } from "@orb/testkit/node";
import { driveChat } from "../../conformance/runtime.fixtures.ts";

const MIN_P = 0.05;
const VLLM = providerIdSchema.parse(VLLM_PROVIDER_ID);
const ENVELOPE_KEY = "vllm_xargs";

interface Case {
  readonly wire: Wire;
  readonly providerId: ProviderId;
  /** `carried`: the envelope rides the body. Otherwise the feature is refused with the warning. */
  readonly carried: boolean;
}

// One case per chat api, so an api added to the union fails `tsc` until it states its carriage here.
const CASES: Readonly<Record<ChatApi, Case>> = {
  "chat-completions": { wire: "openai-compat", providerId: VLLM, carried: true },
  responses: { wire: "openai-compat", providerId: VLLM, carried: true },
  "anthropic-messages": { wire: "anthropic-messages", providerId: VLLM, carried: true },
  // A metered service drops every own-server feature.
  "google-generative-ai": { wire: "google-generative-ai", providerId: providerIdSchema.parse("google"), carried: false },
  // The subscription is not metered, but its runner writes no sampler body.
  "agent-sdk": { wire: "agent-sdk", providerId: providerIdSchema.parse("claude-sub"), carried: false },
};

function ignoredFeatures(events: readonly ChatEvent[]): readonly (readonly string[] | undefined)[] {
  return events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.ownServerFeaturesIgnored ? [event.features] : []));
}

/** One turn on `api` that declares the envelope for that route and states a min-p the envelope carries. */
async function envelopeTurn(api: ChatApi, { wire, providerId }: Case): Promise<Awaited<ReturnType<typeof driveChat>>> {
  return await driveChat(
    { wire, api },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId,
      params: { minP: MIN_P },
      declared: { kind: "generation", routes: [{ route: { wire, api, path: null }, features: { samplerEnvelope: "vllm-xargs" } }] },
      // The openai-compat runners ask a vLLM row's sleep probe before the turn; the Messages runner asks none.
      ...(providerId === VLLM && wire === "openai-compat" ? { refusals: [(): Response => Response.json({ ["is_sleeping"]: false })] } : {}),
    },
  );
}

test.for(CHAT_APIS.map((api) => ({ api, ...CASES[api] })))(
  "a $api turn on $providerId that declares the sampler envelope carries it: $carried",
  async ({ api, ...row }) => {
    const { captured, events } = await envelopeTurn(api, row);
    const envelopes = captured.flatMap((body) => {
      const envelope = body[ENVELOPE_KEY];
      return isPlainObject(envelope) ? [envelope["min_p"]] : [];
    });
    expect({ envelopes, warned: ignoredFeatures(events) }).toEqual({
      envelopes: row.carried ? [MIN_P] : [],
      warned: row.carried ? [] : [["samplerEnvelope"]],
    });
    // The control for a refused case: the turn did reach the wire, so the missing envelope is the refusal's.
    expect(captured.length).toBeGreaterThan(0);
  },
);

test("Anthropic's own Messages service is metered, so the envelope is refused by name there", async () => {
  const { captured, events } = await envelopeTurn("anthropic-messages", {
    wire: "anthropic-messages",
    providerId: providerIdSchema.parse("anthropic"),
    carried: false,
  });
  expect(captured.length).toBeGreaterThan(0);
  expect(captured.map((body) => body[ENVELOPE_KEY]).filter((value) => value !== undefined)).toEqual([]);
  expect(ignoredFeatures(events)).toEqual([["samplerEnvelope"]]);
});
