// THE ONE NARROWING SEAM between a vendor SDK's per-provider metadata bag and the sidecar the record stores
// (`VariantProviderMetadata`: a parsed JSON sidecar with a zod schema at the read seam and a producer-side build on
// write). Every backend that finishes a `ChatResult` narrows here, so the SDK's `Record<string, unknown>` never crosses
// the package boundary.
//
// ONE BUILDER PER WIRE ({@link WIRE_BUILDERS}), keyed by the route's wire and never by its provider: two servers on one
// wire report into the same arm, and a field one of them never sends is simply absent. Each arm keeps what no field
// models in `raw` (the vendor bag and the raw usage frame), so a local server's report is kept like a hosted one. A bag
// member the record already stores elsewhere is left out of `raw`, never stored twice.
//
// ADMISSION RULE for a typed field, restated from the union's header: only what the normalized core cannot carry. Cache
// read and write totals, the `gen-…` handle and the turn cost are `message_variants` COLUMNS.
//
// WHAT EACH WIRE'S BAG SPELLS (source-pinned against the installed SDKs):
//   • openai-compat → a router's frames file `{ provider }` (`openai-compat/router-frames.ts`), the UPSTREAM vendor name,
//     and the raw usage frame may carry `cost_details.upstream_inference_cost`. The bag's `provider` collides by spelling
//     with nothing in the arm, which is keyed by `wire`.
//   • anthropic-messages → `{ usage: <RAW snake_cased usage>, inputTransformations, … }` (`AnthropicMessageMetadata`).
//     `usage` is a loose object, so the ephemeral TTL split is read here by its wire spelling.
//   • agent-sdk → no SDK bag at all: the runner accumulates typed frames, so that arm is built from a typed input
//     (`agentSdkVariantMetadata`), with the result frame's usage in `raw`.
// A turn whose wire reported no bag and no usage contributes NO sidecar: absence, never an empty arm.

import type { AnthropicMessageMetadata } from "@ai-sdk/anthropic";
import type { GoogleProviderMetadata } from "@ai-sdk/google";
import type { VariantProviderMetadata, WireProviderMetadata } from "@orb/contracts/chat";
import type { Wire } from "@orb/contracts/inference";
import type { JsonValue } from "@orb/kit/json";
import { parseJsonText } from "@orb/kit/json";
import { z } from "zod";
import type { AgentSdkTurnFacts, RouterFramesBag } from "#src/contract/wire.ts";
import { SYSTEM_FINGERPRINT_BAG_FIELD } from "#src/contract/wire-vocabulary.ts";

/** A router's bag, narrowed to the upstream vendor; its keys are bound to the bag the router frames file. */
const openRouterBagSchema = z.object({ provider: z.string().nullish() } satisfies Partial<Record<keyof RouterFramesBag, z.ZodType>>).strip();

/** The upstream's pre-fee charge on the raw usage frame. `nullish` throughout: an endpoint with accounting off
 *  reports none. */
const upstreamCostSchema = z
  .object({
    ["cost_details"]: z
      .object({ ["upstream_inference_cost"]: z.number().nullish() })
      .strip()
      .nullish(),
  })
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

/** What one wire reported beside a reply: its SDK bag under the wire's own key, and the raw usage frame. */
interface WireReport {
  readonly bag: unknown;
  readonly usage: unknown;
}

/** The `raw` member every wire arm declares (the `unknown` arm's is the old sidecar instead). */
type RawFacts = NonNullable<WireProviderMetadata<Wire>["raw"]>;

/** A reported value as the stored JSON it becomes: the SDK's JSON types allow an `undefined` property, which the column
 *  never holds, so the value goes through the same serialisation the column does. */
function storedJson(value: unknown): JsonValue | undefined {
  return has(value) ? parseJsonText(JSON.stringify(value)) : undefined;
}

/** The bag without the members the record already stores elsewhere, or `undefined` when nothing is left. */
function unstoredBag(bag: unknown, storedElsewhere: readonly string[]): JsonValue | undefined {
  if (typeof bag !== "object" || bag === null || Array.isArray(bag)) {
    return storedJson(bag);
  }
  const kept = Object.entries(bag).filter(([key]) => !storedElsewhere.includes(key));
  return kept.length === 0 ? undefined : storedJson(Object.fromEntries(kept));
}

/** What the wire reported that no field of its arm models, kept whole except the bag members named in
 *  `storedElsewhere`; `undefined` when the wire reported nothing else. */
function rawOf(report: WireReport, storedElsewhere: readonly string[]): RawFacts | undefined {
  const metadata = unstoredBag(report.bag, storedElsewhere);
  const usage = storedJson(report.usage);
  return metadata === undefined && usage === undefined ? undefined : { metadata, usage };
}

// The bag members each wire's record already holds: the Messages and Google bags repeat the raw usage frame that
// `raw.usage` keeps. A router's replayable details ride its parts, never the finish bag read here.
const MESSAGES_STORED_ELSEWHERE = ["usage"] as const satisfies readonly (keyof AnthropicMessageMetadata)[];
const GOOGLE_STORED_ELSEWHERE = ["usageMetadata"] as const satisfies readonly (keyof GoogleProviderMetadata)[];

// Each builder spells its arm as one literal against its declared return type, so a member the arm does not declare
// (and its parse would strip) fails `tsc`.
function openAiCompatArm(report: WireReport): WireProviderMetadata<"openai-compat"> {
  const parsed = openRouterBagSchema.safeParse(report.bag);
  const usage = upstreamCostSchema.safeParse(report.usage);
  return {
    wire: "openai-compat",
    upstreamProvider: (parsed.success ? parsed.data.provider : undefined) ?? undefined,
    upstreamCost: (usage.success ? usage.data.cost_details?.upstream_inference_cost : undefined) ?? undefined,
    raw: rawOf(report, []),
  };
}

function messagesArm(report: WireReport): WireProviderMetadata<"anthropic-messages"> {
  const parsed = anthropicBagSchema.safeParse(report.bag);
  const cacheCreation = parsed.success ? parsed.data.usage?.cache_creation : undefined;
  return {
    wire: "anthropic-messages",
    cacheCreation5mTokens: cacheCreation?.ephemeral_5m_input_tokens ?? undefined,
    cacheCreation1hTokens: cacheCreation?.ephemeral_1h_input_tokens ?? undefined,
    thinkingDropped: prefixBindingDropsOf(report.bag)?.length,
    raw: rawOf(report, MESSAGES_STORED_ELSEWHERE),
  };
}

function googleArm(report: WireReport): WireProviderMetadata<"google-generative-ai"> {
  return { wire: "google-generative-ai", raw: rawOf(report, GOOGLE_STORED_ELSEWHERE) };
}

function agentSdkArm(report: WireReport): WireProviderMetadata<"agent-sdk"> {
  return { wire: "agent-sdk", raw: rawOf(report, []) };
}

function localLightArm(report: WireReport): WireProviderMetadata<"local-light"> {
  return { wire: "local-light", raw: rawOf(report, []) };
}

/** The arm each wire's report becomes. Total over {@link Wire}, and each builder returns its own wire's arm, so a wire
 *  with no arm in the union, or a builder filed under the wrong wire, fails `tsc`. */
const WIRE_BUILDERS: { readonly [W in Wire]: (report: WireReport) => WireProviderMetadata<W> } = {
  "openai-compat": openAiCompatArm,
  "anthropic-messages": messagesArm,
  "google-generative-ai": googleArm,
  "agent-sdk": agentSdkArm,
  "local-light": localLightArm,
};

/**
 * The wire's report → the variant's sidecar arm. `bag` is whatever the vendor put at `providerMetadata[<its own key>]`,
 * `usage` the raw usage frame; a turn that reported neither yields `undefined`.
 */
export function variantProviderMetadataOf(wire: Wire, bag: unknown, usage: unknown): VariantProviderMetadata | undefined {
  return has(bag) || has(usage) ? WIRE_BUILDERS[wire]({ bag, usage }) : undefined;
}

/** The extractor's own bag member (`backends/openai-compat/system-fingerprint`): the key it was filed under is
 *  the caller's, so this reads only the field. */
const systemFingerprintBagSchema = z.object({ [SYSTEM_FINGERPRINT_BAG_FIELD]: z.string().min(1) }).strip();

/** The vendor's per-generation fingerprint out of a compatible SDK bag. `null` means the bag carries none — the
 *  record's spelling for a wire that reported no fingerprint, distinct from a turn whose bag never existed. */
export function systemFingerprintOf(bag: unknown): string | null {
  const parsed = systemFingerprintBagSchema.safeParse(bag);
  return parsed.success ? parsed.data[SYSTEM_FINGERPRINT_BAG_FIELD] : null;
}

/** The agent-sdk turn's sidecar arm, built from the runner's typed receipts: the wire has no SDK bag to narrow. */
export function agentSdkVariantMetadata(facts: AgentSdkTurnFacts): WireProviderMetadata<"agent-sdk"> {
  const usage = storedJson(facts.resultUsage);
  return {
    wire: "agent-sdk",
    cacheCreation5mTokens: facts.cacheCreation5mTokens ?? undefined,
    cacheCreation1hTokens: facts.cacheCreation1hTokens ?? undefined,
    webSearchRequests: facts.webSearchRequests > 0 ? facts.webSearchRequests : undefined,
    warmSpareClaimed: facts.warmSpareClaimed ?? undefined,
    durationApiMs: facts.durationApiMs ?? undefined,
    numTurns: facts.numTurns > 0 ? facts.numTurns : undefined,
    outputCapReached: facts.outputCapReached ? true : undefined,
    contextFill: facts.contextFill ?? undefined,
    sdkSessionId: facts.sdkSessionId ?? undefined,
    servedModel: facts.servedModel ?? undefined,
    raw: usage === undefined ? undefined : { usage },
  };
}
