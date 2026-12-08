// @subject packages/inference/src/backends/openai-compat/model.ts
// The built-in OpenAI row's chat route against the live service: the body `@ai-sdk/openai`'s own chat model writes is
// accepted, and the prompt-cache key (typed `promptCacheKey`) and the row's service tier reach the wire as
// `prompt_cache_key` and `service_tier`. Tagged `live`, so only `E2E_LIVE=1` runs it. It skips naming the key it looked
// for when none is set, and skips as "key unusable" when the service answers 401 or 403, so a dead key never reads as a
// product failure. It spends a few tokens on the cheapest current chat model, with thinking off so they end in text.
import { WIRE_CAPTURES_ROUTE, wireCapturesResponseSchema } from "@orb/contracts/debug";
import { OPENAI_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { makeChatId, transcriptConnection } from "@orb/testkit/node/helpers";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { wireConnection } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, keyUnusableReason, noKeyReason, resolveHost } from "./live-key.fixtures.ts";

const PROVIDER = providerIdSchema.parse(OPENAI_PROVIDER_ID);
const KEY_NAMES = keyNamesOf(PROVIDER);
const KEY = keyFromNames(KEY_NAMES);
const NO_KEY_REASON = noKeyReason("OpenAI", KEY_NAMES);
// The cheapest current chat model the live list carries, in preference order (docs/law/model-matrix-openai.md, Model inventory).
const MODELS = ["gpt-6-luna", "gpt-5.6-luna"] as const;
const MAX_TOKENS = 16;
const SERVICE_TIER = "default";
const LIVE_TIMEOUT_MS = 60_000;

test("the OpenAI row's chat body is accepted and carries the cache key and the service tier", { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({
  skip,
}) => {
  if (KEY === null) {
    return skip(NO_KEY_REASON);
  }
  // The wire-capture ring holds the body the route sent, with every credential value scrubbed out of it.
  await using root = await conformanceRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
  const listing = await root.services.connection.draftCatalogModels({
    principal: await root.principalFor(root.ownerId),
    providerId: PROVIDER,
    key: KEY,
    signal: new AbortController().signal,
  });
  if (!listing.listed && listing.keyRefused === true) {
    return skip("OpenAI key unusable: the list read refused it");
  }
  expect(listing.listed).toBe(true);
  const listed = listing.listed ? new Set(listing.models.map((entry) => entry.id)) : new Set<string>();
  const model = MODELS.find((id) => listed.has(id));
  expect(model, `none of ${MODELS.join(", ")} is in the live list`).toBeDefined();

  const chatId = makeChatId();
  const connection = await wireConnection(root, {
    task: "chat",
    providerId: PROVIDER,
    model: model ?? MODELS[0],
    key: KEY,
    extras: { ["service_tier"]: SERVICE_TIER },
  });
  try {
    const turn = await root.app.runtime.executor.runChatTurn({
      connection: transcriptConnection(connection),
      chatId,
      signal: new AbortController().signal,
      params: { maxOutputTokens: MAX_TOKENS, effort: "none" },
      systemPrompt: { static: "Answer in two words.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
    });
    expect(turn.reply.length).toBeGreaterThan(0);
  } catch (error) {
    const reason = keyUnusableReason(error, "OpenAI");
    if (reason === undefined) {
      throw error;
    }
    return skip(reason);
  }
  const response = await root.http.request(`${WIRE_CAPTURES_ROUTE}?chatId=${chatId}`);
  const [captured] = wireCapturesResponseSchema.parse(await response.json()).captures;
  expect(captured?.wire).toBe("openai-compat");
  expect(captured?.body["prompt_cache_key"]).toBe(chatId);
  expect(captured?.body["service_tier"]).toBe(SERVICE_TIER);
});
