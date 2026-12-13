// The D8 `session_entries` write-path: the ONLY `@orb/db` touch this concern gets — the
// agent-sdk backend is a sealed executor (never imports `@orb/db`/a domain, D8), so the connection domain,
// which owns the connections these seats are keyed by, builds the real writes and the composition root injects
// them DOWN into the inference runtime as a `SessionEntryWriter` (session/store.ts).
//
// THE PRIMARY SEAT. Every write names the lineage its connection now runs on, so every write moves the
// `(chat, connection)` primary onto that row: un-primary the connection's current seat, THEN set the
// touched row, in ONE `db.batch` — the demote → promote order the partial unique
// `session_entries_primary_unique` requires (the host-handoff idiom, `acceptHostHandoffSwapStatements` in
// `domain/chat/persistence/participant.ts`). Two funders in one room
// each hold their own seat; neither write can touch the other connection's rows.
//
// `insert` covers a new lineage (dispositions `seeded`/`forked`). It is an upsert on `sdk_session_id`:
// the store is process-local, so after a restart the same deterministic id is re-seeded and must land on
// its existing row, not trip the UNIQUE index. The next per-chat `seq` is a scalar subquery INSIDE the
// insert, so concurrent inserts for one chat serialize on the batch's write lock instead of racing a
// separate max() read. `update` covers an in-place rewrite of an existing row (`reseeded`, `rewound`,
// `readopted`); it never creates a row.
//
// Both refuse an sdkSessionId whose row belongs to another `(chat, connection)`: the demote is guarded
// on the same predicate, so a refused write changes nothing.
//
// THE REAP. `insert` is the only write that adds a lineage, so it also deletes the `(chat, connection)`'s demoted
// rows past the newest `SESSION_LINEAGES_KEPT`, in the same batch, and returns their session ids so the runtime
// drops their frames. The primary is never reaped, whatever its `seq`.

import { sessionEntries } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { AgentSdkSessionId, SessionEntryWriter } from "@orb/inference";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { ChatId, SessionEntryId, UserConnectionId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, desc, eq, exists, lt, ne, notExists, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/sqlite-core";

const FOREIGN_SESSION_REFUSAL = "session entry write refused: the SDK session does not belong to the resolved connection";

/** The lineages per `(chat, connection)` an insert keeps, the primary among them: enough for a swipe back across the
 *  recent branches to re-adopt its cached prefix. */
const SESSION_LINEAGES_KEPT = 8;

// A second handle on the table for the subqueries, so their columns never resolve to the outer row.
const lineage = alias(sessionEntries, "lineage");

export function createSessionEntryWriter(handle: DatabaseHandle, newSessionEntryId: () => SessionEntryId): SessionEntryWriter {
  const db = databaseForOwner(handle);
  /** Demote the connection's current seat in `chatId`, unless `sdkSessionId` is already owned elsewhere. */
  function demoteSeat(chatId: SQL<ChatId | null>, connectionId: UserConnectionId, sdkSessionId: AgentSdkSessionId): BatchStmt {
    return db
      .update(sessionEntries)
      .set({ isPrimary: false })
      .where(
        and(
          eq(sessionEntries.chatId, chatId),
          eq(sessionEntries.connectionId, connectionId),
          eq(sessionEntries.isPrimary, true),
          ne(sessionEntries.sdkSessionId, sdkSessionId),
          notExists(
            db
              .select({ id: lineage.id })
              .from(lineage)
              .where(and(eq(lineage.sdkSessionId, sdkSessionId), or(ne(lineage.chatId, chatId), ne(lineage.connectionId, connectionId)))),
          ),
        ),
      );
  }

  /** The chat that owns `sdkSessionId` under `connectionId`, as a scalar subquery (NULL when none does). */
  function ownerChatOf(connectionId: UserConnectionId, sdkSessionId: AgentSdkSessionId): SQL<ChatId | null> {
    return sql<ChatId | null>`(${db
      .select({ chatId: lineage.chatId })
      .from(lineage)
      .where(and(eq(lineage.sdkSessionId, sdkSessionId), eq(lineage.connectionId, connectionId)))})`;
  }

  /** The `seq` of the `(chat, connection)`'s oldest kept lineage, as a scalar subquery (NULL while it holds fewer than
   *  {@link SESSION_LINEAGES_KEPT}, which reaps nothing). */
  function oldestKeptSeq(chatId: ChatId, connectionId: UserConnectionId): SQL<number | null> {
    return sql<number | null>`(${db
      .select({ seq: lineage.seq })
      .from(lineage)
      .where(and(eq(lineage.chatId, chatId), eq(lineage.connectionId, connectionId)))
      .orderBy(desc(lineage.seq))
      .limit(1)
      .offset(SESSION_LINEAGES_KEPT - 1)})`;
  }

  return {
    async insert(entry): Promise<readonly string[]> {
      const [, promoted, reaped] = await db.batch([
        demoteSeat(sql<ChatId>`${entry.chatId}`, entry.connectionId, entry.sdkSessionId),
        db
          .insert(sessionEntries)
          .values({
            id: newSessionEntryId(),
            chatId: entry.chatId,
            sdkSessionId: entry.sdkSessionId,
            connectionId: entry.connectionId,
            seq: sql<number>`(${db
              .select({ next: sql<number>`coalesce(max(${lineage.seq}) + 1, 0)` })
              .from(lineage)
              .where(eq(lineage.chatId, entry.chatId))})`,
            isPrimary: true,
          })
          .onConflictDoUpdate({
            target: sessionEntries.sdkSessionId,
            set: { isPrimary: true },
            setWhere: sql`${eq(sessionEntries.chatId, entry.chatId)} AND ${eq(sessionEntries.connectionId, entry.connectionId)}`,
          })
          .returning({ id: sessionEntries.id }),
        db
          .delete(sessionEntries)
          .where(
            and(
              eq(sessionEntries.chatId, entry.chatId),
              eq(sessionEntries.connectionId, entry.connectionId),
              eq(sessionEntries.isPrimary, false),
              lt(sessionEntries.seq, oldestKeptSeq(entry.chatId, entry.connectionId)),
              // A refused insert reaps nothing: the reap runs only once the lineage landed on this pair.
              exists(
                db
                  .select({ id: lineage.id })
                  .from(lineage)
                  .where(and(eq(lineage.sdkSessionId, entry.sdkSessionId), eq(lineage.chatId, entry.chatId), eq(lineage.connectionId, entry.connectionId))),
              ),
            ),
          )
          .returning({ sdkSessionId: sessionEntries.sdkSessionId }),
      ]);
      if (promoted.length !== 1) {
        throw new DomainInternalFaultError(FOREIGN_SESSION_REFUSAL);
      }
      return reaped.map((row) => row.sdkSessionId);
    },
    async update(entry): Promise<void> {
      const [, promoted] = await db.batch([
        demoteSeat(ownerChatOf(entry.connectionId, entry.sdkSessionId), entry.connectionId, entry.sdkSessionId),
        db
          .update(sessionEntries)
          .set({ isPrimary: true })
          .where(and(eq(sessionEntries.sdkSessionId, entry.sdkSessionId), eq(sessionEntries.connectionId, entry.connectionId)))
          .returning({ id: sessionEntries.id }),
      ]);
      if (promoted.length !== 1) {
        throw new DomainInternalFaultError(FOREIGN_SESSION_REFUSAL);
      }
    },
  };
}
