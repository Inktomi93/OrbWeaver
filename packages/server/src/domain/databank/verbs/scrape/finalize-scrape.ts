// domain/databank/verbs/scrape/finalize-scrape — the shared §2 canon-write tail every scraper ends in:
// importHash over the fetched bytes → dedup → CAS store → synchronous extraction →
// documents row → enqueue ingest. A verb never imports a sibling verb (`domain-no-cross-verb`), so the composition
// root builds this once and hands it to the three scrape verbs (web/youtube/wiki). Extracted ONCE because all three run the identical
// pipeline and differ only in origin/mime/name/sourceUrl (a 3-consumer duplication that changes together). The
// scrape-specific concern each verb owns itself is the FETCH (URL derivation + the leak-free `ScrapeFailedError`
// collapse); this tail assumes the bytes are already in hand and never touches the fetch.

import type { UploadResult } from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import { sha256Hex } from "#primitives/content-hash";
import type { FinalizeScrape, ScrapeName, ScrapeWrite } from "#src/domain/databank/contract/params.ts";
import type { DatabankContext } from "#src/domain/databank/contract/service.ts";
import { findByImportHash, requireOwnedMeta, toDocumentView } from "#src/domain/databank/persistence/queries.ts";
import { attachIngestDestination, insertIngestDocument, requireIngestDestination } from "#src/domain/databank/persistence/scope.ts";
import { activeSpaceModel } from "#src/domain/databank/substrate/active-space.ts";
import { queueIngest } from "#src/domain/databank/substrate/queue-ingest.ts";

const NAME_MAX = 500;

/** Resolve the document name: an explicit literal, or the extracted `<title>` with a fallback. Capped to the
 *  column bound; a whitespace/empty title degrades to the fallback (the scraped title is attacker-influenceable). */
function resolveName(name: ScrapeName, title: string | undefined): string {
  if ("literal" in name) {
    return name.literal.slice(0, NAME_MAX);
  }
  const trimmed = title?.trim();
  const raw = trimmed !== undefined && trimmed.length > 0 ? trimmed : name.titleFallback;
  return raw.slice(0, NAME_MAX);
}

/** The canon-write tail over this context, for the composition root to hand to the scrape verbs. */
export function createFinalizeScrape(ctx: DatabankContext): FinalizeScrape {
  return (write) => finalizeScrape(ctx, write);
}

// The §2 canon tail: dedup on `(ownerId, importHash)` → CAS store → extract → documents row → enqueue ingest.
// A duplicate returns the existing document (ingest skipped). Extraction runs synchronously; its failure aborts
// before any row exists (the upload precedent — `extractedText` is NOT NULL canon).
async function finalizeScrape(ctx: DatabankContext, write: ScrapeWrite): Promise<UploadResult> {
  const { destination } = write;
  const principal = write.principal;
  const ownerId: UserId = write.principal.userId;
  const importHash = sha256Hex(write.bytes);

  await requireIngestDestination(ctx, principal, destination);
  const existing = await findByImportHash(ctx.db, ownerId, importHash);
  if (existing !== undefined) {
    await attachIngestDestination(ctx, principal, destination, importHash);
    const counts = await ctx.countChunks({ documentIds: [existing.id], model: await activeSpaceModel(ctx, ownFunderOf(principal), write.signal) });
    return { document: toDocumentView(existing, counts.get(existing.id) ?? 0), outcome: "duplicate", ingest: "skipped" };
  }

  // The blob rides its STORAGE mime (defaulting to the canon mime); `documents.mime` below keeps the truth.
  const stored = await ctx.assetsStore({
    principal: write.principal,
    bytes: write.bytes,
    kind: "document",
    mime: write.storeMime ?? write.mime,
    enforceMagic: true,
  });
  const extracted = await ctx.extractText(write.bytes, write.mime);
  const name = resolveName(write.name, extracted.meta.title);
  const at = ctx.now();
  const id = ctx.newDocumentId();
  const created = await insertIngestDocument(ctx, principal, destination, {
    id,
    ownerId,
    sourceAssetId: stored.assetId,
    name,
    mime: write.mime,
    origin: write.origin,
    sourceUrl: write.sourceUrl,
    extractedText: extracted.text,
    importHash,
    byteSize: write.bytes.length,
    extractorVersion: extracted.meta.extractorVersion,
    createdAt: at,
    updatedAt: at,
  });

  if (!created) {
    const winner = await findByImportHash(ctx.db, ownerId, importHash);
    if (winner === undefined) {
      throw new DomainInternalFaultError("Atomic ingestion did not produce a document.");
    }
    const counts = await ctx.countChunks({ documentIds: [winner.id], model: await activeSpaceModel(ctx, ownFunderOf(principal), write.signal) });
    return { document: toDocumentView(winner, counts.get(winner.id) ?? 0), outcome: "duplicate", ingest: "skipped" };
  }

  const queued = await queueIngest(ctx, { documentId: id, ownerId });
  await ctx.audit({ actorUserId: ownerId, action: write.auditAction, entityType: "document", entityId: id, metadata: { url: write.sourceUrl, ...queued } }, at);
  // The bank announces itself — ONCE, here, for all three scrapers (survey H3). The emit belongs on the
  // shared canon tail for the same reason the tail exists: web/youtube/wiki differ only in the FETCH, and
  // three copies of one line is three places for the next scraper to forget it. A refused/failed fetch never
  // reaches this function, and the duplicate arm above returns before any write.
  ctx.emitUserEvent(ownerId, { type: "databankChanged" });

  const document = toDocumentView(await requireOwnedMeta(ctx.db, ownerId, id), 0);
  return { document, outcome: "created", ingest: queued.ingest, ...(extracted.meta.charCount === 0 ? { warning: "empty-extraction" as const } : {}) };
}
