// @subject packages/inference/src/capability/sources/curated/openai.ts
// @subject packages/inference/src/capability/sources/curated/deepseek.ts
// @subject packages/inference/src/backends/wire/logprobs.ts
// Every route whose curated row states a logprob depth, asked at that stated depth against the live vendor: the reply must
// score its tokens and carry exactly that many alternatives, so a vendor that narrows the depth fails here instead of
// shipping a row that over-promises. The stated depth is read from the connection's resolved capability, never copied.
// Tagged `live`, so only `E2E_LIVE=1` runs it. Each route skips naming the keys it looked for when none is set, and skips as
// "key unusable" when the service answers 401 or 403. It spends a few tokens per route.
import { lookup } from "node:dns/promises";
import type { ChatApi } from "@orb/contracts/inference";
import { providerIdSchema } from "@orb/contracts/inference";
import { ProviderError } from "@orb/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { expect, test } from "@orb/testkit/node";
import { operatorKey, operatorKeyNamesForProvider, readMainEnv } from "@orb/tooling/floor/process/operator-keys";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const LIVE_TIMEOUT_MS = 90_000;
const MAX_OUTPUT_TOKENS = 24;

interface LiveRoute {
  readonly providerId: string;
  readonly model: string;
  readonly api: Extract<ChatApi, "chat-completions" | "responses">;
}

// Thinking is off on every case: the OpenAI reasoning ids return scores only then, and the others score either way.
const ROUTES: readonly LiveRoute[] = [
  { providerId: "deepseek", model: "deepseek-v4-flash", api: "chat-completions" },
  { providerId: "deepseek", model: "deepseek-v4-flash", api: "responses" },
  { providerId: "openai", model: "gpt-4o-mini", api: "chat-completions" },
  { providerId: "openai", model: "gpt-4o-mini", api: "responses" },
  { providerId: "openai", model: "gpt-5.4-nano", api: "chat-completions" },
  { providerId: "openai", model: "gpt-5.4-nano", api: "responses" },
];

async function resolveHost(hostname: string): Promise<string[]> {
  return (await lookup(hostname, { all: true })).map((entry) => entry.address);
}

function keyFor(providerId: string): string | null {
  const names = operatorKeyNamesForProvider(providerId);
  return names.map((name) => operatorKey(name, readMainEnv())).find((key) => key !== null) ?? null;
}

for (const route of ROUTES) {
  test(`${route.providerId} ${route.model} on ${route.api} scores a reply at the depth its row states`, { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({
    skip,
  }) => {
    const key = keyFor(route.providerId);
    if (key === null) {
      return skip(
        `no ${route.providerId} key: ${operatorKeyNamesForProvider(route.providerId).join(" and ")} are set in neither the environment nor the main checkout's env file`,
      );
    }
    await using root = await createRuntimeRoot({ providerFetch: fetch, networkExecution: { resolver: resolveHost } });
    const connection = await wireConnection(root, {
      task: "chat",
      providerId: providerIdSchema.parse(route.providerId),
      model: route.model,
      key,
      ...(route.api === "responses" ? { api: "responses" as const, declaredFeatures: {} } : {}),
    });
    const generation = connection.capability.kind === "generation" ? connection.capability.generation : undefined;
    const stated = generation?.logprobs?.maxDepth;
    expect(stated, `${route.model} on ${route.api} states no logprob depth`).toBeGreaterThan(0);
    try {
      const turn = await root.app.runtime.executor.runChatTurn({
        api: route.api,
        connection,
        signal: new AbortController().signal,
        params: { logprobs: stated ?? 0, effort: "none", maxOutputTokens: MAX_OUTPUT_TOKENS },
        systemPrompt: { static: "Answer in one sentence.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "Describe the sea." }] }],
      });
      expect(turn.logprobs?.length, "the reply carried no scored tokens").toBeGreaterThan(0);
      // A token can carry fewer alternatives than asked (the vendor drops duplicates, and a near-certain token has few), so
      // the depth is the most any token of the reply carries: a vendor that narrows its ceiling never reaches the stated one.
      const depths = (turn.logprobs ?? []).map((scored) => scored.top.length);
      expect(Math.max(...depths), `alternatives per token ${depths.join(",")}, the row states ${stated}`).toBe(stated);
    } catch (error) {
      const status = error instanceof ProviderError ? error.apiErrorStatus : undefined;
      if (status === HTTP_STATUS.unauthorized || status === HTTP_STATUS.forbidden) {
        return skip(`${route.providerId} key unusable: the service answered ${status}`);
      }
      throw error;
    }
  });
}
