import { CONNECTION_RESOLUTION_EFFECT, spacePatchFieldsOf } from "@orb/contracts/inference";

/** The connection fields whose patch can move an owner's vector space: a write naming one asks the rebuild preview
 *  first, runs in the owner's write queue and settles the space it may have moved. */
export const SPACE_PATCH_FIELDS = spacePatchFieldsOf(CONNECTION_RESOLUTION_EFFECT);
