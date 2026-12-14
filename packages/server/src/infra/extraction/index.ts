// infra/extraction — the server-side text-extraction adapter. A SEALED, db-free,
// domain-free I/O executor (dep-cruiser `infra-no-db` + `server-infra-below-ports`) behind ONE injected op:
// `(bytes, declaredMime) → ExtractionResult`. `entry/compose` constructs `createExtractText(logger, versions)` once and injects
// it into `DatabankContext.extractText`; the domain's only compile-time dependency is
// `@orb/contracts/extraction` — it NEVER imports infra (the `EmbedRequest`/`@orb/contracts/providers`
// precedent). Superseded the dep-free `entry/compose/databank-extract.ts` textlike passthrough (deleted): its
// `textlike` loader is now `loaders/textlike.ts`, and the pdf/html loaders slotted in behind the same op.
//
// Error taxonomy: an unknown mime throws `UnsupportedDocTypeError` BEFORE any parse (never retried, never
// wrapped); a loader's size-budget refusal (`ExpansionBudgetError`) is wrapped as `ExtractionTooLargeError`, and any
// other loader failure as `ExtractionFailedError(format, {cause})` (corrupt/encrypted/invalid
// file — a corrupt zip for docx/epub included). All are coded `DomainOperationError`s, so the transport answers
// them as client errors; the loader's own error rides only as the cause and never reaches the wire. Empty text
// is NOT an error — the op returns it truthfully (`charCount` tells the story; the upload verb surfaces an
// `empty-extraction` warning, not a throw).

import type { DocFormat, ExtractionMeta, ExtractionResult, ExtractorVersions, ExtractTextOp } from "@orb/contracts/extraction";
import { docFormatForMime, ExtractionFailedError, ExtractionTooLargeError, UnsupportedDocTypeError } from "@orb/contracts/extraction";
import type { Logger } from "#foundation/observability";
import { getLog } from "#foundation/observability";
import type { RawExtraction } from "./contract.ts";
import { ExpansionBudgetError } from "./contract.ts";
import { LOADERS } from "./formats.ts";
import { normalizeText } from "./normalize.ts";

export { EXTRACTOR_VERSIONS } from "./version.ts";

/** Resolve the declared mime to a `DocFormat`. An unregistered mime throws `UnsupportedDocTypeError` before
 *  any loader runs. */
function formatFor(mime: string): DocFormat {
  const format = docFormatForMime(mime);
  if (format === undefined) {
    throw new UnsupportedDocTypeError(mime);
  }
  return format;
}

/** Normalize the loader's raw text (§2) and stamp the meta — the ONE place the format's version + `charCount` are
 *  applied, so every format returns an identically-shaped `ExtractionResult`. */
function toResult(
  meta: Pick<Extract<ExtractionMeta, { readonly format: "pdf" }>, "format" | "pageCount"> | Pick<Exclude<ExtractionMeta, { readonly format: "pdf" }>, "format">,
  raw: RawExtraction,
  versions: ExtractorVersions,
): ExtractionResult {
  const text = normalizeText(raw.text);
  const fields = { extractorVersion: versions[meta.format], charCount: text.length };
  const title = raw.title === undefined ? {} : { title: raw.title };
  return {
    text,
    meta: meta.format === "pdf" ? { format: meta.format, ...fields, pageCount: meta.pageCount, ...title } : { format: meta.format, ...fields, ...title },
  };
}

/** Construct the injected `extractText` op. Stateless (the loaders hold no per-call state); `log` is the root's
 *  logger, where the cause of a loader failure is recorded because the wire carries only the format. `versions` is
 *  the table the databank compares stamps against, so the stamp written and the stamp compared come from one table. */
export function createExtractText(log: Logger, versions: ExtractorVersions): ExtractTextOp {
  return async (bytes: Uint8Array, mime: string): Promise<ExtractionResult> => {
    const format = formatFor(mime);
    let raw: RawExtraction;
    try {
      if (format === "pdf") {
        const pdf = await LOADERS.pdf(bytes);
        return toResult({ format, pageCount: pdf.pageCount }, pdf, versions);
      }
      raw = await LOADERS[format](bytes);
    } catch (error) {
      // The one place every caller's loader failure passes (upload, scrape, re-extract sweep), so each failure is
      // logged once. The refusal is a client error and is not logged by the transport; a broken loader looks the same.
      getLog(log).warn({ err: error, format }, "extraction: a loader failed to read the document");
      // A size-budget refusal is an intact file the person can split; every other loader throw is a damaged one.
      throw error instanceof ExpansionBudgetError ? new ExtractionTooLargeError(format, { cause: error }) : new ExtractionFailedError(format, { cause: error });
    }
    return toResult({ format }, raw, versions);
  };
}
