import type { EffectiveUploadOverrides, UploadCaps } from "@orb/contracts/uploads";
import {
  ASSET_UPLOAD_MAX_BYTES,
  BYTES_PER_MIB,
  DATABANK_UPLOAD_MAX_BYTES,
  DATABANK_UPLOAD_MIB,
  IMPORT_BUNDLE_MAX_BYTES,
  IMPORT_TREE_MAX_FILE_BYTES,
  IMPORT_TREE_MAX_FILES,
  IMPORT_TREE_MAX_TOTAL_BYTES,
} from "@orb/contracts/uploads";

const DATABANK_EXTRACT_MIB = DATABANK_UPLOAD_MIB * 10;

/** SECURITY FLOOR (not served) — the AGGREGATE decompressed cap for a single databank source document that
 *  happens to be an archive (epub is a zip of XHTML; the loader unzips it). The route caps the COMPRESSED
 *  body at {@link DATABANK_UPLOAD_MAX_BYTES}, and zip amplification means a fully compliant 20 MiB upload
 *  can still expand without bound — the loader's per-ENTRY cap refuses one bomb but sums nothing, so N legal
 *  entries sum straight past it.
 *
 *  10× the upload cap, and deliberately far tighter than the import family's aggregate ({@link
 *  IMPORT_MAX_DECOMPRESSED_BYTES}, 10 GiB): that belt guards a DISK-STAGED backup, while an
 *  extraction loader materializes every accepted entry IN MEMORY. Deflate over XHTML/text runs about 5–8×,
 *  so 10× admits a genuine all-text book with real headroom while an amplification archive aborts from the
 *  zip headers, before any output buffer is allocated. */
export const DATABANK_EXTRACT_MAX_DECOMPRESSED_BYTES = DATABANK_EXTRACT_MIB * BYTES_PER_MIB;

/** Resolve the served caps from the admin-tunable effective overrides. The image cap is the tighter of the
 *  route cap and `maxImageBytes`; the databank cap is the tighter of the route cap and `maxDatabankBytes`;
 *  everything else is the fixed route/runner cap. */
export function resolveUploadCaps(overrides: EffectiveUploadOverrides): UploadCaps {
  return {
    assetUpload: ASSET_UPLOAD_MAX_BYTES,
    image: Math.min(ASSET_UPLOAD_MAX_BYTES, overrides.maxImageBytes),
    databankUpload: Math.min(DATABANK_UPLOAD_MAX_BYTES, overrides.maxDatabankBytes),
    importBundle: IMPORT_BUNDLE_MAX_BYTES,
    importTreeTotal: IMPORT_TREE_MAX_TOTAL_BYTES,
    importTreeFile: IMPORT_TREE_MAX_FILE_BYTES,
    importTreeFiles: IMPORT_TREE_MAX_FILES,
  };
}
