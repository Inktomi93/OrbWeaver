// verb: rename — mutable display metadata only. UPDATE … WHERE id=? AND owner_id=? RETURNING folds the
// ownership check + the write into one round-trip; an empty result = not owned / not found → typed NotFound.
// Bumps `updatedAt` (a visible write timestamp), touches NOTHING derived (chunks/attachments unaffected).

import type { DocumentView } from "@orb/contracts/databank";
import { ownFunderOf } from "@orb/contracts/identity";
import { documents } from "@orb/db";
import { and, eq } from "drizzle-orm";
import { DocumentNotFoundError } from "../contract/errors.ts";
import type { RenameDocumentParams } from "../contract/params.ts";
import type { DatabankContext, DatabankService } from "../contract/service.ts";
import { requireOwnedMeta, toDocumentView } from "../persistence/queries.ts";
import { activeSpaceModel } from "../substrate/active-space.ts";

export function createRename(ctx: DatabankContext): DatabankService["rename"] {
  return async ({ principal, id, name, signal }: RenameDocumentParams): Promise<DocumentView> => {
    const ownerId = principal.userId;
    const at = ctx.now();
    const updated = await ctx.db
      .update(documents)
      .set({ name, updatedAt: at })
      .where(and(eq(documents.id, id), eq(documents.ownerId, ownerId)))
      .returning({ id: documents.id });
    const row = updated[0];
    if (row === undefined) {
      throw new DocumentNotFoundError(id);
    }
    await ctx.audit({ actorUserId: ownerId, action: "databank.rename", entityType: "document", entityId: id, metadata: { name } }, at);
    // Announced after the RETURNING proved the row was the caller's and was written; a not-owned/not-found
    // rename threw above, so a refused write announces nothing (survey H3). The NAME is what the per-chat
    // rack renders, so this is the §8 half of the room fan: every room crediting this document through any
    // of the three D85 scope junctions repaints. All three junctions survive a rename, so the document's own
    // full reach is resolvable after the write.
    await ctx.fanDatabankRoomsForDocument(id);
    ctx.emitUserEvent(ownerId, { type: "databankChanged" });
    const counts = await ctx.countChunks({ documentIds: [id], model: await activeSpaceModel(ctx, ownFunderOf(principal), signal) });
    return toDocumentView(await requireOwnedMeta(ctx.db, ownerId, id), counts.get(id) ?? 0);
  };
}
