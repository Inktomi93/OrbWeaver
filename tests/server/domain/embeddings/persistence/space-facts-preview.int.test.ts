// @subject packages/server/src/domain/embeddings/generation/target.ts
// A generation records the non-secret facts that defined its space when it is minted, and the embedder-change preview
// compares them with the proposed encoder's: it names a fact that moves, and says so when the earlier generation recorded
// none (one minted before facts were kept) instead of inventing a comparison.

import { ownFunderOf } from "@orb/contracts/identity";
import { embedLeafLabel, embedLeafReason } from "@orb/contracts/inference";
import { embedGenerations } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_ALTERNATE_EMBED_MODEL,
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  plantFactlessEmbedGenerations,
  seedCorpusConnections,
  seedEmbeddingConnection,
} from "@orb/testkit/node/composed";
import { eq, sql } from "drizzle-orm";

async function previewOfModelChange(
  planted: { readonly facts: unknown } | null,
  patch: Record<string, unknown> = { model: CORPUS_ALTERNATE_EMBED_MODEL },
): Promise<
  Awaited<ReturnType<Awaited<ReturnType<typeof createServerHarness>>["services"]["connection"]["previewEmbedSpaceChange"]>> & { readonly facts: unknown }
> {
  const physical = createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
    completion: () => {
      throw new Error("an embedder change preview must not request a model reply");
    },
  });
  await using root = await createServerHarness({ providerFetch: physical.execute, startJobs: false, logLevel: "error" });
  const principal = await root.requestPrincipalFor(root.ownerId);
  const seeded = await seedCorpusConnections(root, principal);
  const generation = await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  if (planted !== null) {
    // Raw SQL: the column is typed to the schema, and a value that fails it is how a damaged or older row holds it.
    await root.db.run(sql`UPDATE embed_generations SET space_facts = ${JSON.stringify(planted.facts)} WHERE id = ${generation.id}`);
  }
  const [stored] = await root.db.select({ facts: embedGenerations.spaceFacts }).from(embedGenerations).where(eq(embedGenerations.id, generation.id));
  const facts = stored?.facts;
  const preview = await root.services.connection.previewEmbedSpaceChange({
    principal,
    change: { kind: "update", connectionId: seeded.embed.id, patch },
    signal: new AbortController().signal,
  });
  return { ...preview, facts };
}

test("a model change names the model fact that moves the library, and the recorded facts hold no path or key", async () => {
  const preview = await previewOfModelChange(null);
  expect(preview.spaceMove.recorded).toBe(true);
  expect(preview.spaceMove.moved).toContainEqual(expect.objectContaining({ name: "model", before: CORPUS_EMBED_MODEL, after: CORPUS_ALTERNATE_EMBED_MODEL }));
  // The endpoint is its origin only: the stored text never carries the URL's path.
  expect(JSON.stringify(preview.facts)).not.toContain("/v1");
});

test("a generation minted before facts were kept compares nothing and says it recorded none", async () => {
  const preview = await previewOfModelChange({ facts: null });
  expect(preview.reindex).toBe(true);
  expect(preview.spaceMove).toEqual({ recorded: false, moved: [] });
});

test("a generation whose stored facts fail the schema reads as not recorded instead of throwing", async () => {
  const preview = await previewOfModelChange({ facts: { model: 42 } });
  expect(preview.spaceMove).toEqual({ recorded: false, moved: [] });
});

test("a change to a leaf of the encoder's capability, with the model untouched, names that leaf and why it moves a vector", async () => {
  const preview = await previewOfModelChange(null, {
    declared: { kind: "embedding", embedding: { dims: CORPUS_EMBEDDING_VECTOR.length, mrl: false, dtype: "q8" }, server: { detectServer: false } },
  });
  const moved = preview.spaceMove.moved.find((fact) => fact.name === embedLeafLabel("dtype"));
  expect(moved).toEqual({ name: embedLeafLabel("dtype"), before: null, after: "q8", reason: embedLeafReason("dtype") });
  // The model did not move, so the model fact is not named.
  expect(preview.spaceMove.moved.map((fact) => fact.name)).not.toContain("model");
});

function corpusResponder(): ReturnType<typeof createCorpusProviderExecution> {
  return createCorpusProviderExecution({
    modelIds: [CORPUS_TEXT_MODEL, CORPUS_EMBED_MODEL, CORPUS_ALTERNATE_EMBED_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: new Map(),
    images: [],
    completion: () => {
      throw new Error("an embedder change preview must not request a model reply");
    },
  });
}

test("re-binding to a second connection with the same model and endpoint moves the library but names no fact", async () => {
  await using root = await createServerHarness({ providerFetch: corpusResponder().execute, startJobs: false, logLevel: "error" });
  const principal = await root.requestPrincipalFor(root.ownerId);
  await seedCorpusConnections(root, principal);
  await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  // A second row over the same provider, model, endpoint and declaration: only its id differs.
  const twin = await seedEmbeddingConnection(root, principal, { model: CORPUS_EMBED_MODEL });
  const preview = await root.services.connection.previewEmbedSpaceChange({
    principal,
    change: { kind: "bind", task: "embed", connectionId: twin.id },
    signal: new AbortController().signal,
  });
  // The move identity holds the connection row the recorded facts omit, so the move is real but names no fact. The
  // confirm turns this shape into "another connection, or its settings changed", which
  // `tests/client/lib/embedder-rebuild.test.ts` pins.
  expect(preview.reindex).toBe(true);
  expect(preview.spaceMove).toEqual({ recorded: true, moved: [] });
});

// The text and picture indexes are compared one by one and told as one move. A picture generation from before facts were
// kept names nothing, so it cannot unsay a fact the text generation names: the move is recorded and names that fact,
// never "not recorded" beside a named comparison.
test("one change over a recorded text generation and an unrecorded picture generation names the text fact as recorded", async () => {
  await using root = await createServerHarness({ providerFetch: corpusResponder().execute, startJobs: false, logLevel: "error" });
  const principal = await root.requestPrincipalFor(root.ownerId);
  const seeded = await seedCorpusConnections(root, principal);
  await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  const pictures = await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "imageEmbed", "embed");
  await root.db.update(embedGenerations).set({ spaceFacts: null }).where(eq(embedGenerations.id, pictures.id));
  const preview = await root.services.connection.previewEmbedSpaceChange({
    principal,
    change: { kind: "update", connectionId: seeded.embed.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } },
    signal: new AbortController().signal,
  });
  expect(preview.spaceMove).toEqual({
    recorded: true,
    moved: [expect.objectContaining({ name: "model", before: CORPUS_EMBED_MODEL, after: CORPUS_ALTERNATE_EMBED_MODEL })],
  });
});

test("a generation minted before facts were kept gains them on the next resolve, so a later move names the change", async () => {
  await using root = await createServerHarness({ providerFetch: corpusResponder().execute, startJobs: false, logLevel: "error" });
  const principal = await root.requestPrincipalFor(root.ownerId);
  const seeded = await seedCorpusConnections(root, principal);
  const generation = await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  await plantFactlessEmbedGenerations(root, root.ownerId);
  const factsOf = async (): Promise<unknown> => {
    const [row] = await root.db.select({ facts: embedGenerations.spaceFacts }).from(embedGenerations).where(eq(embedGenerations.id, generation.id));
    return row?.facts;
  };
  expect(await factsOf()).toBeNull();
  await root.app.embeddings.resolveGeneration(ownFunderOf(await root.requestPrincipalFor(root.ownerId)), "embed");
  expect(await factsOf()).toMatchObject({ model: CORPUS_EMBED_MODEL });
  const preview = await root.services.connection.previewEmbedSpaceChange({
    principal,
    change: { kind: "update", connectionId: seeded.embed.id, patch: { model: CORPUS_ALTERNATE_EMBED_MODEL } },
    signal: new AbortController().signal,
  });
  expect(preview.spaceMove).toEqual({
    recorded: true,
    moved: [expect.objectContaining({ name: "model", before: CORPUS_EMBED_MODEL, after: CORPUS_ALTERNATE_EMBED_MODEL })],
  });
});
