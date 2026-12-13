// A library stored before generation identity narrowed to the space-defining features keeps its vectors: its generation
// row carries the fingerprint hashed over every resolved feature, and search still serves from it. Boot re-indexes
// nothing and rewrites the row to the narrowed fingerprint; so does the first embed that resolves the owner's target
// before boot's scan reaches it, keeping the stored id. A fingerprint neither identity mints is a moved encoder: a
// recall's search refuses it as re-indexing, and the person's search answers keyword matches as re-indexing.
// @subject packages/server/src/primitives/embedding-generation/index.ts
// @subject packages/server/src/domain/embeddings/verbs/stale-generation-owners.ts
// @subject packages/server/src/domain/embeddings/generation/target.ts
// @subject packages/server/src/domain/search/persistence/space.ts

import { createCharacterSchema } from "@orb/contracts/character";
import { ownFunderOf } from "@orb/contracts/identity";
import { SEARCH_SPACE_REINDEXING } from "@orb/contracts/search";
import { characterEmbeddings, embedGenerations, embedGenerationTargets, embedSpaceState } from "@orb/db";
import type { EmbedGenerationId, UserId } from "@orb/kit/ids";
import { brandedId } from "@orb/kit/ids";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusConnections,
} from "@orb/testkit/node/composed";
import { and, eq } from "drizzle-orm";
import { executeAdmitted } from "../../workloads/funding.fixtures.ts";

// The fingerprints the corpus embedder's generation was stored with before the identity narrowed, each read off the generation
// row the code that minted it wrote for the same corpus connection, never derived from the code under test: the build that
// hashed every resolved feature, and release v0.7.1, which hashed the whole capability as well.
const STORED_BEFORE_NARROWING = [
  { build: "the build that hashed every resolved feature", fingerprint: "e2e54a81f33a797e355228d19a2950bdbeadc28e3db53535e8b50173b3a88840" },
  { build: "release v0.7.1", fingerprint: "792b535bf5392c15a9f77e3e554c8bcd229b079e170afa638eb36564760751d5" },
] as const;
const INDEX_RUNS = [
  { kind: "index", params: { source: "all" } },
  { kind: "memory-backfill", params: {} },
  { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } },
] as const;

/** The owner's embed library, fully promoted, and the generation row it is stored under. */
async function indexedLibrary(
  root: ServerTestHarness,
): Promise<{ readonly ownerId: UserId; readonly generationId: EmbedGenerationId; readonly fingerprint: string }> {
  const principal = await root.requestPrincipalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  await caller.settings.updateUserSettingsSection({ section: "memory", patch: { enabled: true } });
  await caller.character.create({
    input: createCharacterSchema.parse({ handle: "ledger-keeper", name: "Ledger keeper", description: "Preserves the orbital ledger." }),
  });
  for (const input of INDEX_RUNS) {
    const job = await caller.workloads.start({ input, mode: "singular" });
    await executeAdmitted(root, job.id);
    await expect.poll(async () => (await caller.workloads.get({ id: job.id })).status).toBe("succeeded");
  }
  await root.settleBackground();
  const target = await root.db
    .select({ generationId: embedGenerationTargets.generationId, fingerprint: embedGenerations.fingerprint })
    .from(embedGenerationTargets)
    .innerJoin(embedGenerations, eq(embedGenerations.id, embedGenerationTargets.generationId))
    .where(and(eq(embedGenerationTargets.ownerId, root.ownerId), eq(embedGenerationTargets.task, "embed")))
    .get();
  if (target === undefined) {
    throw new Error("the index runs stored no embed target");
  }
  return { ownerId: root.ownerId, ...target };
}

async function searchOf(root: ServerTestHarness, ownerId: UserId): ReturnType<ServerTestHarness["services"]["search"]["search"]> {
  return await root.services.search.search({
    signal: new AbortController().signal,
    ownerId: ownFunderOf(await root.requestPrincipalFor(ownerId)),
    query: "orbital ledger",
    over: "entities",
    scope: { kind: "owner" },
    topN: 5,
  });
}

async function storedVectors(root: ServerTestHarness, generationId: EmbedGenerationId): Promise<number> {
  return (await root.db.select({ id: characterEmbeddings.id }).from(characterEmbeddings).where(eq(characterEmbeddings.generationId, generationId))).length;
}

function corpusExecution(): ReturnType<typeof createCorpusProviderExecution>["execute"] {
  return createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
  }).execute;
}

test.for(STORED_BEFORE_NARROWING)(
  "a library stored by $build keeps serving search, and boot keeps its vectors and rewrites the row",
  async ({ fingerprint }) => {
    await using root = await createServerHarness({ providerFetch: corpusExecution(), startJobs: false });
    const library = await indexedLibrary(root);
    // Positive control: the narrowed identity stores another fingerprint, so the plant below changes what the row says.
    expect(library.fingerprint).not.toBe(fingerprint);
    const vectors = await storedVectors(root, library.generationId);
    expect(vectors).toBeGreaterThan(0);
    await root.db.update(embedGenerations).set({ fingerprint }).where(eq(embedGenerations.id, library.generationId));

    expect((await searchOf(root, library.ownerId)).hits).not.toEqual([]);

    root.app.detachStaleSpaceReindex();
    await root.settleBackground();
    const admin = await root.requestPrincipalFor(root.ownerId);
    expect(await root.services.workloads.list({ caller: admin, ownerId: library.ownerId, status: "queued" })).toEqual([]);
    const after = await root.db
      .select({ generationId: embedGenerationTargets.generationId, fingerprint: embedGenerations.fingerprint })
      .from(embedGenerationTargets)
      .innerJoin(embedGenerations, eq(embedGenerations.id, embedGenerationTargets.generationId))
      .where(and(eq(embedGenerationTargets.ownerId, library.ownerId), eq(embedGenerationTargets.task, "embed")))
      .get();
    expect(after).toEqual({ generationId: library.generationId, fingerprint: library.fingerprint });
    expect(await storedVectors(root, library.generationId)).toBe(vectors);
    expect((await searchOf(root, library.ownerId)).hits).not.toEqual([]);
  },
);

/** The owner's embed target and its generation's fingerprint, as stored. */
async function storedTarget(root: ServerTestHarness, ownerId: UserId): Promise<{ readonly generationId: string; readonly fingerprint: string } | undefined> {
  return await root.db
    .select({ generationId: embedGenerationTargets.generationId, fingerprint: embedGenerations.fingerprint })
    .from(embedGenerationTargets)
    .innerJoin(embedGenerations, eq(embedGenerations.id, embedGenerationTargets.generationId))
    .where(and(eq(embedGenerationTargets.ownerId, ownerId), eq(embedGenerationTargets.task, "embed")))
    .get();
}

/** Move the library onto the row a pre-narrowing install holds: its own id, minted by the old hash, and the old
 *  fingerprint, with the target, the active space and the vectors pointing at it. */
async function plantPreNarrowingRow(root: ServerTestHarness, generationId: EmbedGenerationId, fingerprint: string): Promise<EmbedGenerationId> {
  const current = await root.db.select().from(embedGenerations).where(eq(embedGenerations.id, generationId)).get();
  if (current === undefined) {
    throw new Error("the stored target names no generation row");
  }
  const previous = brandedId("EmbedGenerationId").parse(`pre-narrowing-${generationId}`);
  await root.db.insert(embedGenerations).values({ ...current, id: previous, fingerprint });
  await root.db.update(characterEmbeddings).set({ generationId: previous }).where(eq(characterEmbeddings.generationId, generationId));
  await root.db.update(embedGenerationTargets).set({ generationId: previous }).where(eq(embedGenerationTargets.generationId, generationId));
  await root.db.update(embedSpaceState).set({ activeGenerationId: previous }).where(eq(embedSpaceState.activeGenerationId, generationId));
  return previous;
}

test.for(STORED_BEFORE_NARROWING)(
  "an index run over a library stored by $build keeps its id and vectors and rewrites its fingerprint, before any boot scan",
  async ({ fingerprint }) => {
    await using root = await createServerHarness({ providerFetch: corpusExecution(), startJobs: false });
    const library = await indexedLibrary(root);
    const previous = await plantPreNarrowingRow(root, library.generationId, fingerprint);
    const vectors = await storedVectors(root, previous);
    expect(vectors).toBeGreaterThan(0);
    expect((await searchOf(root, library.ownerId)).hits).not.toEqual([]);

    const caller = await root.internalCallerFor(root.ownerId);
    const job = await caller.workloads.start({ input: { kind: "index", params: { source: "all" } }, mode: "singular" });
    await executeAdmitted(root, job.id);
    await expect.poll(async () => (await caller.workloads.get({ id: job.id })).status).toBe("succeeded");
    await root.settleBackground();

    expect(await storedTarget(root, library.ownerId)).toEqual({ generationId: previous, fingerprint: library.fingerprint });
    expect(await storedVectors(root, previous)).toBe(vectors);
    expect((await searchOf(root, library.ownerId)).hits).not.toEqual([]);
  },
);

test("a library stored under a fingerprint neither identity mints is a moved encoder, and search answers it as re-indexing", async () => {
  await using root = await createServerHarness({ providerFetch: corpusExecution(), startJobs: false });
  const library = await indexedLibrary(root);
  await root.db.update(embedGenerations).set({ fingerprint: "moved-encoder" }).where(eq(embedGenerations.id, library.generationId));
  const recall = root.services.search.knn({
    signal: new AbortController().signal,
    ownerId: ownFunderOf(await root.requestPrincipalFor(library.ownerId)),
    query: "orbital ledger",
    topN: 5,
  });
  await expect(recall).rejects.toMatchObject({ code: SEARCH_SPACE_REINDEXING });
  expect(await searchOf(root, library.ownerId)).toMatchObject({ retrieval: "keyword", cause: "reindexing" });
});

test("boot leaves a moved encoder's stored fingerprint as it was and re-indexes its owner", async () => {
  await using root = await createServerHarness({ providerFetch: corpusExecution(), startJobs: false });
  const library = await indexedLibrary(root);
  await root.db.update(embedGenerations).set({ fingerprint: "moved-encoder" }).where(eq(embedGenerations.id, library.generationId));

  root.app.detachStaleSpaceReindex();
  await root.settleBackground();

  // Rewriting it would make the old encoder's vectors read as the current encoder's.
  expect(await storedTarget(root, library.ownerId)).toEqual({ generationId: library.generationId, fingerprint: "moved-encoder" });
  const admin = await root.requestPrincipalFor(root.ownerId);
  expect(await root.services.workloads.list({ caller: admin, ownerId: library.ownerId, status: "queued" })).not.toEqual([]);
});
