// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// An image embed sends the body of the route its server states (`features.imageEmbedApi`): vLLM's chat-shaped
// `messages` body, with `dimensions` only for a model that honours it (`mrl`). A server on the same wire that states no
// image route (OpenRouter, whose multimodal embeddings take `input` parts) is refused before any dial, never sent the
// vLLM shape. A Custom server row states no route, so it is refused until its connection declares vLLM's, and is then
// sent that body: the route is the row's or the connection's statement, never its provider. NanoGPT's `embedding-items` route sends one `input` item in the form the model's curated row
// states, and a model whose row states no form is refused before any dial. No error text decides a retry.
import type { Capability } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, NANOGPT_PROVIDER_ID, OPENROUTER_PROVIDER_ID, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { ImageEmbedInput } from "@orb/contracts/role-clients";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const jsonBody = z.record(z.string(), z.unknown());
const MODEL = "joint-embedder";

function jointEmbedding(mrl: boolean): Extract<Capability, { readonly kind: "embedding" }>["embedding"] {
  return { dims: 2, maxInputTokens: 2048, mrl, input: ["text", "image"], output: ["vector"], instructionAware: false };
}

function jointCapability(mrl: boolean): Capability {
  return { kind: "embedding", embedding: jointEmbedding(mrl) };
}

/** A server that records each embeddings POST body; a `dimensions` field is refused the way a fixed-width pooler does. */
function embeddingServer(): {
  readonly bodies: Record<string, unknown>[];
  readonly providerFetch: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
} {
  const bodies: Record<string, unknown>[] = [];
  return {
    bodies,
    providerFetch: async (input, init): Promise<Response> => {
      const request = new Request(input, init);
      if (request.method === "GET") {
        return Response.json({ object: "list", data: [] });
      }
      const body = jsonBody.parse(await request.json());
      bodies.push(body);
      return body["dimensions"] === undefined
        ? Response.json({ object: "list", model: MODEL, data: [{ object: "embedding", index: 0, embedding: [0.6, 0.8] }] })
        : Response.json({ error: { message: "this pooler does not accept dimensions" } }, { status: 400 });
    },
  };
}

test.for([
  { row: VLLM_PROVIDER_ID, mrl: false, sent: [{ dimensions: false, messages: true }], refusal: null },
  // An MRL model is asked for its width; the 400 that names `dimensions` fails the call instead of a silent re-ask.
  { row: VLLM_PROVIDER_ID, mrl: true, sent: [{ dimensions: true, messages: true }], refusal: "invalid" },
  { row: OPENROUTER_PROVIDER_ID, mrl: false, sent: [], refusal: "invalid" },
  // The Custom row bakes no image route: its server is unknown, so nothing is sent until the connection declares one.
  { row: CUSTOM_OPENAI_PROVIDER_ID, mrl: false, sent: [], refusal: "invalid" },
  // A connection that declares vLLM's route is sent vLLM's body.
  { row: CUSTOM_OPENAI_PROVIDER_ID, mrl: false, declared: { imageEmbedApi: "vllm-messages" }, sent: [{ dimensions: false, messages: true }], refusal: null },
] as const)("a $row image embed with mrl $mrl sends the stated body and is refused as $refusal", async ({ row, mrl, sent, refusal, ...rest }) => {
  const server = embeddingServer();
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const target = row === OPENROUTER_PROVIDER_ID ? { key: "router-key" } : { baseUrl: LOCAL_URL };
  const connection = await wireConnection(root, {
    task: "imageEmbed",
    providerId: row,
    model: MODEL,
    ...target,
    capability: jointCapability(mrl),
    ...("declared" in rest ? { declaredFeatures: rest.declared } : {}),
  });
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "text", input: "a lake at dusk" } }),
  );
  expect(error?.kind ?? null).toBe(refusal);
  expect(server.bodies.map((body) => ({ dimensions: body["dimensions"] !== undefined, messages: Array.isArray(body["messages"]) }))).toEqual(sent);
});

const IMAGE_URL = "data:image/png;base64,iVBORw0KGgo=";
const IMAGE_PART = { type: "image_url", ["image_url"]: { url: IMAGE_URL } };

// The stored row declares only the width: the item form, the image input and the input-type words come from the curated rows.
test.for([
  {
    model: "cohere/embed-5-fast",
    input: { kind: "image", input: IMAGE_URL },
    sent: [{ model: "cohere/embed-5-fast", input: [{ content: [IMAGE_PART] }], ["input_type"]: "image" }],
    refusal: null,
  },
  {
    model: "cohere/embed-5-fast",
    input: { kind: "text", input: "a lake at dusk" },
    sent: [{ model: "cohere/embed-5-fast", input: ["a lake at dusk"], ["input_type"]: "search_query" }],
    refusal: null,
  },
  {
    model: "nvidia/Nemotron-3.5-Embed-1B-BF16",
    input: { kind: "multimodal", input: { image: IMAGE_URL, text: "a red square" } },
    sent: [{ model: "nvidia/Nemotron-3.5-Embed-1B-BF16", input: [[IMAGE_PART, { type: "text", text: "a red square" }]], ["input_type"]: "document" }],
    refusal: null,
  },
  // The list states image input for this model, but no row states its item form.
  { model: "perplexity/pplx-embed-v2-context-9b", input: { kind: "image", input: IMAGE_URL }, sent: [], refusal: "invalid" },
] satisfies readonly { model: string; input: ImageEmbedInput; sent: readonly Record<string, unknown>[]; refusal: "invalid" | null }[])(
  "a NanoGPT $model $input.kind embed sends the model's own item form",
  async ({ model, input, sent, refusal }) => {
    const server = embeddingServer();
    await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
    const connection = await wireConnection(root, {
      task: "imageEmbed",
      providerId: NANOGPT_PROVIDER_ID,
      model,
      declared: { kind: "embedding", embedding: { dims: 2, maxInputTokens: 2048, mrl: false, ...(sent.length === 0 ? { input: ["text", "image"] } : {}) } },
    });
    let vectors = 0;
    const { error } = await settledProviderError(async () => {
      vectors = (await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input })).vectors.length;
    });
    expect(server.bodies).toEqual(sent);
    // A model whose row states no item form is refused as invalid before any dial; every other row returns the server's one vector.
    expect(error?.kind ?? null).toBe(refusal);
    expect(vectors).toBe(sent.length);
  },
);

// A user's own server that takes the `embedding-items` route states the item form its model reads itself; with none stated it is
// refused before any dial, the way a curated row without one is.
test.for([
  { imageItem: "part-array", sent: [{ model: MODEL, input: [[IMAGE_PART]] }], refusal: null },
  { imageItem: "content-object", sent: [{ model: MODEL, input: [{ content: [IMAGE_PART] }] }], refusal: null },
  { imageItem: undefined, sent: [], refusal: "invalid" },
] as const)(
  "a custom server on the embedding-items route with item form $imageItem sends $sent and is refused as $refusal",
  async ({ imageItem, sent, refusal }) => {
    const server = embeddingServer();
    await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
    const embedding = { ...jointEmbedding(false), ...(imageItem === undefined ? {} : { imageItem }) };
    const connection = await wireConnection(root, {
      task: "imageEmbed",
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      model: MODEL,
      baseUrl: LOCAL_URL,
      capability: { kind: "embedding", embedding },
      declaredFeatures: { imageEmbedApi: "embedding-items" },
    });
    const { error } = await settledProviderError(() =>
      root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "image", input: IMAGE_URL } }),
    );
    expect(error?.kind ?? null).toBe(refusal);
    expect(server.bodies).toEqual(sent);
  },
);
