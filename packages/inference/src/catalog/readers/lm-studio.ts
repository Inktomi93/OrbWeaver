// LM Studio's v0 REST list read beside `/v1/models`, and an embedder's measured width.

import type { ModelKind } from "@orb/contracts/inference";
import { z } from "zod";
import { isProbeModel, measuredWidth, modalitiesOf, nativeRead, nativeReader, POSITIVE_INT, STATED_NAMES, withStated } from "#src/catalog/endpoint-read.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";

/** LM Studio's v0 REST model list, the native read this reader and the server probe share. */
export const LM_STUDIO_MODELS_PATH = "/api/v0/models";

// The v0 REST list's rows: `type` says which route answers a model, `max_context_length` is the window it supports,
// and `loaded_context_length` is the window the loaded instance actually runs — routinely below the maximum, and
// absent or null while the model is not loaded. `type` is a plain string so a value LM Studio adds later states no
// kind instead of failing the read. `capabilities` names `tool_use` on a model whose template LM Studio parses tool
// calls from; a build before 0.3.16 sends no such field. `compatibility_type` names the engine that runs the model.
const lmStudioRowsSchema = z.looseObject({
  data: z.array(
    z.looseObject({
      id: z.string(),
      type: z.string().optional(),
      compatibility_type: z.string().optional(),
      max_context_length: POSITIVE_INT.nullable().optional(),
      loaded_context_length: POSITIVE_INT.nullable().optional(),
      capabilities: STATED_NAMES,
    }),
  ),
});
type LmStudioRow = z.infer<typeof lmStudioRowsSchema>["data"][number];

// The `capabilities` member that says LM Studio parses this model's tool calls natively.
const LM_STUDIO_TOOL_USE = "tool_use";
// The `compatibility_type` of a model the MLX engine runs.
const LM_STUDIO_MLX = "mlx";
// LM Studio's API changelog (0.3.15, https://lmstudio.ai/docs/developer/api-changelog): `tool_choice` takes `none`,
// `auto` and `required`, and `required` ("Model must call tools") holds on the llama.cpp engine only. So a model on the MLX
// engine forces no call: `required` is not carried, and neither is a named choice, which is a forced call the changelog lists
// no form for. A `true` member states no fact, because `applyServerToolChoice` writes only the `false` ones. The limit is the
// engine's, so the Messages route, which converts onto the same engine, carries no more than its own `toolChoiceForms` and this
// allow (`routeToolChoice`).
const LM_STUDIO_MLX_TOOL_CHOICE = { required: false, named: false, none: true, parallel: true, engine: true } as const;

// LM Studio's v0 REST list, read beside `/v1/models`, which is OpenAI-shaped and states no window: what each model
// is, the window the loaded instance runs, and the maximum it supports. Behind llama-swap it is the only route that
// states either, because the proxy relabels every model with its own list.
async function withLmStudioInfo(args: EndpointFetchArgs, rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const listed = await nativeRead(args, () => read(LM_STUDIO_MODELS_PATH).then((json) => lmStudioRowsSchema.parse(json).data));
  const byId = new Map((listed ?? []).map((row) => [row.id, row]));
  const out: EndpointModel[] = [];
  for (const row of rows) {
    const stated = withStated(row, lmStudioFacts(byId.get(row.id)));
    out.push(isProbeModel(args, row.id) ? withStated(stated, await lmStudioModelFacts(args, stated)) : stated);
  }
  return out;
}

// What one v0 row states, as the fold's facts. The RUNNING window is `loaded_context_length`; the trained maximum rides
// `contextTrained`, which only clamps it down (an unloaded row states no running window and falls to the floor with
// the estimate mark). A `decision` model answers neither chat route we send and no kind covers it, so its kind stays
// unstated rather than claimed as a chat model. Tools are stated for a `tool_use` row only: LM Studio's fallback
// prompt for any other model is its own format, not the model's. The list says nothing of parallel calls.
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

// The kind a model's `type` states: an `embeddings` row is the embedder route's, an `llm` or `vlm` row the chat
// route's. `decision` is a model that picks and answers neither route we send, so no kind covers it.
function lmStudioKind(type: LmStudioRow["type"]): ModelKind | undefined {
  if (type === "embeddings") {
    return "embedding";
  }
  return type === "llm" || type === "vlm" ? "generation" : undefined;
}

// The fact only an LM Studio embedder answers: its width, measured on the embeddings route this list does not cover.
async function lmStudioModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  const width = row.kind === "embedding" ? await nativeRead(args, () => measuredWidth(args, row.id)) : undefined;
  return { embeddingDims: width ?? undefined, probed: true };
}

export const lmStudioReader: ModelInfoReader = { beside: (args, { rows }) => withLmStudioInfo(args, rows), probe: lmStudioModelFacts };
