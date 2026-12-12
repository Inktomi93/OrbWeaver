// @subject packages/inference/src/backends/openai-compat/embed.ts
// The embed body is spelled from the model's capability, never from error text or a model name: `dimensions` rides
// only for a model that honours it (`mrl`), and `input_type` rides, as the call's side, only for a model that takes
// one (`takesInputType`, curated for Perplexity v2 and NanoGPT's Cohere and Nemotron), spelled in the model's own words
// (`inputTypes`). Two models on the same openai-compat server state different facts.
import type { Capability, EmbedInputType } from "@orb/contracts/inference";
import { NANOGPT_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const jsonBody = z.record(z.string(), z.unknown());
const MODEL_LIST = '{"object":"list","data":[]}';

interface EmbedCase {
  readonly model: string;
  readonly mrl: boolean;
  readonly takesInputType?: boolean;
  readonly inputType?: EmbedInputType;
  readonly providerId?: string;
  /** The server answers 400 to a body with no `input_type`, as NanoGPT's Cohere and Nemotron embedders do. */
  readonly refusesMissingInputType?: boolean;
}

/** Embeds one text through the role client and returns the body of each embeddings POST the server saw. */
async function embedBodies(spec: EmbedCase): Promise<readonly Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json(JSON.parse(MODEL_LIST));
    }
    const body = jsonBody.parse(await request.json());
    bodies.push(body);
    if (spec.refusesMissingInputType === true && body["input_type"] === undefined) {
      return Response.json({ error: { code: "unsupported_input_format", message: "input_type is required" } }, { status: 400 });
    }
    return Response.json({ object: "list", model: spec.model, data: [{ object: "embedding", index: 0, embedding: [0.6, 0.8] }] });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const embedding: Capability = {
    kind: "embedding",
    embedding: {
      dims: 2,
      maxInputTokens: 2048,
      mrl: spec.mrl,
      input: ["text"],
      output: ["vector"],
      instructionAware: false,
      ...(spec.takesInputType === undefined ? {} : { takesInputType: spec.takesInputType }),
    },
  };
  const connection = await wireConnection(root, {
    task: "embed",
    providerId: spec.providerId ?? VLLM_PROVIDER_ID,
    model: spec.model,
    // A hosted provider has a fixed endpoint and refuses a stored one.
    baseUrl: spec.providerId === undefined ? LOCAL_URL : null,
    capability: embedding,
  });
  await root.services.connection.setBinding({ principal: await root.principalFor(root.ownerId), task: "embed", connectionId: connection.connectionId });
  const clients = await root.roleClientsFor(root.ownerId);
  await clients.embed("a memory", { signal: new AbortController().signal, ...(spec.inputType === undefined ? {} : { inputType: spec.inputType }) });
  return bodies;
}

test.for([
  { name: "a model that honours dimensions is asked for its width", spec: { model: "mrl-embedder", mrl: true }, dimensions: 2, inputType: undefined },
  {
    name: "a model that does not honour dimensions is never sent the field",
    spec: { model: "fixed-embedder", mrl: false },
    dimensions: undefined,
    inputType: undefined,
  },
  {
    name: "a model that takes an input type is sent the call's side",
    spec: { model: "typed-embedder", mrl: false, takesInputType: true, inputType: "query" },
    dimensions: undefined,
    inputType: "query",
  },
  {
    name: "a model that takes an input type is sent document when the call names no side",
    spec: { model: "typed-embedder", mrl: false, takesInputType: true },
    dimensions: undefined,
    inputType: "document",
  },
  {
    name: "a model that takes no input type is never sent one, even when the call names a side",
    spec: { model: "plain-embedder", mrl: false, inputType: "query" },
    dimensions: undefined,
    inputType: undefined,
  },
  {
    name: "the curated Perplexity v2 row states the input type with no declaration",
    spec: { model: "perplexity/pplx-embed-v2-context-9b", mrl: false, inputType: "query" },
    dimensions: undefined,
    inputType: "query",
  },
  {
    name: "NanoGPT's Cohere Embed 5 query embed is sent its own query word",
    spec: { model: "cohere/embed-5-fast", providerId: NANOGPT_PROVIDER_ID, mrl: false, inputType: "query", refusesMissingInputType: true },
    dimensions: undefined,
    inputType: "search_query",
  },
  {
    name: "NanoGPT's Cohere Embed 5 document embed is sent its own document word",
    spec: { model: "cohere/embed-5-pro", providerId: NANOGPT_PROVIDER_ID, mrl: false, inputType: "document", refusesMissingInputType: true },
    dimensions: undefined,
    inputType: "search_document",
  },
  {
    name: "NanoGPT's Nemotron query embed is sent query",
    spec: { model: "nvidia/Nemotron-3.5-Embed-1B-BF16", providerId: NANOGPT_PROVIDER_ID, mrl: false, inputType: "query", refusesMissingInputType: true },
    dimensions: undefined,
    inputType: "query",
  },
  {
    name: "NanoGPT's Nemotron document embed is sent document",
    spec: { model: "nvidia/Nemotron-3.5-Embed-8B-BF16", providerId: NANOGPT_PROVIDER_ID, mrl: false, inputType: "document", refusesMissingInputType: true },
    dimensions: undefined,
    inputType: "document",
  },
] satisfies readonly { name: string; spec: EmbedCase; dimensions: number | undefined; inputType: string | undefined }[])(
  "$name",
  async ({ spec, dimensions, inputType }) => {
    const [body, ...more] = await embedBodies(spec);
    expect(more).toEqual([]);
    expect({ dimensions: body?.["dimensions"], inputType: body?.["input_type"] }).toEqual({ dimensions, inputType });
  },
);
