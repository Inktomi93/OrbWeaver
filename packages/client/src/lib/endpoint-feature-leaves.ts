// The ONE table of endpoint quirks: one leaf per field of `EndpointFeatures`, with its plain name and the control that
// edits it. The connection editor reads it for a connection's "Endpoint quirks" rows, and the Admin provider dialog reads
// it for a provider row's own quirks, so a quirk has one name and one control in both. `rowOnly` marks the two facts
// that belong to the provider row alone. Pure and barrel-free, because node-side CT specs import it.
//
// §5.3a's KEY rule, applied leaf by leaf: a quirk key stays in the WIRE's spelling only when that exact string IS the
// wire's. `prefill` is the one such case — §5.3a's own worked example and a real wire technique. Every other key here is
// our own TypeScript property name, which no server's documentation contains, so it is written in plain words and the
// wire's string stays in the VALUE (`reasoning fields` → `reasoning, reasoning_content`).

import type { EndpointFeatures, SamplerEnvelope } from "@orb/contracts/inference";
import {
  BANNED_STRINGS_SPELLINGS,
  EFFORT_SPELLINGS,
  endpointFeaturesSchema,
  IMAGE_ARMS,
  MODEL_INFO_APIS,
  NATIVE_CHAT_APIS,
  OUTPUT_CAP_FIELDS,
  PREFILL_MODES,
  REASONING_BUDGET_FIELDS,
  RESPONSES_REASONING_STREAMS,
  SAMPLER_KNOBS,
  SAMPLER_ORDER_SPELLINGS,
  STRICT_JSON_MODES,
  THINKING_OFF_SPELLINGS,
  TOKENIZE_APIS,
  tokenPricingSchema,
  VLLM_PROVIDER_ID,
  WIRE_SCHEMA_MODES,
} from "@orb/contracts/inference";
import { numberEdit } from "./fact-bounds.ts";
import { tokens } from "./fact-format.ts";
import type { FactLeaf } from "./fact-types.ts";
import { samplerKnobWords } from "./provider-labels.ts";

/** What a quirk's control can be: every control but `choice` and `set`, which no quirk uses. */
type QuirkEdit = Exclude<FactLeaf["edit"], { readonly kind: "choice" | "set" }>;

export interface QuirkLeaf extends FactLeaf {
  readonly edit: QuirkEdit;
}

/** The quirk a test reaches by name; each is the fact row's own name. */
export const SUMMARIZE_CONCURRENCY_NAME = "utility calls at once";

/** What each own-server switch says the server must be, drawn under its row at all times. */
export const SAMPLER_ENVELOPE_NEEDS = "Needs a vLLM server running the roleplay logits processors. On a stock vLLM the extra samplers do nothing.";
export const ANTISLOP_NEEDS =
  "Needs an antislop proxy in front of this server, or this server to be one. Without it banned phrases are not enforced, and nothing warns you.";

const FEATURE_FIELDS = endpointFeaturesSchema.shape;
const CONCURRENCY_FIELDS = FEATURE_FIELDS.concurrency.unwrap().shape;
const EMBED_BATCH_FIELDS = FEATURE_FIELDS.embedBatch.unwrap().shape;
const RATES = tokenPricingSchema.shape;
const TIER_RATES = RATES.tiers.unwrap().element.shape;

/** The leaf that opens the first prompt-length step; every other leaf of the step exists only once it is stated. */
export const PRICE_TIER_THRESHOLD_PATH = "pricing.tiers.0.minPromptTokens";

/** The one envelope the switch writes, named so a second envelope never becomes what it writes by tuple position. */
const VLLM_XARGS_ENVELOPE: SamplerEnvelope = "vllm-xargs";

const NOT_SET = "not set";

function perMillionTokens(value: unknown): string {
  return `$${String(value)} per million tokens`;
}

/** The quirk leaves by schema field, in the connection pane's render order (the schema's declaration order is not a UI
 *  decision). The table is total over the schema, so every field needs an editor decision. */
export const ENDPOINT_FEATURE_LEAVES_BY_FIELD: Record<keyof Required<EndpointFeatures>, readonly QuirkLeaf[]> = {
  prefill: [{ path: "prefill", name: "prefill", edit: { kind: "enum", options: PREFILL_MODES }, unset: NOT_SET }],
  prefillSuppressesThinking: [{ path: "prefillSuppressesThinking", name: "prefill suppresses thinking", edit: { kind: "boolean" }, unset: NOT_SET }],
  betaChatPath: [
    {
      path: "betaChatPath",
      name: "beta chat path",
      edit: { kind: "text" },
      unset: "not set: no beta route; prefix prefills and strict tools ride the row's own base",
    },
  ],
  strictJson: [{ path: "strictJson", name: "strict JSON", edit: { kind: "enum", options: STRICT_JSON_MODES }, unset: NOT_SET }],
  effort: [{ path: "effort", name: "effort field", edit: { kind: "enum", options: EFFORT_SPELLINGS }, unset: NOT_SET }],
  effortMaxLiteral: [{ path: "effortMaxLiteral", name: "effort max rides the wire as-is", edit: { kind: "boolean" }, unset: NOT_SET }],
  outputCapField: [{ path: "outputCapField", name: "output cap field", edit: { kind: "enum", options: OUTPUT_CAP_FIELDS }, unset: NOT_SET }],
  reasoningKeys: [{ path: "reasoningKeys", name: "reasoning fields", edit: { kind: "list" }, unset: NOT_SET }],
  images: [{ path: "images", name: "image generation arm", edit: { kind: "enum", options: IMAGE_ARMS }, unset: "not set: no image generation" }],
  rerankPath: [{ path: "rerankPath", name: "rerank path", edit: { kind: "text" }, unset: "not set: no reranking" }],
  keyCheckPath: [{ path: "keyCheckPath", name: "key check path", edit: { kind: "text" }, unset: "not set: the models list" }],
  forbiddenIsNotCredentialVerdict: [{ path: "forbiddenIsNotCredentialVerdict", name: "a 403 is not a key failure", edit: { kind: "boolean" }, unset: NOT_SET }],
  modelInfoApi: [{ path: "modelInfoApi", name: "model info API", edit: { kind: "enum", options: MODEL_INFO_APIS }, unset: NOT_SET }],
  nativeChat: [{ path: "nativeChat", name: "native chat route", edit: { kind: "enum", options: NATIVE_CHAT_APIS }, unset: "not set: chat uses /v1" }],
  responsesReasoningStream: [
    {
      path: "responsesReasoningStream",
      name: "responses reasoning stream spelling",
      edit: { kind: "enum", options: RESPONSES_REASONING_STREAMS },
      unset: "not set: the SDK's summary spelling",
    },
  ],
  detectServer: [{ path: "detectServer", name: "detect the server", edit: { kind: "boolean" }, unset: NOT_SET }],
  sleep: [
    { path: "sleep.isSleepingPath", name: "sleep check path", edit: { kind: "text" } },
    { path: "sleep.wakePath", name: "wake path", edit: { kind: "text" } },
  ],
  // Pricing is one required base pair with separately declared optional cache rates. The price list can state several
  // prompt-length steps; the editor offers the first one, which every vendor sheet needs.
  pricing: [
    { path: "pricing.inputPerMTok", name: "price in", edit: numberEdit(RATES.inputPerMTok), format: perMillionTokens },
    { path: "pricing.outputPerMTok", name: "price out", edit: numberEdit(RATES.outputPerMTok), format: perMillionTokens },
    { path: "pricing.cacheReadPerMTok", name: "cache read price", edit: numberEdit(RATES.cacheReadPerMTok), format: perMillionTokens, unset: NOT_SET },
    { path: "pricing.cacheWritePerMTok", name: "cache write price", edit: numberEdit(RATES.cacheWritePerMTok), format: perMillionTokens, unset: NOT_SET },
    {
      path: PRICE_TIER_THRESHOLD_PATH,
      name: "long-prompt threshold",
      edit: numberEdit(TIER_RATES.minPromptTokens),
      format: (value): string => `prompts longer than ${String(value)} tokens`,
      unset: "not set: one flat price",
    },
    { path: "pricing.tiers.0.inputPerMTok", name: "long-prompt price in", edit: numberEdit(TIER_RATES.inputPerMTok), format: perMillionTokens },
    { path: "pricing.tiers.0.outputPerMTok", name: "long-prompt price out", edit: numberEdit(TIER_RATES.outputPerMTok), format: perMillionTokens },
    { path: "pricing.tiers.0.cacheReadPerMTok", name: "long-prompt cache read price", edit: numberEdit(TIER_RATES.cacheReadPerMTok), format: perMillionTokens },
    {
      path: "pricing.tiers.0.cacheWritePerMTok",
      name: "long-prompt cache write price",
      edit: numberEdit(TIER_RATES.cacheWritePerMTok),
      format: perMillionTokens,
    },
  ],
  concurrency: [
    { path: "concurrency.embed", name: "embeddings at once", edit: numberEdit(CONCURRENCY_FIELDS.embed) },
    { path: "concurrency.imageEmbed", name: "image embeddings at once", edit: numberEdit(CONCURRENCY_FIELDS.imageEmbed) },
    { path: "concurrency.summarize", name: SUMMARIZE_CONCURRENCY_NAME, edit: numberEdit(CONCURRENCY_FIELDS.summarize) },
  ],
  embedBatch: [
    { path: "embedBatch.maxTokens", name: "embedding batch ceiling", edit: numberEdit(EMBED_BATCH_FIELDS.maxTokens), format: tokens },
    {
      path: "embedBatch.floorTokensPerSec",
      name: "embedding slow-server floor",
      edit: numberEdit(EMBED_BATCH_FIELDS.floorTokensPerSec),
      format: (value): string => `${String(value)} tokens/second`,
    },
  ],
  requestTimeoutMs: [
    {
      path: "requestTimeoutMs",
      name: "request deadline",
      edit: numberEdit(FEATURE_FIELDS.requestTimeoutMs),
      format: (value): string => `${String(value)} ms`,
      unset: NOT_SET,
    },
  ],
  samplerOrder: [{ path: "samplerOrder", name: "sampler order vocabulary", edit: { kind: "enum", options: SAMPLER_ORDER_SPELLINGS }, unset: NOT_SET }],
  bannedStrings: [
    { path: "bannedStrings", name: "banned phrases form", edit: { kind: "enum", options: BANNED_STRINGS_SPELLINGS }, unset: "not set: a phrase list" },
  ],
  tokenizeApi: [
    { path: "tokenizeApi", name: "tokenize endpoint", edit: { kind: "enum", options: TOKENIZE_APIS }, unset: "not set: logit bias takes token ids only" },
  ],
  samplerEnvelope: [
    {
      path: "samplerEnvelope",
      name: "extra samplers from vLLM's own processors",
      edit: { kind: "switch", on: VLLM_XARGS_ENVELOPE, labels: { yes: "on: your presets offer the extra samplers", no: "off: only vLLM's stock samplers" } },
      unset: "off: only vLLM's stock samplers",
      needs: SAMPLER_ENVELOPE_NEEDS,
      // Only a server the connection is served as vLLM takes vLLM's request envelope, whatever tokenize endpoint is declared.
      offeredWhen: (servedAs) => servedAs === VLLM_PROVIDER_ID,
    },
  ],
  antislop: [
    {
      path: "antislop",
      name: "antislop proxy in front of the server",
      edit: {
        kind: "switch",
        on: true,
        labels: { yes: "on: banned phrases and slop lists go to the proxy", no: "off: banned phrases go to the server itself" },
      },
      unset: "off: banned phrases go to the server itself",
      needs: ANTISLOP_NEEDS,
    },
  ],
  reasoningBudgetField: [
    {
      path: "reasoningBudgetField",
      name: "thinking budget field",
      edit: { kind: "enum", options: REASONING_BUDGET_FIELDS },
      unset: "not set: no thinking budget",
    },
  ],
  keepAlive: [{ path: "keepAlive", name: "keep model loaded for", edit: { kind: "text" }, unset: "not set: the server's default" }],
  numBatch: [{ path: "numBatch", name: "prompt batch size", edit: numberEdit(FEATURE_FIELDS.numBatch), unset: "not set: the server's default" }],
  thinkingOff: [{ path: "thinkingOff", name: "template thinking switch", edit: { kind: "enum", options: THINKING_OFF_SPELLINGS }, unset: NOT_SET }],
  // One row per spelling the row states; a server that reads the default key needs none.
  samplerKeys: SAMPLER_KNOBS.map((knob): QuirkLeaf => ({ path: `samplerKeys.${knob}`, name: `${samplerKnobWords(knob)} field`, edit: { kind: "text" } })),
  // A fact of the provider row, not of a connection: a connection's only non-body inputs are the Advanced capability
  // settings (docs/adr/0301-structured-output-plan-one-home.md), so the grammar vocabulary stays the row's or the detected one's.
  structuredMode: [{ path: "structuredMode", name: "structured output format", edit: { kind: "enum", options: WIRE_SCHEMA_MODES }, rowOnly: true }],
  // A fact of the provider row, not of a connection: which extra spellings a server folds belongs to the row, and a user
  // who wants one spelling sets it in their own body, where it stands alone.
  samplerAliases: SAMPLER_KNOBS.map(
    (knob): QuirkLeaf => ({ path: `samplerAliases.${knob}`, name: `${samplerKnobWords(knob)} extra spellings`, edit: { kind: "list" }, rowOnly: true }),
  ),
};
