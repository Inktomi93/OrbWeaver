// domain/assets/contract/errors — the CAS core path stays typed-error-free (coherence faults are plain `Error`; the
// blob-serve gate collapses "not found / not yours" into `undefined` → 404). A verb that must REJECT a request gets a
// typed error extending the kit base, so the transport maps it uniformly and a test can discriminate it; a not-found
// collapses "missing" and "not yours" into one NOT_FOUND (D21).

import type { AssetUploadRefusalCode } from "@orb/contracts/assets";
import { ASSET_UPLOAD_REFUSAL_CODES } from "@orb/contracts/assets";
import { DomainNotFoundError, DomainOperationError } from "@orb/kit/errors";
import type { AssetId } from "@orb/kit/ids";

/** The bytes handed to the store are not what their claimed type says, are a type the store never serves, or are
 *  not an image for a picture-only kind. `reason` is the sentence an upload door shows the person, `refusal` its
 *  code, and `message` keeps the operator's detail. */
export class AssetContentRejectedError extends DomainOperationError {
  public readonly reason: string;
  public readonly refusal: AssetUploadRefusalCode;
  constructor(reason: string, detail: string, refusal: AssetUploadRefusalCode = ASSET_UPLOAD_REFUSAL_CODES.contentRejected) {
    super(refusal, detail);
    this.reason = reason;
    this.refusal = refusal;
    this.name = this.constructor.name;
  }
}

/** The asset a verb referenced is missing OR isn't the caller's (the two collapse — no
 *  foreign-existence leak). */
export class AssetNotFoundError extends DomainNotFoundError {
  constructor(assetId: AssetId) {
    super({ kind: "asset", id: assetId });
    this.name = this.constructor.name;
  }
}
