// The runtime embed path writes one embedding_calls row per owned send: a cleared binding refuses implicit
// resolution with the ledger unchanged, concurrent batches land their rows in send order without stalling a freed
// worker, and a pre-cancelled local-light embed records no row.
// @subject packages/inference/src/roles/executor.ts
// @subject packages/inference/src/backends/openai-compat/embed.ts
// @subject packages/inference/src/backends/openai-compat/image-embed.ts
// @subject packages/server/src/domain/embeddings/verbs/record-usage.ts
// @subject packages/inference/src/resolve/resolve-task.ts

import { embeddingCalls } from "@orb/db";
import type { LocalLightModelCache } from "@orb/inference";
import { NoConnectionError, ProviderError } from "@orb/inference";
import { DEFAULT_EMBED_MODEL } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { asc } from "drizzle-orm";
import { createRuntimeRoot, RUNTIME_ENDPOINT, RUNTIME_KEY, runtimeConnection, wireConnection } from "../../../../inference/roles/runtime.fixtures.ts";

test("a cleared real embedding binding refuses implicit resolution while its owned row remains explicitly resolvable", async () => {
  const requests: string[] = [];
  const model = "binding-authority-embed";
  const witness = "The bound encoder receives this physical input.";
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    requests.push(`${request.method} ${url.pathname} ${await request.text()}`);
    if (request.method === "GET" && url.pathname.endsWith("/models")) {
      return Response.json({ data: [{ id: model }] });
    }
    if (request.method === "POST" && url.pathname.endsWith("/embeddings")) {
      return Response.json({ model, data: [{ index: 0, embedding: [1, 0, 0] }], usage: { ["prompt_tokens"]: 1, ["total_tokens"]: 1 } });
    }
    throw new Error(`unscripted binding-authority provider request: ${request.method} ${url.pathname}`);
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await runtimeConnection(root, "embed", {
    providerId: "custom-openai",
    model,
    baseUrl: RUNTIME_ENDPOINT,
    key: RUNTIME_KEY,
    allowBackground: true,
    declared: { kind: "embedding", embedding: { dims: 3, input: ["text"] }, server: { detectServer: false } },
  });
  const principal = await root.principalFor(root.ownerId);
  await root.services.connection.setBinding({ principal, task: "embed", connectionId: connection.connectionId });
  await root.settleBackground();
  const implicit = await root.app.runtime.resolve({ principal, task: "embed", reach: "held", signal: new AbortController().signal });
  const explicit = await root.app.runtime.resolve({
    signal: new AbortController().signal,
    principal,
    task: "embed",
    connectionId: connection.connectionId,
    reach: "held",
  });
  expect(implicit.resolved.connectionId).toBe(connection.connectionId);
  expect(explicit.resolved.connectionId).toBe(implicit.resolved.connectionId);
  if (implicit.resolved.task !== "embed") {
    throw new Error("the real binding did not resolve its embedding task");
  }
  const result = await root.app.runtime.executor.embed({
    signal: new AbortController().signal,
    connection: { ...implicit.resolved, task: implicit.resolved.task },
    input: witness,
  });
  expect(result.vectors[0]).toEqual(new Float32Array([1, 0, 0]));
  expect(requests.some((request) => request.includes("/embeddings") && request.includes(witness))).toBe(true);
  await root.services.connection.setBinding({ principal, task: "embed", connectionId: null });
  await root.settleBackground();
  const beforeRequests = [...requests];
  const beforeAccounting = await root.db.select().from(embeddingCalls);
  expect(beforeAccounting).toEqual(
    expect.arrayContaining([expect.objectContaining({ ownerId: root.ownerId, connectionId: connection.connectionId, task: "embed" })]),
  );
  await expect(root.app.runtime.resolve({ principal, task: "embed", reach: "held", signal: new AbortController().signal })).rejects.toBeInstanceOf(
    NoConnectionError,
  );
  expect(
    (
      await root.app.runtime.resolve({
        signal: new AbortController().signal,
        principal,
        task: "embed",
        connectionId: connection.connectionId,
        reach: "held",
      })
    ).resolved.connectionId,
  ).toBe(connection.connectionId);
  expect(requests).toEqual(beforeRequests);
  expect(await root.db.select().from(embeddingCalls)).toEqual(beforeAccounting);
});

/** One embed of `count` single-input batches. The provider holds the first-sent batch until the last-sent one is
 *  answered, so the answers arrive in the order a slow first response gives, with no timer. A held batch that blocks a
 *  worker stalls the last one's send, so that case never releases and times out. */
async function embedWithFirstBatchHeld(count: number): Promise<readonly number[]> {
  const model = "ordered-ledger-embed";
  const inputs = Array.from({ length: count }, (_, sent) => `ledger batch input ${String(sent)}`);
  const promptTokensBySent = inputs.map((_, sent) => (sent + 1) * 11);
  const answered: number[] = [];
  const lastAnswered = Promise.withResolvers<void>();
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (request.method === "GET" && url.pathname.endsWith("/models")) {
      return Response.json({ data: [{ id: model }] });
    }
    if (request.method === "POST" && url.pathname.endsWith("/embeddings")) {
      const body = await request.text();
      const sent = inputs.findIndex((text) => body.includes(text));
      if (sent === 0) {
        await lastAnswered.promise;
      }
      answered.push(sent);
      if (sent === count - 1) {
        lastAnswered.resolve();
      }
      const promptTokens = promptTokensBySent[sent];
      return Response.json({ model, data: [{ index: 0, embedding: [1, 0, 0] }], usage: { ["prompt_tokens"]: promptTokens, ["total_tokens"]: promptTokens } });
    }
    throw new Error(`unscripted ordered-ledger provider request: ${request.method} ${url.pathname}`);
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await runtimeConnection(root, "embed", {
    providerId: "custom-openai",
    model,
    baseUrl: RUNTIME_ENDPOINT,
    key: RUNTIME_KEY,
    allowBackground: true,
    declared: { kind: "embedding", embedding: { dims: 3, input: ["text"], maxBatchInputs: 1 }, server: { detectServer: false } },
  });
  await root.settleBackground();
  await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: inputs });
  await root.settleBackground();
  const rows = await root.db.select().from(embeddingCalls).orderBy(asc(embeddingCalls.id));
  expect(rows.map((row) => row.promptTokens)).toEqual(promptTokensBySent);
  return answered;
}

test("concurrent embed batches write their ledger rows in send order, whichever the provider answers first", async () => {
  expect(await embedWithFirstBatchHeld(2)).toEqual([1, 0]);
});

test("a held first batch does not stop a freed worker from sending the next batch, and the ledger still lands in send order", async () => {
  // Five batches over the default four workers: the fifth is sent only once a worker is free to take it.
  expect(await embedWithFirstBatchHeld(5)).toEqual([1, 2, 3, 4, 0]);
});

test("concurrent image-embed batches write their ledger rows in send order, whichever the provider answers first", async () => {
  const model = "ordered-ledger-joint";
  const inputs = ["a lake at dusk", "the same lake at dawn"];
  const promptTokensBySent = [11, 22];
  const answered: number[] = [];
  const lastAnswered = Promise.withResolvers<void>();
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST" || !new URL(request.url).pathname.endsWith("/embeddings")) {
      return Response.json({ ["is_sleeping"]: false, data: [] });
    }
    const body = await request.text();
    const sent = inputs.findIndex((text) => body.includes(text));
    // The first-sent batch answers only after the last one, so the provider's order is the reverse of the send order.
    if (sent === 0) {
      await lastAnswered.promise;
    }
    answered.push(sent);
    if (sent === inputs.length - 1) {
      lastAnswered.resolve();
    }
    const promptTokens = promptTokensBySent[sent];
    return Response.json({ model, data: [{ index: 0, embedding: [0.6, 0.8] }], usage: { ["prompt_tokens"]: promptTokens, ["total_tokens"]: promptTokens } });
  };
  await using root = await createRuntimeRoot({ providerFetch });
  const connection = await wireConnection(root, {
    task: "imageEmbed",
    providerId: "vllm",
    model,
    baseUrl: "http://box.local:8080/v1",
    capability: {
      kind: "embedding",
      embedding: { dims: 2, maxInputTokens: 2048, mrl: false, input: ["text", "image"], output: ["vector"], instructionAware: false },
    },
  });
  await root.settleBackground();
  await root.app.runtime.executor.imageEmbed({ signal: new AbortController().signal, connection, input: { kind: "text", input: inputs } });
  await root.settleBackground();

  expect(answered).toEqual([1, 0]);
  const rows = await root.db.select().from(embeddingCalls).orderBy(asc(embeddingCalls.id));
  expect(rows.map((row) => row.promptTokens)).toEqual(promptTokensBySent);
});

test("a pre-cancelled local-light embedding crosses real accounting without loading a model or exposing the caller reason", async () => {
  // The scripted model edge counts what reaches it; the control below proves the count moves for a live embed.
  const embedded: string[] = [];
  let width = 0;
  const unscripted = (): Promise<never> => Promise.reject(new Error("unscripted local-light model call"));
  const localLightCache: LocalLightModelCache = {
    embedTexts: (_model, texts) => {
      embedded.push(...texts);
      return Promise.resolve(texts.map(() => new Float32Array(width).fill(1)));
    },
    scorePairs: unscripted,
    embedImages: unscripted,
    embedClipTexts: unscripted,
    // Each model call waits for its load first; this scripted edge has nothing to load.
    preload: () => Promise.resolve(),
    loadFailed: () => false,
  };
  await using root = await createRuntimeRoot({ localLightCache });
  const connection = await runtimeConnection(root, "embed", { providerId: "local-light", model: DEFAULT_EMBED_MODEL, baseUrl: null, allowBackground: true });
  if (connection.capability.kind !== "embedding") {
    throw new Error("the local-light embed connection did not resolve an embedding capability");
  }
  width = connection.capability.embedding.dims;

  const cancel = new AbortController();
  cancel.abort(new DOMException("connection timeout network overload", "TimeoutError"));
  const failure = await root.app.runtime.executor.embed({ connection, input: ["cancelled"], signal: cancel.signal }).catch((error: unknown) => error);
  await root.settleBackground();
  expect(failure).toBeInstanceOf(ProviderError);
  expect(failure).toMatchObject({ kind: "aborted", retryable: false });
  expect(failure instanceof Error && /connection|timeout|network|overload/u.test(failure.message)).toBe(false);
  expect(embedded).toEqual([]);
  expect(await root.db.select().from(embeddingCalls)).toEqual([]);

  await root.app.runtime.executor.embed({ signal: new AbortController().signal, connection, input: ["live"] });
  await root.settleBackground();
  expect(embedded).toEqual(["live"]);
  expect(await root.db.select().from(embeddingCalls)).toHaveLength(1);
});
