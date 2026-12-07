// Ollama's native API read beside `/v1/models`: `/api/show` per model, `/api/version` and `/api/ps`, and the render
// probe that answers prefill.

import type { ModelKind } from "@orb/contracts/inference";
import { z } from "zod";
import { unpinnedWindowLine } from "#backends/wire";
import {
  isProbeModel,
  LOCAL_SERVER_PROBES,
  modalitiesOf,
  nativeRead,
  nativeReader,
  POSITIVE_INT,
  prefillOf,
  probeNative,
  versionAtLeast,
  withStated,
} from "#src/catalog/endpoint-read.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import { ProviderError } from "#src/contract/errors.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";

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

export const ollamaReader: ModelInfoReader = { beside: (args, { rows }) => withOllamaInfo(args, rows), probe: ollamaLateFacts };
