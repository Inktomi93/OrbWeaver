import type { CreateFromTextParams, ImportedDocumentScopes, UploadResult } from "@orb/contracts/databank";
import type { Principal } from "@orb/contracts/identity";
import type { PortableFile } from "@orb/contracts/portability";
import type { AdmittedFunder, DocumentId, UserId } from "@orb/kit/ids";

/** `Signal` is the caller's cancel: the write reads the owner's live embed space, whose resolve can wake their encoder. */
export type CreateDocumentFromText<Signal> = (params: CreateFromTextParams & { readonly signal: Signal }) => Promise<UploadResult>;

/** The databank's write for one document a profile import carries: the upload's `(ownerId, importHash)` dedup, then
 *  each scope attached, all idempotent. `created` is false when the owner already held the bytes. `Signal` is the
 *  caller's cancel, as for {@link CreateDocumentFromText}. */
export type ImportAttachedDocument<Signal> = (args: {
  readonly principal: Principal;
  /** The owner's account as the import run proved it enabled, which the upload's duplicate answer spends. */
  readonly funder: AdmittedFunder;
  readonly bytes: Uint8Array;
  readonly mime: string;
  readonly name: string;
  readonly scopes: ImportedDocumentScopes;
  readonly signal: Signal;
}) => Promise<{ readonly created: boolean }>;

/** Which of these import hashes the owner's databank already holds: the key {@link ImportAttachedDocument} dedups by. A
 *  read: it writes nothing. */
export type HeldDocumentHashes = (args: { readonly ownerId: UserId; readonly hashes: readonly string[] }) => Promise<ReadonlySet<string>>;

/** Every document the owner owns — the enumeration the descriptor's `exportAll` streams over. */
export type ListOwnedDocumentIds = (args: { readonly ownerId: UserId }) => Promise<readonly DocumentId[]>;

/** Export ONE owned document (+ its re-linkable scopes) as a portable file, or null when the document is
 *  not the caller's (or absent) — the leak-free posture of every owner-scoped databank read. */
export type ExportDocument = (args: { readonly ownerId: UserId; readonly documentId: DocumentId }) => Promise<PortableFile | null>;

/** `created:false` ⇒ the file deduped against an existing document (idempotent re-import). A refusal
 *  carries the operator-facing reason the calling door renders. */
export type DatabankImportOutcome = { readonly ok: true; readonly created: boolean } | { readonly ok: false; readonly error: string };

/** Import ONE `databank/*.json` into the owner's library. Never throws for a malformed file. */
export type ImportDocument = (args: { readonly ownerId: UserId; readonly bytes: Uint8Array }) => Promise<DatabankImportOutcome>;
