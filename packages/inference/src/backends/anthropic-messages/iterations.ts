// The direct wire's per-iteration usage fold. When a server-side fallback or a context edit runs, the API bills each
// sampling iteration and lists them as `usage.iterations` rows. The SDK's own usage reads only the top-level counts on
// a fallback and never counts an advisor row, so this fold sums every row instead, and prices each one at the rates of
// the model the row names: the turn's own route price for the requested model, the curated price of the same route
// for another one. A row on a model this route has no price for leaves the turn's cost unrecorded, never the sum of the
// rows that do have one.

import type { AnthropicUsageIteration } from "@ai-sdk/anthropic";
import type { BilledAs, CostUsage, PromptCacheTtl, ResolvedWarning, TokenPricing, TokenUsage } from "@orb/contracts/inference";
import { estimatedCostOf, WARNING_CODE } from "@orb/contracts/inference";
import { z } from "zod";
import type { StreamDrain } from "#backends/wire";
import type { Resolved } from "#contract";
import { sameModel } from "#identity";
import { PROVIDER_OPTIONS_KEY } from "#src/contract/wire-vocabulary.ts";

const count = z.int().nonnegative();
const iterationSchema = z
  .object({
    type: z.string(),
    model: z.string().optional(),
    inputTokens: count,
    outputTokens: count,
    cacheCreationInputTokens: count.optional(),
    cacheReadInputTokens: count.optional(),
  } satisfies Record<keyof AnthropicUsageIteration, z.ZodType>)
  .strip();
type Iteration = z.infer<typeof iterationSchema>;
const iterationsMetadataSchema = z.object({ iterations: z.array(iterationSchema).nullish() }).strip();

/** The price of `model` on the turn's own route, when one is known. */
export type RoutePriceOf = (model: string) => TokenPricing | undefined;

/** The turn's usage summed over its billed iterations, and their cost. */
export interface IterationUsage {
  readonly tokenUsage: Omit<TokenUsage, "reasoningTokens">;
  readonly cost: CostUsage;
}

function pricingFor(iteration: Iteration, connection: Pick<Resolved, "model" | "features">, routePriceOf: RoutePriceOf): TokenPricing | undefined {
  return iteration.model === undefined || sameModel(iteration.model, connection.model) ? connection.features.pricing : routePriceOf(iteration.model);
}

/** When the turn ran (epoch ms), which picks the price in force, and the retention its cache marks were sent with. */
export interface IterationsSent {
  readonly at: number;
  readonly cacheWriteTtl: PromptCacheTtl | null;
  readonly billedAs: BilledAs;
}

const FAST_SPEED = "fast";
// The turn's `usage` as the Messages API reports it: `speed` names fast mode, `inference_geo` the region a pinned turn
// ran in. A value of another shape states nothing.
const billedUsageSchema = z.looseObject({
  speed: z.string().optional().catch(undefined),
  ["inference_geo"]: z.string().min(1).optional().catch(undefined),
});

/** How the turn's reported usage says it was run, for the rate it pays. */
export function billedAsOf(raw: unknown): BilledAs {
  const parsed = billedUsageSchema.safeParse(raw);
  if (!parsed.success) {
    return {};
  }
  const region = parsed.data["inference_geo"];
  return { ...(parsed.data.speed === FAST_SPEED ? { fast: true } : {}), ...(region === undefined ? {} : { region }) };
}

const STANDARD_TIER = "standard";
const servedTierSchema = z.looseObject({ ["service_tier"]: z.string().min(1).optional().catch(undefined) });

/** The note a turn carries when the reply names a tier other than Standard: no route price carries a tier, so the cost
 *  is recorded at the Standard rate. `null` on a Standard turn and on a reply that names none. */
export function servedTierNote(raw: unknown, connection: Pick<Resolved, "route">): ResolvedWarning | null {
  const tier = servedTierSchema.safeParse(raw).data?.["service_tier"];
  if (tier === undefined || tier.toLowerCase() === STANDARD_TIER) {
    return null;
  }
  return {
    code: WARNING_CODE.serviceTierPricedStandard,
    value: tier,
    route: connection.route,
    message: `the ${tier} service tier served this turn; its cost is recorded at the Standard rate`,
  };
}

function costOfIterations(
  iterations: readonly Iteration[],
  connection: Pick<Resolved, "model" | "features">,
  routePriceOf: RoutePriceOf,
  { at, cacheWriteTtl, billedAs }: IterationsSent,
): CostUsage {
  let totalUsd = 0;
  let promptUsd = 0;
  let completionUsd = 0;
  for (const iteration of iterations) {
    const cost = estimatedCostOf(
      pricingFor(iteration, connection, routePriceOf),
      {
        tokensIn: iteration.inputTokens + (iteration.cacheCreationInputTokens ?? 0) + (iteration.cacheReadInputTokens ?? 0),
        tokensOut: iteration.outputTokens,
        cacheReadTokens: iteration.cacheReadInputTokens ?? 0,
        cacheWriteTokens: iteration.cacheCreationInputTokens ?? 0,
        // An iteration row counts no reasoning apart from its output, and no Claude price bills reasoning apart.
        reasoningTokens: null,
        tokenDetails: null,
        cacheWriteTtl,
        ...billedAs,
      },
      at,
    );
    // One unpriced iteration leaves the turn's sum unknown, for the reason that iteration gives.
    if (cost.costProvenance === "unrecorded") {
      return cost;
    }
    totalUsd += cost.costUsd;
    promptUsd += cost.costDetails?.promptUsd ?? 0;
    completionUsd += cost.costDetails?.completionUsd ?? 0;
  }
  const onePrice = iterations.every((iteration) => pricingFor(iteration, connection, routePriceOf) === connection.features.pricing);
  return {
    costUsd: totalUsd,
    costDetails: {
      totalUsd,
      promptUsd,
      completionUsd,
      ...(onePrice && connection.features.pricing !== undefined ? { pricing: connection.features.pricing } : {}),
    },
    costProvenance: "estimated",
  };
}

/** The usage the API billed across every iteration of the turn, or null when it listed none. */
export function iterationUsageOf(
  drain: Pick<StreamDrain, "providerMetadata">,
  connection: Pick<Resolved, "model" | "features">,
  routePriceOf: RoutePriceOf,
  sent: IterationsSent,
): IterationUsage | null {
  const parsed = iterationsMetadataSchema.safeParse(drain.providerMetadata?.[PROVIDER_OPTIONS_KEY.anthropic]);
  const iterations = parsed.success ? (parsed.data.iterations ?? []) : [];
  if (iterations.length === 0) {
    return null;
  }
  let cacheRead = 0;
  let cacheWrite = 0;
  let input = 0;
  let output = 0;
  for (const iteration of iterations) {
    cacheRead += iteration.cacheReadInputTokens ?? 0;
    cacheWrite += iteration.cacheCreationInputTokens ?? 0;
    input += iteration.inputTokens;
    output += iteration.outputTokens;
  }
  return {
    tokenUsage: { tokensIn: input + cacheRead + cacheWrite, tokensOut: output, cacheReadTokens: cacheRead, cacheWriteTokens: cacheWrite },
    cost: costOfIterations(iterations, connection, routePriceOf, sent),
  };
}
