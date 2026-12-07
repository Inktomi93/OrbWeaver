// NanoGPT's model lists: the detailed chat list read in place of the bare one, then the embedding and rerank lists.

import type { Range, SamplerKnob, SamplingCapability } from "@orb/contracts/inference";
import {
  builtinProvider,
  DEFAULT_SAMPLER_KEYS,
  EFFORT_LEVELS,
  NANOGPT_PROVIDER_ID,
  primaryRoute,
  SAMPLER_KNOBS,
  samplingCapabilitySchema,
} from "@orb/contracts/inference";
import { z } from "zod";
import { NANOGPT_SAMPLER_SPANS } from "#capability";
import {
  hostedInput,
  hostedRows,
  listedPriceOf,
  listedTools,
  OMITTABLE_FLAG,
  perMillionOfThousand,
  STATED_FLAG,
  STATED_PRICE,
  STATED_TEXT,
} from "#src/catalog/endpoint-hosted.ts";
import { nativeRead, STATED_NAMES, unknownInputWords, withStated } from "#src/catalog/endpoint-read.ts";
import { reportUnknownModalities, retirementOf, STATED_DATE, STATED_LIMIT, statedLimits } from "#src/catalog/rows.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import { EFFORT_OFF } from "#src/contract/compose.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";
import { listedIdSchema } from "#src/contract/runtime.ts";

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
const NANOGPT_PROVIDER = builtinProvider(NANOGPT_PROVIDER_ID);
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

export const nanoGptReader: ModelInfoReader = { list: fetchNanoGptModels };
