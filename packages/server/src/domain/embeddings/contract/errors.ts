import { DomainInternalFaultError, DomainOperationError, DomainUnavailableError } from "@orb/kit/errors";
import type { AssetId } from "@orb/kit/ids";

/** The stored file of an asset row is gone (`cas.read` ENOENT). The sweep fails that asset alone; nothing else
 *  that goes wrong while indexing it is this error. */
export class AssetFileMissingError extends DomainUnavailableError {
  constructor(assetId: AssetId, options?: { readonly cause?: unknown }) {
    super(`embeddings: the stored file of asset ${assetId} is missing`);
    if (options?.cause !== undefined) {
      this.cause = options.cause;
    }
  }
}

/** A stored image asset whose file is not a readable image. */
export const ASSET_FILE_CORRUPT_OP_CODE = "asset_file_corrupt" as const;

/** The stored file of an asset row is not a readable image: its bytes carry no known image signature, or the
 *  format they carry ends past the last byte (cut short). The sweep fails that asset alone, like
 *  {@link AssetFileMissingError}. */
export class AssetFileCorruptError extends DomainOperationError {
  constructor(assetId: AssetId) {
    super(ASSET_FILE_CORRUPT_OP_CODE, `embeddings: the stored file of asset ${assetId} is not a readable image`);
  }
}

/** A genuine producer failure: the caller decides retry vs skip; store never silently writes a null vector. A
 *  route that lets it escape answers SERVICE_UNAVAILABLE, because the embedder gave nothing to store. The message
 *  reaches the client, so the lens and the model stay in the producer's log record. */
export class EmbedFailedError extends DomainUnavailableError {
  constructor() {
    super("The embedder could not produce a vector for this input. Try again in a moment.");
  }
}

/** Store-time space tripwire: throwing here stops a mis-tagged row from ever landing, so search/memory
 *  never compare across spaces by accident. */
export class SpaceMismatchError extends DomainInternalFaultError {
  readonly expectedDim: number;
  readonly actualDim: number;
  constructor(model: string, expectedDim: number, actualDim: number) {
    super(`embeddings.store: vector dim mismatch for model '${model}' — declared space dim ${expectedDim}, embedder returned ${actualDim}`);
    this.expectedDim = expectedDim;
    this.actualDim = actualDim;
  }
}
