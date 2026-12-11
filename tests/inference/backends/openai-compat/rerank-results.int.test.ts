// @subject packages/inference/src/backends/openai-compat/rerank.ts
// A rerank pass sends only the documents that can be scored, asks the server for the top N it was asked for, and maps
// the server's hits (an index into what was SENT) back to the caller's ids, best score first. A side past the model's
// window is cut client-side and the cut is logged; the server is asked for nothing about truncation.
import type { Capability } from "@orb/contracts/inference";
import { VLLM_PROVIDER_ID } from "@orb/contracts/inference";
import type { RerankResult } from "@orb/contracts/providers";
import type { RerankDocument } from "@orb/contracts/role-clients";
import { estimateTokens, safeTokenWindow } from "@orb/kit/tokens";
import { expect, test } from "@orb/testkit/node";
import { createRuntimeRoot, wireConnection } from "../../roles/runtime.fixtures.ts";

const LOCAL_URL = "http://box.local:8080/v1";
const LOG_SCAN_LIMIT = 200;
const SMALL_WINDOW = 200;
const TEXT_ONLY: Capability = { kind: "rerank", rerank: { maxInputTokens: 8192, input: ["text"], instructionAware: false } };

interface Scored {
  readonly result: RerankResult;
  readonly bodies: Record<string, unknown>[];
  readonly log: string;
}

/** One rerank on a vLLM row against a server that records each rerank body and answers with `results`. */
async function rerank(
  documents: readonly RerankDocument[],
  results: readonly { readonly index: number; readonly score: number }[],
  options: { readonly topN?: number; readonly capability?: Capability; readonly query?: string } = {},
): Promise<Scored> {
  const bodies: Record<string, unknown>[] = [];
  const providerFetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const request = new Request(input, init);
    if (!new URL(request.url).pathname.endsWith("/rerank")) {
      return Response.json({ ["is_sleeping"]: false, data: [] });
    }
    const body: unknown = await request.json();
    bodies.push(typeof body === "object" && body !== null ? Object.fromEntries(Object.entries(body)) : {});
    return Response.json({ results: results.map((hit) => ({ index: hit.index, ["relevance_score"]: hit.score })) });
  };
  await using root = await createRuntimeRoot({ providerFetch, logLevel: "warn" });
  const connection = await wireConnection(root, {
    task: "rerank",
    providerId: VLLM_PROVIDER_ID,
    baseUrl: LOCAL_URL,
    model: "vendor/reranker",
    capability: options.capability ?? TEXT_ONLY,
  });
  const result = await root.app.runtime.executor.rerank({
    signal: new AbortController().signal,
    connection,
    query: options.query ?? "where is the lake",
    documents,
    ...(options.topN === undefined ? {} : { topN: options.topN }),
  });
  return { result, bodies, log: root.observability.logLines(LOG_SCAN_LIMIT).join("\n") };
}

const DOCS: readonly RerankDocument[] = [
  { id: "alpha", text: "alpha" },
  { id: "blank", text: "   " },
  { id: "gamma", text: "gamma" },
];

test("hits come back as the caller's ids, best score first, with the server's index read over the documents that were sent", async () => {
  // The blank document is never sent, so the server's index 1 is the caller's third document.
  const { result, bodies } = await rerank(DOCS, [
    { index: 0, score: 0.2 },
    { index: 1, score: 0.9 },
  ]);

  expect(bodies[0]?.["documents"]).toStrictEqual(["alpha", "gamma"]);
  expect(result.hits).toStrictEqual([
    { id: "gamma", score: 0.9 },
    { id: "alpha", score: 0.2 },
  ]);
});

test("an index the server states past the sent documents is dropped, and a pass with nothing scorable dials nothing", async () => {
  const stray = await rerank(DOCS, [
    { index: 0, score: 0.4 },
    { index: 7, score: 0.99 },
  ]);
  expect(stray.result.hits).toStrictEqual([{ id: "alpha", score: 0.4 }]);

  const none = await rerank([{ id: "blank", text: " " }], [{ index: 0, score: 1 }]);
  expect(none.result.hits).toStrictEqual([]);
  expect(none.bodies).toStrictEqual([]);
});

test("a top N is asked of the server and kept on the hits it returns, zero keeps none, and an unasked pass sends no top_n", async () => {
  const returned = [
    { index: 0, score: 0.1 },
    { index: 1, score: 0.8 },
    { index: 2, score: 0.5 },
  ];
  const docs: readonly RerankDocument[] = [
    { id: "a", text: "a" },
    { id: "b", text: "b" },
    { id: "c", text: "c" },
  ];

  const two = await rerank(docs, returned, { topN: 2 });
  expect(two.bodies[0]?.["top_n"]).toBe(2);
  expect(two.result.hits).toStrictEqual([
    { id: "b", score: 0.8 },
    { id: "c", score: 0.5 },
  ]);

  const zero = await rerank(docs, returned, { topN: 0 });
  expect(zero.result.hits).toStrictEqual([]);

  const open = await rerank(docs, returned);
  expect(Object.hasOwn(open.bodies[0] ?? {}, "top_n")).toBe(false);
  expect(open.result.hits).toHaveLength(3);
});

test("a query and a document past the model's window are cut before the send and each cut is logged, while a short pair is sent whole", async () => {
  const small: Capability = { kind: "rerank", rerank: { maxInputTokens: SMALL_WINDOW, input: ["text"], instructionAware: false } };
  const longQuery = "q".repeat(2000);
  const longDocument = "d".repeat(2000);

  const cut = await rerank([{ id: "long", text: longDocument }], [{ index: 0, score: 1 }], { capability: small, query: longQuery });
  const sentQuery = String(cut.bodies[0]?.["query"]);
  const sentDocument = String(cut.bodies[0]?.["documents"]);
  // The pair rides inside the safe window, which discounts the estimate's proportional error, never the raw one.
  expect(sentQuery.length).toBeLessThan(longQuery.length);
  expect(sentDocument.length).toBeLessThan(longDocument.length);
  expect(estimateTokens(sentQuery) + estimateTokens(sentDocument)).toBeLessThan(safeTokenWindow(SMALL_WINDOW));
  expect(cut.log).toContain("provider.rerank-clamped");
  expect(cut.log).toContain('"side":"query"');
  expect(cut.log).toContain('"side":"document"');
  // The server is asked for nothing about truncation: the cut is the client's.
  expect(Object.keys(cut.bodies[0] ?? {}).sort()).toStrictEqual(["documents", "model", "query"]);

  const whole = await rerank([{ id: "short", text: "short" }], [{ index: 0, score: 1 }], { capability: small, query: "short" });
  expect(whole.bodies[0]?.["query"]).toBe("short");
  expect(whole.log).not.toContain("provider.rerank-clamped");
});
