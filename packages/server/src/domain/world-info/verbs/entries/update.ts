// verb: updateEntry — patch an entry (whitelisted fields; `undefined` skips, `null` clears). Ownership
// folds into the WHERE via the owned-book `inArray` subquery — NEVER a bare `eq(id)`, which would allow
// a cross-tenant write. The audit logs field NAMES only (content can be 100KB of RP, never the values).
// `wiEntryScopeChanged` fans out only when a scope-affecting field (keys/enabled/metadata) changed —
// title/description/content/priority/ignoreBudget-only edits emit nothing.

import type { EntryMetadata } from "@orb/contracts/world-info";
import { narrowEntryMetadata } from "@orb/contracts/world-info";
import { worldBooks, worldEntries } from "@orb/db";
import { batchLed } from "@orb/db/query";
import { isPlainObject } from "@orb/kit/guards";
import { stripUndefined } from "@orb/kit/objects";
import { DEFAULT_ENTRY_POSITION, resolveEntryScope } from "@orb/kit/world-info";
import { and, eq, inArray } from "drizzle-orm";
import { WorldInfoNotFoundError } from "#src/domain/world-info/contract/errors.ts";
import type { UpdateEntryParams } from "#src/domain/world-info/contract/params.ts";
import type { WorldInfoContext, WorldInfoService } from "#src/domain/world-info/contract/service.ts";
import { listChatIdsForBook, loadOwnedEntry, stampEntriesChanged, toEntryView } from "#src/domain/world-info/persistence/queries.ts";

const SCOPE_AFFECTING_FIELDS = ["keys", "enabled", "metadata"] as const;

/** The editor writes the seat it shows on every save. On an entry that stores no seat it shows the default one, and
 *  writing that down would read as a host move to the machine writer's seat guard (`seatMoved` in `./upsert-entries.ts`),
 *  so the key is left out until the host picks another seat. */
function withoutRestatedDefaultSeat(sent: EntryMetadata | null, stored: unknown): EntryMetadata | null {
  const storedSeat = isPlainObject(stored) && "position" in stored;
  if (sent === null || storedSeat || sent.position !== DEFAULT_ENTRY_POSITION) {
    return sent;
  }
  return narrowEntryMetadata(Object.fromEntries(Object.entries(sent).filter(([key]) => key !== "position")));
}

export function createUpdateEntry(ctx: WorldInfoContext): WorldInfoService["updateEntry"] {
  return async ({ principal, entryId, input }: UpdateEntryParams) => {
    const ownerId = principal.userId;
    const current = await loadOwnedEntry(ctx.db, ownerId, entryId);
    if (current === undefined) {
      throw new WorldInfoNotFoundError("world_entry", entryId);
    }
    const metadata = input.metadata === undefined ? undefined : withoutRestatedDefaultSeat(narrowEntryMetadata(input.metadata), current.metadata);
    const edits = stripUndefined({
      title: input.title,
      description: input.description,
      content: input.content,
      keys: input.keys,
      enabled: input.enabled,
      priority: input.priority,
      ignoreBudget: input.ignoreBudget,
      metadata,
    });

    if (Object.keys(edits).length === 0) {
      return toEntryView(current);
    }

    const ownedBooks = ctx.db.select({ id: worldBooks.id }).from(worldBooks).where(eq(worldBooks.ownerId, ownerId));
    const at = ctx.now();
    const [rows] = await ctx.db.batch(
      batchLed(
        ctx.db
          .update(worldEntries)
          .set({ ...edits, updatedAt: at })
          .where(and(eq(worldEntries.id, entryId), inArray(worldEntries.worldBookId, ownedBooks)))
          .returning(),
        [stampEntriesChanged(ctx.db, current.worldBookId, at, entryId)],
      ),
    );
    const updated = rows[0];
    if (updated === undefined) {
      throw new WorldInfoNotFoundError("world_entry", entryId);
    }

    await ctx.audit(
      {
        actorUserId: ownerId,
        action: "worldInfo.updateEntry",
        entityType: "world_entry",
        entityId: entryId,
        metadata: { fields: Object.keys(edits) },
      },
      at,
    );

    const scopeChanged = SCOPE_AFFECTING_FIELDS.some((field) => field in edits);
    if (scopeChanged) {
      const scope = resolveEntryScope(updated.metadata, (updated.keys?.length ?? 0) > 0);
      const chatIds = await listChatIdsForBook(ctx.db, updated.worldBookId);
      for (const chatId of chatIds) {
        await ctx.emitWiEvent({
          type: "wiEntryScopeChanged",
          chatId,
          surface: "chat",
          entryId,
          scope,
        });
      }
    }

    ctx.emitUserEvent(ownerId, { type: "worldInfoChanged", bookId: updated.worldBookId });
    // The ROOM plane (entity→room bridge §3.6) — UNCONDITIONAL, unlike the scope fan above: a
    // content/priority/ignoreBudget edit moves what the next turn assembles even when nothing about the
    // entry's SCOPE moved, and that is precisely the case the scope fan deliberately stays silent for.
    ctx.emit({ type: "world-info.updated", bookId: updated.worldBookId, automationDepth: 0 });
    return toEntryView(updated);
  };
}
