// verb: upload — the sync canon write. Steps 1–5 are SYNCHRONOUS (the verb awaits
// them): `extractedText` is NOT NULL canon, so a failed extraction fails the upload atomically (nothing
// persisted; the content-addressed CAS blob orphans and self-heals on the next GC sweep). Steps 1–2 are the
// re-upload dedup (the `(ownerId, importHash)` unique index) — a duplicate returns the EXISTING document and
// skips ingest (its chunks already exist / are healing). The genuinely slow half — chunk+embed of N chunks =
// N provider calls — is the `databank-ingest` WORKLOAD enqueued at step 6 (build-never-blocks); the verb
// returns immediately with what became of that enqueue (`queued`, or `not-queued` when the queue refused it —
// the canon still lands, un-indexed until a reindex; `substrate/queue-ingest`).

import type { UploadResult } from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { sha256Hex } from "#primitives/content-hash";
import type { UploadDocumentParams } from "../contract/params.ts";
import type { DatabankContext, DatabankService } from "../contract/service.ts";
import { findByImportHash, requireOwnedMeta, toDocumentView } from "../persistence/queries.ts";
import { attachIngestDestination, insertIngestDocument, requireIngestDestination } from "../persistence/scope.ts";
import { activeSpaceModel } from "../substrate/active-space.ts";
import { queueIngest } from "../substrate/queue-ingest.ts";

export function createUpload(ctx: DatabankContext): DatabankService["upload"] {
  return async ({ principal, bytes, mime, name, destination, signal }: UploadDocumentParams): Promise<UploadResult> => {
    const ownerId: UserId = principal.userId;
    const importHash = sha256Hex(bytes);

    await requireIngestDestination(ctx, principal, destination);
    const existing = await findByImportHash(ctx.db, ownerId, importHash);
    if (existing !== undefined) {
      await attachIngestDestination(ctx, principal, destination, importHash);
      const counts = await ctx.countChunks({ documentIds: [existing.id], model: await activeSpaceModel(ctx, ownFunderOf(principal), signal) });
      return { document: toDocumentView(existing, counts.get(existing.id) ?? 0), outcome: "duplicate", ingest: "skipped" };
    }

    // The CAS write (content-addressed; `enforceMagic` verifies the byte signature; `maxBytes` is the one place every
    // Data Bank write, the route's and a profile import's, meets the admin's cap) — kept as provenance so
    // extraction can be re-run on an extractor upgrade. Extraction is synchronous — its failure must abort the
    // upload (propagates: Unsupported/ExtractionFailed) before any documents row exists.
    const stored = await ctx.assetsStore({ principal, bytes, kind: "document", mime, enforceMagic: true, maxBytes: ctx.maxUploadBytes() });
    const extracted = await ctx.extractText(bytes, mime);
    const at = ctx.now();
    const id = ctx.newDocumentId();
    const created = await insertIngestDocument(ctx, principal, destination, {
      id,
      ownerId,
      sourceAssetId: stored.assetId,
      name,
      mime,
      origin: "upload",
      sourceUrl: null,
      extractedText: extracted.text,
      importHash,
      byteSize: bytes.length,
      extractorVersion: extracted.meta.extractorVersion,
      createdAt: at,
      updatedAt: at,
    });

    if (!created) {
      const winner = await findByImportHash(ctx.db, ownerId, importHash);
      if (winner === undefined) {
        throw new DomainInternalFaultError("Atomic ingestion did not produce a document.");
      }
      const counts = await ctx.countChunks({ documentIds: [winner.id], model: await activeSpaceModel(ctx, ownFunderOf(principal), signal) });
      return { document: toDocumentView(winner, counts.get(winner.id) ?? 0), outcome: "duplicate", ingest: "skipped" };
    }

    const queued = await queueIngest(ctx, { documentId: id, ownerId });
    await ctx.audit({ actorUserId: ownerId, action: "databank.upload", entityType: "document", entityId: id, metadata: { name, mime, ...queued } }, at);
    // The bank announces itself (survey H3) — and this is the one producer the CLIENT could never drive from
    // a mutation, because the upload front door is a raw multipart POST with no tRPC mutation to hang an
    // `invalidates` on (it hand-called `invalidateFilters` from the add dialog). The duplicate arm above is
    // silent; it wrote nothing.
    ctx.emitUserEvent(ownerId, { type: "databankChanged" });

    const document = toDocumentView(await requireOwnedMeta(ctx.db, ownerId, id), 0);
    return { document, outcome: "created", ingest: queued.ingest, ...(extracted.meta.charCount === 0 ? { warning: "empty-extraction" as const } : {}) };
  };
}
