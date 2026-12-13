// domain/databank/ingest — the chunk→embed→prune orchestration, the embeddings
// indexer analogue. Called by the databank-ingest/reindex runners through the injected workload env;
// idempotent end to end. The ONE core `ingestOne` both kinds share: load canon → chunk (pure @orb/kit/chunk)
// → store each chunk via the injected `embeddingsStore` (the ONE vector write path — a matched content_hash
// is a free 'noop') → prune the strays (the shrunk tail) via the injected `pruneDocumentChunks`.
// databank NEVER inserts a `document_chunks` row itself (single-write-path invariant).
//
// Idempotency: `contentHash` no-ops dedup the vector layer, the prune bounds the set — running `ingestOne`
// twice is byte-identical state + zero extra provider calls, which makes crash recovery "just run it again".
// Partial failure is DATA (`failed[]`), not a throw: a chunk embed failing mid-run leaves the earlier chunks
// written (retrieval over them is safe — missing chunks simply aren't hits yet) and one bad document must
// never fail an owner-wide reindex.
//
// EACH PASS ANNOUNCES ITSELF ONCE, AT ITS TERMINAL (event-bus coverage survey H3/§2.5, the import-terminal
// shape): one `databankChanged` per owner whose documents this pass actually touched — see `announceIngest`.
// This is the half no mutation could ever drive: the writer is a WORKLOAD, so not even the tab that hit
// Reindex has an `invalidates` to hang on, and what moves is the `chunkCount`/`embeddedCount` every library
// row projects.
//
// THE CLIENT'S MID-INGEST POLL STAYS, and it is NOT redundant with this event (owner ruling —
// written down here because "the bus covers it now" is the predictable future misread). The library's
// bounded `refetchInterval` while a row is ingesting is the only driver of PROGRESS: the chunk counts tick
// continuously between enqueue and terminal, and nothing emits per chunk — correctly, since a per-chunk fan
// is a corpus-sized storm. This terminal event announces the FINAL state; the poll shows the work happening.
// Two facts, two drivers; deleting the poll would silently freeze the counts mid-run.

import type { IngestRunResult, ReindexMode, ReindexScope } from "@orb/contracts/databank";
import { admitFunder } from "@orb/contracts/identity";
import { documents } from "@orb/db";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { chunkText } from "@orb/kit/chunk";
import type { AdmittedFunder, DocumentId, UserId } from "@orb/kit/ids";
import { eq } from "drizzle-orm";
import { isAborted } from "#primitives/abort";
import { DatabankNoEmbedSpaceError } from "../contract/errors.ts";
import type { DatabankContext, DatabankIngest } from "../contract/service.ts";
import { isExtractionStale, listAllDocumentIds, listOwnedDocumentIds, loadDocument } from "../persistence/queries.ts";

/** The loaded canon row — derived from the query's return (the db row type's home is `@orb/db`, never
 *  re-declared here). */
type LoadedDocument = NonNullable<Awaited<ReturnType<typeof loadDocument>>>;

interface DocCounts {
  readonly chunksUpserted: number;
  readonly chunksNoop: number;
  readonly chunksPruned: number;
}

interface RunDocumentArgs {
  readonly documentId: DocumentId;
  readonly mode: ReindexMode;
  readonly signal: AbortSignal;
  readonly acc: IngestAccumulator;
  readonly touchedOwners: Set<UserId>;
  /** The pass's enabled read, resolved once per owner: the owner as a funder, or `null` when disabled. */
  readonly admittedOwner: (ownerId: UserId) => Promise<AdmittedFunder | null>;
}

/** Accumulate per-document counts into the run-level result. */
class IngestAccumulator {
  private documents = 0;
  private chunksUpserted = 0;
  private chunksNoop = 0;
  private chunksPruned = 0;
  private reExtracted = 0;
  private skipped = 0;
  private readonly failed: { documentId: DocumentId; error: string }[] = [];

  addDocument(): void {
    this.documents += 1;
  }
  addSkipped(): void {
    this.skipped += 1;
  }
  addCounts(counts: DocCounts): void {
    this.chunksUpserted += counts.chunksUpserted;
    this.chunksNoop += counts.chunksNoop;
    this.chunksPruned += counts.chunksPruned;
  }
  addReExtracted(): void {
    this.reExtracted += 1;
  }
  addFailure(documentId: DocumentId, error: unknown): void {
    this.failed.push({ documentId, error: error instanceof Error ? error.message : String(error) });
  }
  result(): IngestRunResult {
    return {
      documents: this.documents,
      chunksUpserted: this.chunksUpserted,
      chunksNoop: this.chunksNoop,
      chunksPruned: this.chunksPruned,
      reExtracted: this.reExtracted,
      skipped: this.skipped,
      failed: this.failed,
    };
  }
}

/** Chunk + embed + prune ONE document's derived layer. Throws only on a genuinely failed embed (the caller
 *  records it as data); returns the per-document counts on success. */
async function ingestOne(ctx: DatabankContext, doc: LoadedDocument, funder: AdmittedFunder, signal: AbortSignal): Promise<DocCounts> {
  const settings = await ctx.getDatabankSettings(doc.ownerId);
  const space = await ctx.getActiveEmbedSpace(funder, signal);
  if (space === null) {
    throw new DatabankNoEmbedSpaceError();
  }
  const chunks = chunkText(doc.extractedText, settings.chunk);
  let chunksUpserted = 0;
  let chunksNoop = 0;
  for (const chunk of chunks) {
    if (isAborted(signal)) {
      return { chunksUpserted, chunksNoop, chunksPruned: 0 };
    }
    const stored = await ctx.embeddingsStore({
      lens: "chunk",
      ownerId: funder,
      content: chunk.content,
      model: space.model,
      fkRefs: { documentId: doc.id, chunkIdx: chunk.idx, charStart: chunk.start, charEnd: chunk.end },
      signal,
    });
    if (stored.outcome === "noop") {
      chunksNoop += 1;
    } else {
      chunksUpserted += 1;
    }
  }
  if (isAborted(signal)) {
    return { chunksUpserted, chunksNoop, chunksPruned: 0 };
  }
  const { rowsDeleted } = await ctx.pruneDocumentChunks({ documentId: doc.id, keepCount: chunks.length });
  return { chunksUpserted, chunksNoop, chunksPruned: rowsDeleted };
}

/** Re-derive `extractedText` from the CAS bytes when the document was extracted by an OLDER extractor of its own
 *  format (the mode:'re-extract' predicate, `isExtractionStale`). A purged blob or a bytesless origin ('text') is
 *  skipped (nothing better to extract from). Returns the refreshed row when it re-extracted, else the original.
 *  `countStaleExtractionDocuments` is the census behind the databank re-extract banner and shares the predicate. */
// the ingest plane's own row — `doc` came from `loadDocument`, which carries the twin read marker: reindex runs AFTER the enqueue authority check (the workload row's owner is the gate) over ids the enqueue itself resolved. The write refreshes derived extraction text, never user-authored content. Ends the day ingest takes a documentId straight off a request.
async function maybeReExtract(ctx: DatabankContext, doc: LoadedDocument, acc: IngestAccumulator, signal: AbortSignal): Promise<LoadedDocument> {
  if (isAborted(signal) || doc.sourceAssetId === null || !isExtractionStale(ctx.extractorVersions, doc.mime, doc.extractorVersion)) {
    return doc;
  }
  const bytes = await ctx.loadAssetBytes(doc.sourceAssetId);
  if (isAborted(signal) || bytes === undefined) {
    return doc;
  }
  const extracted = await ctx.extractText(bytes, doc.mime);
  if (isAborted(signal)) {
    return doc;
  }
  const at = ctx.now();
  await ctx.db
    .update(documents)
    .set({ extractedText: extracted.text, extractorVersion: extracted.meta.extractorVersion, updatedAt: at })
    .where(eq(documents.id, doc.id));
  acc.addReExtracted();
  return { ...doc, extractedText: extracted.text, extractorVersion: extracted.meta.extractorVersion, updatedAt: at };
}

/** The document a pass works on, or `undefined` when the pass was cancelled or the row is gone. A disabled owner's
 *  document is skipped and counted: nothing is spent on that account, as for a departed one. Its chunks stay as
 *  they were, so the first pass after a re-enable embeds what the document is missing. */
async function admitDocument(
  ctx: DatabankContext,
  { documentId, signal, acc, admittedOwner }: Pick<RunDocumentArgs, "documentId" | "signal" | "acc" | "admittedOwner">,
): Promise<{ readonly doc: LoadedDocument; readonly funder: AdmittedFunder } | undefined> {
  if (isAborted(signal)) {
    return undefined;
  }
  const doc = await loadDocument(ctx.db, documentId);
  if (isAborted(signal) || doc === undefined) {
    // A document deleted between enqueue and dispatch — no work, no failure (its chunks CASCADEd away).
    return undefined;
  }
  const funder = await admittedOwner(doc.ownerId);
  if (funder === null) {
    acc.addSkipped();
    return undefined;
  }
  return { doc, funder };
}

/** Resolve the document id set a reindex covers. `document` scope → the one id (owner-checked when scoped);
 *  `owner` scope → every id of the owner, or box-wide for the null-owner bulk sweep. */
async function resolveReindexIds(ctx: DatabankContext, ownerId: UserId | null, scope: ReindexScope): Promise<DocumentId[]> {
  if (scope.kind === "document") {
    return [scope.documentId];
  }
  return await (ownerId === null ? listAllDocumentIds(ctx.db) : listOwnedDocumentIds(ctx.db, ownerId));
}

/**
 * THE TERMINAL FAN (survey H3, the import-terminal shape): ONE `databankChanged` per owner whose
 * documents this pass touched, at the END of the pass — never per document (that is a storm over a
 * bank-sized loop) and never per chunk.
 *
 * PER OWNER, not per pass: the box-wide bulk arm (`ownerId: null`) reindexes across owners, and a user-bus
 * event reaches exactly one user's channel — a single fan would leave every other owner frozen. The audience
 * is the owners the pass actually LOADED a document for, so an owner with nothing in scope gets nothing,
 * which is the truth. No `documentId` hint: a pass touches many, and naming one would be a lie the client's
 * root path-invalidate does not need anyway.
 */
function announceIngest(ctx: DatabankContext, touchedOwners: ReadonlySet<UserId>): void {
  for (const owner of touchedOwners) {
    ctx.emitUserEvent(owner, { type: "databankChanged" });
  }
}

export function createDatabankIngest(input: DbAssemblyInput<DatabankContext>): DatabankIngest {
  const ctx: DatabankContext = { ...input, db: databaseForOwner(input.db) };
  // One enabled read per owner per pass, however many of their documents it covers.
  const enabledReads = (): RunDocumentArgs["admittedOwner"] => {
    const owners = new Map<UserId, Promise<AdmittedFunder | null>>();
    return (ownerId) => owners.getOrInsertComputed(ownerId, () => admitFunder(ctx.resolveUserEnabled, ownerId));
  };
  const runDocument = async (args: RunDocumentArgs): Promise<void> => {
    const { documentId, mode, signal, acc, touchedOwners } = args;
    const admitted = await admitDocument(ctx, args);
    if (admitted === undefined) {
      return;
    }
    const { doc, funder } = admitted;
    acc.addDocument();
    touchedOwners.add(doc.ownerId);
    // the failure is stored by `acc.addFailure(documentId, error)` in the catch below, which pushes onto `failed[]`; `acc.result()` returns that list as `IngestRunResult.failed` to the ingest/reindex caller. A cancelled pass drops it on purpose (the rerun resumes the document). Ends if `result()` stops returning `failed`.
    try {
      const source = mode === "re-extract" ? await maybeReExtract(ctx, doc, acc, signal) : doc;
      if (!isAborted(signal)) {
        acc.addCounts(await ingestOne(ctx, source, funder, signal));
      }
    } catch (error) {
      // An abort that cut off the embed's wait on the model is the pass being cancelled, not this document
      // failing: its chunk was never written, and the rerun resumes it.
      if (!isAborted(signal)) {
        acc.addFailure(documentId, error);
      }
    }
  };

  return {
    ingestDocument: async ({ documentId, signal }): Promise<IngestRunResult> => {
      const acc = new IngestAccumulator();
      const touchedOwners = new Set<UserId>();
      try {
        await runDocument({ documentId, mode: "chunk-embed", signal, acc, touchedOwners, admittedOwner: enabledReads() });
        return acc.result();
      } finally {
        announceIngest(ctx, touchedOwners);
      }
    },
    reindex: async ({ ownerId, scope, mode, signal, onProgress }): Promise<IngestRunResult> => {
      const acc = new IngestAccumulator();
      // Accumulated as the documents land and announced from a `finally`, so a CANCELLED sweep still tells
      // the owners whose documents it already re-embedded (an abort mid-pass would otherwise leave half-new
      // chunk counts on every device until something unrelated moved).
      const touchedOwners = new Set<UserId>();
      const admittedOwner = enabledReads();
      try {
        const ids = await resolveReindexIds(ctx, ownerId, scope);
        for (const [index, id] of ids.entries()) {
          if (isAborted(signal)) {
            break;
          }
          await runDocument({ documentId: id, mode, signal, acc, touchedOwners, admittedOwner });
          onProgress?.(index + 1, ids.length);
        }
        return acc.result();
      } finally {
        announceIngest(ctx, touchedOwners);
      }
    },
  };
}
