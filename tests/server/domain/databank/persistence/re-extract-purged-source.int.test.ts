// The re-extract banner counts a document that has a source file and a stale stamp, and the sweep skips one whose stored
// bytes are gone. A document the banner counts but no sweep can clear would pin the count above zero. The state cannot
// be produced: the asset reaper never drops the row of a file a document still names, so a purge leaves the source file
// readable and the sweep re-reads it. The banner falls to zero after the sweep.
// @subject packages/server/src/domain/databank/persistence/queries.ts
// @subject packages/server/src/domain/databank/ingest/index.ts
// @subject packages/server/src/domain/assets/persistence/asset-refs.ts

import { ownFunderOf } from "@orb/contracts/identity";
import { documents } from "@orb/db";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  seedCorpusActors,
} from "@orb/testkit/node/composed";
import { eq } from "drizzle-orm";
import { strFromU8, strToU8 } from "fflate";

const STALE_VERSION = "an-older-extractor";
const STALE_CANON = "canon an older extractor derived";
const KEEPER_BYTES = "The keeper's ledger.";

test("a purge of a stale document's stored file leaves it readable, and the sweep clears the banner count", async () => {
  await using root = await createServerHarness({
    providerFetch: createCorpusProviderExecution({
      modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
      embedding: CORPUS_EMBEDDING_VECTOR,
      chatText: "A completed corpus response.",
      structuredReplies: CORPUS_STRUCTURED_REPLIES,
      images: [],
    }).execute,
  });
  const { owner } = await seedCorpusActors(root);
  const signal = new AbortController().signal;
  const uploaded = (
    await root.services.databank.upload({
      signal,
      principal: owner,
      bytes: strToU8(KEEPER_BYTES),
      mime: "text/plain",
      name: "stale.txt",
      funder: ownFunderOf(owner),
    })
  ).document;
  await root.db.update(documents).set({ extractorVersion: STALE_VERSION, extractedText: STALE_CANON }).where(eq(documents.id, uploaded.id));
  const sourceAssetId = (await root.db.select().from(documents).where(eq(documents.id, uploaded.id)).get())?.sourceAssetId;
  if (sourceAssetId === null || sourceAssetId === undefined) {
    throw new Error("the upload stored no source file");
  }
  expect((await root.services.databank.bankHealth({ signal, principal: owner })).staleExtraction).toBe(1);

  // The reaper is the purge door: it drops a file nothing references and refuses one a document still names.
  await root.services.assets.reapIfOrphan([sourceAssetId]);

  const afterPurge = await root.db.select().from(documents).where(eq(documents.id, uploaded.id)).get();
  expect(afterPurge?.sourceAssetId).toBe(sourceAssetId);
  expect(strFromU8((await root.services.assets.loadAssetBytes(sourceAssetId)) ?? new Uint8Array())).toBe(KEEPER_BYTES);
  expect((await root.services.databank.bankHealth({ signal, principal: owner })).staleExtraction).toBe(1);

  const swept = await root.app.databankIngest.reindex({ ownerId: owner.userId, scope: { kind: "owner" }, mode: "re-extract", signal });

  expect(swept).toMatchObject({ documents: 1, reExtracted: 1, failed: [] });
  expect((await root.services.databank.bankHealth({ signal, principal: owner })).staleExtraction).toBe(0);
});
