// domain/databank/persistence/portability-write — the three portability factories (contract/portability.ts).
// Standalone factories (db + clock + id minter + the ingest enqueue only) so the bundle path can be wired at
// compose without dragging the Principal-scoped service (the regex portability-write precedent).
//
// The two cross-domain reads (an owned `assets` row for the source-blob re-link, an owned `characters` row
// for the handle re-link) live HERE because `persistence/` is the sanctioned home for a cross-domain
// ownership check — both are owner-gated, so a carried assetId/handle can never launder a foreign row onto
// this document.

import { characterHandleSchema, portableCharacterHandle } from "@orb/contracts/character";
import type { DatabankImportOutcome, ExportDocument, HeldDocumentHashes, ImportDocument, ListOwnedDocumentIds } from "@orb/contracts/databank";
import { DATABANK_SCHEMA_KIND } from "@orb/contracts/portability";
import { assets, characterDocuments, characters, documents, globalDocuments } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchMany, chunkBoundValues } from "@orb/db/query";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AssetId, CharacterId, DocumentId, UserId } from "@orb/kit/ids";
import { slugifyHandle } from "@orb/kit/slug";
import { and, eq, inArray } from "drizzle-orm";
import type { CanonicalDocument } from "#primitives/serde/databank";
import { buildDocumentFile, parseDocumentFile } from "#primitives/serde/databank";
import { portableParseError } from "#primitives/serde/lib";
import type { DatabankPortabilityContext } from "../contract/portability.ts";
import { queueIngest } from "../substrate/queue-ingest.ts";
import { findByImportHash, loadOwnedDocument } from "./queries.ts";

const LIMIT_ONE = 1;

/** The owner's whole document set, id-only (no canon read — the stream pulls one body at a time). */
export function createListOwnedDocumentIds(input: DbAssemblyInput<Pick<DatabankPortabilityContext, "db">>): ListOwnedDocumentIds {
  const ctx: Pick<DatabankPortabilityContext, "db"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId }): Promise<readonly DocumentId[]> => {
    const rows = await ctx.db.select({ id: documents.id }).from(documents).where(eq(documents.ownerId, ownerId));
    return rows.map((r) => r.id);
  };
}

/** Which of these import hashes the owner's bank already holds: the `(ownerId, importHash)` key every write dedups by. */
export function createHeldDocumentHashes(input: DbAssemblyInput<Pick<DatabankPortabilityContext, "db">>): HeldDocumentHashes {
  const ctx: Pick<DatabankPortabilityContext, "db"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, hashes }): Promise<ReadonlySet<string>> => {
    if (hashes.length === 0) {
      return new Set();
    }
    // query-local accumulator over the chunks of one upload's hashes. Ends if it outlives the call.
    const held = new Set<string>();
    // One upload can carry more hashes than one statement binds; the owner is the statement's other bind.
    for (const chunk of chunkBoundValues([...new Set(hashes)], 1)) {
      const rows = await ctx.db
        .select({ importHash: documents.importHash })
        .from(documents)
        .where(and(eq(documents.ownerId, ownerId), inArray(documents.importHash, chunk)));
      for (const row of rows) {
        held.add(row.importHash);
      }
    }
    return held;
  };
}

/** The handles of the owner's characters this document is attached to, as their exported cards carry them.
 *  Owner-scoped through the join (never a bare junction scan); a synthetic group row names no card. */
async function attachedHandles(ctx: Pick<DatabankPortabilityContext, "db">, ownerId: UserId, documentId: DocumentId): Promise<readonly string[]> {
  const rows = await ctx.db
    .select({ handle: characters.handle })
    .from(characterDocuments)
    .innerJoin(characters, eq(characters.id, characterDocuments.characterId))
    .where(and(eq(characterDocuments.documentId, documentId), eq(characters.ownerId, ownerId), eq(characters.synthetic, false)));
  return rows.map((r) => portableCharacterHandle(r.handle));
}

export function createExportDocument(input: DbAssemblyInput<Pick<DatabankPortabilityContext, "db">>): ExportDocument {
  const ctx: Pick<DatabankPortabilityContext, "db"> = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, documentId }) => {
    const row = await loadOwnedDocument(ctx.db, ownerId, documentId);
    if (row === undefined) {
      return null;
    }
    const globalRows = await ctx.db
      .select({ documentId: globalDocuments.documentId })
      .from(globalDocuments)
      .where(and(eq(globalDocuments.documentId, documentId), eq(globalDocuments.ownerId, ownerId)))
      .limit(LIMIT_ONE);
    const source =
      row.sourceAssetId === null
        ? undefined
        : (
            await ctx.db
              .select({ hash: assets.hash })
              .from(assets)
              .where(and(eq(assets.id, row.sourceAssetId), eq(assets.ownerId, ownerId)))
              .limit(LIMIT_ONE)
          )[0];
    const doc: CanonicalDocument = {
      name: row.name,
      mime: row.mime,
      origin: row.origin,
      sourceUrl: row.sourceUrl,
      extractedText: row.extractedText,
      importHash: row.importHash,
      byteSize: row.byteSize,
      extractorVersion: row.extractorVersion,
      createdAt: row.createdAt,
      sourceAssetId: row.sourceAssetId,
      sourceAssetHash: source?.hash ?? null,
      global: globalRows.length > 0,
      characterHandles: await attachedHandles(ctx, ownerId, documentId),
    };
    // The id keeps the leaf unique (same-named documents can't collide).
    return { filename: `${slugifyHandle(row.name)}-${documentId}.json`, bytes: buildDocumentFile(doc) };
  };
}

/** The carried source blob, re-linked only when the owner actually holds it on THIS box: by its bytes first,
 *  since an owner who already held them keeps its own asset row, then by the id the assets entity restored it
 *  under. Absent/foreign ⇒ null — the column's own SET NULL semantics: a purged blob degrades a document,
 *  never blocks it. */
async function resolveSourceAsset(
  ctx: Pick<DatabankPortabilityContext, "db">,
  ownerId: UserId,
  doc: Pick<CanonicalDocument, "sourceAssetId" | "sourceAssetHash">,
): Promise<AssetId | null> {
  const byHash =
    doc.sourceAssetHash === null
      ? undefined
      : (
          await ctx.db
            .select({ id: assets.id })
            .from(assets)
            .where(and(eq(assets.hash, doc.sourceAssetHash), eq(assets.ownerId, ownerId)))
            .limit(LIMIT_ONE)
        )[0];
  if (byHash !== undefined || doc.sourceAssetId === null) {
    return byHash?.id ?? null;
  }
  const rows = await ctx.db
    .select({ id: assets.id })
    .from(assets)
    .where(and(eq(assets.id, doc.sourceAssetId), eq(assets.ownerId, ownerId)))
    .limit(LIMIT_ONE);
  return rows[0]?.id ?? null;
}

/** The carried handles, resolved to the IMPORTER's own character ids. An unresolved handle is simply not
 *  attached (the gallery precedent) — never an error, never a foreign row.
 *  SECURITY: a carried handle is untrusted, so the lookup excludes synthetic group rows; a file naming
 *  `__group__<chatId>` would otherwise attach a document to a room's hidden group identity. */
async function resolveCharacters(ctx: Pick<DatabankPortabilityContext, "db">, ownerId: UserId, handles: readonly string[]): Promise<readonly CharacterId[]> {
  if (handles.length === 0) {
    return [];
  }
  const rows = await ctx.db
    .select({ id: characters.id })
    .from(characters)
    .where(
      and(
        eq(characters.ownerId, ownerId),
        eq(characters.synthetic, false),
        inArray(
          characters.handle,
          handles.flatMap((h) => characterHandleSchema.safeParse(h).data ?? []),
        ),
      ),
    );
  return rows.map((r) => r.id);
}

/** The attachment writes shared by the fresh-insert and the dedup paths — idempotent both times. */
async function attachmentStatements(
  ctx: Pick<DatabankPortabilityContext, "db">,
  ownerId: UserId,
  documentId: DocumentId,
  doc: CanonicalDocument,
): Promise<BatchStmt[]> {
  const stmts: BatchStmt[] = [];
  if (doc.global) {
    stmts.push(ctx.db.insert(globalDocuments).values({ ownerId, documentId }).onConflictDoNothing());
  }
  for (const characterId of await resolveCharacters(ctx, ownerId, doc.characterHandles)) {
    stmts.push(ctx.db.insert(characterDocuments).values({ characterId, documentId }).onConflictDoNothing());
  }
  return stmts;
}

export function createImportDocument(input: DbAssemblyInput<DatabankPortabilityContext>): ImportDocument {
  const ctx: DatabankPortabilityContext = { ...input, db: databaseForOwner(input.db) };
  return async ({ ownerId, bytes }): Promise<DatabankImportOutcome> => {
    const parsed = parseDocumentFile(bytes);
    if (!parsed.ok) {
      return { ok: false, error: portableParseError(DATABANK_SCHEMA_KIND, parsed.reason) };
    }
    const doc = parsed.value;
    const at = ctx.now();

    // The `(ownerId, importHash)` re-upload dedup, reused verbatim: a re-imported bundle re-asserts the
    // document's scopes and writes no second copy of the canon.
    const existing = await findByImportHash(ctx.db, ownerId, doc.importHash);
    if (existing !== undefined) {
      const stmts = await attachmentStatements(ctx, ownerId, existing.id, doc);
      if (stmts.length > 0) {
        await ctx.db.batch(batchMany(stmts));
      }
      return { ok: true, created: false };
    }

    const documentId = ctx.newDocumentId();
    const sourceAssetId = await resolveSourceAsset(ctx, ownerId, doc);
    const stmts: BatchStmt[] = [
      ctx.db.insert(documents).values({
        id: documentId,
        ownerId,
        sourceAssetId,
        name: doc.name,
        mime: doc.mime,
        origin: doc.origin,
        sourceUrl: doc.sourceUrl,
        extractedText: doc.extractedText,
        importHash: doc.importHash,
        byteSize: doc.byteSize,
        extractorVersion: doc.extractorVersion,
        createdAt: doc.createdAt ?? at,
        updatedAt: at,
      }),
      ...(await attachmentStatements(ctx, ownerId, documentId, doc)),
    ];
    await ctx.db.batch(batchMany(stmts));

    // Nothing DERIVED travels: without this the restored document is invisible to retrieval. Guarded like
    // every other producer — a queue refusal must not fail a restore that already wrote the canon, and a
    // bundle of N documents must not lose the rest of the bundle to one refusal.
    await queueIngest(ctx, { documentId, ownerId });
    return { ok: true, created: true };
  };
}
