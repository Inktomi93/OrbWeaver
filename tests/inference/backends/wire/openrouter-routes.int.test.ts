// @subject packages/inference/src/backends/wire/upstream-routing.ts
// @subject packages/contracts/src/inference/builtin-providers.ts
// OpenRouter serves every route its row lists with the same routing, fallback and billing (D288): a Claude turn on each
// route sends the chat id as its sticky session key and no upstream pin of its own, the user's `models` fallback, and
// reads the billed cost OpenRouter reports on that route's own usage frame. The user's own `provider` block, a hand pin,
// goes out as written, and a session key the user names replaces the chat's. The routing is the route's stated fact: a
// vLLM Messages route, which states none, sends no session key for the same turn.
import type { ChatApi, Wire } from "@orb/contracts/inference";
import { builtinProvider, declaredCapabilitySchema, OPENROUTER_PROVIDER_ID, providerIdSchema, VLLM_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { JsonObject } from "@orb/kit/json";
import { expect, test } from "@orb/testkit/node";
import { driveChat } from "../../conformance/runtime.fixtures.ts";

const CLAUDE = "anthropic/claude-opus-5.5";
const BILLED_USD = 0.0042;
const FALLBACK = ["anthropic/claude-sonnet-5.5"];
const USER_ROUTING = { order: ["Google"], ["allow_fallbacks"]: false };
const USER_SESSION = "my-session";

interface OpenRouterRoute {
  readonly wire: Wire;
  readonly api: ChatApi;
  readonly path: string | null;
}

/** Every chat route the shipped OpenRouter row serves, in row order: the cases follow the row, so a route added there is
 *  covered here. */
function openRouterRoutes(): readonly OpenRouterRoute[] {
  const row = builtinProvider(OPENROUTER_PROVIDER_ID);
  if (row === undefined) {
    throw new Error("the OpenRouter row is not shipped");
  }
  return row.routes.flatMap((route) => route.apis.map((api) => ({ wire: route.wire, api, path: route.path ?? null })));
}

async function openRouterTurn(
  route: OpenRouterRoute,
  entry: { readonly extras?: JsonObject; readonly transport?: { readonly excludeBody: readonly string[] } },
): Promise<Awaited<ReturnType<typeof driveChat>>> {
  return await driveChat(
    { wire: route.wire, api: route.api },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1, costUsd: BILLED_USD, routerCostUsd: BILLED_USD },
      providerId: OPENROUTER_PROVIDER_ID,
      model: CLAUDE,
      declared: declaredCapabilitySchema.parse({ kind: "generation", routes: [{ route, ...entry }] }),
    },
  );
}

test("the OpenRouter row serves chat completions, Responses and Messages", () => {
  expect(openRouterRoutes().map(({ api }) => api)).toEqual(["chat-completions", "responses", "anthropic-messages"]);
});

test.for(openRouterRoutes())(
  "an OpenRouter $api turn sends its sticky session key, no pin, and the models fallback, and reads the billed cost",
  async (route) => {
    const { captured, turn, chatId } = await openRouterTurn(route, { extras: { models: FALLBACK } });
    const [body, ...more] = captured;
    expect(more).toEqual([]);
    expect({ session: body?.["session_id"], provider: body?.["provider"], models: body?.["models"] }).toEqual({
      session: chatId,
      provider: undefined,
      models: FALLBACK,
    });
    expect({ costUsd: turn.usage.costUsd, costProvenance: turn.usage.costProvenance }).toEqual({ costUsd: BILLED_USD, costProvenance: "measured" });
  },
);

test.for(openRouterRoutes())("an OpenRouter $api turn whose connection states its own provider block sends that block", async (route) => {
  const { captured } = await openRouterTurn(route, { extras: { provider: USER_ROUTING } });
  expect(captured.map((body) => body["provider"])).toEqual([USER_ROUTING]);
});

test.for(openRouterRoutes())("an OpenRouter $api turn whose connection names its own session key sends that key", async (route) => {
  const { captured } = await openRouterTurn(route, { extras: { ["session_id"]: USER_SESSION } });
  expect(captured.map((body) => body["session_id"])).toEqual([USER_SESSION]);
});

test.for(openRouterRoutes())("an OpenRouter $api turn whose connection excludes the provider block sends none", async (route) => {
  const { captured } = await openRouterTurn(route, { transport: { excludeBody: ["provider"] } });
  expect(captured).toHaveLength(1);
  expect(captured.map((body) => body["provider"])).toEqual([undefined]);
});

test("a Messages route that states no upstream routing sends no session key for the same turn", async () => {
  const vllm = providerIdSchema.parse(VLLM_PROVIDER_ID);
  const { captured } = await driveChat(
    { wire: WIRE.anthropicMessages, api: "anthropic-messages" },
    {
      script: { deltas: ["Hi"], stop: "stop", tokensIn: 3, tokensOut: 1 },
      providerId: vllm,
      model: CLAUDE,
      declared: declaredCapabilitySchema.parse({ kind: "generation" }),
    },
  );
  // The control: the turn reached the server, so the missing key is the route's.
  expect(captured).toHaveLength(1);
  expect(captured.map((body) => body["session_id"])).toEqual([undefined]);
});
