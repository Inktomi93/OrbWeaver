// The llama.cpp server's native reads beside `/v1/models`: `/props` for every listed row, and the loaded model's
// kind, embedder limits and prefill from its own handlers.

import type { GenerationInputModality, ModelKind } from "@orb/contracts/inference";
import { generationInputOf } from "@orb/contracts/inference";
import { HTTP_STATUS } from "@orb/kit/http-status";
import { z } from "zod";
import { parseModalities } from "#capability";
import {
  isProbeModel,
  LOCAL_SERVER_PROBES,
  listedWindow,
  measuredWidth,
  modalitiesOf,
  nativeRead,
  nativeReader,
  OPENAI_EMBEDDINGS_PATH,
  POSITIVE_INT,
  prefillOf,
  probeNative,
  unknownInputWords,
  withStated,
} from "#src/catalog/endpoint-read.ts";
import { LLAMA_CPP_ROUTER_ROLE, llamaCppPropsSchema } from "#src/catalog/llama-cpp-props.ts";
import type { UnknownModalities } from "#src/catalog/rows.ts";
import { reportUnknownModalities } from "#src/catalog/rows.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import type { FetchJsonResult } from "#src/contract/http.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";
import { serverDefaultValueSchema } from "#src/contract/runtime.ts";

/** llama.cpp's server props, the native read this reader and the server probe share. */
export const LLAMA_CPP_PROPS_PATH = "/props";

// The llama.cpp spellings on a `/v1/models` row: the loaded slot's window and the trained maximum, and in router
// mode the per-model modalities (stated without loading the model). `meta.n_embd` is the hidden size, never read
// as an embedding width.
const llamaCppRowSchema = z.looseObject({
  meta: z.looseObject({ n_ctx: POSITIVE_INT.optional(), n_ctx_train: POSITIVE_INT.optional() }).optional(),
  architecture: z.looseObject({ input_modalities: z.array(z.string()).optional() }).optional(),
});
const llamaCppErrorSchema = z.looseObject({ error: z.looseObject({ message: z.string(), type: z.string().optional() }) });
const llamaCppTemplateSchema = z.looseObject({ prompt: z.string() });
// `build_info` is `b<number>-<hash>`.
const LLAMA_CPP_BUILD_RE = /^b(\d+)/u;
// A build past the merge of `response_format` with a JSON schema (grammar-constrained decoding). Conservative on
// purpose: the exact tag is not recoverable from the release pages.
const LLAMA_CPP_STRUCTURED_FLOOR_BUILD = 2480;
// The server parses `auto`, `none` and `required` (grammar-enforced); a named choice is not a value it parses and
// runs as `auto`. `parallel_tool_calls` is read into the template (server-common.cpp).
const LLAMA_CPP_TOOL_CHOICE = { required: true, named: false, none: true, parallel: true } as const;
// The handlers' own refusal text for an empty body, which names what a request must carry.
const RERANK_QUERY_MISSING = "query";
const POOLING_NONE = "Pooling type 'none'";

function llamaCppBuild(buildInfo: string | undefined): number | undefined {
  const match = buildInfo === undefined ? null : LLAMA_CPP_BUILD_RE.exec(buildInfo);
  return match?.[1] === undefined ? undefined : Number.parseInt(match[1], 10);
}

// The launch sampler defaults, keeping the scalar and string-list values (nested blocks such as `lora` objects
// are not a knob default).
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

// A router row states its own modalities without loading the model; a single-model row takes the server's.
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

// What the one loaded model IS, from the embeddings and rerank handlers' answers to an empty body: no field in
// `/props` or `/v1/models` says. Each refuses with 501 when the server was not launched for it, and with a 400
// naming the missing input when it was. An embedder run without pooling (`--pooling none`) serves only the
// native per-token route, so its kind stays unstated. These handlers wake a sleeping server.
// /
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

// `/apply-template` runs the chat route's own message handling over the loaded template, with no inference.
async function llamaCppPrefill(args: EndpointFetchArgs): Promise<EndpointModel["prefill"]> {
  const answer = await probeNative(args, "/apply-template", { messages: LOCAL_SERVER_PROBES.prefillMessages });
  const parsed = llamaCppTemplateSchema.safeParse(answer.json);
  return parsed.success ? prefillOf(parsed.data.prompt) : undefined;
}

// A pooled input the server cannot split must fit one physical batch; the refusal names that batch.
const PHYSICAL_BATCH_RE = /current batch size: (\d+)/u;
const EXCEED_CONTEXT_TYPE = "exceed_context_size_error";
// One word of the over-window input: every tokenizer spends at least one token on each.
const PROBE_WORD = "a ";

// The longest input the embedding route takes. Before it decodes, the server refuses a pooled input past the
// physical batch, naming the batch (which no read states), and any input past the slot window. One input longer
// than the window draws whichever binds, and costs no inference. A server that embeds it names nothing.
// /
async function llamaCppEmbedLimit(args: EndpointFetchArgs, model: string, window: number): Promise<number | undefined> {
  const answer = await probeNative(args, OPENAI_EMBEDDINGS_PATH, { model, input: PROBE_WORD.repeat(window + 1) });
  const batch = PHYSICAL_BATCH_RE.exec(refusalMessage(answer))?.[1];
  if (batch !== undefined) {
    return Math.min(window, Number.parseInt(batch, 10));
  }
  const parsed = llamaCppErrorSchema.safeParse(answer.json);
  return parsed.success && parsed.data.error.type === EXCEED_CONTEXT_TYPE ? window : undefined;
}

// The facts only the loaded model can answer: its kind, an embedder's measured width and input limit, and a chat
// model's prefill. A kind probe the server did not answer leaves the model unprobed, so the next warm asks again.
async function llamaCppModelFacts(args: EndpointFetchArgs, row: Pick<EndpointModel, "id" | "contextLength">): Promise<Partial<EndpointModel>> {
  const kind = await nativeRead(args, () => llamaCppKind(args));
  switch (kind) {
    case null:
      return {};
    case "embedding": {
      const window = listedWindow(row);
      const embedInputTokens = window === undefined ? null : await nativeRead(args, () => llamaCppEmbedLimit(args, row.id, window));
      return {
        kind,
        embeddingDims: (await nativeRead(args, () => measuredWidth(args, row.id))) ?? undefined,
        embedInputTokens: embedInputTokens ?? undefined,
        probed: true,
      };
    }
    case "generation":
      return { kind, prefill: (await nativeRead(args, () => llamaCppPrefill(args))) ?? undefined, toolChoice: LLAMA_CPP_TOOL_CHOICE, probed: true };
    case "rerank":
    case undefined:
      return { kind, probed: true };
    default:
      return kind satisfies never;
  }
}

// A probed row's facts: the loaded model's own on a single-model server. A router describes no single model, and
// probing it would load one, so its rows are not asked.
async function llamaCppProbedFacts(
  args: EndpointFetchArgs,
  row: Pick<EndpointModel, "id" | "contextLength">,
  single: boolean,
): Promise<Partial<EndpointModel>> {
  return single ? await llamaCppModelFacts(args, row) : { probed: true };
}

// llama.cpp serves one model per process, so `/props` describes every listed row: the loaded modalities, what
// the chat template can render, and the launch sampler defaults. Tools are stated only when the template both
// describes tools and renders a call (the server warns that one without the other misbehaves). The router's
// bare `/props` describes no model; its rows carry their own modalities and tools stay unstated.
async function withLlamaCppInfo(args: EndpointFetchArgs, raw: readonly unknown[], rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const props = await nativeRead(args, () => read(LLAMA_CPP_PROPS_PATH).then((json) => llamaCppPropsSchema.parse(json)));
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
  reportUnknownModalities(args, "llama.cpp models", unknown);
  return out;
}

export const llamaCppReader: ModelInfoReader = {
  beside: (args, { raw, rows }) => withLlamaCppInfo(args, raw, rows),
  probe: async (args, row) => {
    const props = await nativeRead(args, () => nativeReader(args)(LLAMA_CPP_PROPS_PATH).then((json) => llamaCppPropsSchema.parse(json)));
    return await llamaCppProbedFacts(args, row, props !== null && props.role !== LLAMA_CPP_ROUTER_ROLE);
  },
};
