// domain/rpg/persistence/journal — the VARIANT-AWARE archive store (D58).
// Model entries stamp their producing `variantId` (CASCADE — a dead swipe's entries vanish); hand entries
// stamp NULL (every-lineage room truth). The READ projects the ACTIVE lineage: an entry renders iff
// `variantId IS NULL` OR its variant is the SELECTED variant of its message — a derive-don't-stamp join
// against `messages.selectedVariantId` (D46), NO materialized visibility bit. A swipe changes what renders
// with ZERO writes (the snapshot plane and this projection both derive from the selected-variant pointer).
//
// No JSON columns here (title/content/type are plain text) — no parse-on-read belt needed.

import type { HistoryFloorSeq, RoomClaim } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { messages, messageVariants, rpgJournal } from "@orb/db";
import type { RpgGameId, RpgJournalId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, count, desc, eq, exists, isNull, lt, notExists, or, sql } from "drizzle-orm";
import type { EditJournalEntryParams } from "../contract/params.ts";
import type { NewRpgJournal, RpgJournalRow } from "../contract/service.ts";
import { inClaimedRoom, insertIntoClaimedGame } from "./claimed-game.ts";

/** Insert a journal entry (hand entry: `variantId` NULL; model entry: the committed variant) into a game of the
 *  claimed room. `id`/`now` injected. Returns the row; a game outside the room is refused as not-found. */
export async function insertJournalEntry(db: Db, claim: RoomClaim, values: NewRpgJournal): Promise<RpgJournalRow> {
  return await insertIntoClaimedGame(db, claim, rpgJournal, values);
}

/** `messages.seq` is 1-based, so a floor at or below this admits every row — the "no clamp in force" sentinel
 *  (chat's `NO_HISTORY_FLOOR`, restated as a bound rather than imported: this is a raw comparison operand). */
const NO_FLOOR = 0;

// Unresolved visibility withholds anchored canon without hiding anchorless hand entries.
const FAIL_CLOSED_FLOOR = Number.MAX_SAFE_INTEGER;

/** The active-lineage projection (D58): entries visible under the current swipe selection —
 *  `variantId IS NULL` (hand/room, every lineage) OR the entry's variant is the SELECTED variant of its
 *  message. Newest-first, paged (limit/offset). The join to `messages` via `message_variants.messageId`
 *  keys the selected-variant check off the live pointer, so a swipe re-projects with no journal writes.
 *
 *  `historyFloorSeq` is the caller's D16 floor, MINTED by chat's clamp resolver and threaded in as data
 * — REQUIRED, so a new caller must decide whose floor it reads at rather than inheriting "unclamped"
 *  from a default. See the floor paragraph in the WHERE below. */
export async function listActiveJournal(
  db: Db,
  gameId: RpgGameId,
  opts: { readonly limit: number; readonly offset?: number; readonly historyFloorSeq: HistoryFloorSeq | null },
): Promise<readonly RpgJournalRow[]> {
  return await db
    .select()
    .from(rpgJournal)
    .where(activeJournalFilter(db, gameId, opts.historyFloorSeq))
    .orderBy(desc(rpgJournal.createdAt), desc(rpgJournal.id))
    .limit(opts.limit)
    .offset(opts.offset ?? 0);
}

/** How many entries {@link listActiveJournal} can page through for this caller: the same projection and the same floor, so a count never claims a row the list withholds. */
export async function countActiveJournal(db: Db, gameId: RpgGameId, opts: { readonly historyFloorSeq: HistoryFloorSeq | null }): Promise<number> {
  const [row] = await db
    .select({ total: count() })
    .from(rpgJournal)
    .where(activeJournalFilter(db, gameId, opts.historyFloorSeq));
  return row?.total ?? 0;
}

/** The WHERE both reads share: the active lineage plus the caller's D16 floor. */
function activeJournalFilter(db: Db, gameId: RpgGameId, floor: HistoryFloorSeq | null): SQL | undefined {
  const historyFloorSeq = floor ?? FAIL_CLOSED_FLOOR;
  // The entry's variant is the selected variant of ITS message: EXISTS a variant row whose id = the entry's
  // variantId AND whose message points its `selectedVariantId` back at that same variant.
  const selectedForVariant = db
    .select({ one: messageVariants.id })
    .from(messageVariants)
    .innerJoin(messages, eq(messages.id, messageVariants.messageId))
    .where(and(eq(messageVariants.id, rpgJournal.variantId), eq(messages.selectedVariantId, rpgJournal.variantId)));
  // THE D16 FLOOR, IN THE QUERY: a model entry is DISTILLED FROM the slot it stamps, so an entry whose
  // source message sits below the caller's floor is pre-join canon one derivation removed. Expressed as NOT
  // EXISTS over the anchor rather than a join, so a HAND entry (`sourceMessageId IS NULL` — no canon anchor,
  // the chat event clamp's own rule for an anchorless payload) rides through, and so the LIMIT counts only
  // rows the caller may actually read (post-filtering a page would silently short-page a clamped member).
  const anchoredBelowFloor = db
    .select({ one: messages.id })
    .from(messages)
    .where(and(eq(messages.id, rpgJournal.sourceMessageId), lt(messages.seq, historyFloorSeq)));
  return and(
    eq(rpgJournal.gameId, gameId),
    or(isNull(rpgJournal.variantId), exists(selectedForVariant)),
    ...(historyFloorSeq > NO_FLOOR ? [notExists(anchoredBelowFloor)] : []),
  );
}

/** Patch an entry's mutable text columns (the host edit/recovery path — reaches model entries too). SCOPED to
 *  `gameId` in the claimed room — an entry id from another game, or a game outside the room, matches zero rows (the
 *  cross-tenant IDOR belt); returns whether a row was touched so the verb can surface a leak-free not-found. */
export async function updateJournalEntry(
  db: Db,
  claim: RoomClaim,
  entry: { readonly gameId: RpgGameId; readonly id: RpgJournalId },
  patch: EditJournalEntryParams["patch"],
): Promise<boolean> {
  const { gameId, id } = entry;
  const rows = await db
    .update(rpgJournal)
    .set({
      ...patch,
      // Birth's custom-only gloss rule observes the row at UPDATE time, never a stale pre-edit read.
      label: sql<string>`case when ${patch.type ?? rpgJournal.type} = ${"custom"} then ${patch.label ?? rpgJournal.label} else ${""} end`,
    })
    .where(and(eq(rpgJournal.id, id), eq(rpgJournal.gameId, gameId), inClaimedRoom(claim, rpgJournal.gameId)))
    .returning({ id: rpgJournal.id });
  return rows.length > 0;
}

/** Delete a journal entry (host — the lineage-projection-safe recovery path). SCOPED to `gameId` in the claimed room —
 *  a foreign game's entry id matches zero rows. Returns whether a row was deleted (the verb throws a leak-free
 *  not-found on a no-match). */
export async function deleteJournalEntry(db: Db, claim: RoomClaim, gameId: RpgGameId, id: RpgJournalId): Promise<boolean> {
  const rows = await db
    .delete(rpgJournal)
    .where(and(eq(rpgJournal.id, id), eq(rpgJournal.gameId, gameId), inClaimedRoom(claim, rpgJournal.gameId)))
    .returning({ id: rpgJournal.id });
  return rows.length > 0;
}

/** EVERY journal row for a game — both hand entries (`variantId` NULL) and model entries — NOT lineage-projected.
 *  The fork-clone source read (§3.2): the clone copies hand entries verbatim (room truth on every lineage) and
 *  re-keys model entries through the fork's `variantIdMap`, dropping any whose variant wasn't copied. */
export function listAllJournal(db: Db, gameId: RpgGameId): Promise<RpgJournalRow[]> {
  return db.select().from(rpgJournal).where(eq(rpgJournal.gameId, gameId));
}
