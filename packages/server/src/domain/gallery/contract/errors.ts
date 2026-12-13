// "Missing" and "not yours" collapse into one NOT_FOUND (D21), so a gallery refusal leaks no foreign row.

import { DomainNotFoundError } from "@orb/kit/errors";
import type { GalleryItemId } from "@orb/kit/ids";

/** The gallery item a `removeFromGallery` referenced is missing OR isn't the caller's (owner resolved
 *  THROUGH the asset join; a non-owner is indistinguishable from missing). */
export class GalleryItemNotFoundError extends DomainNotFoundError {
  constructor(galleryItemId: GalleryItemId) {
    super({ kind: "gallery_item", id: galleryItemId });
    this.name = this.constructor.name;
  }
}
