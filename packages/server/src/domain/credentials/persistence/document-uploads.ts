// The `document_uploads` reads and writes, injected into the inference runtime as its `DocumentUploadStore`: the
// runtime never touches `@orb/db` (the `SessionEntryWriter` shape). A record keeps the file id and lands the upload's
// charge on the owner's spend ledger in one batch, so neither outlives the other.
//
// The runtime joins two turns that send the same document on the same key while its upload runs. Two runtimes over one
// db can still both pay, so both charges land; the later id is dropped by the primary key, and both name the same parse.

import type { RecordLedgerSpend } from "@orb/contracts/stats";
import { documentUploads } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchMany, batchStmt } from "@orb/db/query";
import type { BatchHandle, DatabaseHandle } from "@orb/db/wiring";
import { batchHandle, databaseForOwner } from "@orb/db/wiring-owner";
import type { DocumentUploadStore } from "@orb/inference";
import type { Clock } from "@orb/kit/time";
import { and, eq } from "drizzle-orm";

const DOCUMENT_PARSE_SPEND_KIND = "document-parse";

export function createDocumentUploadStore(
  handle: DatabaseHandle,
  now: Clock,
  recordLedgerSpend: RecordLedgerSpend<BatchHandle, DatabaseHandle>,
): DocumentUploadStore {
  const db = databaseForOwner(handle);
  return {
    find: async ({ credentialId, contentHash, purpose }): Promise<string | null> => {
      const [row] = await db
        .select({ fileId: documentUploads.fileId })
        .from(documentUploads)
        .where(and(eq(documentUploads.credentialId, credentialId), eq(documentUploads.contentHash, contentHash), eq(documentUploads.purpose, purpose)))
        .limit(1);
      return row?.fileId ?? null;
    },
    record: async ({ credentialId, contentHash, purpose, ownerId, fileId, costUsd, estimated }): Promise<void> => {
      const at = now();
      const stmts: BatchStmt[] = [
        batchStmt(db.insert(documentUploads).values({ credentialId, contentHash, purpose, fileId, createdAt: at }).onConflictDoNothing()),
      ];
      recordLedgerSpend(batchHandle(stmts), handle, { kind: DOCUMENT_PARSE_SPEND_KIND, ownerId, costUsd, estimated, now: at });
      await db.batch(batchMany(stmts));
    },
    forget: async ({ credentialId, contentHash, purpose, fileId }): Promise<void> => {
      // Keyed on the id too, so a turn that already stored a fresh upload keeps it.
      await db
        .delete(documentUploads)
        .where(
          and(
            eq(documentUploads.credentialId, credentialId),
            eq(documentUploads.contentHash, contentHash),
            eq(documentUploads.purpose, purpose),
            eq(documentUploads.fileId, fileId),
          ),
        );
    },
  };
}
