// KoboldCpp's native reads beside `/v1/models`: `/api/extra/version`, `/props` and the reply length, and an
// embedder's measured width.

import type { ModelKind } from "@orb/contracts/inference";
import { z } from "zod";
import { isProbeModel, measuredWidth, modalitiesOf, nativeRead, nativeReader, POSITIVE_INT, versionAtLeast, withStated } from "#src/catalog/endpoint-read.ts";
import type { EndpointFetchArgs, ModelInfoReader } from "#src/contract/catalog.ts";
import type { EndpointModel } from "#src/contract/runtime.ts";

/** KoboldCpp's version read, the native read this reader and the server probe share. */
export const KOBOLDCPP_VERSION_PATH = "/api/extra/version";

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
  n_ctx: POSITIVE_INT.optional(),
  default_generation_settings: z.looseObject({ n_ctx: POSITIVE_INT.optional() }).optional(),
  chat_template: z.string().nullable().optional(),
});
const koboldCppValueSchema = z.looseObject({ value: POSITIVE_INT });
// The release that added `response_format` with a JSON schema to the OpenAI chat endpoint.
const KOBOLDCPP_STRUCTURED_FLOOR = "1.90";
// Without `--jinja_tools` the server picks ONE tool itself and grammar-forces it; with it, the choice is ignored
// for generation. Neither honours a forced choice or `none` the request names, nor `parallel_tool_calls`.
const KOBOLDCPP_TOOL_CHOICE = { required: false, named: false, none: false, parallel: false } as const;

// What the listed row is: a server with no text model and an embedder lists that embedder as its one row. With
// both loaded, the embedder is not listed at all and the row is the text model.
function koboldCppKind(version: z.infer<typeof koboldCppVersionSchema> | null): ModelKind | undefined {
  if (version?.llm === true) {
    return "generation";
  }
  return version?.llm === false && version.embeddings === true ? "embedding" : undefined;
}

// KoboldCpp serves one text model, so `/api/extra/version` describes every listed row: whether a projector is
// loaded, whether a text model or only an embedder is, and a version the structured-output floor reads. Tools
// stay unstated: the server accepts `tools[]` for every model, but whether a call comes back as `tool_calls`
// depends on the model matching its parser (a small Qwen round-tripped on Ollama and llama.cpp and not here), so
// the user declares them. Both chat paths continue a trailing assistant row, so prefill is
// `deliver` without a probe.
async function withKoboldCppInfo(args: EndpointFetchArgs, rows: readonly EndpointModel[]): Promise<EndpointModel[]> {
  const read = nativeReader(args);
  const version = await nativeRead(args, () => read(KOBOLDCPP_VERSION_PATH).then((json) => koboldCppVersionSchema.parse(json)));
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

// The fact only the embedder answers: its measured width.
async function koboldCppModelFacts(args: EndpointFetchArgs, row: EndpointModel): Promise<Partial<EndpointModel>> {
  const width = row.kind === "embedding" ? await nativeRead(args, () => measuredWidth(args, row.id)) : undefined;
  return { embeddingDims: width ?? undefined, probed: true };
}

export const koboldCppReader: ModelInfoReader = { beside: (args, { rows }) => withKoboldCppInfo(args, rows), probe: koboldCppModelFacts };
