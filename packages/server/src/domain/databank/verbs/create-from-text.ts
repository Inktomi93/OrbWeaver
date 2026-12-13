// verb: createFromText — origin 'text' (ST Notepad): no bytes, no extraction; the passed `text` IS the canon.
// `sourceAssetId` is NULL (nothing to re-extract from — its `extractedText` is the
// only source, which is fine), `extractorVersion` is "none" (excluded from re-extract sweeps), `importHash`
// is the sha-256 of the UTF-8 text (same `(ownerId, importHash)` re-paste dedup semantics as a re-upload).
// Then the SAME step 5–7 as upload: documents row → enqueue `databank-ingest` → report the ingest outcome
// (`queued`, or `not-queued` when the queue refused the build — the canon still lands; `substrate/queue-ingest`).

import type { UploadResult } from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { sha256Hex } from "#primitives/content-hash";
import type { DatabankContext, DatabankService } from "../contract/service.ts";
import { findByImportHash, requireOwnedMeta, toDocumentView } from "../persistence/queries.ts";
import { attachIngestDestination, insertIngestDocument, requireIngestDestination } from "../persistence/scope.ts";
import { activeSpaceModel } from "../substrate/active-space.ts";
import { queueIngest } from "../substrate/queue-ingest.ts";

const TEXT_MIME = "text/plain";
const NO_EXTRACTOR = "none";

export function createCreateFromText(ctx: DatabankContext): DatabankService["createFromText"] {
  return async ({ principal, name, text, destination, signal }: Parameters<DatabankService["createFromText"]>[0]): Promise<UploadResult> => {
    const ownerId: UserId = principal.userId;
    const importHash = sha256Hex(text);

    await requireIngestDestination(ctx, principal, destination);
    const existing = await findByImportHash(ctx.db, ownerId, importHash);
    if (existing !== undefined) {
      await attachIngestDestination(ctx, principal, destination, importHash);
      const counts = await ctx.countChunks({ documentIds: [existing.id], model: await activeSpaceModel(ctx, ownFunderOf(principal), signal) });
      return { document: toDocumentView(existing, counts.get(existing.id) ?? 0), outcome: "duplicate", ingest: "skipped" };
    }

    const at = ctx.now();
    const id = ctx.newDocumentId();
    const byteSize = new TextEncoder().encode(text).length;
    const created = await insertIngestDocument(ctx, principal, destination, {
      id,
      ownerId,
      sourceAssetId: null,
      name,
      mime: TEXT_MIME,
      origin: "text",
      sourceUrl: null,
      extractedText: text,
      importHash,
      byteSize,
      extractorVersion: NO_EXTRACTOR,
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
    await ctx.audit({ actorUserId: ownerId, action: "databank.createFromText", entityType: "document", entityId: id, metadata: { name, ...queued } }, at);
    // The bank announces itself (survey H3). The DUPLICATE arm above returns early and stays silent — nothing
    // was written, so there is nothing for a second tab to re-read. The ingest that was just queued announces
    // AGAIN at its own terminal, when the chunk counts this row projects actually move.
    ctx.emitUserEvent(ownerId, { type: "databankChanged" });

    const document = toDocumentView(await requireOwnedMeta(ctx.db, ownerId, id), 0);
    return { document, outcome: "created", ingest: queued.ingest };
  };
}
