import type { ExtractionOpCode } from "@orb/contracts/extraction";
import { DOC_FORMAT_EXTENSIONS, DOC_UPLOAD_FORMATS, DOC_UPLOAD_MIMES, EXTRACTION_OP_CODES } from "@orb/contracts/extraction";

/** The file picker vocabulary for formats the CAS can safely store, not every extraction loader. */
export const DOC_UPLOAD_ACCEPT: string = [...DOC_UPLOAD_FORMATS.flatMap((format) => DOC_FORMAT_EXTENSIONS[format]), ...DOC_UPLOAD_MIMES].join(",");

/** Narrow a refusal reason off the wire (`data.reason`, or the upload route's `reason`) to an extraction code; `null` for any other reason. */
export function extractionOpCodeOf(reason: string): ExtractionOpCode | null {
  return Object.values(EXTRACTION_OP_CODES).find((code) => code === reason) ?? null;
}
