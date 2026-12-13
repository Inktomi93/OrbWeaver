// @subject packages/inference/src/backends/openai-compat/rerank.ts
// The rerank body is the server's (`features.rerankRequest`), never the wire's guess. Two servers on the openai-compat
// wire score the same multimodal pass: vLLM takes ScoreMultiModalParam content arrays and an instruction; OpenRouter
// takes a string query, a document with an image as `{ text, image }`, and no instruction field, and refuses an image
// query before any dial. A server the user describes takes whichever body its row states.
import type { Capability, RerankRequestShape } from "@orb/contracts/inference";
import { CUSTOM_OPENAI_PROVIDER_ID, OPENROUTER_PROVIDER_ID, RERANK_REQUEST, VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { RerankQuery } from "@orb/contracts/role-clients";
import type { ProviderErrorKind } from "@orb/inference";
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

/** The row a case reranks on: a built-in server by its id, or the user's own server stating the body it takes. */
type RerankRow = typeof VLLM_PROVIDER_ID | typeof OPENROUTER_PROVIDER_ID | { readonly states: RerankRequestShape };

/** Where the rerank connection points: a built-in row by its id, or the user's own server stating the body it takes. */
function targetOf(row: RerankRow): Pick<Parameters<typeof wireConnection>[1], "providerId" | "baseUrl" | "key" | "declaredFeatures"> {
  if (row === OPENROUTER_PROVIDER_ID) {
    return { providerId: row, key: "router-key" };
  }
  if (row === VLLM_PROVIDER_ID) {
    return { providerId: row, baseUrl: LOCAL_URL };
  }
  return { providerId: CUSTOM_OPENAI_PROVIDER_ID, baseUrl: LOCAL_URL, declaredFeatures: { rerankPath: "/rerank", rerankRequest: row.states } };
}

/** Reranks once against a server that records each rerank body; a vLLM row's sleep probe answers awake. The refusal is
 *  the error's kind, `null` when the call answered. */
async function rerankBody(row: RerankRow, query: RerankQuery): Promise<{ readonly bodies: unknown[]; readonly refusal: ProviderErrorKind | null }> {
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
  const connection = await wireConnection(root, { task: "rerank", model: "vendor/reranker", ...targetOf(row), capability: MULTIMODAL });
  const { error } = await settledProviderError(() =>
    root.app.runtime.executor.rerank({ signal: new AbortController().signal, connection, query, documents: DOCUMENTS, instruction: "Find the lake." }),
  );
  return { bodies, refusal: error?.kind ?? null };
}

test("a vLLM rerank sends content arrays and the instruction", async () => {
  const { bodies, refusal } = await rerankBody(VLLM_PROVIDER_ID, "where is the lake");
  expect(refusal).toBeNull();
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
  const { bodies, refusal } = await rerankBody(OPENROUTER_PROVIDER_ID, "where is the lake");
  expect(refusal).toBeNull();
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
  expect(await rerankBody(OPENROUTER_PROVIDER_ID, imageQuery)).toEqual({ bodies: [], refusal: "invalid" });
  expect((await rerankBody(VLLM_PROVIDER_ID, imageQuery)).bodies).toHaveLength(1);
});

// The body follows the row's statement, not the provider: the user's own server stating OpenRouter's body is sent it, and
// stating the score body is sent that.
test("the user's own server is sent the rerank body its row states", async () => {
  const routerShaped = await rerankBody({ states: RERANK_REQUEST.textQueryImageDocuments }, "where is the lake");
  expect(routerShaped).toEqual({
    bodies: [{ model: "vendor/reranker", query: "where is the lake", documents: ["A lake at dusk.", { text: "The same lake.", image: IMAGE_URL }] }],
    refusal: null,
  });
  const scoreShaped = await rerankBody({ states: RERANK_REQUEST.scoreParams }, "where is the lake");
  expect(scoreShaped.bodies).toEqual([expect.objectContaining({ instruction: "Find the lake." })]);
});
