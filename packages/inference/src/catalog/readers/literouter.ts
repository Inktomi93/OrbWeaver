// LiteRouter's model list: the window each variant serves, the routes the model is native on, and the efforts a
// thinker takes.

import type { ChatApi, EffortLevel } from "@orb/contracts/inference";
import { readOwnKey } from "@orb/kit/objects";
import { z } from "zod";
import { MODELS_PATH } from "#backends/http";
import { ownText } from "#contract";
import { LITEROUTER_CONTEXT_BUDGETS } from "#src/capability/sources/serving-tags.ts";
import { hostedInput, hostedRows, listedPriceOf, listedTools, OMITTABLE_FLAG, STATED_PRICE } from "#src/catalog/endpoint-hosted.ts";
import { STATED_NAMES, unknownInputWords, withStated } from "#src/catalog/endpoint-read.ts";
import { reportUnknownModalities, STATED_FLAG, STATED_LIMIT, STATED_TEXT, statedLimits } from "#src/catalog/rows.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";
import { listedIdSchema } from "#src/contract/runtime.ts";
import { CHAT_BODY_KEY } from "#src/contract/wire-vocabulary.ts";

// The served window per `variant`, from LiteRouter's Model naming page (docs.literouter.com/model-naming): the
// native window for `full-context`, `metered:full-context` and `payg`; an approximate input budget for the named
// budgets, and 5,000 tokens for `free`, each still bounded by the native window. The plain and `metered` variants run
// the account's chat-memory setting, which no read states, so they are absent here and stay assumed, as does any
// variant this table does not name.
const LITEROUTER_VARIANT_WINDOWS = {
  "full-context": "native",
  "metered:full-context": "native",
  payg: "native",
  ...LITEROUTER_CONTEXT_BUDGETS,
} satisfies Readonly<Record<string, number | "native">>;

// The list's model types this reader keeps: a chat model, and an image model, which answers on the row's image host
// (the Image Generation page).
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

// The list's route keys, as the chat api each names.
const LITEROUTER_ENDPOINT_APIS = {
  chat_completions: "chat-completions",
  responses: "responses",
  messages: "anthropic-messages",
  generate_content: "google-generative-ai",
} as const satisfies Readonly<Record<string, ChatApi>>;
// The route status that says the model is served natively.
const LITEROUTER_NATIVE = "supported";

// The apis the row marks native for the model.
function literouterServedApis(row: LiteRouterRow): ChatApi[] {
  return Object.entries(row.endpoints ?? {}).flatMap(([key, endpoint]) => {
    const api = readOwnKey(LITEROUTER_ENDPOINT_APIS, key);
    return api !== undefined && endpoint?.status === LITEROUTER_NATIVE ? [api] : [];
  });
}

// The reasoning status of a model whose thinking the reply shows.
const REASONING_SUPPORTED = "supported";
// The request field that carries an effort word, as `supported_parameters` names it.
const EFFORT_PARAMETER = CHAT_BODY_KEY.reasoningEffort;
// The effort words a `supported` row takes. Live, every word from `minimal` to `max` answered with visible thinking and
// `none` turned it off on a Claude and a DeepSeek id, but no reply showed a deeper level for a higher word, so only the
// words the field's OpenAI spelling defines are offered (`docs/law/literouter-api-surface.md`).
const LITEROUTER_EFFORTS = ["low", "medium", "high"] as const satisfies readonly EffortLevel[];

async function fetchLiteRouterModels(args: EndpointFetchArgs): Promise<EndpointModel[]> {
  const rows = await hostedRows(
    args,
    { path: MODELS_PATH, label: ownText`LiteRouter models`, limits: { window: ["context_window"], output: ["max_output_tokens"] } },
    literouterRowSchema,
  );
  reportUnknownModalities(
    args,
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
  const served = row.variant === undefined ? undefined : readOwnKey(LITEROUTER_VARIANT_WINDOWS, row.variant);
  if (served === undefined) {
    return null;
  }
  if (served === "native") {
    return native;
  }
  return native === null ? served : Math.min(served, native);
}

// The effort words a thinker whose row lists the effort field takes, with `none` turning thinking off. Whether an omitted
// word thinks is the upstream's: live, a Claude id did not think and a DeepSeek id did, and the list says neither, so no
// default is stated.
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

export const liteRouterReader: ModelInfoReader = { list: fetchLiteRouterModels };
