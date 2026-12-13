// domain/rpg/persistence/turn-tool-calls — the per-variant record of WHAT THE MODEL DID on a folded turn
// (TOOLCALLS-INVISIBLE, arm A). One row per producing variant, holding that turn's whole call list.
//
// WHY THIS TABLE EXISTS AT ALL: D112 rules that chat never resolves, executes or persists a terminal tool's
// calls — they are handed straight back to the contributor. That is what keeps the fold server-internal, and
// it is also why nothing in the product could ever show what a turn did. The CONTRIBUTOR recording its own
// calls is the clause working as written; filling chat's `message_variants.tool_calls` would have been the
// same feature with the ruling quietly reversed (see the table's header).
//
// NO ACTIVE-LINEAGE PROJECTION HERE, deliberately — unlike `listActiveJournal`. The journal RENDERS a single
// merged archive, so it must resolve which entries belong to the visible lineage. This read feeds a per-ROW
// disclosure: the row already knows which variant it is showing, so the client indexes by `variantId` and a
// swipe re-targets with NO refetch. Filtering to the selected variant here would make every swipe a network
// round-trip to display data the client already held. THAT RULING STANDS — see the paragraph below, which
// closes the defect it was blamed for WITHOUT reversing it.
//
// THE WINDOW COUNTS TURNS, NOT ROWS — this is NOT the journal's lineage filter, it is a window-budget
// concern. Rows are one-per-VARIANT, so a reroll-heavy slot leaves abandoned siblings in the table, and a flat
// newest-50-ROWS
// window spent its budget on rows NOBODY CAN EVER LOOK AT: the disclosure went dark for older SELECTED turns
// still on screen. Both texts are true at once — the client MUST hold the siblings (that is what makes a
// swipe free), and the BUDGET must not be denominated in them. So the window is the newest `turnLimit`
// MESSAGES that have a record, and every record of those messages ships. A selected variant inside the
// window can no longer be evicted by its own dead swipes, and the swipe still costs no round-trip.
//
// No parse-on-read belt beyond the one below: `calls` is the only JSON column.

import type { RoomClaim } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { rpgTurnToolCalls } from "@orb/db";
import type { RpgGameId } from "@orb/kit/ids";
import { and, desc, eq, inArray, max } from "drizzle-orm";
import type { NewRpgTurnToolCalls, RpgTurnToolCallsRow } from "../contract/service.ts";
import { claimedRowSelect, gameOutsideClaim, messageInClaimedRoom } from "./claimed-game.ts";

/** Record one folded turn's calls. `id`/`now` injected (determinism).
 *
 *  IDEMPOTENT ON THE VARIANT: a re-flush of the same variant REPLACES its record rather than throwing on the
 *  unique index. A record is a description of one completed turn, so the newest description of it wins — and
 *  a state write must never be able to fail a turn on an observability row (the flush's standing
 *  errors-as-data posture). */
export async function recordTurnToolCalls(db: Db, claim: RoomClaim, values: NewRpgTurnToolCalls): Promise<RpgTurnToolCallsRow> {
  // INSERT … SELECT over the claimed game and the turn's message in the claimed room, and a conflict arm limited to the
  // claimed game: another room's game or variant records nothing.
  const rows = await db
    .insert(rpgTurnToolCalls)
    .select(claimedRowSelect(claim, rpgTurnToolCalls, values, messageInClaimedRoom(claim, values.messageId)))
    .onConflictDoUpdate({
      target: rpgTurnToolCalls.variantId,
      setWhere: eq(rpgTurnToolCalls.gameId, values.gameId),
      // `failure` is in the set for the same reason `calls` is: the newest description of the turn wins WHOLE.
      // Omitting it would leave a continuation's successful record still claiming the first half's failure.
      set: { calls: values.calls, failure: values.failure ?? null, messageId: values.messageId, createdAt: values.createdAt },
    })
    .returning();
  const row = rows[0];
  if (!row) {
    throw gameOutsideClaim(claim);
  }
  return row;
}

/** A game's recorded turns, newest first — the transcript window the client indexes by `variantId`. Bounded so
 *  a long game never serves its whole history to render a disclosure most people never open.
 *
 *  `turnLimit` counts MESSAGES, not rows (the header's second paragraph). The inner read takes the newest
 *  `turnLimit` message slots that have any record, ordered by their newest record; the outer read then serves
 *  EVERY record of those slots — the selected variant's and its dead swipes' alike, because the client's index
 *  is what makes a swipe free. A slot's own rerolls therefore cost the window nothing. */
export function listTurnToolCalls(db: Db, gameId: RpgGameId, opts: { readonly turnLimit: number }): Promise<RpgTurnToolCallsRow[]> {
  const recentTurns = db
    .select({ messageId: rpgTurnToolCalls.messageId })
    .from(rpgTurnToolCalls)
    .where(eq(rpgTurnToolCalls.gameId, gameId))
    .groupBy(rpgTurnToolCalls.messageId)
    // A slot's recency is its NEWEST record's — a reroll makes the slot recent again, which is exactly what
    // the reader means by "the last N turns". `id` breaks a same-millisecond tie, as in the outer order.
    .orderBy(desc(max(rpgTurnToolCalls.createdAt)), desc(max(rpgTurnToolCalls.id)))
    .limit(opts.turnLimit);
  return db
    .select()
    .from(rpgTurnToolCalls)
    .where(and(eq(rpgTurnToolCalls.gameId, gameId), inArray(rpgTurnToolCalls.messageId, recentTurns)))
    .orderBy(desc(rpgTurnToolCalls.createdAt), desc(rpgTurnToolCalls.id));
}
