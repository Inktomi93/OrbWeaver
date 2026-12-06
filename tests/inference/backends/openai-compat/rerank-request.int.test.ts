// @subject packages/inference/src/backends/openai-compat/rerank.ts
// The rerank body is the server's (`features.rerankRequest`), never the wire's guess. Two servers on the openai-compat
// wire score the same multimodal pass: vLLM takes ScoreMultiModalParam content arrays and an instruction; OpenRouter
// takes a string query, a document with an image as `{ text, image }`, and no instruction field, and refuses an image
// query before any dial.
import type { Capability } from "@orb/contracts/inference";
import type { RerankQuery } from "@orb/contracts/role-clients";
import { expect, test } from "@orb/testkit/node";
import { settledProviderError } from "../../conformance/runtime.fixtures.ts";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const IMAGE_URL = "https://images.example.test/lake.png";
const MULTIMODAL: Capability = { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text", "image"], instructionAware: true } };
const DOCUMENTS = [
  { id: "text", text: "A lake at dusk." },
  { id: "picture", text: "The same lake.", image: IMAGE_URL },
];

/** Reranks once against a server that records each rerank body; a vLLM row's sleep probe answers awake. */
async function rerankBody(providerId: "vllm" | "openrouter", query: RerankQuery): Promise<{ readonly bodies: unknown[]; readonly refused: boolean }> {
  const bodies: unknown[] = [];
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (!new URL(request.url).pathname.endsWith("/rerank")) {
      return Response.json({ ["is_sleeping"]: false, data: [] });
    }
    bodies.push(await request.json());
    return Response.json({ results: [{ index: 0, ["relevance_score"]: 0.5 }] });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId,
    model: "vendor/reranker",
    ...(providerId === "vllm" ? { baseUrl: LOCAL_URL } : { key: "router-key" }),
    capability: MULTIMODAL,
  });
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.rerank({ signal: new AbortController().signal, connection, query, documents: DOCUMENTS, instruction: "Find the lake." }),
  );
  return { bodies, refused: error !== null };
}

test("a vLLM rerank sends content arrays and the instruction", async () => {
  const { bodies, refused } = await rerankBody("vllm", "where is the lake");
  expect(refused).toBe(false);
  expect(bodies).toEqual([
    {
      model: "vendor/reranker",
      query: "where is the lake",
      documents: [
        { content: [{ type: "text", text: "A lake at dusk." }] },
        {
          content: [
            { type: "image_url", ["image_url"]: { url: IMAGE_URL } },
            { type: "text", text: "The same lake." },
          ],
        },
      ],
      instruction: "Find the lake.",
    },
  ]);
});

test("an OpenRouter rerank sends a string query, a document image as { text, image }, and no instruction", async () => {
  const { bodies, refused } = await rerankBody("openrouter", "where is the lake");
  expect(refused).toBe(false);
  expect(bodies).toEqual([
    {
      model: "vendor/reranker",
      query: "where is the lake",
      documents: ["A lake at dusk.", { text: "The same lake.", image: IMAGE_URL }],
    },
  ]);
});

test("an OpenRouter rerank with an image query is refused before any dial; vLLM sends it", async () => {
  const imageQuery = { text: "this lake", image: IMAGE_URL };
  expect(await rerankBody("openrouter", imageQuery)).toEqual({ bodies: [], refused: true });
  expect((await rerankBody("vllm", imageQuery)).bodies).toHaveLength(1);
});
