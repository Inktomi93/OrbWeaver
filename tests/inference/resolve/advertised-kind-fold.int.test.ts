// @subject packages/inference/src/capability/synthesize.ts
// A model list's statement describes one kind. A connection that declares a kind other than the list row's must not
// fold that row into its own kind: an embedding row's input limit is no fact about a reranker.
import { OPENROUTER_PROVIDER_ID, RERANK_FLOOR } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, RUNTIME_KEY } from "../roles/runtime.fixtures.ts";

const OPENROUTER = OPENROUTER_PROVIDER_ID;
const EMBED_MODEL = "vendor/embed-model";
const RERANK_MODEL = "vendor/rerank-model";
const EMBED_WINDOW = 32_000;
const RERANK_WINDOW = 4096;

function listRow(id: string, output: string, window: number): Record<string, unknown> {
  return { id, architecture: { ["input_modalities"]: ["text"], ["output_modalities"]: [output] }, ["context_length"]: window };
}

/** The router's kind lists: the embedding list carries the embedder, the rerank list the reranker, the chat list nothing. */
const KIND_LIST_ROWS: Readonly<Record<string, readonly Record<string, unknown>[]>> = {
  embeddings: [listRow(EMBED_MODEL, "embeddings", EMBED_WINDOW)],
  rerank: [listRow(RERANK_MODEL, "rerank", RERANK_WINDOW)],
};

const routerLists: typeof fetch = (input, init) => {
  const url = new URL(new Request(input, init).url);
  const rows = KIND_LIST_ROWS[url.searchParams.get("output_modalities") ?? ""] ?? [];
  return Promise.resolve(Response.json({ object: "list", data: url.pathname.endsWith("/models") ? rows : [], models: [] }));
};

test("a connection declared rerank never takes an embedding list row's input limit", async () => {
  await using root = await createRuntimeRoot({ providerFetch: routerLists });
  const principal = await root.principalFor(root.ownerId);
  const credential = await root.services.credentials.add({ principal, provider: OPENROUTER, key: RUNTIME_KEY });
  const rerankAt = async (model: string): Promise<number> => {
    const row = await root.services.connection.create({
      principal,
      providerId: OPENROUTER,
      credentialId: credential.id,
      baseUrl: null,
      model,
      declared: { kind: "rerank" },
    });
    const { resolved } = await root.app.runtime.resolve({
      reach: "full",
      signal: new AbortController().signal,
      principal,
      task: "rerank",
      connectionId: row.id,
    });
    if (resolved.capability.kind !== "rerank") {
      throw new Error(`expected a rerank capability for ${model}, got ${resolved.capability.kind}`);
    }
    return resolved.capability.rerank.maxInputTokens;
  };

  // Control: the list's own rerank row reaches the rerank fold.
  expect(await rerankAt(RERANK_MODEL)).toBe(RERANK_WINDOW);
  // The embedding row is evidence about an embedder only, so the reranker keeps its floor.
  expect(await rerankAt(EMBED_MODEL)).toBe(RERANK_FLOOR.maxInputTokens);
});
