// The person's search answers keyword matches from the card index whenever semantic search cannot serve, names the cause,
// and turns semantic again on the next search once the cause clears. A target with no keyword index refuses with the
// cause's reason. Only the provider transport is scripted: the corpus endpoint serves both encoders and can fail the
// query embed.
// @subject packages/server/src/domain/search/verbs/search.ts
// @subject packages/server/src/domain/search/substrate/semantic-fallback.ts
// @subject packages/server/src/domain/search/substrate/model-readiness.ts
// @subject packages/server/src/domain/search/persistence/active-space.ts

import { createCharacterSchema } from "@orb/contracts/character";
import type { Principal } from "@orb/contracts/identity";
import { ownFunderOf } from "@orb/contracts/identity";
import type { UnifiedSearchResult } from "@orb/contracts/search";
import { SEARCH_FALLBACK_REASONS, SEARCH_MODEL_UNAVAILABLE } from "@orb/contracts/search";
import type { CharacterId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { z } from "zod";
import { executeAdmitted } from "../../workloads/funding.fixtures.ts";

const QUERY = "orbital ledger";
const EMBEDDINGS_PATH = "/v1/embeddings";
const INDEX_RUNS = [
  { kind: "index", params: { source: "all" } },
  { kind: "memory-backfill", params: {} },
  { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } },
] as const;
const REBUILD_KINDS: readonly string[] = INDEX_RUNS.map((run) => run.kind);
const refusalSchema = z.looseObject({ code: z.string(), cause: z.looseObject({ code: z.string() }) });
const warnSchema = z.looseObject({ level: z.string(), msg: z.string(), err: z.looseObject({ message: z.string() }).optional() });
const EMBED_FAILED_LOG = "search: the query embed failed; the person's search answers without semantic retrieval";

interface Box {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly card: CharacterId;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  /** Fail every later embeddings request at the provider. */
  readonly failEmbeds: () => void;
  /** Hold every later embeddings request until its caller aborts; resolves when one arrives. */
  readonly holdEmbeds: () => Promise<void>;
}

/** A root that runs no job on its own, whose owner has the corpus encoders, memory on and one card. */
async function ownerWithCard(stack: AsyncDisposableStack): Promise<Box> {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  });
  let embeds: "serve" | "fail" | "hold" = "serve";
  let held = Promise.withResolvers<void>();
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (embeds === "serve" || !new URL(request.url).pathname.endsWith(EMBEDDINGS_PATH)) {
      return await physical.execute(request);
    }
    if (embeds === "fail") {
      return new Response('{"error":{"message":"scripted encoder outage"}}', { status: 503, headers: { "content-type": "application/json" } });
    }
    held.resolve();
    return await new Promise<Response>((_resolve, reject) => {
      request.signal.addEventListener("abort", () => reject(new DOMException("The scripted embed was aborted.", "AbortError")), { once: true });
    });
  };
  const root = stack.use(await createServerHarness({ providerFetch, startJobs: false, logLevel: "warn" }));
  const principal = await root.requestPrincipalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
  const card = await caller.character.create({
    input: createCharacterSchema.parse({ handle: "ledger-keeper", name: "Ledger keeper", description: "Preserves the orbital ledger." }),
  });
  return {
    root,
    principal,
    card: card.id,
    caller,
    failEmbeds: (): void => {
      embeds = "fail";
    },
    holdEmbeds: (): Promise<void> => {
      embeds = "hold";
      held = Promise.withResolvers<void>();
      return held.promise;
    },
  };
}

async function runToSuccess(box: Box, input: (typeof INDEX_RUNS)[number]): Promise<void> {
  const job = await box.caller.workloads.start({ input, mode: "singular" });
  await executeAdmitted(box.root, job.id);
  await expect.poll(async () => (await box.caller.workloads.get({ id: job.id })).status).toBe("succeeded");
}

const search = (box: Box, over: "entities" | "characters" = "characters"): Promise<UnifiedSearchResult> =>
  box.caller.search.search({ query: QUERY, over, scope: { kind: "owner" }, topN: 5, rerank: false });

/** A keyword answer naming the owner's card, for `cause`. */
function keywordFor(box: Box, cause: string): Record<string, unknown> {
  return { retrieval: "keyword", cause, hits: [expect.objectContaining({ characterId: box.card, name: "Ledger keeper" })] };
}

test("a new account's search answers keyword matches as indexing while its first index builds, then is semantic on the next search", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await ownerWithCard(stack);
  const [cards, ...rest] = INDEX_RUNS;
  await runToSuccess(box, cards);

  expect(await search(box)).toMatchObject({ over: "characters", ...keywordFor(box, "indexing") });

  for (const run of rest) {
    await runToSuccess(box, run);
  }
  const semantic = await search(box);
  expect(semantic).not.toHaveProperty("retrieval");
  expect(semantic.hits).toContainEqual(expect.objectContaining({ characterId: box.card, relevance: expect.any(Number) }));
});

test("after the owner switches embedding models, search answers keyword matches as re-indexing until the rebuild finishes", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await ownerWithCard(stack);
  for (const run of INDEX_RUNS) {
    await runToSuccess(box, run);
  }
  // Control: the built library serves semantic search before the switch.
  expect(await search(box, "entities")).not.toHaveProperty("retrieval");

  const second = await seedEmbeddingConnection(box.root, box.principal, { model: CORPUS_ALTERNATE_EMBED_MODEL });
  await box.root.services.connection.setBinding({ principal: box.principal, task: "embed", connectionId: second.id });
  await box.root.settleBackground();

  expect(await search(box, "entities")).toMatchObject({ over: "entities", ...keywordFor(box, "reindexing") });

  const queued = (await box.root.services.workloads.list({ caller: box.principal, status: "queued" })).filter((row) => REBUILD_KINDS.includes(row.kind));
  expect(queued).not.toEqual([]);
  for (const row of queued) {
    await executeAdmitted(box.root, row.id);
    await expect.poll(async () => (await box.caller.workloads.get({ id: row.id })).status).toBe("succeeded");
  }
  expect(await search(box, "entities")).not.toHaveProperty("retrieval");
});

test("a query embed that fails answers keyword matches as the model unavailable, logs the failure, and a target with no keyword index refuses with that cause", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await ownerWithCard(stack);
  for (const run of INDEX_RUNS) {
    await runToSuccess(box, run);
  }
  expect(await search(box)).not.toHaveProperty("retrieval");
  const warnings = (): number =>
    box.root.observability
      .logLines()
      .map((line) => warnSchema.parse(JSON.parse(line)))
      .filter((record) => record.level === "warn" && record.msg === EMBED_FAILED_LOG && record.err !== undefined).length;
  const before = warnings();

  box.failEmbeds();
  expect(await search(box)).toMatchObject({ over: "characters", ...keywordFor(box, "unavailable") });
  expect(warnings() - before).toBe(1);
  // The refusal keeps the encoder's failure as its cause, under the model-unavailable refusal it was classified from.
  await expect(
    box.root.services.search.search({
      signal: new AbortController().signal,
      ownerId: ownFunderOf(await box.root.requestPrincipalFor(box.root.ownerId)),
      query: QUERY,
      over: "digests",
      scope: { kind: "owner" },
      topN: 5,
    }),
  ).rejects.toMatchObject({
    code: SEARCH_FALLBACK_REASONS.unavailable,
    cause: { code: SEARCH_MODEL_UNAVAILABLE, cause: expect.objectContaining({ message: expect.stringMatching(/scripted encoder outage/u) }) },
  });

  const refused = await box.caller.search.search({ query: QUERY, over: "digests", scope: { kind: "owner" }, topN: 5 }).then(
    () => null,
    (error: unknown) => refusalSchema.parse(error),
  );
  expect(refused).toMatchObject({ code: "BAD_REQUEST", cause: { code: SEARCH_FALLBACK_REASONS.unavailable } });
});

test("a search cancelled during its query embed stays cancelled: no keyword answer and no model-unavailable report", async () => {
  await using stack = new AsyncDisposableStack();
  const box = await ownerWithCard(stack);
  for (const run of INDEX_RUNS) {
    await runToSuccess(box, run);
  }
  const cancel = new AbortController();
  const reached = box.holdEmbeds();
  const answer = box.root.services.search.search({
    signal: cancel.signal,
    ownerId: ownFunderOf(await box.root.requestPrincipalFor(box.root.ownerId)),
    query: QUERY,
    over: "characters",
    scope: { kind: "owner" },
    topN: 5,
  });
  const settled = answer.then(
    (result) => ({ result }),
    (error: unknown) => ({ error }),
  );
  await reached;
  cancel.abort();
  const outcome = await settled;
  expect(outcome).not.toHaveProperty("result");
  expect(outcome).toHaveProperty("error");
  expect(outcome).not.toMatchObject({ error: { code: SEARCH_MODEL_UNAVAILABLE } });
  expect(box.root.observability.logLines()).not.toContainEqual(expect.stringContaining(EMBED_FAILED_LOG));
});
