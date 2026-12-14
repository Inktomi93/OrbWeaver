// The KEYLESS OpenRouter catalog fetch. THREE lists, not one: the bare `GET /models` is the CHAT catalog only —
// embedding and rerank models are excluded from it and listed by `GET /models?output_modalities=<word>` for each
// non-chat output word in `NON_CHAT_OUTPUTS`. A row's KIND is therefore its
// `architecture.output_modalities` (a word in that table, else generation), which is
// how "qwen/qwen3-reranker-8b" classifies as a reranker without a name regex. Normalizes the snake_case rows
// into `ModelCatalogEntry`: pricing strings → numbers (blank → null, the UNPRICED signal, never a free model),
// modalities + supported parameters stringified, the top provider's real output cap, the
// per-model reasoning object, and the id a floating alias shares its model facts with. Each row decodes alone: one the
// schema cannot read is skipped and reported, never fatal to the list. A row whose `endpoints` names no request path a
// route of the OpenRouter row dials (a `:batch` variant answers on `/batches` alone) is left out and reported, because
// a chat call for it answers 404.

import type { ChatApi, ModelCatalogEntry, ModelKind, PriceWeekday, ProviderDef, TokenPricing } from "@orb/contracts/inference";
import {
  coherentApis,
  OPENROUTER_PROVIDER_ID,
  PRICE_WEEKDAYS,
  providerTasks,
  requireBuiltinProvider,
  serverFeaturesOf,
  TOKENS_PER_MTOK,
  WIRE,
} from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import type { Clock, ScheduleOp } from "@orb/kit/time";
import { z } from "zod";
import { deadlineSignal, fetchJson, MODELS_PATH, NO_PROVIDER_SECRETS, SERVER_READ_TIMEOUT_MS, TRAILING_SLASH_RE } from "#backends/http";
import { decodeRows, listEnvelopeOf, reportSkipped } from "#backends/wire";
import { parseModalities } from "#capability";
import type { ScrubbedText } from "#contract";
import { ownText } from "#contract";
import { plausiblePerMillion } from "#src/catalog/endpoint-hosted.ts";
import type { LimitField, UnknownModalities } from "#src/catalog/rows.ts";
import {
  refusedLimits,
  reportNoPriceMarkers,
  reportRefusedLimits,
  reportUnknownModalities,
  reportUnreadPriceOverrides,
  reportUnservedRows,
  retirementOf,
  STATED_DATE,
  STATED_FLAG,
  STATED_LIMIT,
  STATED_NUMBER,
  STATED_TEXT,
  statedLimits,
} from "#src/catalog/rows.ts";
import type { CatalogDial } from "#src/contract/catalog-dial.ts";
import type { MirrorFetch } from "#src/contract/runtime.ts";
import { DEFAULT_MODEL_KIND } from "../kinds.ts";

const rowSchema = z.looseObject({
  id: z.string(),
  /** A floating alias (`~vendor/family-latest`) names what it currently redirects to. */
  alias_target: z.looseObject({ slug: z.string() }).nullable().optional().catch(undefined),
  name: STATED_TEXT,
  context_length: STATED_LIMIT,
  pricing: z
    .looseObject({
      prompt: STATED_TEXT,
      completion: STATED_TEXT,
      input_cache_read: STATED_TEXT,
      input_cache_write: STATED_TEXT,
      /** The one-hour cache-write rate, on a vendor that bills that retention apart from `input_cache_write`. */
      input_cache_write_1h: STATED_TEXT,
      internal_reasoning: STATED_TEXT,
      /** A flat fee per request beside the token rates; on a rerank row, the fee per search unit. */
      request: STATED_TEXT,
      /** Audio input per token, and its cached read. */
      audio: STATED_TEXT,
      input_audio_cache: STATED_TEXT,
      /** The fraction off every price part. */
      discount: STATED_NUMBER,
      /** The conditional exceptions to the base price: a prompt-length threshold, or a UTC time-of-day window on some
       *  weekdays (`HHMM` clock numbers, the end exclusive). */
      overrides: z
        .array(
          z.looseObject({
            min_prompt_tokens: STATED_NUMBER,
            utc_start: STATED_NUMBER,
            utc_end: STATED_NUMBER,
            utc_days: z.array(z.string()).optional().catch(undefined),
            prompt: STATED_TEXT,
            completion: STATED_TEXT,
            input_cache_read: STATED_TEXT,
            input_cache_write: STATED_TEXT,
            input_cache_write_1h: STATED_TEXT,
            audio: STATED_TEXT,
            input_audio_cache: STATED_TEXT,
          }),
        )
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  architecture: z
    .looseObject({ input_modalities: z.array(z.string()).optional().catch(undefined), output_modalities: z.array(z.string()).optional().catch(undefined) })
    .optional()
    .catch(undefined),
  supported_parameters: z.array(z.string()).optional().catch(undefined),
  /** The request paths that serve the model, rooted at the host (`/api/v1/chat/completions`). Absent ⇒ not stated. */
  endpoints: z.array(z.string()).optional().catch(undefined),
  /** The date after which the model may be removed; `null` when none is announced. */
  expiration_date: STATED_DATE,
  top_provider: z.looseObject({ max_completion_tokens: STATED_LIMIT }).optional().catch(undefined),
  reasoning: z
    .looseObject({
      mandatory: STATED_FLAG,
      default_enabled: STATED_FLAG,
      supported_efforts: z.array(z.string().nullable()).nullable().optional().catch(null),
      default_effort: z.string().nullable().optional().catch(undefined),
      supports_max_tokens: STATED_FLAG,
    })
    .nullable()
    .optional()
    .catch(undefined),
});

const catalogSchema = z.looseObject({ data: z.array(z.unknown()) });

const OUTPUT_CAP_FIELD: LimitField = ["top_provider", "max_completion_tokens"];
const LIMIT_FIELDS: readonly LimitField[] = [["context_length"], OUTPUT_CAP_FIELD];

function toNumberOrNull(value: string | undefined): number | null {
  if (value === undefined || value.trim().length === 0) {
    return null;
  }
  const parsed = Number(value);
  // A negative price is the router's no-price marker (`-1` on its auto-routing rows), never a rate.
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
}

// The per-token price parts a base price or an override states.
const RATE_KEYS = ["prompt", "completion", "input_cache_read", "input_cache_write", "input_cache_write_1h", "audio", "input_audio_cache"] as const;
type RateKey = (typeof RATE_KEYS)[number];

// Whether a row states a negative price, in its base price or in an override, so the line that names it can say why
// the row reads as unpriced.
function statesNoPriceMarker(pricing: RawRow["pricing"]): boolean {
  return [pricing, ...(pricing?.overrides ?? [])].some((source) =>
    RATE_KEYS.some((key) => {
      const value = source?.[key];
      return value !== undefined && Number(value) < 0;
    }),
  );
}

type RawReasoning = NonNullable<z.infer<typeof rowSchema>["reasoning"]>;

// OR's `reasoning` object → the snapshot shape. `supported_efforts` drops the wire's stray nulls (a `null`
// allowlist stays null = "no allowlist, all efforts accepted").
function toReasoning(reasoning: RawReasoning): NonNullable<ModelCatalogEntry["reasoning"]> {
  const efforts = reasoning.supported_efforts;
  return {
    mandatory: reasoning.mandatory ?? false,
    ...(reasoning.default_enabled !== undefined ? { defaultEnabled: reasoning.default_enabled } : {}),
    supportedEfforts: efforts === null || efforts === undefined ? null : efforts.filter((effort): effort is string => effort !== null),
    ...(reasoning.default_effort !== undefined && reasoning.default_effort !== null ? { defaultEffort: reasoning.default_effort } : {}),
    ...(reasoning.supports_max_tokens !== undefined ? { supportsMaxTokens: reasoning.supports_max_tokens } : {}),
  };
}

// The output word OR spells each non-chat kind by, never by model name. The one table the kind lists' queries, a row's
// kind and the unknown-modality filter read, in that order of precedence; a row naming neither word is generation.
const NON_CHAT_OUTPUTS = [
  { word: "embeddings", kind: "embedding" },
  { word: "rerank", kind: "rerank" },
] as const satisfies readonly { readonly word: string; readonly kind: Exclude<ModelKind, "generation"> }[];

function kindOf(outputModalities: readonly string[]): ModelKind {
  return NON_CHAT_OUTPUTS.find(({ word }) => outputModalities.includes(word))?.kind ?? DEFAULT_MODEL_KIND;
}

type RawRow = z.infer<typeof rowSchema>;

// The modality words a row states that no capability reads: the closed tuple's miss, minus the output words this
// reader itself reads as the row's kind.
function unknownModalitiesOf(row: RawRow): UnknownModalities[] {
  const input = row.architecture?.input_modalities ?? [];
  const output = (row.architecture?.output_modalities ?? []).filter((word) => !NON_CHAT_OUTPUTS.some((kindWord) => kindWord.word === word));
  const words = [...new Set([...parseModalities(input).unknown, ...parseModalities(output).unknown])];
  return words.length === 0 ? [] : [{ row: row.id, words }];
}

// The path below the API base each chat api dials on OpenRouter; an api OpenRouter does not speak dials none.
const CHAT_API_PATHS: Readonly<Record<ChatApi, string | null>> = {
  "chat-completions": "/chat/completions",
  responses: "/responses",
  "anthropic-messages": "/messages",
  "agent-sdk": null,
  "google-generative-ai": null,
};
const EMBEDDINGS_PATH = "/embeddings";

// Every request path a route of the row dials, rooted at the host as a list row's `endpoints` spells it.
function servedPaths(provider: ProviderDef, baseUrl: string): ReadonlySet<string> {
  const root = new URL(baseUrl).pathname.replace(TRAILING_SLASH_RE, "");
  const tasks = providerTasks(provider);
  const rerankPath = serverFeaturesOf(provider).rerankPath;
  const paths = [
    ...coherentApis(provider).flatMap((api) => CHAT_API_PATHS[api] ?? []),
    ...(tasks.includes("embed") ? [EMBEDDINGS_PATH] : []),
    ...(tasks.includes("rerank") && rerankPath !== undefined ? [rerankPath] : []),
  ];
  return new Set(paths.map((path) => `${root}${path}`));
}

// The catalog warm serves the built-in row alone: the registry answers its id from the built-ins before any runtime row.
function openRouterRow(): ProviderDef {
  return requireBuiltinProvider(OPENROUTER_PROVIDER_ID);
}

// Whether a route of the row can dial the model. A row that states no `endpoints` is kept: it says nothing against it.
function isServed(row: RawRow, served: ReadonlySet<string>): boolean {
  return row.endpoints === undefined || row.endpoints.some((path) => served.has(path));
}

type RawPricing = NonNullable<RawRow["pricing"]>;
type RawOverride = NonNullable<RawPricing["overrides"]>[number];
type PriceTier = NonNullable<TokenPricing["tiers"]>[number];
type PriceWindow = NonNullable<TokenPricing["windows"]>[number];
// The rates a base price, a step or a window states.
type StatedRates = Pick<PriceTier, "inputPerMTok" | "outputPerMTok" | "cacheReadPerMTok" | "cacheWritePerMTok" | "cacheWrite1hPerMTok" | "inputByModality">;

// A per-token price string as the rate per million tokens after the row's discount, or `null` where it states none.
function perMTokOrNull(value: string | undefined, scale: number): number | null {
  const perToken = toNumberOrNull(value);
  return perToken === null ? null : (plausiblePerMillion(perToken * TOKENS_PER_MTOK * scale) ?? null);
}

// The share of a stated price the row charges: `discount` is a fraction off every price part.
function discountScale(pricing: RawPricing | undefined): number {
  const discount = pricing?.discount;
  return discount === undefined || discount < 0 || discount > 1 ? 1 : 1 - discount;
}

// The token rates `source` states, each the override's own, else the base price's, as the vendor's own reading says.
// Audio input is billed apart only where its rate differs from the prompt rate. Every chat row of the live list states an
// `image` rate equal to its prompt rate, and `image_token` sits on embedding rows only, whose image calls read as
// unpriced; `image_output`, `audio_output` and `web_search` price what no usage count of ours states, so a turn that
// makes media or searches carries OpenRouter's own measured cost instead.
function statedRates(source: RawOverride | RawPricing | undefined, base: RawPricing | undefined, scale: number): StatedRates | undefined {
  const rate = (key: RateKey): number | null => perMTokOrNull(source?.[key] ?? base?.[key], scale);
  const input = rate("prompt");
  const output = rate("completion");
  if (input === null || output === null) {
    return;
  }
  const cacheRead = rate("input_cache_read");
  const cacheWrite = rate("input_cache_write");
  const cacheWrite1h = rate("input_cache_write_1h");
  const audio = rate("audio");
  const audioCache = rate("input_audio_cache");
  return {
    inputPerMTok: input,
    outputPerMTok: output,
    ...(cacheRead === null ? {} : { cacheReadPerMTok: cacheRead }),
    ...(cacheWrite === null ? {} : { cacheWritePerMTok: cacheWrite }),
    ...(cacheWrite1h === null ? {} : { cacheWrite1hPerMTok: cacheWrite1h }),
    ...(audio === null || audio === input
      ? {}
      : { inputByModality: { audio: { inputPerMTok: audio, ...(audioCache === null ? {} : { cacheReadPerMTok: audioCache }) } } }),
  };
}

const HHMM_HOUR = 100;
const MINUTES_PER_HOUR = 60;
const HOURS_PER_DAY = 24;

// An `HHMM` clock number as minutes after midnight, or `null` for a value that is no clock time. `2400` is the day's end.
function minuteOf(hhmm: number | undefined): number | null {
  if (hhmm === undefined) {
    return 0;
  }
  const hours = Math.floor(hhmm / HHMM_HOUR);
  const minutes = hhmm % HHMM_HOUR;
  const valid = Number.isInteger(hhmm) && hhmm >= 0 && minutes < MINUTES_PER_HOUR && (hours < HOURS_PER_DAY || hhmm === HOURS_PER_DAY * HHMM_HOUR);
  return valid ? hours * MINUTES_PER_HOUR + minutes : null;
}

function isPriceWeekday(day: string): day is PriceWeekday {
  return PRICE_WEEKDAYS.some((weekday) => weekday === day);
}

// A time-of-day override as a price window, or `null` where its clock or days are not ones a window states. A window
// with no clock bounds covers its whole days.
function windowOf(override: RawOverride, rates: StatedRates): PriceWindow | null {
  const startMinute = minuteOf(override.utc_start);
  const endMinute = minuteOf(override.utc_end);
  const days = override.utc_days;
  if (startMinute === null || endMinute === null || (days !== undefined && (days.length === 0 || !days.every(isPriceWeekday)))) {
    return null;
  }
  return { startMinute, endMinute, ...(days === undefined ? {} : { days: days.filter(isPriceWeekday) }), ...rates };
}

// A row's overrides read as prompt-length steps and time-of-day windows, and how many it could not read as either: an
// override that names both, a threshold that is no positive whole number, a clock that is no time of day, or a half of
// the price unstated.
function priceOverridesOf(
  pricing: RawPricing | undefined,
  scale: number,
): { readonly tiers: PriceTier[]; readonly windows: PriceWindow[]; readonly unread: number } {
  const tiers: PriceTier[] = [];
  const windows: PriceWindow[] = [];
  let unread = 0;
  for (const override of pricing?.overrides ?? []) {
    const timed = override.utc_start !== undefined || override.utc_end !== undefined || override.utc_days !== undefined;
    const threshold = override.min_prompt_tokens;
    const rates = statedRates(override, pricing, scale);
    const window = timed && threshold === undefined && rates !== undefined ? windowOf(override, rates) : null;
    if (window !== null) {
      windows.push(window);
    } else if (!timed && threshold !== undefined && Number.isInteger(threshold) && threshold > 0 && rates !== undefined) {
      tiers.push({ minPromptTokens: threshold, ...rates });
    } else {
      unread += 1;
    }
  }
  return { tiers, windows, unread };
}

// A row's price in the one price vocabulary, or `undefined` (unpriced) where a token rate is unstated. A request fee is
// a price part of its own, so a reranker whose prompt rate is "0" beside a request fee reads as priced per search
// unit, never as free.
function pricingOf(pricing: RawPricing | undefined): TokenPricing | undefined {
  const scale = discountScale(pricing);
  const rates = statedRates(pricing, undefined, scale);
  if (rates === undefined) {
    return;
  }
  const reasoning = perMTokOrNull(pricing?.internal_reasoning, scale);
  const request = toNumberOrNull(pricing?.request);
  const { tiers, windows } = priceOverridesOf(pricing, scale);
  return {
    ...rates,
    // A reasoning rate equal to the completion rate bills nothing apart; kept, a prompt-length step that raises the
    // completion rate would inherit it and price the step's reasoning at the base rate.
    ...(reasoning === null || reasoning === rates.outputPerMTok ? {} : { reasoningPerMTok: reasoning }),
    ...(request === null || request === 0 ? {} : { perRequestUsd: request * scale }),
    ...(tiers.length === 0 ? {} : { tiers }),
    ...(windows.length === 0 ? {} : { windows }),
  };
}

function withPricing(pricing: TokenPricing | undefined): Pick<ModelCatalogEntry, "pricing"> {
  return pricing === undefined ? {} : { pricing };
}

function toEntry(row: RawRow): ModelCatalogEntry {
  const reasoning = row.reasoning;
  const alias = row.alias_target?.slug;
  const limits = statedLimits(row.context_length, row.top_provider?.max_completion_tokens);
  const retirement = retirementOf(row.expiration_date);
  return {
    id: row.id,
    kind: kindOf(row.architecture?.output_modalities ?? []),
    name: row.name !== undefined && row.name.length > 0 ? row.name : row.id,
    contextLength: limits.window,
    ...withPricing(pricingOf(row.pricing)),
    inputModalities: row.architecture?.input_modalities ?? [],
    outputModalities: row.architecture?.output_modalities ?? [],
    supportedParameters: row.supported_parameters ?? [],
    maxCompletionTokens: limits.output ?? null,
    reasoning: reasoning === null || reasoning === undefined ? null : toReasoning(reasoning),
    ...(alias !== undefined ? { aliasOf: alias } : {}),
    ...(retirement === undefined ? {} : { retirement }),
  };
}

// One list of the catalog: its query, and the failure prefix a user may read. The label names the provider and
// the list, never the request path or query.
interface CatalogList {
  readonly query: string;
  readonly label: ScrubbedText;
}

// A list apart from the chat list, and the kind of every model on it.
interface KindList extends CatalogList {
  readonly kind: ModelKind;
}

// The three lists that together are the catalog: chat (bare) first, then embeddings and rerank.
const CHAT_LIST: CatalogList = { query: "", label: ownText`OpenRouter models` };
const KIND_LISTS: readonly KindList[] = NON_CHAT_OUTPUTS.map(({ word, kind }) => ({
  query: `?output_modalities=${word}`,
  label: ownText`OpenRouter ${kind} models`,
  kind,
}));

interface CatalogFetchArgs {
  readonly dial: CatalogDial;
  readonly now: Clock;
  readonly baseUrl: string;
  /** Where a row this reader cannot read is reported; it never fails the list. */
  readonly warn: (message: ScrubbedText) => void;
}

async function fetchList(args: CatalogFetchArgs, list: CatalogList): Promise<ModelCatalogEntry[]> {
  const result = await fetchJson({
    fetch: args.dial.fetch,
    now: args.now,
    url: `${args.baseUrl.replace(TRAILING_SLASH_RE, "")}${MODELS_PATH}${list.query}`,
    secrets: NO_PROVIDER_SECRETS,
    label: list.label,
    wire: WIRE.openaiCompat,
    signal: args.dial.signal,
  });
  const listed = listEnvelopeOf(catalogSchema, result.json, list.label, NO_PROVIDER_SECRETS).data;
  const { rows: decoded, skipped } = decodeRows(listed, rowSchema);
  // The router's list is read keyless, so its report lines are scrubbed of credential shapes alone.
  const sink = { warn: args.warn, secrets: NO_PROVIDER_SECRETS };
  reportSkipped(sink, list.label, listed.length, skipped);
  const served = servedPaths(openRouterRow(), args.baseUrl);
  const rows = decoded.filter((row) => isServed(row, served));
  reportUnservedRows(
    sink,
    list.label,
    decoded.filter((row) => !isServed(row, served)).map((row) => row.id),
  );
  reportRefusedLimits(sink, list.label, [
    ...refusedLimits(listed, LIMIT_FIELDS),
    ...rows.flatMap((row) => {
      const cap = row.top_provider?.max_completion_tokens;
      return cap !== null && cap !== undefined && statedLimits(row.context_length, cap).output === undefined
        ? [`${row.id}: ${OUTPUT_CAP_FIELD.join(".")}`]
        : [];
    }),
  ]);
  reportUnknownModalities(sink, list.label, rows.flatMap(unknownModalitiesOf));
  reportNoPriceMarkers(
    sink,
    list.label,
    rows.filter((row) => statesNoPriceMarker(row.pricing)).map((row) => row.id),
  );
  reportUnreadPriceOverrides(
    sink,
    list.label,
    rows.flatMap((row) => {
      const { unread } = priceOverridesOf(row.pricing, discountScale(row.pricing));
      return unread === 0 ? [] : [{ row: row.id, count: unread }];
    }),
  );
  return rows.map(toEntry);
}

/** The catalog, `complete` when every list answered. The chat list is the catalog's spine: its failure throws.
 *  A failed embeddings or rerank list makes the answer `partial`, which the add dialog can still list and the
 *  catalog mirror refuses to hold. A row a list carries but the row schema cannot read costs that row alone: the
 *  rest of the list is kept, and the skip is reported through `warn`. */
export async function fetchOpenRouterCatalog(args: CatalogFetchArgs): Promise<MirrorFetch<ModelCatalogEntry[], ModelKind>> {
  // `allSettled` never rejects, so the kind lists in flight when the chat list throws leave no unhandled rejection.
  const kindLists = Promise.allSettled(KIND_LISTS.map((list) => fetchList(args, list)));
  const chat = await fetchList(args, CHAT_LIST);
  const kinds = await kindLists;
  // Dedupe by id in list order — a row present in two lists keeps its first (chat-list) entry.
  const byId = new Map<string, ModelCatalogEntry>();
  for (const entry of [chat, ...kinds.flatMap((kind) => (kind.status === "fulfilled" ? [kind.value] : []))].flat()) {
    byId.getOrInsert(entry.id, entry);
  }
  const entries = [...byId.values()];
  const failed = KIND_LISTS.flatMap((list, index) => {
    const answer = kinds[index];
    return answer?.status === "rejected" ? [{ kind: list.kind, reason: errorMessage(answer.reason) }] : [];
  });
  return failed.length === 0
    ? { complete: entries }
    : { partial: entries, reason: failed.map((list) => list.reason).join("; "), missing: failed.map((list) => list.kind) };
}

const upstreamSchema = z.looseObject({
  supported_parameters: z.array(z.string()),
  supports_tool_choice: z.looseObject({ required: z.boolean(), function: z.boolean(), none: z.boolean() }).nullable().optional(),
  supports_implicit_caching: z.boolean().nullable().optional(),
});

const upstreamListSchema = z.looseObject({ data: z.looseObject({ endpoints: z.array(upstreamSchema) }) });

const UPSTREAMS_LABEL = ownText`OpenRouter model endpoints`;
const UPSTREAMS_SEGMENT = "endpoints";

type UpstreamList = NonNullable<ModelCatalogEntry["upstreams"]>;
type Upstream = UpstreamList["endpoints"][number];

function toUpstream(raw: z.infer<typeof upstreamSchema>): Upstream {
  const choice = raw.supports_tool_choice;
  return {
    supportedParameters: raw.supported_parameters,
    ...(choice === null || choice === undefined ? {} : { toolChoice: { required: choice.required, named: choice.function, none: choice.none } }),
    ...(typeof raw.supports_implicit_caching === "boolean" ? { implicitCaching: raw.supports_implicit_caching } : {}),
  };
}

interface UpstreamFetchArgs extends CatalogFetchArgs {
  readonly scheduleTimeout: ScheduleOp;
}

/** What each upstream serving `model` states for itself: `GET /models/{author}/{slug}/endpoints`, bounded by
 *  {@link SERVER_READ_TIMEOUT_MS} and the caller's cancel. One upstream the schema cannot read fails the whole list,
 *  because a fold over the rest would claim what that upstream may refuse. */
export async function fetchOpenRouterUpstreams(args: UpstreamFetchArgs, model: string): Promise<UpstreamList> {
  const path = model.split("/").map(encodeURIComponent).join("/");
  const url = `${args.baseUrl.replace(TRAILING_SLASH_RE, "")}${MODELS_PATH}/${path}/${UPSTREAMS_SEGMENT}`;
  const deadline = deadlineSignal(args.dial.signal, SERVER_READ_TIMEOUT_MS, args.scheduleTimeout);
  try {
    const result = await fetchJson({
      fetch: args.dial.fetch,
      now: args.now,
      url,
      secrets: NO_PROVIDER_SECRETS,
      label: UPSTREAMS_LABEL,
      wire: WIRE.openaiCompat,
      signal: deadline.signal,
    });
    return { url, endpoints: upstreamListSchema.parse(result.json).data.endpoints.map(toUpstream) };
  } finally {
    deadline.dispose();
  }
}
