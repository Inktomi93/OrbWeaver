// @subject packages/inference/src/resolve/behave-as.ts
// @subject packages/inference/src/backends/wire/own-server-refusals.ts
// The editor offers a feature by the same rule: only where some route the connection takes can carry it.
// A stated own-server opt-in is carried or refused by name on every wire, never dropped in silence (D359). A vLLM row
// that declares the `vllm-xargs` envelope sends it, with the knob it carries, on each api vLLM serves: chat completions,
// Responses and Messages. The antislop proxy's fields ride only a body the plan builds whole, so only vLLM's chat
// completions route sends them. A route that cannot carry a feature, or a metered service, sends none of it and raises
// `own_server_features_ignored` naming the feature. Each case reads the body the root's wire capture recorded.
import type { ChatApi, OwnServerFeature, ProviderId, Wire } from "@orb/contracts/inference";
import { ANTISLOP_FIELDS, CHAT_APIS, OWN_SERVER_FEATURES, providerIdSchema, VLLM_PROVIDER_ID, WARNING_CODE, WIRE } from "@orb/contracts/inference";
import type { ChatEvent } from "@orb/inference";
import { isPlainObject } from "@orb/kit/guards";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { capabilityReadOf } from "@orb/testkit/node/helpers";
import { driveChat } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const MIN_P = 0.05;
const BANNED = "her spine";
const VLLM = providerIdSchema.parse(VLLM_PROVIDER_ID);
// Vendor spellings, stated as the server reads them: vLLM's `vllm_xargs` request field (vLLM `chat_completion/protocol.py`,
// into `SamplingParams.extra_args`), and the `min_p` name its sampler processors read inside it (llama.cpp's sampler
// vocabulary). A production rename of either must turn these cases red.
const ENVELOPE_KEY = "vllm_xargs";
const MIN_P_KEY = "min_p";

interface Case {
  readonly wire: Wire;
  readonly providerId: ProviderId;
  /** Per feature: `true` rides the body; `false` is refused with the warning. */
  readonly carries: Readonly<Record<OwnServerFeature, boolean>>;
}

// One case per chat api, so an api added to the union fails `tsc` until it states its carriage here.
const CASES: Readonly<Record<ChatApi, Case>> = {
  "chat-completions": { wire: WIRE.openaiCompat, providerId: VLLM, carries: { samplerEnvelope: true, antislop: true, phraseBan: true } },
  // Both runners write the sampler body, but through the SDK's options, so the antislop fields have no body to ride.
  responses: { wire: WIRE.openaiCompat, providerId: VLLM, carries: { samplerEnvelope: true, antislop: false, phraseBan: false } },
  "anthropic-messages": { wire: WIRE.anthropicMessages, providerId: VLLM, carries: { samplerEnvelope: true, antislop: false, phraseBan: false } },
  // A metered service drops every own-server feature.
  "google-generative-ai": {
    wire: WIRE.googleGenerativeAi,
    providerId: providerIdSchema.parse("google"),
    carries: { samplerEnvelope: false, antislop: false, phraseBan: false },
  },
  // The subscription is not metered, but its runner writes no sampler body.
  "agent-sdk": {
    wire: WIRE.agentSdk,
    providerId: providerIdSchema.parse("claude-sub"),
    carries: { samplerEnvelope: false, antislop: false, phraseBan: false },
  },
};

/** What each feature's turn states, and how its carriage reads off a captured body. */
const FEATURE_TURNS: Readonly<
  Record<
    OwnServerFeature,
    {
      readonly declared: Readonly<Record<string, unknown>>;
      readonly params: Readonly<Record<string, unknown>>;
      readonly sent: (body: Record<string, unknown>) => unknown;
    }
  >
> = {
  samplerEnvelope: {
    declared: { samplerEnvelope: "vllm-xargs" },
    params: { minP: MIN_P },
    sent: (body) => {
      const envelope = body[ENVELOPE_KEY];
      return isPlainObject(envelope) ? envelope[MIN_P_KEY] : undefined;
    },
  },
  antislop: {
    declared: { antislop: true },
    params: { bannedStrings: [BANNED] },
    sent: (body) => body[ANTISLOP_FIELDS.bannedStrings],
  },
  // The native ban writes no field of its own: a carried opt-in reads as the turn sent with no refusal.
  phraseBan: {
    declared: { phraseBan: true },
    params: {},
    sent: () => undefined,
  },
};

// `undefined` = the feature sends no field of its own.
const EXPECTED_SENT: Readonly<Record<OwnServerFeature, unknown>> = { samplerEnvelope: MIN_P, antislop: [BANNED], phraseBan: undefined };

function ignoredFeatures(events: readonly ChatEvent[]): readonly (readonly string[] | undefined)[] {
  return events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.ownServerFeaturesIgnored ? [event.features] : []));
}

/** One turn on `api` that declares `feature` for that route and states a knob that feature carries. */
async function featureTurn(
  api: ChatApi,
  feature: OwnServerFeature,
  { wire, providerId }: Pick<Case, "wire" | "providerId">,
): Promise<Awaited<ReturnType<typeof driveChat>>> {
  const turn = FEATURE_TURNS[feature];
  return await driveChat(
    { wire, api },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId,
      params: turn.params,
      declared: { kind: "generation", routes: [{ route: { wire, api, path: null }, features: turn.declared }] },
      // The openai-compat runners ask a vLLM row's sleep probe before the turn; the Messages runner asks none.
      ...(providerId === VLLM && wire === WIRE.openaiCompat ? { refusals: [(): Response => Response.json({ ["is_sleeping"]: false })] } : {}),
    },
  );
}

test.for(
  CHAT_APIS.flatMap((api) =>
    OWN_SERVER_FEATURES.map((feature) => ({
      api,
      feature,
      ...CASES[api],
      carried: CASES[api].carries[feature],
    })),
  ),
)("a $api turn on $providerId that declares $feature carries it: $carried", async ({ api, feature, carried, ...row }) => {
  const { captured, events } = await featureTurn(api, feature, row);
  const sent = captured.flatMap((body) => {
    const value = FEATURE_TURNS[feature].sent(body);
    return value === undefined ? [] : [value];
  });
  expect({ sent, warned: ignoredFeatures(events) }).toEqual({
    sent: carried && EXPECTED_SENT[feature] !== undefined ? [EXPECTED_SENT[feature]] : [],
    warned: carried ? [] : [[feature]],
  });
  // The control for a refused case: the turn did reach the wire, so the missing field is the refusal's.
  expect(captured.length).toBeGreaterThan(0);
});

test("Anthropic's own Messages service is metered, so the envelope is refused by name there", async () => {
  const { captured, events } = await featureTurn("anthropic-messages", "samplerEnvelope", {
    wire: WIRE.anthropicMessages,
    providerId: providerIdSchema.parse("anthropic"),
  });
  expect(captured.length).toBeGreaterThan(0);
  expect(nonEmpty(captured.map((body) => body[ENVELOPE_KEY])).filter((value) => value !== undefined)).toEqual([]);
  expect(ignoredFeatures(events)).toEqual([["samplerEnvelope"]]);
});

/** What the connection editor is offered for a vLLM connection on `api`, as the runtime's capability read answers it. */
async function offeredOn(api: ChatApi | "auto"): Promise<readonly OwnServerFeature[]> {
  await using root = await createRuntimeRoot();
  const connection = await wireConnection(root, { task: "chat", providerId: VLLM, model: "own-model", api });
  const read = capabilityReadOf(
    await root.app.runtime.capabilities.for({
      connectionId: connection.connectionId,
      principal: await root.principalFor(root.ownerId),
      signal: new AbortController().signal,
      reach: "held",
    }),
  );
  return read.ownServerFeatures;
}

test("a vLLM connection is offered each own-server feature only where a route it takes can carry it", async () => {
  expect({
    auto: await offeredOn("auto"),
    chat: await offeredOn("chat-completions"),
    responses: await offeredOn("responses"),
    messages: await offeredOn("anthropic-messages"),
  }).toEqual({
    auto: ["samplerEnvelope", "antislop", "phraseBan"],
    chat: ["samplerEnvelope", "antislop", "phraseBan"],
    responses: ["samplerEnvelope"],
    messages: ["samplerEnvelope"],
  });
});
