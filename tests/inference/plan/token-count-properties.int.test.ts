// @subject packages/inference/src/plan/tokens.ts
// The count is monotone and labelled: a longer prompt never counts fewer tokens than the prompt it extends, and every
// count names the mechanism of the route's plan. Both mechanisms run through the door's counter, the measured one
// against a scripted tokenize server. This file holds the property alone so a mutation run can drive it by itself
// (`pnpm test:mutation <file> --tests <this file>`).
import type { PassageCounter } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { TokenCountMechanism } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import { promptExtensions } from "@orb/testkit/node/arbitraries";
import fc from "fast-check";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../roles/runtime.fixtures.ts";

const BOX = "http://box.local:8000/v1";
const MODEL = "acme/local-27b";
const MEASURED = "endpoint" satisfies TokenCountMechanism;
const ESTIMATED = "quad-chars" satisfies TokenCountMechanism;
const WORD = /\S+/gu;

const tokenizeBody = z.object({ prompt: z.string() });

/** A vLLM-shaped server whose toy tokenizer gives one id per run of non-space characters. */
const box: typeof fetch = async (input, init) => {
  const request = new Request(input, init);
  if (request.method === "GET") {
    return Response.json({ object: "list", data: [{ id: MODEL, object: "model" }] });
  }
  const { prompt } = tokenizeBody.parse(await request.json());
  return Response.json({ tokens: Array.from(prompt.matchAll(WORD), (_word, at) => at) });
};

test("a longer prompt never counts fewer tokens, and every count names its mechanism", async () => {
  await using root = await createRuntimeRoot({ providerFetch: box });
  const counters: readonly (readonly [TokenCountMechanism, PassageCounter<AbortSignal>])[] = [
    [
      MEASURED,
      root.app.runtime.catalogs.passageCounter(await wireConnection(root, { task: "chat", providerId: VLLM_PROVIDER_ID, model: MODEL, baseUrl: BOX }), "turn"),
    ],
    [
      ESTIMATED,
      root.app.runtime.catalogs.passageCounter(
        await wireConnection(root, { task: "chat", providerId: CUSTOM_OPENAI_PROVIDER_ID, model: MODEL, baseUrl: BOX }),
        "turn",
      ),
    ],
  ];
  const signal = new AbortController().signal;
  for (const [mechanism, counter] of counters) {
    expect(counter.mechanism).toBe(mechanism);
    await fc.assert(
      fc.asyncProperty(promptExtensions, async ({ prompt, longer }) => {
        const short = await counter.count(prompt, signal);
        const long = await counter.count(longer, signal);
        expect(long.tokens).toBeGreaterThanOrEqual(short.tokens);
      }),
    );
  }
});
