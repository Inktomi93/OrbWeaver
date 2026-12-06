// @subject packages/inference/src/backends/openai-compat/embed.ts
// The embed body is spelled from the model's capability, never from error text or a model name: `dimensions` rides
// only for a model that honours it (`mrl`), and `input_type` rides, as the call's side, only for a model that takes
// one (`takesInputType`, curated for Perplexity v2). Two models on the same openai-compat server state different facts.
import type { Capability } from "@orb/contracts/inference";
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
  readonly inputType?: "query" | "document";
}

/** Embeds one text through the role client and returns the body of each embeddings POST the server saw. */
async function embedBodies(spec: EmbedCase): Promise<readonly Record<string, unknown>[]> {
  const bodies: Record<string, unknown>[] = [];
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (request.method === "GET") {
      return Response.json(JSON.parse(MODEL_LIST));
    }
    bodies.push(jsonBody.parse(await request.json()));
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
  const connection = await wireConnection(root, { task: "embed", providerId: "vllm", model: spec.model, baseUrl: LOCAL_URL, capability: embedding });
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
] satisfies readonly { name: string; spec: EmbedCase; dimensions: number | undefined; inputType: string | undefined }[])(
  "$name",
  async ({ spec, dimensions, inputType }) => {
    const [body, ...more] = await embedBodies(spec);
    expect(more).toEqual([]);
    expect({ dimensions: body?.["dimensions"], inputType: body?.["input_type"] }).toEqual({ dimensions, inputType });
  },
);
