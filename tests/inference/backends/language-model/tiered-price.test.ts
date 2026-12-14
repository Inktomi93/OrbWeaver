// @subject packages/inference/src/backends/language-model/result.ts
// A route that charges more once a prompt passes a threshold is billed at the tier the request fell in, for the whole
// request. The threshold is strictly greater, the prompt counts every input token (cache reads and writes included), a
// tier that states no cache rate keeps the base's, and a price with no tiers is billed flat as before. The shape is the
// vendors' own: Anthropic prices Claude Haiku 5.5 higher for a prompt over 100,000 tokens counting cache reads and
// writes (platform.claude.com/docs/en/about-claude/pricing, "Long context pricing"), OpenAI above 272K and Gemini above
// 200K (developers.openai.com/api/docs/pricing, ai.google.dev/gemini-api/docs/pricing), OpenRouter through
// `pricing.overrides[].min_prompt_tokens` (openrouter.ai/docs/guides/overview/models), each read 2026-12-04.
import type { TokenPricing } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import { ownText } from "@orb/inference";
import { makeGenerationCapability, testModelId, testProviderId } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { makeResolvedView } from "@orb/testkit/node/helpers";
import { toChatResult } from "#inference/backends/language-model/result.ts";
import { drainStream } from "#inference/backends/language-model/stream.ts";
import { witnessBook } from "#inference/backends/wire/unmodelled-witness.ts";
import { NO_PROVIDER_SECRETS } from "#inference/contract/sanitize.ts";

type StreamPart = Parameters<typeof drainStream>[0] extends ReadableStream<infer T> ? T : never;
type ResultContext = Parameters<typeof toChatResult>[1];

const THRESHOLD = 100_000;
const FLAT: TokenPricing = { inputPerMTok: 1, outputPerMTok: 4, cacheReadPerMTok: 0.1, cacheWritePerMTok: 1.25 };
const TIERED: TokenPricing = { ...FLAT, tiers: [{ minPromptTokens: THRESHOLD, inputPerMTok: 5, outputPerMTok: 20, cacheReadPerMTok: 0.5 }] };

async function costOf(
  pricing: TokenPricing,
  usage: { readonly total: number; readonly cacheRead?: number; readonly cacheWrite?: number; readonly output: number },
): Promise<{ readonly costUsd: number | null; readonly provenance: string }> {
  const parts: StreamPart[] = [
    { type: "text-start", id: "0" },
    { type: "text-delta", id: "0", delta: "ok" },
    { type: "text-end", id: "0" },
    {
      type: "finish",
      finishReason: { unified: "stop", raw: "end_turn" },
      usage: {
        inputTokens: { total: usage.total, noCache: undefined, cacheRead: usage.cacheRead, cacheWrite: usage.cacheWrite },
        outputTokens: { total: usage.output, text: usage.output, reasoning: undefined },
      },
    },
  ];
  const drained = await drainStream(
    new ReadableStream<StreamPart>({
      start(controller) {
        for (const part of parts) {
          controller.enqueue(part);
        }
        controller.close();
      },
    }),
    { label: ownText`fixture`, secrets: NO_PROVIDER_SECRETS },
    witnessBook(),
  );
  const context: ResultContext = {
    model: testModelId("vendor/priced-model"),
    providerMetadataKey: "openrouter",
    toolsRode: false,
    wire: WIRE.openaiCompat,
    route: {
      provider: testProviderId(OPENROUTER_PROVIDER_ID),
      wire: WIRE.openaiCompat,
      api: "chat-completions",
      path: null,
      nativeChat: null,
      samplerEnvelope: null,
    },
    connectionId: makeResolvedView().connectionId,
    generation: makeGenerationCapability(),
    maxOutputTokens: 1024,
    startedAt: 0,
    firstDeltaAt: undefined,
    now: 1,
    measuredCost: null,
    pricing,
    cacheWriteTtl: null,
    generationId: null,
    appliedEffort: null,
    rateLimit: null,
    requestIds: null,
    warnings: [],
  };
  const { usage: charged } = toChatResult(drained, context);
  return { costUsd: charged.costUsd, provenance: charged.costProvenance };
}

test("a prompt at the threshold pays the base rates and one token over pays the tier's for the whole request", async () => {
  // 100,000 in at $1 + 1,000 out at $4 = $0.104; 100,001 in at $5 + 1,000 out at $20 = $0.520005.
  expect(await costOf(TIERED, { total: THRESHOLD, output: 1000 })).toEqual({ costUsd: expect.closeTo(0.104, 9), provenance: "estimated" });
  expect(await costOf(TIERED, { total: THRESHOLD + 1, output: 1000 })).toEqual({ costUsd: expect.closeTo(0.520_005, 9), provenance: "estimated" });
});

test("the prompt length counts cache reads and writes, and each is charged at the tier", async () => {
  // 100,001 total = 60,000 cache read + 20,000 cache write + 20,001 uncached. Tier: read $0.5, write inherits the base $1.25, in $5, out $20.
  const { costUsd } = await costOf(TIERED, { total: THRESHOLD + 1, cacheRead: 60_000, cacheWrite: 20_000, output: 1000 });
  expect(costUsd).toBeCloseTo((20_001 * 5 + 60_000 * 0.5 + 20_000 * 1.25 + 1000 * 20) / 1_000_000, 9);
  // The same split under the threshold stays on the base rates.
  const below = await costOf(TIERED, { total: THRESHOLD, cacheRead: 60_000, cacheWrite: 20_000, output: 1000 });
  expect(below.costUsd).toBeCloseTo((20_000 * 1 + 60_000 * 0.1 + 20_000 * 1.25 + 1000 * 4) / 1_000_000, 9);
});

test("a price with no tiers bills a long prompt flat", async () => {
  expect((await costOf(FLAT, { total: 500_000, output: 1000 })).costUsd).toBeCloseTo(0.504, 9);
});
