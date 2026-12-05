// @subject packages/inference-next/src/backends/openai-compat/model.ts
// The built-in OpenAI row's chat route against the live service: the body `@ai-sdk/openai`'s own chat model writes is
// accepted, and the prompt-cache key (typed `promptCacheKey`) and the row's service tier reach the wire as
// `prompt_cache_key` and `service_tier`. Tagged `live`, so only `E2E_LIVE=1` runs it. It skips naming the key it looked
// for when none is set, and skips as "key unusable" when the service answers 401 or 403, so a dead key never reads as a
// product failure. It spends a few tokens on the cheapest listed chat model.
import { lookup } from "node:dns/promises";
import { wireCapturesResponseSchema } from "@orb/contracts/debug";
import { providerIdSchema } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference-next";
import { expect, test } from "@orb/testkit/node";
import { makeChatId } from "@orb/testkit/node/helpers";
import { operatorKey, PROVIDER_KEY_NAMES_BY_PROVIDER, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { conformanceRoot } from "../conformance/runtime.fixtures.ts";
import { generationCapability, wireConnection } from "../roles/runtime.fixtures.ts";

const PROVIDER = providerIdSchema.parse("openai");
const KEY_NAMES = PROVIDER_KEY_NAMES_BY_PROVIDER.openai;
// The operator's key, read through the one reader that never prints a value: the process env wins over the main
// checkout's env file, so this suite runs from a worktree whose own env file does not exist.
const KEY = KEY_NAMES.map((name) => operatorKey(name, readMainEnv())).find((key) => key !== null) ?? null;
const NO_KEY_REASON = `no OpenAI key: ${KEY_NAMES.join(" and ")} are set in neither the environment nor the main checkout's env file`;
const HTTP_UNAUTHORIZED = 401;
const HTTP_FORBIDDEN = 403;
// The cheapest chat model the live list carries, in preference order: a non-reasoning nano first, so a few tokens end in text.
const MODELS = ["gpt-4.1-nano", "gpt-4o-mini", "gpt-5-nano"] as const;
const MAX_TOKENS = 16;
const SERVICE_TIER = "default";
const LIVE_TIMEOUT_MS = 60_000;

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

/** Why the service's own answer makes this key unusable, or undefined when the failure is not a verdict on the key. */
function keyUnusableReason(error: unknown): string | undefined {
  const status = error instanceof ProviderError ? error.apiErrorStatus : undefined;
  return status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN ? `OpenAI key unusable: the service answered ${status}` : undefined;
}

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
    capability: generationCapability({
      reasoning: { mode: "none", enabled: false },
      turns: {
        assistantPrefill: false,
        midConversationSystem: false,
        historySystemRows: false,
        roleHandlingFloor: "strict",
        explicitPromptCache: false,
        promptCacheKey: true,
      },
    }),
    extras: { ["service_tier"]: SERVICE_TIER },
  });
  try {
    const turn = await root.app.runtime.executor.runChatTurn({
      api: "chat-completions",
      connection,
      chatId,
      signal: new AbortController().signal,
      params: { maxOutputTokens: MAX_TOKENS },
      systemPrompt: { static: "Answer in two words.", dynamic: "" },
      history: [{ role: "user", content: [{ type: "text", text: "Say hi." }] }],
    });
    expect(turn.reply.length).toBeGreaterThan(0);
  } catch (error) {
    const reason = keyUnusableReason(error);
    if (reason === undefined) {
      throw error;
    }
    return skip(reason);
  }
  const response = await root.http.request(`/api/_debug/wire/captures?chatId=${chatId}`);
  const [captured] = wireCapturesResponseSchema.parse(await response.json()).captures;
  expect(captured?.wire).toBe("openai-compat");
  expect(captured?.body["prompt_cache_key"]).toBe(chatId);
  expect(captured?.body["service_tier"]).toBe(SERVICE_TIER);
});
