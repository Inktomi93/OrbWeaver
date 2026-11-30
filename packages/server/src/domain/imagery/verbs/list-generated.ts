// verb: listGeneratedByPurpose — the owner's own generated images that a caller made for one purpose, newest first.
// Owner-scoped INSIDE the query (the `assets` join gates on `ownerId`), so another user's images never list. A pure
// read: no audit, no emit.

import type { ImageryContext, ImageryService } from "../contract/service.ts";
import { listGeneratedByPurpose } from "../persistence/queries.ts";

export function createListGeneratedByPurpose(ctx: ImageryContext): ImageryService["listGeneratedByPurpose"] {
  return (p) => listGeneratedByPurpose(ctx.db, p.ownerId, p.purpose);
}
