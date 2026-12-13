// A document search reads the owner's active space, embeds the query, then scans the chunks of that space. A library stored
// before the identity narrowed keeps serving, and the next resolve rewrites its generation's fingerprint to the narrowed one.
// When that rewrite lands while the query is being embedded, the scan must still find the library's chunks: the search answers
// from the rewritten space instead of coming back empty. Production entry: `search.documents` on the composed root; the rewrite
// is `embeddings.resolveGeneration`, the call every index run and sweep makes. Layer: storage-subject integration.
// @subject packages/server/src/domain/search/persistence/space.ts
// @subject packages/server/src/domain/search/verbs/documents.ts

import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import type { StartWorkloadInput } from "@orb/contracts/workloads";
import { embedGenerations } from "@orb/db";
import type { AdmittedFunder } from "@orb/kit/ids";
import { castId } from "@orb/kit/ids";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";
import { SECRET_BOX_TEST_KEY } from "@orb/testkit/node/helpers";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { executeAdmitted } from "../../workloads/funding.fixtures.ts";

// What the identity before the narrowing stored for this own embedder, read from the generation row that code wrote for this same
// declaration, never derived from the code under test: it hashed every resolved feature, so the narrowed identity accepts it only
// through the old-fingerprint recompute.
const STORED_BEFORE_NARROWING = "6c52c57d462cdd64a949749685bbd12293586d59a2b15af173668b741e297ead";
const BASE_URL = "http://box.local:8080/v1";
const MODEL = "own-embedder";
const VECTOR = [1, 0, 0, 0];
const SWEEPS: readonly StartWorkloadInput[] = [
  { kind: "index", params: { source: "text" } },
  { kind: "memory-backfill", params: {} },
  { kind: "databank-reindex", params: { scope: { kind: "owner" }, mode: "chunk-embed" } },
];
const requestSchema = z.looseObject({ input: z.union([z.string(), z.array(z.string())]) });

test("a document search whose generation's fingerprint is rewritten while the query embeds still finds the library's chunks", async () => {
  let hold: (() => Promise<void>) | undefined;
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method !== "POST") {
      return Promise.reject(new TypeError("fetch failed"));
    }
    const { input: sent } = requestSchema.parse(await request.json());
    const inputs = typeof sent === "string" ? [sent] : sent;
    const beforeAnswer = hold;
    hold = undefined;
    await beforeAnswer?.();
    return Response.json({
      object: "list",
      model: MODEL,
      data: inputs.map((_, index) => ({ object: "embedding", index, embedding: VECTOR })),
      usage: { ["prompt_tokens"]: inputs.length, ["total_tokens"]: inputs.length },
    });
  };
  await using root = await createServerHarness({
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    providerFetch,
    networkExecution: { fetch: providerFetch, resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  const owner = await root.principalFor(root.ownerId);
  const caller = await root.internalCallerFor(root.ownerId);
  const connection = await root.services.connection.create({
    principal: owner,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: BASE_URL,
    model: MODEL,
    declared: { kind: "embedding", embedding: { dims: 4, mrl: false, maxInputTokens: 512, input: ["text"], output: ["vector"], instructionAware: false } },
    allowBackground: true,
  });
  await caller.connection.setBinding({ task: "embed", connectionId: connection.id });
  const created = await root.services.databank.createFromText({
    signal: new AbortController().signal,
    principal: owner,
    name: "lamp.txt",
    text: "The lamp is lit.",
  });
  const ingested = await root.app.databankIngest.ingestDocument({ documentId: created.document.id, signal: new AbortController().signal });
  expect(ingested.failed).toEqual([]);
  expect(ingested.chunksUpserted).toBeGreaterThan(0);
  // The embed space is complete only once cards, memory and documents record the same generation, so the owner's sweeps run to their end.
  await root.services.settings.updateUserSettingsSection({ principal: owner, input: { section: "memory", patch: { enabled: true } } });
  for (const input of SWEEPS) {
    const job = await root.services.workloads.start({ caller: owner, ownerId: owner.userId, mode: "singular", input });
    await executeAdmitted(root, job.id);
  }
  await root.settleBackground();
  // The library as the old code left it: its generation carries the fingerprint hashed over every resolved feature.
  await root.db.update(embedGenerations).set({ fingerprint: STORED_BEFORE_NARROWING }).where(eq(embedGenerations.ownerId, root.ownerId));
  const search = (): ReturnType<typeof root.services.search.documents> =>
    root.services.search.documents({
      signal: new AbortController().signal,
      ownerId: castId<AdmittedFunder>(owner.userId),
      scope: { ownerId: owner.userId },
      queryText: "the lamp",
      k: 5,
    });
  // The positive control: before any rewrite the old fingerprint still serves, and the search finds the document.
  expect((await search()).map((hit) => hit.documentId)).toEqual([created.document.id]);

  hold = async (): Promise<void> => {
    await root.app.embeddings.resolveGeneration(castId<AdmittedFunder>(owner.userId), "embed");
  };
  const found = await search();

  // The rewrite did land mid-search, and the search still answered from the library.
  const fingerprints = await root.db
    .select({ fingerprint: embedGenerations.fingerprint })
    .from(embedGenerations)
    .where(eq(embedGenerations.ownerId, root.ownerId));
  expect(fingerprints).toHaveLength(1);
  expect(fingerprints.map((row) => row.fingerprint)).not.toContain(STORED_BEFORE_NARROWING);
  expect(found.map((hit) => hit.documentId)).toEqual([created.document.id]);
});
