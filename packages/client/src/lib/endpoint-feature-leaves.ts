// The ONE table of endpoint quirks: one leaf per field of `EndpointFeatures`, with its plain name and the control that
// edits it. The connection editor reads it for a connection's "Endpoint quirks" rows, and the Admin provider dialog reads
// it for a provider row's own quirks, so a quirk has one name and one control in both. `rowOnly` marks the facts that
// belong to the provider row alone. Pure and barrel-free, because node-side CT specs import it.
//
// §5.3a's KEY rule, applied leaf by leaf: a quirk key stays in the WIRE's spelling only when that exact string IS the
// wire's. `prefill` is the one such case — §5.3a's own worked example and a real wire technique. Every other key here is
// our own TypeScript property name, which no server's documentation contains, so it is written in plain words and the
// wire's string stays in the VALUE (`reasoning fields` → `reasoning, reasoning_content`).

import type { CreditsReply, EndpointFeatures, ProviderItemReplay, ReasoningItemReplay, SamplerEnvelope } from "@orb/contracts/inference";
import {
  BANNED_STRINGS_SPELLINGS,
  CATALOG_READERS,
  CREDITS_REPLIES,
  DEFAULT_SLEEPING_KEY,
  DOCUMENT_PARSE_PURPOSES,
  EFFORT_SPELLINGS,
  endpointFeaturesSchema,
  IMAGE_ARMS,
  IMAGE_EMBED_APIS,
  IMAGE_SPELLINGS,
  MODEL_INFO_APIS,
  NATIVE_CHAT_APIS,
  OUTPUT_CAP_FIELDS,
  OWN_SERVER_FEATURES,
  PARALLEL_TOOL_CONTROLS,
  PREFILL_MODES,
  PREFILL_WITH_TOOLS,
  PROVIDER_ITEM_REPLAYS,
  REASONING_BUDGET_FIELDS,
  REASONING_CHANNELS,
  REASONING_ITEM_REPLAYS,
  RERANK_REQUESTS,
  RESPONSE_REPLAYS,
  RESPONSES_REASONING_STREAMS,
  SAMPLER_CARRIAGES,
  SAMPLER_KNOBS,
  SAMPLER_ORDER_SPELLINGS,
  SERVER_DIAGNOSTICS,
  STRICT_JSON_MODES,
  STRUCTURED_CARRIERS,
  THINKING_OFF_SPELLINGS,
  THINKING_READS,
  TOKENIZE_APIS,
  TOOL_CARRIAGES,
  TOOL_CHOICE_FORMS,
  tokenPricingSchema,
  UPSTREAM_ECHOES,
  UPSTREAM_ROUTINGS,
  WIRE_SCHEMA_MODES,
} from "@orb/contracts/inference";
import type { KeyChain } from "@orb/kit/objects";
import { numberEdit } from "./fact-bounds.ts";
import { tokens } from "./fact-format.ts";
import type { FactGroup, FactLeaf } from "./fact-types.ts";
import { labelledEnum } from "./fact-types.ts";
import { MODEL_INFO_API_LABELS, samplerKnobWords } from "./provider-labels.ts";

/** What a quirk's control can be: every control but `choice`, which no quirk uses. */
type QuirkEdit = Exclude<FactLeaf<EndpointFeatures>["edit"], { readonly kind: "choice" }>;

/** A chain into `features` short enough that, behind the `features` key, it is still a {@link DeclaredKeys} chain: the
 *  price's dated steps reach deeper than any quirk row edits. */
export type FeatureKeys = KeyChain<EndpointFeatures, readonly [unknown, unknown, unknown, unknown, unknown]>;

export interface QuirkLeaf extends FactLeaf<EndpointFeatures> {
  readonly keys: FeatureKeys;
  readonly seeAlso?: { readonly keys: FeatureKeys; readonly why: string };
  readonly edit: QuirkEdit;
}

/** The quirk a test reaches by name; each is the fact row's own name. */
export const SUMMARIZE_CONCURRENCY_NAME = "utility calls at once";

/** The heading the own-server rows read under: the options sent only to a server you run, which a paid service never
 *  receives. The chat notice for a paid connection names this heading and these rows. */
export const OWN_SERVER_OPTIONS_LABEL = "Own-server options";
const OWN_SERVER_OPTIONS_GLOSS = "Sent only to a server you run. A paid service never receives them, and a turn on one says so.";
export const SAMPLER_ENVELOPE_NAME = "extra samplers from vLLM's own processors";
export const ANTISLOP_NAME = "antislop proxy in front of the server";
export const PHRASE_BAN_NAME = "Orbweaver's own phrase ban on this server";
export const BANNED_PHRASES_FORM_NAME = "banned phrases form";
/** The rerank body quirk's name: its row in Endpoint quirks, and the Purpose note that sends a user there. */
export const RERANK_REQUEST_NAME = "rerank request body";
export const RERANK_PATH_NAME = "rerank path";

// The features a paid row never sends, which is what the own-server heading promises of the rows under it.
const OWN_SERVER_FIELDS: ReadonlySet<string> = new Set(OWN_SERVER_FEATURES);

/** How each answer of the two replay rows reads: what goes back to the vendor with the next request. */
export const REASONING_ITEM_REPLAY_LABELS: Readonly<Record<ReasoningItemReplay, string>> = {
  none: "none sent back",
  "encrypted-content": "sent back encrypted",
};
export const PROVIDER_ITEM_REPLAY_LABELS: Readonly<Record<ProviderItemReplay, string>> = {
  none: "none sent back",
  verbatim: "sent back as the vendor returned them",
};
/** How each balance format reads in the picker: the vendor whose reply it is. */
export const CREDITS_REPLY_LABELS: Readonly<Record<CreditsReply, string>> = { openrouter: "OpenRouter's reply" };
/** What a flat fee is charged for: each request, or on a rerank model each search unit, which is how a rerank vendor bills it. */
const PER_REQUEST_FEE_UNIT = "per request, or per search unit on a rerank model";

/** What an unset replay row means: the route's protocol decides what goes back. */
export const REPLAY_UNSET = "not set: the protocol's default";

/** An enum leaf's value in its plain words, or as stored when it is not a member. */
function labelOf<const O extends string>(options: readonly O[], labels: Readonly<Record<O, string>>): (value: unknown) => string {
  return (value): string => {
    const member = options.find((option) => option === value);
    return member === undefined ? String(value) : labels[member];
  };
}

/** The heading a quirk's row reads under: the own-server group holds exactly the features a metered row drops. */
export function quirkGroupOf(keys: KeyChain<EndpointFeatures>): FactGroup | undefined {
  return OWN_SERVER_FIELDS.has(keys[0]) ? "own-server" : undefined;
}

/** Each fact group's heading and the line under it. Total over the groups, so a new group fails `tsc` until it has one. */
export const FACT_GROUP_LABELS: Readonly<Record<FactGroup, { readonly label: string; readonly gloss: string }>> = {
  "own-server": { label: OWN_SERVER_OPTIONS_LABEL, gloss: OWN_SERVER_OPTIONS_GLOSS },
};

/** What each own-server switch says the server must be, drawn under its row at all times. */
export const SAMPLER_ENVELOPE_NEEDS = "Needs a vLLM server running the roleplay logits processors. On a stock vLLM the extra samplers do nothing.";
export const ANTISLOP_NEEDS =
  "Needs an antislop proxy in front of this server, or this server to be one. Without it banned phrases are not enforced, and nothing warns you.";
const PHRASE_BAN_NEEDS =
  "Needs a server that continues a reply it is given, takes token bias and names a tokenize endpoint. Each cut asks the server again, so a reply with a banned phrase takes longer.";
/** Why the native ban row does nothing while the antislop row is on. */
export const PHRASE_BAN_INACTIVE_WHY = "Your antislop proxy enforces listed phrases, so this does nothing while it is on.";
/** The native ban row's value line while the antislop row is on: never the switch's "on" label, which promises a cut. */
export const PHRASE_BAN_INACTIVE_STATE = "inactive: your antislop proxy handles listed phrases";

/** Why the antislop row points at the phrase form row. */
const ANTISLOP_PHRASE_FORM_WHY = "How the phrases are spelled:";
/** The phrase form row's line: where the phrases it spells go. */
export const BANNED_PHRASES_FORM_NEEDS = `The form the server itself reads. With the ${ANTISLOP_NAME} on, the phrases go to the proxy instead.`;

const FEATURE_FIELDS = endpointFeaturesSchema.shape;
const CONCURRENCY_FIELDS = FEATURE_FIELDS.concurrency.unwrap().shape;
const EMBED_BATCH_FIELDS = FEATURE_FIELDS.embedBatch.unwrap().shape;
const DOCUMENT_UPLOAD_FIELDS = FEATURE_FIELDS.documentUpload.unwrap().shape;
const RATES = tokenPricingSchema.shape;
const TIER_RATES = RATES.tiers.unwrap().element.shape;

/** The leaf that opens the first prompt-length step; every other leaf of the step exists only once it is stated. */
export const PRICE_TIER_THRESHOLD_KEYS = ["pricing", "tiers", 0, "minPromptTokens"] as const satisfies FeatureKeys;

/** The one envelope the switch writes, named so a second envelope never becomes what it writes by tuple position. */
const VLLM_XARGS_ENVELOPE: SamplerEnvelope = "vllm-xargs";

const NOT_SET = "not set";

function perMillionTokens(value: unknown): string {
  return `$${String(value)} per million tokens`;
}

/** The quirk leaves by schema field, in the connection pane's render order (the schema's declaration order is not a UI
 *  decision). The table is total over the schema, so every field needs an editor decision. */
export const ENDPOINT_FEATURE_LEAVES_BY_FIELD: Record<keyof Required<EndpointFeatures>, readonly QuirkLeaf[]> = {
  prefill: [{ keys: ["prefill"], name: "prefill", edit: { kind: "enum", options: PREFILL_MODES }, unset: NOT_SET }],
  prefillSuppressesThinking: [{ keys: ["prefillSuppressesThinking"], name: "prefill suppresses thinking", edit: { kind: "boolean" }, unset: NOT_SET }],
  strictJson: [{ keys: ["strictJson"], name: "strict JSON", edit: { kind: "enum", options: STRICT_JSON_MODES }, unset: NOT_SET }],
  effort: [{ keys: ["effort"], name: "effort field", edit: { kind: "enum", options: EFFORT_SPELLINGS }, unset: NOT_SET }],
  effortMaxLiteral: [{ keys: ["effortMaxLiteral"], name: "effort max rides the wire as-is", edit: { kind: "boolean" }, unset: NOT_SET }],
  serviceTierStandard: [{ keys: ["serviceTierStandard"], name: "standard service tier", edit: { kind: "text" }, unset: "not set: no tier is priced apart" }],
  outputCapField: [{ keys: ["outputCapField"], name: "output cap field", edit: { kind: "enum", options: OUTPUT_CAP_FIELDS }, unset: NOT_SET }],
  reasoningKeys: [{ keys: ["reasoningKeys"], name: "reasoning fields", edit: { kind: "list" }, unset: NOT_SET }],
  images: [{ keys: ["images"], name: "image generation arm", edit: { kind: "enum", options: IMAGE_ARMS }, unset: "not set: no image generation" }],
  rerankPath: [{ keys: ["rerankPath"], name: RERANK_PATH_NAME, edit: { kind: "text" }, unset: "not set: no reranking" }],
  keyCheckPath: [{ keys: ["keyCheckPath"], name: "key check path", edit: { kind: "text" }, unset: "not set: the models list" }],
  forbiddenIsNotCredentialVerdict: [
    { keys: ["forbiddenIsNotCredentialVerdict"], name: "a 403 is not a key failure", edit: { kind: "boolean" }, unset: NOT_SET },
  ],
  modelInfoApi: [
    {
      keys: ["modelInfoApi"],
      name: "model info API",
      edit: labelledEnum(MODEL_INFO_APIS, MODEL_INFO_API_LABELS),
      format: (value): string => {
        const api = MODEL_INFO_APIS.find((member) => member === value);
        return api === undefined ? String(value) : MODEL_INFO_API_LABELS[api];
      },
      unset: NOT_SET,
    },
  ],
  catalogReader: [
    {
      keys: ["catalogReader"],
      name: "model list",
      edit: { kind: "enum", options: CATALOG_READERS },
      unset: "not set: the list its routes publish",
      rowOnly: true,
    },
  ],
  diagnostics: [
    {
      keys: ["diagnostics"],
      name: "diagnostics protocol",
      edit: { kind: "enum", options: SERVER_DIAGNOSTICS },
      unset: "not set: the protocol its routes speak",
      rowOnly: true,
    },
  ],
  nativeChat: [{ keys: ["nativeChat"], name: "native chat route", edit: { kind: "enum", options: NATIVE_CHAT_APIS }, unset: "not set: chat uses /v1" }],
  responsesReasoningStream: [
    {
      keys: ["responsesReasoningStream"],
      name: "responses reasoning stream spelling",
      edit: { kind: "enum", options: RESPONSES_REASONING_STREAMS },
      unset: "not set: the SDK's summary spelling",
    },
  ],
  detectServer: [{ keys: ["detectServer"], name: "detect the server", edit: { kind: "boolean" }, unset: NOT_SET }],
  declaredTurns: [{ keys: ["declaredTurns"], name: "turn rules come from your statement", edit: { kind: "boolean" }, unset: NOT_SET }],
  sleep: [
    { keys: ["sleep", "isSleepingPath"], name: "sleep check path", edit: { kind: "text" } },
    { keys: ["sleep", "wakePath"], name: "wake path", edit: { kind: "text" } },
    {
      keys: ["sleep", "sleepingKey"],
      name: "sleeping reply key",
      edit: { kind: "text" },
      unset: `not set: the reply's "${DEFAULT_SLEEPING_KEY}" field is read`,
    },
  ],
  // Pricing is one required base pair with separately declared optional rates: the cache and reasoning rates and the
  // per-request fee. The price list can state several prompt-length steps; the editor offers the first one, which every
  // vendor sheet needs.
  pricing: [
    { keys: ["pricing", "inputPerMTok"], name: "price in", edit: numberEdit(RATES.inputPerMTok), format: perMillionTokens },
    { keys: ["pricing", "outputPerMTok"], name: "price out", edit: numberEdit(RATES.outputPerMTok), format: perMillionTokens },
    { keys: ["pricing", "cacheReadPerMTok"], name: "cache read price", edit: numberEdit(RATES.cacheReadPerMTok), format: perMillionTokens, unset: NOT_SET },
    { keys: ["pricing", "cacheWritePerMTok"], name: "cache write price", edit: numberEdit(RATES.cacheWritePerMTok), format: perMillionTokens, unset: NOT_SET },
    {
      keys: ["pricing", "cacheWrite1hPerMTok"],
      name: "one-hour cache write price",
      edit: numberEdit(RATES.cacheWrite1hPerMTok),
      format: perMillionTokens,
      unset: NOT_SET,
    },
    { keys: ["pricing", "reasoningPerMTok"], name: "reasoning price", edit: numberEdit(RATES.reasoningPerMTok), format: perMillionTokens, unset: NOT_SET },
    {
      keys: ["pricing", "perRequestUsd"],
      name: "flat fee",
      edit: numberEdit(RATES.perRequestUsd),
      format: (value): string => `$${String(value)} ${PER_REQUEST_FEE_UNIT}`,
      unset: NOT_SET,
    },
    {
      keys: PRICE_TIER_THRESHOLD_KEYS,
      name: "long-prompt threshold",
      edit: numberEdit(TIER_RATES.minPromptTokens),
      format: (value): string => `prompts longer than ${String(value)} tokens`,
      unset: "not set: one flat price",
    },
    { keys: ["pricing", "tiers", 0, "inputPerMTok"], name: "long-prompt price in", edit: numberEdit(TIER_RATES.inputPerMTok), format: perMillionTokens },
    { keys: ["pricing", "tiers", 0, "outputPerMTok"], name: "long-prompt price out", edit: numberEdit(TIER_RATES.outputPerMTok), format: perMillionTokens },
    {
      keys: ["pricing", "tiers", 0, "cacheReadPerMTok"],
      name: "long-prompt cache read price",
      edit: numberEdit(TIER_RATES.cacheReadPerMTok),
      format: perMillionTokens,
    },
    {
      keys: ["pricing", "tiers", 0, "cacheWritePerMTok"],
      name: "long-prompt cache write price",
      edit: numberEdit(TIER_RATES.cacheWritePerMTok),
      format: perMillionTokens,
    },
  ],
  concurrency: [
    { keys: ["concurrency", "embed"], name: "embeddings at once", edit: numberEdit(CONCURRENCY_FIELDS.embed) },
    { keys: ["concurrency", "imageEmbed"], name: "image embeddings at once", edit: numberEdit(CONCURRENCY_FIELDS.imageEmbed) },
    { keys: ["concurrency", "summarize"], name: SUMMARIZE_CONCURRENCY_NAME, edit: numberEdit(CONCURRENCY_FIELDS.summarize) },
  ],
  embedBatch: [
    { keys: ["embedBatch", "maxTokens"], name: "embedding batch ceiling", edit: numberEdit(EMBED_BATCH_FIELDS.maxTokens), format: tokens },
    {
      keys: ["embedBatch", "floorTokensPerSec"],
      name: "embedding slow-server floor",
      edit: numberEdit(EMBED_BATCH_FIELDS.floorTokensPerSec),
      format: (value): string => `${String(value)} tokens/second`,
      unset: NOT_SET,
    },
  ],
  requestTimeoutMs: [
    {
      keys: ["requestTimeoutMs"],
      name: "request deadline",
      edit: numberEdit(FEATURE_FIELDS.requestTimeoutMs),
      format: (value): string => `${String(value)} ms`,
      unset: NOT_SET,
    },
  ],
  samplerOrderSpelling: [
    { keys: ["samplerOrderSpelling"], name: "sampler order vocabulary", edit: { kind: "enum", options: SAMPLER_ORDER_SPELLINGS }, unset: NOT_SET },
  ],
  bannedStringsSpelling: [
    {
      keys: ["bannedStringsSpelling"],
      name: BANNED_PHRASES_FORM_NAME,
      edit: { kind: "enum", options: BANNED_STRINGS_SPELLINGS },
      unset: "not set: a phrase list",
      needs: BANNED_PHRASES_FORM_NEEDS,
    },
  ],
  tokenizeApi: [
    { keys: ["tokenizeApi"], name: "tokenize endpoint", edit: { kind: "enum", options: TOKENIZE_APIS }, unset: "not set: logit bias takes token ids only" },
  ],
  samplerEnvelope: [
    {
      keys: ["samplerEnvelope"],
      name: SAMPLER_ENVELOPE_NAME,
      edit: { kind: "switch", on: VLLM_XARGS_ENVELOPE, labels: { yes: "on: your presets offer the extra samplers", no: "off: only vLLM's stock samplers" } },
      unset: "off: only vLLM's stock samplers",
      needs: SAMPLER_ENVELOPE_NEEDS,
      ownServerFeature: "samplerEnvelope",
    },
  ],
  antislop: [
    {
      keys: ["antislop"],
      name: ANTISLOP_NAME,
      edit: {
        kind: "switch",
        on: true,
        labels: { yes: "on: banned phrases and slop lists go to the proxy", no: "off: banned phrases go to the server itself" },
      },
      unset: "off: banned phrases go to the server itself",
      needs: ANTISLOP_NEEDS,
      ownServerFeature: "antislop",
      seeAlso: { keys: ["bannedStringsSpelling"], why: ANTISLOP_PHRASE_FORM_WHY },
    },
  ],
  phraseBan: [
    {
      keys: ["phraseBan"],
      name: PHRASE_BAN_NAME,
      edit: {
        kind: "switch",
        on: true,
        labels: { yes: "on: Orbweaver cuts a listed phrase and asks again", no: "off: banned phrases go to the server itself" },
      },
      unset: "off: banned phrases go to the server itself",
      needs: PHRASE_BAN_NEEDS,
      ownServerFeature: "phraseBan",
      inactiveWhile: { keys: ["antislop"], why: PHRASE_BAN_INACTIVE_WHY, state: PHRASE_BAN_INACTIVE_STATE },
    },
  ],
  reasoningBudgetField: [
    {
      keys: ["reasoningBudgetField"],
      name: "thinking budget field",
      edit: { kind: "enum", options: REASONING_BUDGET_FIELDS },
      unset: "not set: no thinking budget",
    },
  ],
  keepAlive: [{ keys: ["keepAlive"], name: "keep model loaded for", edit: { kind: "text" }, unset: "not set: the server's default" }],
  numBatch: [{ keys: ["numBatch"], name: "prompt batch size", edit: numberEdit(FEATURE_FIELDS.numBatch), unset: "not set: the server's default" }],
  thinkingOff: [{ keys: ["thinkingOff"], name: "template thinking switch", edit: { kind: "enum", options: THINKING_OFF_SPELLINGS }, unset: NOT_SET }],
  // One row per spelling the row states; a server that reads the default key needs none.
  samplerKeys: SAMPLER_KNOBS.map((knob): QuirkLeaf => ({ keys: ["samplerKeys", knob], name: `${samplerKnobWords(knob)} field`, edit: { kind: "text" } })),
  // A fact of the provider row, not of a connection: a connection's only non-body inputs are the Advanced capability
  // settings (docs/adr/0301-structured-output-plan-one-home.md), so the grammar vocabulary stays the row's or the detected one's.
  structuredMode: [{ keys: ["structuredMode"], name: "structured output format", edit: { kind: "enum", options: WIRE_SCHEMA_MODES }, rowOnly: true }],
  // A fact of the provider row, not of a connection: which extra spellings a server folds belongs to the row, and a user
  // who wants one spelling sets it in their own body, where it stands alone.
  samplerAliases: SAMPLER_KNOBS.map(
    (knob): QuirkLeaf => ({ keys: ["samplerAliases", knob], name: `${samplerKnobWords(knob)} extra spellings`, edit: { kind: "list" }, rowOnly: true }),
  ),
  responseReplay: [
    { keys: ["responseReplay"], name: "complete-response replay", edit: { kind: "enum", options: RESPONSE_REPLAYS }, unset: "not set: no replay" },
  ],
  creditsPath: [{ keys: ["creditsPath"], name: "credits path", edit: { kind: "text" }, unset: "not set: no credit read" }],
  creditsReply: [
    {
      keys: ["creditsReply"],
      name: "OpenRouter's balance format",
      edit: labelledEnum(CREDITS_REPLIES, CREDITS_REPLY_LABELS),
      format: labelOf(CREDITS_REPLIES, CREDITS_REPLY_LABELS),
      unset: "not set: no credit read",
      needs: "Read only when a credits path is also set.",
    },
  ],
  // A fact of the provider row: which refusals the server spells is the server software's, never a connection's.
  errorSpellings: [{ keys: ["errorSpellings"], name: "error spellings read", edit: { kind: "list" }, rowOnly: true }],
  upstreamEcho: [{ keys: ["upstreamEcho"], name: "upstream body echo", edit: { kind: "enum", options: UPSTREAM_ECHOES }, unset: "not set: no echo" }],
  rerankRequest: [{ keys: ["rerankRequest"], name: RERANK_REQUEST_NAME, edit: { kind: "enum", options: RERANK_REQUESTS }, unset: "not set: no reranking" }],
  imageEmbedApi: [
    { keys: ["imageEmbedApi"], name: "image embedding route", edit: { kind: "enum", options: IMAGE_EMBED_APIS }, unset: "not set: no image embedding" },
  ],
  // A fact of the provider row: how the vendor reads a document, and what its parse costs, is the service's own.
  documentUpload: [
    { keys: ["documentUpload", "path"], name: "document upload path", edit: { kind: "text" }, unset: "not set: documents ride inline", rowOnly: true },
    {
      keys: ["documentUpload", "purpose"],
      name: "document parse",
      edit: { kind: "enum", options: DOCUMENT_PARSE_PURPOSES },
      unset: "not set: documents ride inline",
      rowOnly: true,
    },
    {
      keys: ["documentUpload", "usdPerPage"],
      name: "document parse price",
      edit: numberEdit(DOCUMENT_UPLOAD_FIELDS.usdPerPage),
      format: (value): string => `$${String(value)} per page`,
      unset: "not set: documents ride inline",
      rowOnly: true,
    },
  ],
  forcedToolNeedsReasoningOff: [
    { keys: ["forcedToolNeedsReasoningOff"], name: "forced tool choice needs reasoning off", edit: { kind: "boolean" }, unset: NOT_SET },
  ],
  toolInputExamples: [
    { keys: ["toolInputExamples"], name: "tool input examples slot", edit: { kind: "boolean" }, unset: "not set: examples ride in the description" },
  ],
  upstreamRouting: [
    { keys: ["upstreamRouting"], name: "upstream routing", edit: { kind: "enum", options: UPSTREAM_ROUTINGS }, unset: "not set: no upstream chosen" },
  ],
  prefillWithTools: [{ keys: ["prefillWithTools"], name: "prefill beside tools", edit: { kind: "enum", options: PREFILL_WITH_TOOLS }, unset: NOT_SET }],
  reasoningChannel: [{ keys: ["reasoningChannel"], name: "reasoning field", edit: { kind: "enum", options: REASONING_CHANNELS }, unset: NOT_SET }],
  samplerCarriage: [{ keys: ["samplerCarriage"], name: "where samplers ride", edit: { kind: "enum", options: SAMPLER_CARRIAGES }, unset: NOT_SET }],
  parallelToolControl: [
    { keys: ["parallelToolControl"], name: "one tool call at a time", edit: { kind: "enum", options: PARALLEL_TOOL_CONTROLS }, unset: NOT_SET },
  ],
  structuredCarrier: [{ keys: ["structuredCarrier"], name: "native schema carrier", edit: { kind: "enum", options: STRUCTURED_CARRIERS }, unset: NOT_SET }],
  toolCarriage: [{ keys: ["toolCarriage"], name: "how tools ride", edit: { kind: "enum", options: TOOL_CARRIAGES }, unset: NOT_SET }],
  reasoningItemReplay: [
    {
      keys: ["reasoningItemReplay"],
      name: "reasoning items sent back",
      edit: labelledEnum(REASONING_ITEM_REPLAYS, REASONING_ITEM_REPLAY_LABELS),
      format: labelOf(REASONING_ITEM_REPLAYS, REASONING_ITEM_REPLAY_LABELS),
      unset: REPLAY_UNSET,
    },
  ],
  providerItemReplay: [
    {
      keys: ["providerItemReplay"],
      name: "provider tool results sent back",
      edit: labelledEnum(PROVIDER_ITEM_REPLAYS, PROVIDER_ITEM_REPLAY_LABELS),
      format: labelOf(PROVIDER_ITEM_REPLAYS, PROVIDER_ITEM_REPLAY_LABELS),
      unset: REPLAY_UNSET,
    },
  ],
  thinkingBudgetAddsToCap: [{ keys: ["thinkingBudgetAddsToCap"], name: "thinking budget adds to the output cap", edit: { kind: "boolean" }, unset: NOT_SET }],
  outputCapRequired: [{ keys: ["outputCapRequired"], name: "output cap required", edit: { kind: "boolean" }, unset: NOT_SET }],
  verbosityField: [{ keys: ["verbosityField"], name: "verbosity field", edit: { kind: "boolean" }, unset: NOT_SET }],
  mergesExtras: [{ keys: ["mergesExtras"], name: "merges request extras", edit: { kind: "boolean" }, unset: NOT_SET }],
  contextCompression: [{ keys: ["contextCompression"], name: "context compression", edit: { kind: "boolean" }, unset: NOT_SET }],
  // A fact of the provider row: which of its routes the server's list gates, never a connection setting.
  listGated: [{ keys: ["listGated"], name: "serves only the models its list marks", edit: { kind: "boolean" }, rowOnly: true }],
  toolChoiceForms: [
    {
      keys: ["toolChoiceForms"],
      name: "forced tool choices carried",
      edit: { kind: "set", members: TOOL_CHOICE_FORMS.map((form) => ({ value: form, label: form })) },
      unset: "not set: what the server states",
    },
  ],
  thinkingReads: [
    {
      keys: ["thinkingReads"],
      name: "thinking fields read",
      edit: { kind: "set", members: THINKING_READS.map((read) => ({ value: read, label: read })) },
      unset: "not set: every field",
    },
  ],
  forcedToolRefusedByManualThinking: [
    { keys: ["forcedToolRefusedByManualThinking"], name: "manual thinking refuses a forced tool", edit: { kind: "boolean" }, unset: NOT_SET },
  ],
  nativeFormatRefusedByPrefill: [
    { keys: ["nativeFormatRefusedByPrefill"], name: "prefill refuses the native format", edit: { kind: "boolean" }, unset: NOT_SET },
  ],
  prefillRefusedWhileThinking: [{ keys: ["prefillRefusedWhileThinking"], name: "prefill refused while thinking", edit: { kind: "boolean" }, unset: NOT_SET }],
  imageSpelling: [{ keys: ["imageSpelling"], name: "image request spelling", edit: { kind: "enum", options: IMAGE_SPELLINGS }, unset: NOT_SET }],
};
