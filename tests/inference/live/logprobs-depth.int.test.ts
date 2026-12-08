// @subject packages/inference/src/capability/sources/curated/openai.ts
// @subject packages/inference/src/capability/sources/curated/deepseek.ts
// @subject packages/inference/src/backends/wire/logprobs.ts
// Every route whose curated row states a logprob depth, asked at that stated depth against the live vendor: the reply must
// score its tokens and carry exactly that many alternatives, so a vendor that narrows the depth fails here instead of
// shipping a row that over-promises. The stated depth is read from the connection's resolved capability, never copied.
// Tagged `live`, so only `E2E_LIVE=1` runs it. Each route skips naming the keys it looked for when none is set, and skips as
// "key unusable" when the service answers 401 or 403. It spends a few tokens per route.
import type { ChatApi } from "@orb/contracts/inference";
import { OPENAI_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { transcriptConnection } from "@orb/testkit/node/helpers";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";
import { keyFromNames, keyNamesOf, keyUnusableReason, noKeyReason, resolveHost } from "./live-key.fixtures.ts";

const LIVE_TIMEOUT_MS = 90_000;
// A list of unrelated nouns, so some token is open enough to carry the full depth: a sharp model scores a plain sentence's
// every token with a few alternatives, which says nothing about the ceiling.
const MAX_OUTPUT_TOKENS = 48;

interface LiveRoute {
  readonly providerId: string;
  readonly model: string;
  readonly api: Extract<ChatApi, "chat-completions" | "responses">;
}

// Thinking is off on every case: the OpenAI reasoning ids return scores only then, and the others score either way.
// `gpt-4o-mini` stays because it is the non-reasoning ids' depth-20 row on both routes; no current id states that row.
const ROUTES: readonly LiveRoute[] = [
  { providerId: "deepseek", model: "deepseek-flash", api: "chat-completions" },
  { providerId: "deepseek", model: "deepseek-flash", api: "responses" },
  { providerId: OPENAI_PROVIDER_ID, model: "gpt-4o-mini", api: "chat-completions" },
  { providerId: OPENAI_PROVIDER_ID, model: "gpt-4o-mini", api: "responses" },
  { providerId: OPENAI_PROVIDER_ID, model: "gpt-6-luna", api: "chat-completions" },
  { providerId: OPENAI_PROVIDER_ID, model: "gpt-6-luna", api: "responses" },
];

for (const route of ROUTES) {
  test(`${route.providerId} ${route.model} on ${route.api} scores a reply at the depth its row states`, { tags: ["live"], timeout: LIVE_TIMEOUT_MS }, async ({
    skip,
  }) => {
    const keyNames = keyNamesOf(route.providerId);
    const key = keyFromNames(keyNames);
    if (key === null) {
      return skip(noKeyReason(route.providerId, keyNames));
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
        connection: transcriptConnection(connection),
        signal: new AbortController().signal,
        params: { logprobs: stated ?? 0, effort: "none", maxOutputTokens: MAX_OUTPUT_TOKENS },
        systemPrompt: { static: "Answer with the list only.", dynamic: "" },
        history: [{ role: "user", content: [{ type: "text", text: "List ten random unrelated English nouns, comma separated." }] }],
      });
      expect(turn.logprobs?.length, "the reply carried no scored tokens").toBeGreaterThan(0);
      // A token can carry fewer alternatives than asked (the vendor drops duplicates, and a near-certain token has few), so
      // the depth is the most any token of the reply carries: a vendor that narrows its ceiling never reaches the stated one.
      const depths = (turn.logprobs ?? []).map((scored) => scored.top.length);
      expect(Math.max(...depths), `alternatives per token ${depths.join(",")}, the row states ${stated}`).toBe(stated);
    } catch (error) {
      const unusable = keyUnusableReason(error, route.providerId);
      if (unusable !== undefined) {
        return skip(unusable);
      }
      throw error;
    }
  });
}
