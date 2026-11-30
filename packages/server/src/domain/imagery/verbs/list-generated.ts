// verb: listGeneratedByPrompt — the owner's own generated images that a caller's prompt convention marks, newest first.
// Owner-scoped INSIDE the query (the `assets` join gates on `ownerId`), so another user's images never list. A pure
// read: no audit, no emit.

import type { ImageryContext, ImageryService } from "../contract/service.ts";
import { listGeneratedByPrompt } from "../persistence/queries.ts";

export function createListGeneratedByPrompt(ctx: ImageryContext): ImageryService["listGeneratedByPrompt"] {
  return (p) => listGeneratedByPrompt(ctx.db, p.ownerId, p.promptStartsWith, p.limit);
}
