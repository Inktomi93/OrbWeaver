// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// An image embed sends the body of the route its server states (`features.imageEmbedApi`): vLLM's chat-shaped
// `messages` body, with `dimensions` only for a model that honours it (`mrl`). A server on the same wire that states no
// image route (OpenRouter, whose multimodal embeddings take `input` parts) is refused before any dial, never sent the
// vLLM shape. No error text decides a retry.
import type { Capability } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const jsonBody = z.record(z.string(), z.unknown());
const MODEL = "joint-embedder";

function jointCapability(mrl: boolean): Capability {
  return { kind: "embedding", embedding: { dims: 2, maxInputTokens: 2048, mrl, input: ["text", "image"], output: ["vector"], instructionAware: false } };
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
  { providerId: "vllm", mrl: false, sent: [{ dimensions: false, messages: true }], refused: false },
  // An MRL model is asked for its width; the 400 that names `dimensions` fails the call instead of a silent re-ask.
  { providerId: "vllm", mrl: true, sent: [{ dimensions: true, messages: true }], refused: true },
  { providerId: "openrouter", mrl: false, sent: [], refused: true },
] as const)("a $providerId image embed with mrl $mrl sends the stated body and fails: $refused", async ({ providerId, mrl, sent, refused }) => {
  const server = embeddingServer();
  await using root = await createRuntimeRoot({ providerFetch: server.providerFetch });
  const connection = await wireConnection(root, {
    task: "imageEmbed",
    providerId,
    model: MODEL,
    ...(providerId === "vllm" ? { baseUrl: LOCAL_URL } : { key: "router-key" }),
    capability: jointCapability(mrl),
  });
  const settled = await root.app.runtime.executor
    .imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "text", input: "a lake at dusk" } })
    .then(
      (result) => ({ refused: false, vectors: result.vectors.length }),
      () => ({ refused: true, vectors: 0 }),
    );
  expect(settled.refused).toBe(refused);
  expect(server.bodies.map((body) => ({ dimensions: body["dimensions"] !== undefined, messages: Array.isArray(body["messages"]) }))).toEqual(sent);
});
