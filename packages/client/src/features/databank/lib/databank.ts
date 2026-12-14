import type { CountedIngestPhase, DocumentView, IngestPhase } from "@orb/contracts/databank";
import { STALE_INGEST_MS } from "@orb/contracts/databank";

/** The phase a document's counts put it in: `empty` = extracted to nothing (checked first, so it is never
 *  "queued"), `indexing` = canon but no chunks yet, `embedding` = chunks exist that are not all embedded, `ready`
 *  = every chunk embedded. The server's `phase` lens spells this arithmetic as SQL predicates and cites it. */
export function countedIngestPhase(doc: Pick<DocumentView, "charCount" | "chunkCount" | "embeddedCount">): CountedIngestPhase {
  if (doc.charCount === 0) {
    return "empty";
  }
  if (doc.chunkCount === 0) {
    return "indexing";
  }
  if (doc.embeddedCount < doc.chunkCount) {
    return "embedding";
  }
  return "ready";
}

/** Which counted phases are still working, so a frozen `updatedAt` can mean a stuck job rather than a finished one. */
const IN_FLIGHT_PHASES: Readonly<Record<CountedIngestPhase, boolean>> = { empty: false, indexing: true, embedding: true, ready: false };

/** The phase a surface renders. `stalled` is not a fifth arithmetic outcome: it is an in-flight phase whose
 *  `updatedAt` stopped moving ({@link STALE_INGEST_MS}), the only signal a schema with no status column can give
 *  that a job is never coming back. `now` is injected so no caller reads an ambient clock. */
export function ingestPhase(doc: Pick<DocumentView, "charCount" | "chunkCount" | "embeddedCount" | "updatedAt">, now: number): IngestPhase {
  const counted = countedIngestPhase(doc);
  return IN_FLIGHT_PHASES[counted] && now - doc.updatedAt >= STALE_INGEST_MS ? "stalled" : counted;
}
