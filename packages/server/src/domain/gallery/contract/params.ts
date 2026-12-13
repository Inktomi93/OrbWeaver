// The gallery verbs' params: the wire shape from `@orb/contracts/assets` with the server-resolved principal added
// (spine §7.1), which scopes ownership off `principal.userId`.

import type { GalleryAddParams as GalleryAddWireParams, GalleryListParams as GalleryListWireParams } from "@orb/contracts/assets";
import type { Principal } from "@orb/contracts/identity";
import type { GalleryItemId } from "@orb/kit/ids";

interface GalleryActorParams {
  readonly principal: Principal;
}

export type GalleryAddParams = GalleryAddWireParams & GalleryActorParams;
export type GalleryListParams = GalleryListWireParams & GalleryActorParams;

export interface RemoveFromGalleryParams extends GalleryActorParams {
  readonly galleryItemId: GalleryItemId;
}
