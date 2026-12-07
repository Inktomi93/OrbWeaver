// An OpenAI-compatible `GET /v1/models` — the list for a hosted `openai-compatible` row (the provider's
// fixed URL) or an `auth: endpoint` row (the CONNECTION's URL, fetched SERVER-SIDE because a browser cannot
// reach a user's loopback box). The generic list yields ids plus a window when the server reports one; a
// row whose folded `features.modelInfoApi` names a server's native API reads that beside the list for what
// the list lacks (D292): the window the server runs and the trained maximum, the model's kind and an embedder's
// measured width, whether it takes tools or an image, which forced tool choices the server honours, whether a
// trailing assistant row is continued, and the server's sampler defaults. Every native read is optional
// evidence: a server that does not answer it still lists, the reason goes to `warn`, and the facts stay unreported.

import type { ChatApi, EffortLevel, GenerationInputModality, ModelKind, Range, SamplerKnob, SamplingCapability } from "@orb/contracts/inference";
import {
  builtinProvider,
  DEFAULT_SAMPLER_KEYS,
  EFFORT_LEVELS,
  generationInputOf,
  parseModalities,
  primaryRoute,
  SAMPLER_KNOBS,
  samplingCapabilitySchema,
} from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { z } from "zod";
import { sameModel } from "#identity";
import { deadlineSignal } from "../backends/http/abort-flatten.ts";
import { authHeaders, fetchJson, openAiPath, SERVER_READ_TIMEOUT_MS, serverRootOf } from "../backends/http/fetch-json.ts";
import { MODELS_PATH } from "../backends/http/wire-literals.ts";
import { unpinnedWindowLine } from "../backends/wire/list-copy.ts";
import { decodeRows, reportSkipped } from "../backends/wire/list-rows.ts";
import { listEnvelopeOf } from "../backends/wire/model-listing.ts";
import { NANOGPT_SAMPLER_SPANS } from "../capability/sources/curated/hosted-routers.ts";
import type { EndpointFetchArgs } from "../contract/catalog.ts";
import { EFFORT_OFF } from "../contract/compose.ts";
import { assertNever, ProviderError } from "../contract/errors.ts";
import type { FetchJsonArgs, FetchJsonResult } from "../contract/http.ts";
import type { EndpointModel } from "../contract/runtime.ts";
import { listedIdSchema, serverDefaultValueSchema } from "../contract/runtime.ts";
import { LLAMA_CPP_ROUTER_ROLE, llamaCppPropsSchema } from "./llama-cpp-props.ts";
import type { LimitField, UnknownModalities } from "./rows.ts";
import { overWindowCaps, refusedLimits, reportRefusedLimits, reportUnknownModalities, retirementOf, STATED_DATE, STATED_LIMIT, statedLimits } from "./rows.ts";

// A window that is not a positive whole number states nothing: the row still lists, with its window assumed and the
// refused value named on the warn line.
const LISTED_WINDOW_FIELDS: readonly LimitField[] = [["max_model_len"], ["context_length"], ["max_context_length"]];
const rowSchema = z.looseObject({
  id: listedIdSchema,
  max_model_len: STATED_LIMIT,
  context_length: STATED_LIMIT,
  max_context_length: STATED_LIMIT,
  /** The day OpenAI shuts the model down; `null` when none is announced. */
  shutdown_date: STATED_DATE,
});
type RawRow = z.infer<typeof rowSchema>;

const listSchema = z.looseObject({ data: z.array(z.unknown()) });

function isProbeModel(args: EndpointFetchArgs, id: string): boolean {
  return args.probeModel !== undefined && sameModel(id, args.probeModel);
}

/** One read that loads nothing on the server, bounded by {@link SERVER_READ_TIMEOUT_MS} and the caller's cancel. */
async function boundedRead(args: EndpointFetchArgs, read: Omit<FetchJsonArgs, "fetch" | "secrets" | "signal" | "wire">): Promise<unknown> {
  const deadline = deadlineSignal(args.signal, SERVER_READ_TIMEOUT_MS, args.scheduleTimeout);
  try {
    return (await fetchJson({ ...read, wire: "openai-compat", fetch: args.fetch, secrets: args.secrets, signal: deadline.signal })).json;
  } finally {
    deadline.dispose();
  }
}

export async function fetchEndpointModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  if (args.modelInfoApi === "nanogpt") {
    return await fetchNanoGptModels(args);
  }
  if (args.modelInfoApi === "literouter") {
    return await fetchLiteRouterModels(args);
  }
  if (args.modelInfoApi === "deepseek") {
    return await fetchDeepSeekModels(args);
  }
  const listed = await boundedRead(args, {
    url: openAiPath(args.baseUrl, MODELS_PATH),
    headers: authHeaders(args.secret, args.headers),
    label: "endpoint models",
  });
  const listedRows = listEnvelopeOf(listSchema, listed, "endpoint models").data;
  const { rows: raw, skipped } = decodeRows(listedRows, rowSchema);
  reportSkipped(args.warn, "endpoint models", listedRows.length, skipped);
  reportRefusedLimits(args.warn, "endpoint models", refusedLimits(listedRows, LISTED_WINDOW_FIELDS));
  const rows = raw.map((row): EndpointModel => {
    const retirement = retirementOf(row.shutdown_date);
    return {
      id: row.id,
      contextLength: row.max_model_len ?? row.context_length ?? row.max_context_length ?? null,
      ...(retirement === undefined ? {} : { retirement }),
    };
  });
  switch (args.modelInfoApi) {
    case undefined:
      // No native API, so a model has nothing of its own to probe, and the one window the list states is the one
      // the server runs the model at on every route.
      return rows.map((row) => withStated(row, { embedInputTokens: listedWindow(row), ...(isProbeModel(args, row.id) ? { probed: true } : {}) }));
    case "ollama":
      return await withOllamaInfo(args, rows);
    case "llama-cpp":
      return await withLlamaCppInfo(args, raw, rows);
    case "koboldcpp":
      return await withKoboldCppInfo(args, rows);
    case "lm-studio":
      return await withLmStudioInfo(args, rows);
    default:
      return assertNever(args.modelInfoApi, "model info api");
  }
}

// ── hosted lists (NanoGPT, LiteRouter) ───────────────────────────────────────────────────────────────
// A hosted list states each model's facts as fields beside its id. Every field parses alone, so a value of the wrong
// shape states nothing and never takes its neighbours with it, and no single row fails the list. The one exception is
// the field that says whether a row is a chat model: a malformed one drops its row, so it never lists as chat.

const STATED_FLAG = z.boolean().optional().catch(undefined);
/** A flag whose absence is a statement: a capabilities block that leaves it out says the model lacks it. `null` marks a
 *  value of the wrong shape, which states nothing. */
const OMITTABLE_FLAG = z.boolean().nullable().optional().catch(null);

/** The tools a hosted list's row states through its tool flag: the model takes them where the flag is set, and takes
 *  none where the row's capabilities block leaves it unset, so a family row cannot claim tools the service will not
 *  carry. A row with no block, or a malformed flag, states nothing. */
function listedTools(block: object | undefined, flag: boolean | null | undefined, parallel: boolean): EndpointModel["tools"] {
  if (block === undefined || flag === null) {
    return;
  }
  return flag === true ? { parallel } : false;
}
const STATED_PRICE = z.number().nonnegative().nullable().optional().catch(undefined);
const STATED_TEXT = z.string().min(1).optional().catch(undefined);
/** A list of names; a member that is not a string is dropped, the rest kept. */
const STATED_NAMES = z
  .array(z.unknown())
  .transform((values) => values.filter((value): value is string => typeof value === "string"))
  .optional()
  .catch(undefined);

const PER_MILLION = 1_000_000;

// A listed price is the provider's data. Far above any hosted price (the dearest listed today is $120 per million
// output tokens), a figure past this is a list error, and an estimate from it would print a nonsense cost.
const MAX_LISTED_USD_PER_TOKEN = 0.01;

function plausiblePerToken(usd: number): number | undefined {
  return Number.isFinite(usd) && usd <= MAX_LISTED_USD_PER_TOKEN ? usd : undefined;
}

function plausiblePerMillion(perMillion: number | null | undefined): number | undefined {
  return perMillion === null || perMillion === undefined || plausiblePerToken(perMillion / PER_MILLION) === undefined ? undefined : perMillion;
}

const PER_THOUSAND = 1000;

function perMillionOfThousand(perThousand: number | null | undefined): number | undefined {
  return perThousand === null || perThousand === undefined ? undefined : plausiblePerMillion(perThousand * (PER_MILLION / PER_THOUSAND));
}

function listedPriceOf(
  promptPerMillion: number | null | undefined,
  completionPerMillion: number | null | undefined,
  cache: { readonly read?: number | undefined; readonly write?: number | undefined } = {},
): EndpointModel["pricing"] {
  const input = plausiblePerMillion(promptPerMillion);
  const output = plausiblePerMillion(completionPerMillion);
  // Half a price prices nothing: an estimate needs both rates, and a blank one is unpriced, never free.
  if (input === undefined || output === undefined) {
    return;
  }
  return {
    inputPerMTok: input,
    outputPerMTok: output,
    ...(cache.read === undefined ? {} : { cacheReadPerMTok: cache.read }),
    ...(cache.write === undefined ? {} : { cacheWritePerMTok: cache.write }),
  };
}

/** The modality words a row states that the closed modality tuple lacks, for each row that states any. The row mappers
 *  drop them with the rest of a list they cannot read, so the reader names them on the catalog warn line. */
function unknownInputWords<Row extends { readonly id: string }>(
  rows: readonly Row[],
  listedOf: (row: Row) => readonly string[] | undefined,
): UnknownModalities[] {
  return rows.flatMap((row) => {
    const words = [...new Set(parseModalities(listedOf(row)).unknown)];
    return words.length === 0 ? [] : [{ row: row.id, words }];
  });
}

/** What a turn may carry: the list's carriable modality names where it states known ones, else its image and video
 *  flags. */
function hostedInput(
  listed: readonly string[] | undefined,
  flags: { readonly vision?: boolean | undefined; readonly video?: boolean | undefined },
): GenerationInputModality[] | undefined {
  if (listed !== undefined) {
    const carriable = generationInputOf(parseModalities(listed).modalities);
    if (carriable.length > 0) {
      return carriable;
    }
  }
  if (flags.vision === undefined && flags.video === undefined) {
    return;
  }
  return modalitiesOf(flags);
}

/** A hosted list's rows the schema reads. A row it cannot read costs that row alone, and the skip is named on the warn
 *  line, as every list reader names one. */
async function hostedRows<T>(
  args: EndpointFetchArgs,
  read: { readonly path: string; readonly label: string; readonly limits?: { readonly window: LimitField; readonly output: LimitField } },
  schema: z.ZodType<T>,
): Promise<T[]> {
  const listed = await boundedRead(args, { url: openAiPath(args.baseUrl, read.path), headers: authHeaders(args.secret, args.headers), label: read.label });
  const raw = listEnvelopeOf(listSchema, listed, read.label).data;
  const { rows, skipped } = decodeRows(raw, schema);
  reportSkipped(args.warn, read.label, raw.length, skipped);
  if (read.limits !== undefined) {
    const { window, output } = read.limits;
    reportRefusedLimits(args.warn, read.label, [...refusedLimits(raw, [window, output]), ...overWindowCaps(raw, window, output)]);
  }
  return rows;
}

// ── NanoGPT ──────────────────────────────────────────────────────────────────────────────────────────

/** The detailed list's fields this reader keeps (docs.nano-gpt.com Models). */
const nanoGptRowSchema = z.looseObject({
  id: listedIdSchema,
  name: STATED_TEXT,
  /** The window shared by input and output; `null` when the service does not know it. */
  context_length: STATED_LIMIT,
  max_output_tokens: STATED_LIMIT,
  // The stated output kind decides chat, so a malformed one fails the row instead of stating nothing; absent stays chat.
  architecture: z
    .looseObject({
      input_modalities: STATED_NAMES,
      output_modalities: z
        .array(z.unknown())
        .transform((values) => values.filter((value): value is string => typeof value === "string"))
        .optional(),
    })
    .nullish(),
  capabilities: z
    .looseObject({
      vision: STATED_FLAG,
      video_input: STATED_FLAG,
      tool_calling: OMITTABLE_FLAG,
      parallel_tool_calls: STATED_FLAG,
      structured_output: STATED_FLAG,
      reasoning: STATED_FLAG,
    })
    .optional()
    .catch(undefined),
  /** USD per million tokens for `prompt` and `completion`; USD per thousand for the cache prices, absent when the model
   *  has none (the API reference's `ModelsResponse`). The price tiers above a context threshold are not read, so a
   *  long prompt's estimate uses the base price. */
  pricing: z
    .looseObject({ prompt: STATED_PRICE, completion: STATED_PRICE, cacheReadInputPer1kTokens: STATED_PRICE, cacheWriteInputPer1kTokens: STATED_PRICE })
    .optional()
    .catch(undefined),
  /** The effort words the model takes; the service refuses any other with a 400 before the turn runs. */
  reasoning_efforts: STATED_NAMES,
  /** The samplers the model's automatic routes take. Only a `declared` status carries the list; `partial` and `unknown`
   *  do not mean unsupported. `constraints` holds a stated span per parameter. */
  sampling_parameters: z
    .looseObject({
      status: STATED_TEXT,
      supported_parameters: STATED_NAMES,
      constraints: z
        .record(
          z.string(),
          z
            .looseObject({ minimum: z.number().optional().catch(undefined), maximum: z.number().optional().catch(undefined) })
            .optional()
            .catch(undefined),
        )
        .optional()
        .catch(undefined),
    })
    .optional()
    .catch(undefined),
  /** The day the model retires and the model the service names to move to; both `null` on a model with none announced. */
  retirement_date: STATED_DATE,
  successor: STATED_TEXT,
  /** `false` on a paused entry, which answers every request 503; an active row may omit it (docs.nano-gpt.com Models). */
  available: STATED_FLAG,
});
type NanoGptRow = z.infer<typeof nanoGptRowSchema>;

export const NANOGPT_DETAILED_PATH = "/models?detailed=true";
const TEXT_OUTPUT = "text";

/** The embedding list's fields this reader keeps (docs.nano-gpt.com Embedding Models): `dimensions` is the default
 *  width the route returns when a request names none, `max_tokens` the longest input, and `supports_dimensions`
 *  whether a request may name a smaller width. `max_inputs`, the most inputs one request takes, is on the live list
 *  though the page omits it. */
const nanoGptEmbedderSchema = z.looseObject({
  id: listedIdSchema,
  name: STATED_TEXT,
  dimensions: STATED_LIMIT,
  max_tokens: STATED_LIMIT,
  max_inputs: STATED_LIMIT,
  supports_dimensions: STATED_FLAG,
  pricing: z.looseObject({ per_million_tokens: STATED_PRICE }).optional().catch(undefined),
});

/** The rerank list's fields this reader keeps (the Rerank page): `max_tokens` bounds one query and document pair. */
const nanoGptRerankerSchema = z.looseObject({
  id: listedIdSchema,
  name: STATED_TEXT,
  max_tokens: STATED_LIMIT,
  pricing: z.looseObject({ per_million_tokens: STATED_PRICE }).optional().catch(undefined),
});

const NANOGPT_EMBEDDING_PATH = "/embedding-models";
const NANOGPT_RERANK_PATH = "/rerank-models";

/** The detailed list read in place of the bare one, which carries ids only, then the embedding and rerank lists, which
 *  sit outside it. A `null` limit states nothing, so the capability keeps that limit marked assumed. A row whose stated
 *  output has no text is not a chat model, and a paused row is not listed. A side list that fails drops its own models
 *  and never the chat list. */
async function fetchNanoGptModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const rows = await hostedRows(
    args,
    { path: NANOGPT_DETAILED_PATH, label: "NanoGPT models", limits: { window: ["context_length"], output: ["max_output_tokens"] } },
    nanoGptRowSchema,
  );
  reportUnknownModalities(
    args.warn,
    "NanoGPT models",
    unknownInputWords(rows, (row) => row.architecture?.input_modalities),
  );
  const embedders = await nativeRead(args, () => hostedRows(args, { path: NANOGPT_EMBEDDING_PATH, label: "NanoGPT embedding models" }, nanoGptEmbedderSchema));
  const rerankers = await nativeRead(args, () => hostedRows(args, { path: NANOGPT_RERANK_PATH, label: "NanoGPT rerank models" }, nanoGptRerankerSchema));
  return [
    ...rows.filter((row) => row.available !== false && (row.architecture?.output_modalities?.includes(TEXT_OUTPUT) ?? true)).map(nanoGptModel),
    ...(embedders ?? []).map((row) =>
      withStated(
        { id: row.id, contextLength: null },
        {
          kind: "embedding",
          name: row.name,
          embeddingDims: row.dimensions ?? undefined,
          embedInputTokens: row.max_tokens ?? undefined,
          embedMaxInputs: row.max_inputs ?? undefined,
          embedTruncatable: row.supports_dimensions,
          pricing: listedPriceOf(row.pricing?.per_million_tokens, undefined),
          probed: true,
        },
      ),
    ),
    ...(rerankers ?? []).map((row) =>
      withStated(
        { id: row.id, contextLength: null },
        {
          kind: "rerank",
          name: row.name,
          rerankInputTokens: row.max_tokens ?? undefined,
          pricing: listedPriceOf(row.pricing?.per_million_tokens, undefined),
          probed: true,
        },
      ),
    ),
  ];
}

// The levels a thinker's list names, and whether `none` turns its thinking off (NanoGPT's DeepSeek Harness page: "its
// `reasoning_efforts` list for the reasoning levels. NanoGPT's `none` effort maps to the Off level"). A model whose list
// names `none` starts with thinking off when the request names no effort (Extended Thinking page; probed on
// `deepseek/deepseek-v4-flash-latest` and `minimax/minimax-m3`, `docs/law/nanogpt-api-surface.md`). A list without it
// names a model that always thinks, so its default is on.
function nanoGptThinking(row: NanoGptRow): EndpointModel["thinking"] {
  const efforts = row.reasoning_efforts;
  if (efforts === undefined) {
    return;
  }
  const levels = EFFORT_LEVELS.filter((level) => efforts.includes(level));
  if (levels.length === 0) {
    return;
  }
  const switchable = efforts.includes(EFFORT_OFF);
  return { values: [...levels, ...(switchable ? [false] : [])], default: !switchable };
}

const NANOGPT_DECLARED = "declared";
const NANOGPT_PROVIDER = builtinProvider("nanogpt");
/** Each sampler knob under the name NanoGPT's list and request spell it: the row's own spellings over the shared ones. */
const NANOGPT_SAMPLER_NAMES: Readonly<Record<SamplerKnob, string>> = {
  ...DEFAULT_SAMPLER_KEYS,
  ...(NANOGPT_PROVIDER === undefined ? {} : primaryRoute(NANOGPT_PROVIDER).features?.samplerKeys),
};

/** The span a sampler runs at: the list's stated bound where it states one, else the curated span. */
function statedSpan(span: Range, stated: { readonly minimum?: number | undefined; readonly maximum?: number | undefined } | undefined): Range {
  return { min: stated?.minimum ?? span.min, max: stated?.maximum ?? span.max };
}

const NANOGPT_SPANS: SamplingCapability = NANOGPT_SAMPLER_SPANS;

/** The samplers a `declared` row names, each at its stated or curated span. A row with any other status, or no list,
 *  states none, and the curated row offers every sampler the chat page names. A stated span the capability cannot hold
 *  (a minimum above its maximum) states nothing, so the curated row stands. */
function nanoGptSampling(row: NanoGptRow): EndpointModel["sampling"] {
  const declared = row.sampling_parameters;
  const names = declared?.supported_parameters;
  if (declared?.status !== NANOGPT_DECLARED || names === undefined) {
    return;
  }
  const knobs = SAMPLER_KNOBS.flatMap((knob) => {
    const span = NANOGPT_SPANS[knob];
    const name = NANOGPT_SAMPLER_NAMES[knob];
    if (span === undefined || !names.includes(name)) {
      return [];
    }
    return [[knob, typeof span === "boolean" ? span : statedSpan(span, declared.constraints?.[name])] as const];
  });
  const sampling = samplingCapabilitySchema.safeParse(Object.fromEntries(knobs));
  return sampling.success ? sampling.data : undefined;
}

function nanoGptModel(row: NanoGptRow): EndpointModel {
  const flags = row.capabilities;
  const limits = statedLimits(row.context_length, row.max_output_tokens);
  return withStated(
    { id: row.id, contextLength: limits.window },
    {
      kind: "generation",
      name: row.name,
      maxCompletionTokens: limits.output,
      input: hostedInput(row.architecture?.input_modalities, { vision: flags?.vision, video: flags?.video_input }),
      tools: listedTools(flags, flags?.tool_calling, flags?.parallel_tool_calls === true),
      structured: flags?.structured_output,
      thinks: flags?.reasoning === true ? true : undefined,
      thinking: flags?.reasoning === true ? nanoGptThinking(row) : undefined,
      sampling: nanoGptSampling(row),
      pricing: listedPriceOf(row.pricing?.prompt, row.pricing?.completion, {
        read: perMillionOfThousand(row.pricing?.cacheReadInputPer1kTokens),
        write: perMillionOfThousand(row.pricing?.cacheWriteInputPer1kTokens),
      }),
      retirement: retirementOf(row.retirement_date, row.successor),
      // A hosted list has no per-model probe: every fact it holds is in this read.
      probed: true,
    },
  );
}

// ── LiteRouter ───────────────────────────────────────────────────────────────────────────────────────

/** The served window per `variant`, from LiteRouter's Model naming page (docs.literouter.com/model-naming): the
 *  native window for `full-context`, `metered:full-context` and `payg`; an approximate input budget for the named
 *  budgets, and 5,000 tokens for `free`, each still bounded by the native window. The plain and `metered` variants run
 *  the account's chat-memory setting, which no read states, so they are absent here and stay assumed, as does any
 *  variant this table does not name. */
const LITEROUTER_VARIANT_WINDOWS: Readonly<Record<string, number | "native">> = {
  "full-context": "native",
  "metered:full-context": "native",
  payg: "native",
  "32k-context": 32_000,
  "64k-context": 64_000,
  "128k-context": 128_000,
  "256k-context": 256_000,
  free: 5000,
};

/** The list's model types this reader keeps: a chat model, and an image model, which answers on the row's image host
 *  (the Image Generation page). */
const LITEROUTER_CHAT_TYPE = "chat";
const LITEROUTER_IMAGE_TYPE = "image";

const literouterRowSchema = z.looseObject({
  id: listedIdSchema,
  display_name: STATED_TEXT,
  // The type decides what the model is, so only a stated chat or image type parses; a missing or malformed one drops
  // the row.
  type: z.enum([LITEROUTER_CHAT_TYPE, LITEROUTER_IMAGE_TYPE]),
  variant: STATED_TEXT,
  /** The model's native window, whatever the variant serves. */
  context_window: STATED_LIMIT,
  max_output_tokens: STATED_LIMIT,
  input_modalities: STATED_NAMES,
  /** The request fields the model takes; the chat route accepts any field silently, so this is the only word on which
   *  samplers it honours. */
  supported_parameters: STATED_NAMES,
  capabilities: z
    .looseObject({ tools: OMITTABLE_FLAG, reasoning: STATED_FLAG, vision: STATED_FLAG, video: STATED_FLAG, structured_output: STATED_FLAG })
    .optional()
    .catch(undefined),
  /** What a `:payg` id bills, in USD per million tokens; absent on every other variant, which bills credits per request
   *  step (`model_cost`) and not per token. `price_usd_per_1m` beside it is the upstream's list price, not this bill. */
  payg_usd_per_1m: z.looseObject({ input: STATED_PRICE, output: STATED_PRICE, cache_read: STATED_PRICE }).optional().catch(undefined),
  /** The lowest plan that serves the model (`basic` up to `ultimate`); the list carries every model whatever the plan. */
  minimum_tier: STATED_TEXT,
  /** Each capability's status: `supported`, `unsupported`, `unknown`, or for reasoning `reasoning_hidden`, a model that
   *  thinks and returns none of it. */
  capability_details: z
    .looseObject({ reasoning: z.looseObject({ status: STATED_TEXT }).optional().catch(undefined) })
    .optional()
    .catch(undefined),
  /** Each route's status for the model: `supported` is native; `converted` and `unknown` answer through a lossy
   *  translation, as does a route the row leaves out (`docs/law/literouter-api-surface.md`, Probe log). */
  endpoints: z
    .record(z.string(), z.looseObject({ status: STATED_TEXT }).optional().catch(undefined))
    .optional()
    .catch(undefined),
});
type LiteRouterRow = z.infer<typeof literouterRowSchema>;

/** The list's route keys, as the chat api each names. */
const LITEROUTER_ENDPOINT_APIS: Readonly<Record<string, ChatApi>> = {
  chat_completions: "chat-completions",
  responses: "responses",
  messages: "anthropic-messages",
  generate_content: "google-generative-ai",
};
/** The route status that says the model is served natively. */
const LITEROUTER_NATIVE = "supported";

/** The apis the row marks native for the model. */
function literouterServedApis(row: LiteRouterRow): ChatApi[] {
  return Object.entries(row.endpoints ?? {}).flatMap(([key, endpoint]) => {
    const api = LITEROUTER_ENDPOINT_APIS[key];
    return api !== undefined && endpoint?.status === LITEROUTER_NATIVE ? [api] : [];
  });
}

/** The reasoning status of a model whose thinking the reply shows. */
const REASONING_SUPPORTED = "supported";
/** The request field that carries an effort word, as `supported_parameters` names it. */
const EFFORT_PARAMETER = "reasoning_effort";
/** The effort words a `supported` row takes. Live, every word from `minimal` to `max` answered with visible thinking and
 *  `none` turned it off on a Claude and a DeepSeek id, but no reply showed a deeper level for a higher word, so only the
 *  words the field's OpenAI spelling defines are offered (`docs/law/literouter-api-surface.md`). */
const LITEROUTER_EFFORTS = ["low", "medium", "high"] as const satisfies readonly EffortLevel[];

async function fetchLiteRouterModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const rows = await hostedRows(
    args,
    { path: MODELS_PATH, label: "LiteRouter models", limits: { window: ["context_window"], output: ["max_output_tokens"] } },
    literouterRowSchema,
  );
  reportUnknownModalities(
    args.warn,
    "LiteRouter models",
    unknownInputWords(rows, (row) => row.input_modalities),
  );
  return rows.map((row) => (row.type === LITEROUTER_IMAGE_TYPE ? literouterImageModel(row) : literouterModel(row)));
}

// An image model takes a text prompt and returns one picture; the list states neither a window nor a price for it.
function literouterImageModel(row: LiteRouterRow): EndpointModel {
  return withStated({ id: row.id, contextLength: null }, { kind: "generation", name: row.display_name, input: ["text"], output: ["image"], probed: true });
}

function literouterWindow(row: LiteRouterRow, native: number | null): number | null {
  const served = row.variant === undefined ? undefined : LITEROUTER_VARIANT_WINDOWS[row.variant];
  if (served === undefined) {
    return null;
  }
  if (served === "native") {
    return native;
  }
  return native === null ? served : Math.min(served, native);
}

/** The effort words a thinker whose row lists the effort field takes, with `none` turning thinking off. Whether an omitted
 *  word thinks is the upstream's: live, a Claude id did not think and a DeepSeek id did, and the list says neither, so no
 *  default is stated. */
function literouterThinking(row: LiteRouterRow): EndpointModel["thinking"] {
  return row.supported_parameters?.includes(EFFORT_PARAMETER) === true ? { values: [...LITEROUTER_EFFORTS, false] } : undefined;
}

function literouterModel(row: LiteRouterRow): EndpointModel {
  const flags = row.capabilities;
  const limits = statedLimits(row.context_window, row.max_output_tokens);
  // `capabilities.reasoning` is also true on a `reasoning_hidden` row, whose thinking no reply carries.
  const thinks = row.capability_details?.reasoning?.status === REASONING_SUPPORTED;
  return withStated(
    { id: row.id, contextLength: literouterWindow(row, limits.window) },
    {
      kind: "generation",
      name: row.display_name,
      // The native window bounds whatever window the connection runs at, the assumed chat-memory one included.
      contextTrained: limits.window ?? undefined,
      maxCompletionTokens: limits.output,
      input: hostedInput(row.input_modalities, { vision: flags?.vision, video: flags?.video }),
      tools: listedTools(flags, flags?.tools, false),
      structured: flags?.structured_output,
      thinks: thinks ? true : undefined,
      thinking: thinks ? literouterThinking(row) : undefined,
      // A credit step has no fixed dollar value (plan credits are prepaid by the day), so only a `:payg` id is priced, and a
      // user who wants an estimate for another id declares the price on the connection.
      pricing: listedPriceOf(row.payg_usd_per_1m?.input, row.payg_usd_per_1m?.output, { read: row.payg_usd_per_1m?.cache_read ?? undefined }),
      supportedParameters: row.supported_parameters,
      minimumPlan: row.minimum_tier,
      servedApis: literouterServedApis(row),
      probed: true,
    },
  );
}

// ── DeepSeek ─────────────────────────────────────────────────────────────────────────────────────────

/** The live list's fields this reader keeps (api-docs.deepseek.com Models list, live 2026-11-16): the window and
 *  output cap the service runs, what each model takes as input, and the effort levels its `reasoning_effort`
 *  accepts. `api_capabilities` describes the Anthropic route and stays a loose unknown. */
const deepseekRowSchema = z.looseObject({
  id: listedIdSchema,
  name: STATED_TEXT,
  context_window: STATED_LIMIT,
  max_output_tokens: STATED_LIMIT,
  input_modalities: STATED_NAMES,
  effort: z.looseObject({ supported_levels: STATED_NAMES, default_level: STATED_TEXT }).optional().catch(undefined),
});
type DeepSeekRow = z.infer<typeof deepseekRowSchema>;

/** The effort words the model states, and whether thinking is switchable: `reasoning_effort: "none"` is the off
 *  (Thinking Mode guide; measured 2026-11-16 — no `reasoning_content` came back), so `false` is always among the
 *  values and this reader never states a mandatory thinker. */
function deepseekThinking(row: DeepSeekRow): EndpointModel["thinking"] {
  const stated = row.effort?.supported_levels;
  if (stated === undefined) {
    return;
  }
  const levels = EFFORT_LEVELS.filter((level) => stated.includes(level));
  if (levels.length === 0) {
    return;
  }
  return { values: [...levels, false], default: row.effort?.default_level ?? true };
}

async function fetchDeepSeekModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const rows = await hostedRows(
    args,
    { path: MODELS_PATH, label: "DeepSeek models", limits: { window: ["context_window"], output: ["max_output_tokens"] } },
    deepseekRowSchema,
  );
  reportUnknownModalities(
    args.warn,
    "DeepSeek models",
    unknownInputWords(rows, (row) => row.input_modalities),
  );
  return rows.map((row) => {
    const limits = statedLimits(row.context_window, row.max_output_tokens);
    const thinks = row.effort !== undefined;
    return withStated(
      { id: row.id, contextLength: limits.window },
      {
        kind: "generation",
        name: row.name,
        // The hosted service runs every model at its stated window; there is nothing above it to clamp to.
        contextTrained: limits.window ?? undefined,
        maxCompletionTokens: limits.output,
        input: hostedInput(row.input_modalities, {}),
        thinks: thinks ? true : undefined,
        thinking: thinks ? deepseekThinking(row) : undefined,
        probed: true,
      },
    );
  });
}

// ── shared ───────────────────────────────────────────────────────────────────────────────────────────

type NativeRead = (path: string, body?: unknown) => Promise<unknown>;

function nativeReader(args: EndpointFetchArgs): NativeRead {
  const root = serverRootOf(args.baseUrl);
  const headers = authHeaders(args.secret, args.headers);
  return (path, body) =>
    boundedRead(args, {
      url: `${root}${path}`,
      ...(body === undefined ? {} : { method: "POST" as const, body }),
      headers,
      label: `${args.modelInfoApi ?? "endpoint"} ${path}`,
    });
}

/** A native request whose STATUS is the answer (a 501 refusal, a 400 naming the missing field), so a non-2xx,
 *  a redirect and a body that is not JSON are returned rather than thrown. Only a server that does not answer
 *  at all throws. Every caller reads the status or a zod `safeParse` of `json`. */
async function probeNative(args: EndpointFetchArgs, path: string, body: unknown): Promise<FetchJsonResult> {
  const deadline = deadlineSignal(args.signal, MODEL_PROBE_TIMEOUT_MS, args.scheduleTimeout);
  try {
    return await fetchJson({
      fetch: args.fetch,
      url: `${serverRootOf(args.baseUrl)}${path}`,
      method: "POST",
      headers: authHeaders(args.secret, args.headers),
      body,
      secrets: args.secrets,
      signal: deadline.signal,
      wire: "openai-compat",
      label: `${args.modelInfoApi ?? "endpoint"} ${path}`,
      answerAnyStatus: true,
    });
  } finally {
    deadline.dispose();
  }
}

/** The bound on a probe that may load or wake the model to answer (a render, an embedding, a rerank). */
const MODEL_PROBE_TIMEOUT_MS = 120_000;
/** A trailing assistant row the server continues renders with this text as the prompt's last. */
const PREFILL_MARK = "PREFILLMARK";
const OPENAI_EMBEDDINGS_PATH = "/v1/embeddings";

/** What the per-model probes send. */
const LOCAL_SERVER_PROBES = {
  prefillMessages: [
    { role: "user", content: "hi" },
    { role: "assistant", content: PREFILL_MARK },
  ],
  embedInput: "a",
} as const;

/** Whether a rendered prompt leaves the trailing assistant row open (the server continues it). */
function prefillOf(rendered: unknown): EndpointModel["prefill"] {
  if (typeof rendered !== "string") {
    return;
  }
  return rendered.trimEnd().endsWith(PREFILL_MARK) ? "deliver" : "none";
}

const embeddingResponseSchema = z.looseObject({ data: z.array(z.looseObject({ embedding: z.array(z.number()) })).min(1) });

/** An embedder's width, measured: the length of the vector it returns (a server's `n_embd` is the hidden size). */
async function measuredWidth(args: EndpointFetchArgs, model: string): Promise<number | undefined> {
  const answer = await probeNative(args, OPENAI_EMBEDDINGS_PATH, { model, input: LOCAL_SERVER_PROBES.embedInput });
  const parsed = embeddingResponseSchema.safeParse(answer.json);
  const width = parsed.success ? parsed.data.data[0]?.embedding.length : undefined;
  return width === undefined || width === 0 ? undefined : width;
}

/** One native read. A server that does not answer it (an older build, a proxy exposing only `/v1`) still
 *  lists its models; the reason goes to the warn sink and the facts stay unreported. */
async function nativeRead<T>(args: EndpointFetchArgs, run: () => Promise<T>): Promise<T | null> {
  // the native read is optional evidence beside a list that already answered; the failure goes to `args.warn`,
  // which both builders (`warmEndpoint` in index.ts, `endpointListing` in listing.ts) wire to the structured warn line, and the facts degrade to "not reported", which the capability marks assumed.
  // Ends if a caller needs the native facts to list a model, or builds EndpointFetchArgs without `warn`.
  try {
    return await run();
  } catch (err) {
    args.warn?.(`${args.modelInfoApi ?? "endpoint"} model info unavailable: ${errorMessage(err)}`);
    return null;
  }
}

const VERSION_RE = /\d+(?:\.\d+)*/u;

function versionParts(version: string): number[] | undefined {
  const match = VERSION_RE.exec(version);
  return match === null ? undefined : match[0].split(".").map((part) => Number.parseInt(part, 10));
}

/** A dotted version at or past a floor, by numeric segment; `undefined` when the string carries no number. */
function versionAtLeast(version: string | undefined, floor: string): boolean | undefined {
  const parts = version === undefined ? undefined : versionParts(version);
  const floorParts = versionParts(floor) ?? [];
  if (parts === undefined) {
    return;
  }
  for (const [index, floorPart] of floorParts.entries()) {
    const part = parts[index] ?? 0;
    if (part !== floorPart) {
      return part > floorPart;
    }
  }
  return true;
}

function listedWindow(row: Pick<EndpointModel, "contextLength">): number | undefined {
  const parsed = POSITIVE_INT.safeParse(row.contextLength);
  return parsed.success ? parsed.data : undefined;
}

function withStated(row: EndpointModel, facts: Partial<EndpointModel>): EndpointModel {
  const stated = Object.fromEntries(Object.entries(facts).filter(([, value]) => value !== undefined && value !== null));
  return { ...row, ...stated, contextLength: row.contextLength ?? facts.contextLength ?? null };
}

// ── Ollama ───────────────────────────────────────────────────────────────────────────────────────────
const ollamaPsSchema = z.looseObject({
  models: z.array(z.looseObject({ name: z.string(), model: z.string().optional(), context_length: z.number().int().positive().optional() })),
});
const ollamaShowSchema = z.looseObject({
  parameters: z.string().optional(),
  model_info: z.record(z.string(), z.unknown()).nullable().optional(),
  /** `completion` · `tools` · `vision` · `embedding` · `insert` · `thinking` and newer members; absent on an older build. */
  capabilities: z.array(z.string()).optional(),
  /** What `think` takes for this model and what an omitted one runs (types/model/thinking.go); absent ⇒ unknown. */
  thinking: z
    .looseObject({ values: z.array(z.unknown()), default: z.unknown() })
    .nullable()
    .optional(),
});
const ollamaVersionSchema = z.looseObject({ version: z.string() });

/** A Modelfile `PARAMETER num_ctx N` line as `ollama show` prints it in `parameters`. */
const NUM_CTX_RE = /^num_ctx\s+(\d+)\s*$/mu;
/** `model_info` keys are prefixed with the architecture (`nomic-bert.embedding_length`). */
const EMBEDDING_LENGTH_SUFFIX = ".embedding_length";
const CONTEXT_LENGTH_SUFFIX = ".context_length";
/** The `model_info` key naming the architecture whose prefix the model's own keys carry. */
const ARCHITECTURE_KEY = "general.architecture";
/** The release that added JSON-schema constrained output to the chat and OpenAI-compatible endpoints. */
const OLLAMA_STRUCTURED_FLOOR = "0.5.0";
/** The release that picks the default window from VRAM: 4096 below 24 GiB, 32768 to 48 GiB, 262144 above
 *  (docs.ollama.com/context-length). Its lowest tier is the floor from this release on. */
const OLLAMA_VRAM_TIERS_RELEASE = "0.15.5";
const OLLAMA_VRAM_TIERS_FLOOR = 4096;
/** The default every earlier release shipped with at its lowest. */
const OLLAMA_LEGACY_FLOOR = 2048;

/** Ollama's `/v1/models` carries ids only. Its native API states the Modelfile's `num_ctx`, an embedder's
 *  width, and the model's capabilities. `/v1/chat/completions` takes no window knob: it runs the Modelfile's
 *  `num_ctx`, else the server default, and silently drops the oldest messages that do not fit (the rig lost a
 *  fact the history fit had kept). So a pinned `num_ctx` is the window. The trained maximum (`<arch>.context_length`) is not,
 *  and neither is the loaded runner's (`/api/ps`): another client may have loaded it with its own `num_ctx`, and
 *  the next `/v1` request reloads it at the default. An unpinned model states no window and carries the lowest
 *  default the version can have, lowered by a smaller loaded runner, for the capability to assume. */
async function withOllamaInfo(args: EndpointFetchArgs, rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const version = await nativeRead(args, () => read("/api/version").then((json) => ollamaVersionSchema.parse(json).version));
  const structured = versionAtLeast(version ?? undefined, OLLAMA_STRUCTURED_FLOOR);
  const defaultFloor = versionAtLeast(version ?? undefined, OLLAMA_VRAM_TIERS_RELEASE) === true ? OLLAMA_VRAM_TIERS_FLOOR : OLLAMA_LEGACY_FLOOR;
  const loaded = await nativeRead(args, () => read("/api/ps").then((json) => ollamaPsSchema.parse(json).models));
  const out: EndpointModel[] = [];
  for (const row of rows) {
    const { show, answered } = await ollamaShowRead(args, row.id);
    const loadedContext = loaded?.find((model) => model.name === row.id || model.model === row.id)?.context_length;
    const contextFloor = Math.min(defaultFloor, loadedContext ?? defaultFloor);
    const listed = withStated(row, { ...ollamaShowFacts(args, row.id, show, contextFloor), structured });
    // Only `/api/show` says what a model is: one it did not answer for stays unprobed, so the next warm asks again.
    out.push(isProbeModel(args, row.id) && answered ? withStated(listed, await ollamaModelFacts(args, listed)) : listed);
  }
  return out;
}

function readOllamaShow(args: EndpointFetchArgs, model: string): Promise<z.infer<typeof ollamaShowSchema>> {
  return nativeReader(args)("/api/show", { model }).then((json) => ollamaShowSchema.parse(json));
}

/** `/api/show` for one model. An error status (a proxy exposing only `/v1`, a model it will not describe) is the
 *  server's answer and states nothing, as llama.cpp's probe status is; only a server that did not answer at all
 *  leaves `answered` false, so the model is asked again. */
async function ollamaShowRead(
  args: EndpointFetchArgs,
  model: string,
): Promise<{ readonly show: z.infer<typeof ollamaShowSchema> | null; readonly answered: boolean }> {
  let refused = false;
  const show = await nativeRead(args, () =>
    readOllamaShow(args, model).catch((err: unknown) => {
      refused = err instanceof ProviderError && err.apiErrorStatus !== undefined;
      throw err;
    }),
  );
  return { show, answered: show !== null || refused };
}

/** What `/api/show` states about one model, or the window floor alone where it did not answer. */
function ollamaShowFacts(args: EndpointFetchArgs, model: string, show: z.infer<typeof ollamaShowSchema> | null, contextFloor: number): Partial<EndpointModel> {
  const facts = ollamaFacts(args, model, show, contextFloor);
  return { ...facts, serverDefaults: ollamaParameters(show?.parameters), ...(facts.kind === "generation" ? { toolChoice: OLLAMA_TOOL_CHOICE } : {}) };
}

/** The facts only a render answers: whether a chat model continues a trailing assistant row. */
async function ollamaModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  const prefill = row.kind === "generation" ? await nativeRead(args, () => ollamaPrefill(args, row.id)) : undefined;
  return { prefill: prefill ?? undefined, probed: true };
}

/** A listed model's own facts on its first resolve. A model that states no kind may be one whose `/api/show` did not
 *  answer the list read, so it is asked again; until the server answers, even with an error, the model stays unprobed. */
async function ollamaLateFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  if (row.kind !== undefined) {
    return await ollamaModelFacts(args, row);
  }
  const { show, answered } = await ollamaShowRead(args, row.id);
  if (show === null) {
    return answered ? await ollamaModelFacts(args, row) : {};
  }
  const shown = ollamaShowFacts(args, row.id, show, row.contextFloor ?? OLLAMA_LEGACY_FLOOR);
  return { ...shown, ...(await ollamaModelFacts(args, withStated(row, shown))) };
}

/** Neither chat route takes `tool_choice` or `parallel_tool_calls` (`openai.go` ChatCompletionRequest has no such
 *  field; `/api/chat` neither), so no choice, `none` included, and no parallel switch reaches the model. */
const OLLAMA_TOOL_CHOICE = { required: false, named: false, none: false, parallel: false } as const;

const ollamaRenderSchema = z.looseObject({ ["_debug_info"]: z.looseObject({ ["rendered_template"]: z.string() }) });

/** `_debug_render_only` renders the model's template over the messages and generates nothing. Non-streaming:
 *  only that reply carries `_debug_info`. A model in the server's native mode is loaded to render. */
async function ollamaPrefill(args: EndpointFetchArgs, model: string): Promise<EndpointModel["prefill"]> {
  const answer = await probeNative(args, "/api/chat", {
    model,
    messages: LOCAL_SERVER_PROBES.prefillMessages,
    stream: false,
    ["_debug_render_only"]: true,
    // The render loads the model before it checks render-only; release it at once rather than hold the slot.
    ["keep_alive"]: 0,
  });
  const parsed = ollamaRenderSchema.safeParse(answer.json);
  return parsed.success ? prefillOf(parsed.data._debug_info.rendered_template) : undefined;
}

/** A Modelfile `PARAMETER` line as `/api/show` prints it: the key, spaces, the value. */
const PARAMETER_LINE_RE = /^(?<key>\S+)\s+(?<value>\S.*)$/u;
const QUOTED_RE = /^"(?<inner>.*)"$/su;

/** The Modelfile's `PARAMETER` lines as the server's sampler defaults: numbers as numbers, a repeated key
 *  (`stop`) as a list. */
function ollamaParameters(parameters: string | undefined): EndpointModel["serverDefaults"] {
  const out: Record<string, number | string | string[]> = {};
  for (const line of parameters?.split("\n") ?? []) {
    const match = PARAMETER_LINE_RE.exec(line.trim());
    if (match?.groups?.["key"] === undefined || match.groups["value"] === undefined) {
      continue;
    }
    const { key, value } = match.groups;
    const text = QUOTED_RE.exec(value)?.groups?.["inner"] ?? value;
    const prior = out[key];
    if (prior !== undefined) {
      out[key] = [...(Array.isArray(prior) ? prior : [String(prior)]), text];
      continue;
    }
    const number = Number(text);
    out[key] = QUOTED_RE.test(value) || text === "" || Number.isNaN(number) ? text : number;
  }
  return Object.keys(out).length === 0 ? undefined : out;
}

const POSITIVE_INT = z.number().int().positive();

function ollamaKind(capabilities: readonly string[] | undefined): ModelKind | undefined {
  if (capabilities === undefined) {
    return;
  }
  if (capabilities.includes("embedding")) {
    return "embedding";
  }
  return capabilities.includes("completion") ? "generation" : undefined;
}

/** The model's trained maximum (`<arch>.context_length`), where `/api/show` states one. A multimodal model carries
 *  more than one `*.context_length` (a vision tower beside the text model), so the key under the model's own
 *  `general.architecture` wins; only a model that names none falls back to the first match. */
function ollamaTrainedWindow(show: z.infer<typeof ollamaShowSchema> | null): number | undefined {
  const info = show?.model_info ?? {};
  const architecture = info[ARCHITECTURE_KEY];
  const own = typeof architecture === "string" ? info[`${architecture}${CONTEXT_LENGTH_SUFFIX}`] : undefined;
  const trained = own ?? Object.entries(info).find(([key]) => key.endsWith(CONTEXT_LENGTH_SUFFIX))?.[1];
  const parsed = POSITIVE_INT.safeParse(trained);
  return parsed.success ? parsed.data : undefined;
}

// Ollama clamps `num_ctx` to the trained maximum when it loads the runner, so neither a pin nor the default
// floor can be a window above it. A pin of zero is no window: the model reads as unpinned and the warn line names it.
function ollamaWindow(
  args: EndpointFetchArgs,
  model: string,
  show: z.infer<typeof ollamaShowSchema> | null,
  contextFloor: number,
): Pick<EndpointModel, "contextLength" | "contextFloor" | "contextTrained"> {
  const stated = ollamaTrainedWindow(show);
  const trained = stated ?? Number.POSITIVE_INFINITY;
  const pinText = show?.parameters === undefined ? undefined : NUM_CTX_RE.exec(show.parameters)?.[1];
  const pinned = pinText === undefined ? undefined : Number.parseInt(pinText, 10);
  if (pinned === 0) {
    args.warn?.(unpinnedWindowLine(model));
  }
  const window =
    pinned === undefined || pinned === 0
      ? { contextLength: null, contextFloor: Math.min(contextFloor, trained) }
      : { contextLength: Math.min(pinned, trained) };
  return { ...window, ...(stated === undefined ? {} : { contextTrained: stated }) };
}

function ollamaFacts(args: EndpointFetchArgs, model: string, show: z.infer<typeof ollamaShowSchema> | null, contextFloor: number): Partial<EndpointModel> {
  const window = ollamaWindow(args, model, show, contextFloor);
  const width = Object.entries(show?.model_info ?? {}).find(([key]) => key.endsWith(EMBEDDING_LENGTH_SUFFIX))?.[1];
  const capabilities = show?.capabilities;
  const kind = ollamaKind(capabilities);
  if (kind !== "generation" || capabilities === undefined) {
    const dims = POSITIVE_INT.safeParse(width);
    // Every architecture states an `embedding_length` (a chat model's is its hidden width), so it is a vector
    // width only where the capabilities do not say the model generates. The embed route truncates an input to the
    // same window, so a stated one is the embedder's input limit.
    return {
      ...window,
      embeddingDims: dims.success ? dims.data : undefined,
      embedInputTokens: kind === "embedding" ? (window.contextLength ?? undefined) : undefined,
      kind,
    };
  }
  return {
    ...window,
    kind,
    input: modalitiesOf({ vision: capabilities.includes("vision") }),
    tools: capabilities.includes("tools") ? { parallel: false } : undefined,
    ...(capabilities.includes("thinking") ? { thinks: true, thinking: thinkingDescriptor(show?.thinking) } : {}),
  };
}

const THINK_VALUE = z.union([z.boolean(), z.string().min(1)]);

/** A descriptor as the server validates it (`Thinking.Valid`): distinct boolean or named values, and a default among
 *  them. Anything else describes nothing, and the model's levels stay unknown. */
function thinkingDescriptor(raw: { readonly values: readonly unknown[]; readonly default: unknown } | null | undefined): EndpointModel["thinking"] {
  const values = z.array(THINK_VALUE).min(1).safeParse(raw?.values);
  const fallback = THINK_VALUE.safeParse(raw?.default);
  if (!(values.success && fallback.success) || new Set(values.data).size !== values.data.length || !values.data.includes(fallback.data)) {
    return;
  }
  return { values: values.data, default: fallback.data };
}

// ── llama.cpp server ─────────────────────────────────────────────────────────────────────────────────

/** The llama.cpp spellings on a `/v1/models` row: the loaded slot's window and the trained maximum, and in router
 *  mode the per-model modalities (stated without loading the model). `meta.n_embd` is the hidden size, never read
 *  as an embedding width. */
const llamaCppRowSchema = z.looseObject({
  meta: z.looseObject({ n_ctx: z.number().int().positive().optional(), n_ctx_train: z.number().int().positive().optional() }).optional(),
  architecture: z.looseObject({ input_modalities: z.array(z.string()).optional() }).optional(),
});
const llamaCppErrorSchema = z.looseObject({ error: z.looseObject({ message: z.string(), type: z.string().optional() }) });
const llamaCppTemplateSchema = z.looseObject({ prompt: z.string() });
/** `build_info` is `b<number>-<hash>`. */
const LLAMA_CPP_BUILD_RE = /^b(\d+)/u;
/** A build past the merge of `response_format` with a JSON schema (grammar-constrained decoding; upstream PR
 *  5978, merged 2024-03-21 between the b2460 and b2480 tags). Conservative on purpose: the exact tag is not
 *  recoverable from the release pages. */
const LLAMA_CPP_STRUCTURED_FLOOR_BUILD = 2480;
/** The server parses `auto`, `none` and `required` (grammar-enforced); a named choice is not a value it parses and
 *  runs as `auto`. `parallel_tool_calls` is read into the template (server-common.cpp). */
const LLAMA_CPP_TOOL_CHOICE = { required: true, named: false, none: true, parallel: true } as const;
/** The handlers' own refusal text for an empty body, which names what a request must carry. */
const RERANK_QUERY_MISSING = "query";
const POOLING_NONE = "Pooling type 'none'";

function llamaCppBuild(buildInfo: string | undefined): number | undefined {
  const match = buildInfo === undefined ? null : LLAMA_CPP_BUILD_RE.exec(buildInfo);
  return match?.[1] === undefined ? undefined : Number.parseInt(match[1], 10);
}

/** A model's carriable modality set from its projector flags, text always first. */
function modalitiesOf(flags: { readonly vision?: boolean | undefined; readonly video?: boolean | undefined }): GenerationInputModality[] {
  return ["text", ...(flags.vision === true ? ["image" as const] : []), ...(flags.video === true ? ["video" as const] : [])];
}

/** The launch sampler defaults, keeping the scalar and string-list values (nested blocks such as `lora` objects
 *  are not a knob default). */
function serverDefaultsOf(params: Readonly<Record<string, unknown>> | undefined): EndpointModel["serverDefaults"] {
  const kept = Object.entries(params ?? {}).flatMap(([key, value]) => {
    const parsed = serverDefaultValueSchema.safeParse(value);
    return parsed.success ? [[key, parsed.data] as const] : [];
  });
  return kept.length === 0 ? undefined : Object.fromEntries(kept);
}

interface LlamaCppServerFacts {
  readonly window: number | null;
  readonly input: readonly GenerationInputModality[] | undefined;
  readonly tools: EndpointModel["tools"];
  readonly structured: boolean | undefined;
  readonly templateCaps: EndpointModel["templateCaps"];
  readonly serverDefaults: EndpointModel["serverDefaults"];
}

function llamaCppServerFacts(props: z.infer<typeof llamaCppPropsSchema> | null): LlamaCppServerFacts {
  const build = llamaCppBuild(props?.build_info);
  const structured = build === undefined ? undefined : build >= LLAMA_CPP_STRUCTURED_FLOOR_BUILD;
  if (props === null || props.role === LLAMA_CPP_ROUTER_ROLE) {
    return { window: null, input: undefined, tools: undefined, structured, templateCaps: undefined, serverDefaults: undefined };
  }
  const caps = props.chat_template_caps;
  const window = props.default_generation_settings?.n_ctx;
  return {
    window: window !== undefined && window > 0 ? window : null,
    input: props.modalities === undefined ? undefined : modalitiesOf(props.modalities),
    tools: caps?.["supports_tools"] === true && caps["supports_tool_calls"] === true ? { parallel: caps["supports_parallel_tool_calls"] === true } : undefined,
    structured,
    templateCaps: caps,
    serverDefaults: serverDefaultsOf(props.default_generation_settings?.params ?? undefined),
  };
}

/** A router row states its own modalities without loading the model; a single-model row takes the server's. */
function llamaCppRowInput(listed: readonly string[] | undefined, server: LlamaCppServerFacts): readonly GenerationInputModality[] | undefined {
  if (listed === undefined) {
    return server.input;
  }
  const carriable = generationInputOf(parseModalities(listed).modalities);
  return carriable.length > 0 ? carriable : server.input;
}

function refusalMessage(answer: FetchJsonResult): string {
  const parsed = llamaCppErrorSchema.safeParse(answer.json);
  return parsed.success ? parsed.data.error.message : "";
}

/**
 * What the one loaded model IS, from the embeddings and rerank handlers' answers to an empty body: no field in
 * `/props` or `/v1/models` says. Each refuses with 501 when the server was not launched for it, and with a 400
 * naming the missing input when it was. An embedder run without pooling (`--pooling none`) serves only the
 * native per-token route, so its kind stays unstated. These handlers wake a sleeping server.
 */
async function llamaCppKind(args: EndpointFetchArgs): Promise<ModelKind | undefined> {
  const rerank = await probeNative(args, "/rerank", {});
  if (rerank.status === HTTP_STATUS.badRequest && refusalMessage(rerank).includes(RERANK_QUERY_MISSING)) {
    return "rerank";
  }
  const embed = await probeNative(args, OPENAI_EMBEDDINGS_PATH, {});
  if (embed.status === HTTP_STATUS.notImplemented) {
    return "generation";
  }
  return embed.status === HTTP_STATUS.badRequest && !refusalMessage(embed).includes(POOLING_NONE) ? "embedding" : undefined;
}

/** `/apply-template` runs the chat route's own message handling over the loaded template, with no inference. */
async function llamaCppPrefill(args: EndpointFetchArgs): Promise<EndpointModel["prefill"]> {
  const answer = await probeNative(args, "/apply-template", { messages: LOCAL_SERVER_PROBES.prefillMessages });
  const parsed = llamaCppTemplateSchema.safeParse(answer.json);
  return parsed.success ? prefillOf(parsed.data.prompt) : undefined;
}

/** A pooled input the server cannot split must fit one physical batch; the refusal names that batch. */
const PHYSICAL_BATCH_RE = /current batch size: (\d+)/u;
const EXCEED_CONTEXT_TYPE = "exceed_context_size_error";
/** One word of the over-window input: every tokenizer spends at least one token on each. */
const PROBE_WORD = "a ";

/**
 * The longest input the embedding route takes. Before it decodes, the server refuses a pooled input past the
 * physical batch, naming the batch (which no read states), and any input past the slot window. One input longer
 * than the window draws whichever binds, and costs no inference. A server that embeds it names nothing.
 */
async function llamaCppEmbedLimit(args: EndpointFetchArgs, model: string, window: number): Promise<number | undefined> {
  const answer = await probeNative(args, OPENAI_EMBEDDINGS_PATH, { model, input: PROBE_WORD.repeat(window + 1) });
  const batch = PHYSICAL_BATCH_RE.exec(refusalMessage(answer))?.[1];
  if (batch !== undefined) {
    return Math.min(window, Number.parseInt(batch, 10));
  }
  const parsed = llamaCppErrorSchema.safeParse(answer.json);
  return parsed.success && parsed.data.error.type === EXCEED_CONTEXT_TYPE ? window : undefined;
}

/** The facts only the loaded model can answer: its kind, an embedder's measured width and input limit, and a chat
 *  model's prefill. A kind probe the server did not answer leaves the model unprobed, so the next warm asks again. */
async function llamaCppModelFacts(args: EndpointFetchArgs, row: Pick<EndpointModel, "id" | "contextLength">): Promise<Partial<EndpointModel>> {
  const kind = await nativeRead(args, () => llamaCppKind(args));
  if (kind === null) {
    return {};
  }
  if (kind === "embedding") {
    const window = listedWindow(row);
    const embedInputTokens = window === undefined ? null : await nativeRead(args, () => llamaCppEmbedLimit(args, row.id, window));
    return {
      kind,
      embeddingDims: (await nativeRead(args, () => measuredWidth(args, row.id))) ?? undefined,
      embedInputTokens: embedInputTokens ?? undefined,
      probed: true,
    };
  }
  if (kind === "generation") {
    return { kind, prefill: (await nativeRead(args, () => llamaCppPrefill(args))) ?? undefined, toolChoice: LLAMA_CPP_TOOL_CHOICE, probed: true };
  }
  return { kind, probed: true };
}

/** A probed row's facts: the loaded model's own on a single-model server. A router describes no single model, and
 *  probing it would load one, so its rows are not asked. */
async function llamaCppProbedFacts(
  args: EndpointFetchArgs,
  row: Pick<EndpointModel, "id" | "contextLength">,
  single: boolean,
): Promise<Partial<EndpointModel>> {
  return single ? await llamaCppModelFacts(args, row) : { probed: true };
}

/** llama.cpp serves one model per process, so `/props` describes every listed row: the loaded modalities, what
 *  the chat template can render, and the launch sampler defaults. Tools are stated only when the template both
 *  describes tools and renders a call (the server warns that one without the other misbehaves). The router's
 *  bare `/props` describes no model; its rows carry their own modalities and tools stay unstated. */
async function withLlamaCppInfo(args: EndpointFetchArgs, raw: readonly RawRow[], rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const props = await nativeRead(args, () => read("/props").then((json) => llamaCppPropsSchema.parse(json)));
  const server = llamaCppServerFacts(props);
  const single = props !== null && props.role !== LLAMA_CPP_ROUTER_ROLE;
  const out: EndpointModel[] = [];
  const unknown: UnknownModalities[] = [];
  for (const [index, row] of rows.entries()) {
    const parsed = llamaCppRowSchema.safeParse(raw[index]);
    const meta = parsed.success ? parsed.data.meta : undefined;
    const listed = parsed.success ? parsed.data.architecture?.input_modalities : undefined;
    unknown.push(...unknownInputWords([row], () => listed));
    const input = llamaCppRowInput(listed, server);
    const window = meta?.n_ctx ?? server.window;
    const model = isProbeModel(args, row.id) ? await llamaCppProbedFacts(args, { id: row.id, contextLength: window }, single) : {};
    out.push(
      withStated(row, {
        contextLength: window,
        contextTrained: meta?.n_ctx_train,
        input: input === undefined ? undefined : [...input],
        tools: server.tools,
        structured: server.structured,
        templateCaps: server.templateCaps,
        serverDefaults: server.serverDefaults,
        ...model,
      }),
    );
  }
  reportUnknownModalities(args.warn, "llama.cpp models", unknown);
  return out;
}

// ── KoboldCpp ────────────────────────────────────────────────────────────────────────────────────────

const koboldCppVersionSchema = z.looseObject({
  version: z.string().optional(),
  vision: z.boolean().optional(),
  /** A text model is loaded. */
  llm: z.boolean().optional(),
  /** A separate embeddings model is loaded (`--embeddingsmodel`). */
  embeddings: z.boolean().optional(),
  /** Chat renders through the model's jinja template (`--jinja`) rather than KoboldCpp's adapter. */
  jinja: z.boolean().optional(),
});
const koboldCppPropsSchema = z.looseObject({
  n_ctx: z.number().int().positive().optional(),
  default_generation_settings: z.looseObject({ n_ctx: z.number().int().positive().optional() }).optional(),
  chat_template: z.string().nullable().optional(),
});
const koboldCppValueSchema = z.looseObject({ value: z.number().int().positive() });
/** The release that added `response_format` with a JSON schema to the OpenAI chat endpoint. */
const KOBOLDCPP_STRUCTURED_FLOOR = "1.90";
/** Without `--jinja_tools` the server picks ONE tool itself and grammar-forces it; with it, the choice is ignored
 *  for generation. Neither honours a forced choice or `none` the request names, nor `parallel_tool_calls`. */
const KOBOLDCPP_TOOL_CHOICE = { required: false, named: false, none: false, parallel: false } as const;

/** What the listed row is: a server with no text model and an embedder lists that embedder as its one row. With
 *  both loaded, the embedder is not listed at all and the row is the text model. */
function koboldCppKind(version: z.infer<typeof koboldCppVersionSchema> | null): ModelKind | undefined {
  if (version?.llm === true) {
    return "generation";
  }
  return version?.llm === false && version.embeddings === true ? "embedding" : undefined;
}

/** KoboldCpp serves one text model, so `/api/extra/version` describes every listed row: whether a projector is
 *  loaded, whether a text model or only an embedder is, and a version the structured-output floor reads. Tools
 *  stay unstated: the server accepts `tools[]` for every model, but whether a call comes back as `tool_calls`
 *  depends on the model matching its parser (the rig's Qwen2.5-0.5B round-tripped on Ollama and llama.cpp and
 *  not here), so the user declares them. Both chat paths continue a trailing assistant row, so prefill is
 *  `deliver` without a probe. */
async function withKoboldCppInfo(args: EndpointFetchArgs, rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const version = await nativeRead(args, () => read("/api/extra/version").then((json) => koboldCppVersionSchema.parse(json)));
  const props = await nativeRead(args, () => read("/props").then((json) => koboldCppPropsSchema.parse(json)));
  const replyLength = await nativeRead(args, () => read("/api/v1/config/max_length").then((json) => koboldCppValueSchema.parse(json).value));
  const structured = versionAtLeast(version?.version, KOBOLDCPP_STRUCTURED_FLOOR);
  // A stated audio projector is not carriable: no generation request sends audio, so only vision reaches the row.
  const input = version?.vision === undefined ? undefined : modalitiesOf({ vision: version.vision });
  const window = props?.n_ctx ?? props?.default_generation_settings?.n_ctx ?? null;
  const kind = koboldCppKind(version);
  const out: EndpointModel[] = [];
  for (const row of rows) {
    const facts: Partial<EndpointModel> =
      kind === "embedding"
        ? { kind }
        : {
            kind,
            input,
            structured,
            chatTemplate: props?.chat_template ?? undefined,
            defaultReplyTokens: replyLength ?? undefined,
            jinja: version?.jinja,
            ...(kind === "generation" ? { prefill: "deliver" as const, toolChoice: KOBOLDCPP_TOOL_CHOICE } : {}),
          };
    const listed = withStated(row, { contextLength: window, ...facts });
    out.push(isProbeModel(args, row.id) ? withStated(listed, await koboldCppModelFacts(args, listed)) : listed);
  }
  return out;
}

/** The fact only the embedder answers: its measured width. */
async function koboldCppModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  const width = row.kind === "embedding" ? await nativeRead(args, () => measuredWidth(args, row.id)) : undefined;
  return { embeddingDims: width ?? undefined, probed: true };
}

/** One listed model's own probes, for a model the cached list has not probed yet (another model on the server
 *  warmed it): the row with its probed facts merged. */
export async function probeListedModel(args: EndpointFetchArgs, row: EndpointModel): Promise<EndpointModel> {
  return withStated(row, await listedModelFacts(args, row));
}

async function listedModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  switch (args.modelInfoApi) {
    case undefined:
    case "nanogpt":
    case "literouter":
    case "deepseek":
      return { probed: true };
    case "ollama":
      return await ollamaLateFacts(args, row);
    case "lm-studio":
      return await lmStudioModelFacts(args, row);
    case "llama-cpp": {
      const props = await nativeRead(args, () => nativeReader(args)("/props").then((json) => llamaCppPropsSchema.parse(json)));
      return await llamaCppProbedFacts(args, row, props !== null && props.role !== LLAMA_CPP_ROUTER_ROLE);
    }
    case "koboldcpp":
      return await koboldCppModelFacts(args, row);
    default:
      return assertNever(args.modelInfoApi, "model info api");
  }
}

// ── LM Studio ────────────────────────────────────────────────────────────────────────────────────────

/** The v0 REST list's rows: `type` says which route answers a model, `max_context_length` is the window it supports,
 *  and `loaded_context_length` is the window the loaded instance actually runs — routinely below the maximum, and
 *  absent or null while the model is not loaded. `type` is a plain string so a value LM Studio adds later states no
 *  kind instead of failing the read. `capabilities` names `tool_use` on a model whose template LM Studio parses tool
 *  calls from; a build before 0.3.16 sends no such field. `compatibility_type` names the engine that runs the model. */
const lmStudioRowsSchema = z.looseObject({
  data: z.array(
    z.looseObject({
      id: z.string(),
      type: z.string().optional(),
      compatibility_type: z.string().optional(),
      max_context_length: z.number().int().positive().nullable().optional(),
      loaded_context_length: z.number().int().positive().nullable().optional(),
      capabilities: STATED_NAMES,
    }),
  ),
});
type LmStudioRow = z.infer<typeof lmStudioRowsSchema>["data"][number];

/** The `capabilities` member that says LM Studio parses this model's tool calls natively. */
const LM_STUDIO_TOOL_USE = "tool_use";
/** The `compatibility_type` of a model the MLX engine runs. */
const LM_STUDIO_MLX = "mlx";
/** LM Studio's API changelog (0.3.15, https://lmstudio.ai/docs/developer/api-changelog): `tool_choice` takes `none`,
 *  `auto` and `required`, and `required` ("Model must call tools") holds on the llama.cpp engine only. So a model on the MLX
 *  engine forces no call: `required` is not carried, and neither is a named choice, which is a forced call the changelog lists
 *  no form for. A `true` member states no fact, because `applyServerToolChoice` writes only the `false` ones. The limit is the
 *  engine's, so the Messages route, which converts onto the same engine, carries no more than its own `toolChoiceForms` and this
 *  allow (`routeToolChoice`). */
const LM_STUDIO_MLX_TOOL_CHOICE = { required: false, named: false, none: true, parallel: true, engine: true } as const;

/** LM Studio's v0 REST list, read beside `/v1/models`, which is OpenAI-shaped and states no window: what each model
 *  is, the window the loaded instance runs, and the maximum it supports. Behind llama-swap it is the only route that
 *  states either, because the proxy relabels every model with its own list. */
async function withLmStudioInfo(args: EndpointFetchArgs, rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const listed = await nativeRead(args, () => read("/api/v0/models").then((json) => lmStudioRowsSchema.parse(json).data));
  const byId = new Map((listed ?? []).map((row) => [row.id, row]));
  const out: EndpointModel[] = [];
  for (const row of rows) {
    const stated = withStated(row, lmStudioFacts(byId.get(row.id)));
    out.push(isProbeModel(args, row.id) ? withStated(stated, await lmStudioModelFacts(args, stated)) : stated);
  }
  return out;
}

/** What one v0 row states, as the fold's facts. The RUNNING window is `loaded_context_length`; the trained maximum rides
 *  `contextTrained`, which only clamps it down (an unloaded row states no running window and falls to the floor with
 *  the estimate mark). A `decision` model answers neither chat route we send and no kind covers it, so its kind stays
 *  unstated rather than claimed as a chat model. Tools are stated for a `tool_use` row only: LM Studio's fallback
 *  prompt for any other model is its own format, not the model's. The list says nothing of parallel calls. */
function lmStudioFacts(info: LmStudioRow | undefined): Partial<EndpointModel> {
  if (info === undefined) {
    return {};
  }
  const kind = lmStudioKind(info.type);
  return {
    ...(info.compatibility_type === LM_STUDIO_MLX ? { toolChoice: LM_STUDIO_MLX_TOOL_CHOICE } : {}),
    contextLength: info.loaded_context_length ?? null,
    contextTrained: info.max_context_length ?? undefined,
    ...(kind === undefined ? {} : { kind }),
    ...(info.type === "vlm" ? { input: modalitiesOf({ vision: true }) } : {}),
    ...(info.capabilities?.includes(LM_STUDIO_TOOL_USE) === true ? { tools: { parallel: false } } : {}),
  };
}

/** The kind a model's `type` states: an `embeddings` row is the embedder route's, an `llm` or `vlm` row the chat
 *  route's. `decision` is a model that picks and answers neither route we send, so no kind covers it. */
function lmStudioKind(type: LmStudioRow["type"]): ModelKind | undefined {
  if (type === "embeddings") {
    return "embedding";
  }
  return type === "llm" || type === "vlm" ? "generation" : undefined;
}

/** The fact only an LM Studio embedder answers: its width, measured on the embeddings route this list does not cover. */
async function lmStudioModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  const width = row.kind === "embedding" ? await nativeRead(args, () => measuredWidth(args, row.id)) : undefined;
  return { embeddingDims: width ?? undefined, probed: true };
}
