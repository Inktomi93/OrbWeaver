// THE ONE NARROWING SEAM between a vendor SDK's per-provider metadata bag and the closed sidecar the record
// stores (`VariantProviderMetadata` — "a parsed JSON sidecar with a zod schema at the read seam
// AND a producer-side parse on write"). This file is the producer-side half: every backend that finishes a
// `ChatResult` narrows here, so the SDK's `Record<string, unknown>` never crosses the package boundary and a
// reader downstream (the OpenRouter cost pill) names a typed field or does not compile.
//
// ADMISSION RULE, restated from the union's own header because it is what keeps this from growing back into
// the bag: an arm carries ONLY what the normalized core cannot. Cache read/write totals, the `gen-…` handle
// and the turn cost are `message_variants` COLUMNS — putting them here too would be two homes for one number.
//
// WHAT EACH VENDOR SPELLS (source-pinned against the installed SDKs):
//   • openrouter → `providerMetadata.openrouter = { provider, reasoning_details?, usage: OpenRouterUsageAccounting }`
//     (`@openrouter/ai-sdk-provider@3.1.0`, whose `doGenerate` result declares that bag and whose
//     `OpenRouterUsageAccounting` is the `usage` type). Its `provider` is
//     the UPSTREAM vendor name, which collides by spelling with our discriminator — hence the explicit
//     field-by-field build below, never a spread.
//   • anthropic  → `providerMetadata.anthropic = { usage: <RAW snake_cased usage>, stopSequence, … }`
//     (`@ai-sdk/anthropic@4.0.85`'s `AnthropicMessageMetadata`, built field by field off the stream's
//     `message_stop`). `usage` is a LOOSE
//     object, so the ephemeral TTL split rides through untyped and is read here by its wire spelling.
//   • claude-sub → no SDK bag at all: the agent-sdk runner accumulates typed frames, so that arm is built from
//     a typed input and needs no parse (`agentSdkVariantMetadata`).
//   • a PLUGIN provider → an unenumerable id and an unknown payload, so its arm is PARSED through the
//     contract's own schema rather than constructed, and there is no reader by key.
// A provider that is none of these contributes NO sidecar — absence, never an empty arm, so "has provenance"
// stays a real question about the row.

import type { AnthropicMessageMetadata } from "@ai-sdk/anthropic";
import type { OpenRouterUsageAccounting } from "@openrouter/ai-sdk-provider";
import type { VariantProviderMetadata } from "@orb/contracts/chat";
import { variantProviderMetadataSchema } from "@orb/contracts/chat";
import type { ProviderId } from "@orb/contracts/inference";
import { isPluginProviderId, OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { z } from "zod";
import type { AgentSdkTurnFacts } from "#src/contract/wire.ts";
import type { OpenRouterChatBag } from "./vendor-metadata-witness.ts";

/** The registry ids with a first-party arm. Bound to the union by the returns below: misspell one and the
 *  constructed object stops matching `VariantProviderMetadata`, so `tsc` refuses a switch key that can never
 *  fire — the failure mode a bare string case would have shipped silently. */
const OPENROUTER = OPENROUTER_PROVIDER_ID;
const ANTHROPIC = "anthropic";
const CLAUDE_SUB = "claude-sub";

/** OpenRouter's bag, narrowed to the two facts no column holds. `nullish` throughout: the SDK omits the whole
 *  `usage` block on an endpoint with accounting off. Each shape's keys are bound to the SDK type, so a field the SDK
 *  renames fails `tsc`. */
const openRouterBagSchema = z
  .object({
    provider: z.string().nullish(),
    usage: z
      .object({
        costDetails: z
          .object({ upstreamInferenceCost: z.number().nullish() } satisfies Partial<
            Record<keyof NonNullable<OpenRouterUsageAccounting["costDetails"]>, z.ZodType>
          >)
          .strip()
          .nullish(),
      } satisfies Partial<Record<keyof OpenRouterUsageAccounting, z.ZodType>>)
      .strip()
      .nullish(),
  } satisfies Partial<Record<keyof OpenRouterChatBag, z.ZodType>>)
  .strip();

/** The `reason` the API gives for a thinking block it dropped because the prefix before it changed. */
const PREFIX_BINDING_MISMATCH = "prefix_binding_mismatch";

/** Anthropic's bag. `usage` keeps the WIRE's own snake_cased keys (the SDK types it as a loose `JSONObject`), which
 *  is why they are spelled here and nowhere else in this package; the bag's own keys are bound to the SDK type. */
const anthropicBagSchema = z
  .object({
    usage: z
      .object({
        cache_creation: z.object({ ephemeral_5m_input_tokens: z.number().nullish(), ephemeral_1h_input_tokens: z.number().nullish() }).strip().nullish(),
      })
      .strip()
      .nullish(),
    inputTransformations: z
      .array(
        z
          .object({ type: z.string(), path: z.string(), reason: z.string() } satisfies Record<
            keyof NonNullable<AnthropicMessageMetadata["inputTransformations"]>[number],
            z.ZodType
          >)
          .strip(),
      )
      .nullish(),
  } satisfies Partial<Record<keyof AnthropicMessageMetadata, z.ZodType>>)
  .strip();

/** The request paths of the thinking blocks the API dropped for a prefix mismatch (`thinking.block_binding` set
 *  to `drop_block`). `undefined` when the response carried no `input_transformations` list: absence, never a
 *  measured zero. */
export function prefixBindingDropsOf(bag: unknown): readonly string[] | undefined {
  const parsed = anthropicBagSchema.safeParse(bag);
  const transformations = parsed.success ? parsed.data.inputTransformations : undefined;
  if (!has(transformations)) {
    return;
  }
  return transformations.filter((entry) => entry.reason === PREFIX_BINDING_MISMATCH).map((entry) => entry.path);
}

/** A recorded value survives, `null`/absence yields NO key. A measured zero is a real sample and is kept;
 *  absence never becomes a fabricated 0 (the `ChatUsage` posture, same reason). */
function has<T>(value: T | null | undefined): value is T {
  return value !== null && value !== undefined;
}

function openRouterArm(bag: unknown): VariantProviderMetadata | undefined {
  const parsed = openRouterBagSchema.safeParse(bag);
  if (!parsed.success) {
    return;
  }
  const upstreamProvider = parsed.data.provider;
  const upstreamCost = parsed.data.usage?.costDetails?.upstreamInferenceCost;
  return {
    provider: OPENROUTER,
    ...(has(upstreamProvider) ? { upstreamProvider } : {}),
    ...(has(upstreamCost) ? { upstreamCost } : {}),
  };
}

function anthropicArm(bag: unknown): VariantProviderMetadata | undefined {
  const parsed = anthropicBagSchema.safeParse(bag);
  if (!parsed.success) {
    return;
  }
  const fiveMinute = parsed.data.usage?.cache_creation?.ephemeral_5m_input_tokens;
  const oneHour = parsed.data.usage?.cache_creation?.ephemeral_1h_input_tokens;
  const dropped = prefixBindingDropsOf(bag);
  return {
    provider: ANTHROPIC,
    ...(has(fiveMinute) ? { cacheCreation5mTokens: fiveMinute } : {}),
    ...(has(oneHour) ? { cacheCreation1hTokens: oneHour } : {}),
    ...(has(dropped) ? { thinkingDropped: dropped.length } : {}),
  };
}

/** The plugin arm is the one shape this file cannot CONSTRUCT and have `tsc` check: both halves are runtime
 *  data (an unenumerable id, an unknown payload). So it is PARSED through the contract's own schema — the
 *  producer-side parse the header names — which validates the `plugin:<ns>/<id>` pattern and the payload's
 *  JSON-ness in one step and yields a value already inside the union. The caller's `isPluginProviderId` guard
 *  stays: without it a named id would parse as its own (empty) arm and record provenance about nothing. */
function pluginArm(providerId: ProviderId, bag: unknown): VariantProviderMetadata | undefined {
  const parsed = variantProviderMetadataSchema.safeParse({ provider: providerId, raw: bag });
  return parsed.success ? parsed.data : undefined;
}

/**
 * The SDK bag under ONE provider's key → the variant's sidecar arm. `bag` is whatever the vendor put at
 * `providerMetadata[<its own key>]`; anything this file does not model yields `undefined` rather than a
 * half-filled arm.
 */
export function variantProviderMetadataOf(providerId: ProviderId, bag: unknown): VariantProviderMetadata | undefined {
  if (!has(bag)) {
    return;
  }
  switch (providerId) {
    case OPENROUTER:
      return openRouterArm(bag);
    case ANTHROPIC:
      return anthropicArm(bag);
    default:
      return isPluginProviderId(providerId) ? pluginArm(providerId, bag) : undefined;
  }
}

/** The extractor's own bag member (`backends/openai-compat/system-fingerprint`): the key it was filed under is
 *  the caller's, so this reads only the field. */
const systemFingerprintBagSchema = z.object({ systemFingerprint: z.string().min(1) }).strip();

/** The vendor's per-generation fingerprint out of a compatible SDK bag. `null` means the bag carries none — the
 *  record's spelling for a wire that reported no fingerprint, distinct from a turn whose bag never existed. */
export function systemFingerprintOf(bag: unknown): string | null {
  const parsed = systemFingerprintBagSchema.safeParse(bag);
  return parsed.success ? parsed.data.systemFingerprint : null;
}

/**
 * The agent-sdk turn's sidecar arm. Guarded by the provider id rather than by the wire: a plugin row may
 * declare the agent-sdk wire, and its payload is `raw` with no reader by key — never the `claude-sub` shape,
 * which names a subscription's own receipts.
 */
export function agentSdkVariantMetadata(providerId: ProviderId, facts: AgentSdkTurnFacts): VariantProviderMetadata | undefined {
  if (providerId !== CLAUDE_SUB) {
    return variantProviderMetadataOf(providerId, { ...facts });
  }
  return {
    provider: CLAUDE_SUB,
    ...(has(facts.cacheCreation5mTokens) ? { cacheCreation5mTokens: facts.cacheCreation5mTokens } : {}),
    ...(has(facts.cacheCreation1hTokens) ? { cacheCreation1hTokens: facts.cacheCreation1hTokens } : {}),
    ...(facts.webSearchRequests > 0 ? { webSearchRequests: facts.webSearchRequests } : {}),
    ...(has(facts.warmSpareClaimed) ? { warmSpareClaimed: facts.warmSpareClaimed } : {}),
    ...(has(facts.durationApiMs) ? { durationApiMs: facts.durationApiMs } : {}),
    ...(facts.numTurns > 0 ? { numTurns: facts.numTurns } : {}),
    ...(facts.outputCapReached ? { outputCapReached: true } : {}),
    ...(has(facts.contextFill) ? { contextFill: facts.contextFill } : {}),
    ...(has(facts.sdkSessionId) ? { sdkSessionId: facts.sdkSessionId } : {}),
    ...(has(facts.servedModel) ? { servedModel: facts.servedModel } : {}),
  };
}
