// domain/rpg/persistence/sheets — the per-actor IDENTITY sheet store (D58). NO membership
// shadow (the no-party-system ruling made schema: `rpg_sheets` replaces legacy `rpg_party`). A sheet is
// keyed by durable actor identity (characterId XOR userId), created on FIRST WRITE. This slot owns the READ
// (raw rows + a by-actor lookup) and the row-on-first-write UPSERT; the participants ∪ rows PROJECTION is composed
// in the verb layer (W1b) against the injected participants — persistence never reads the chat's participants (that's the
// auth chokepoint's op). `sheet` is parse-on-read through the contract schema.
//
// The row is subordinate to its actor's identity (CASCADE on character/user hard-delete). A sheet whose
// actor merely LEFT the participants is retained-not-projected — persistence keeps the row; the verb's projection
// drops it from the view (presence gates the write, the read derives).

import type { RoomClaim } from "@orb/contracts/chat";
import type { RpgSheet } from "@orb/contracts/rpg";
import { rpgSheetSchema } from "@orb/contracts/rpg";
import type { Db } from "@orb/db";
import { rpgSheets } from "@orb/db";
import type { BatchStmt } from "@orb/db/query";
import { batchStmt } from "@orb/db/query";
import type { CharacterId, RpgGameId, RpgSheetId, UserId } from "@orb/kit/ids";
import { UnreadableJsonText } from "@orb/kit/json";
import { and, eq } from "drizzle-orm";
import { RpgStateCorruptError } from "../contract/errors.ts";
import type { RpgSheetRow } from "../contract/service.ts";
import { gameOutsideClaim, inClaimedRoom, insertIntoClaimedGame } from "./claimed-game.ts";

/** Re-validate a sheet row's `sheet` JSON through its contract schema (parse-on-read); stored text that is not JSON
 *  fails it like any other shape and is refused, never defaulted, so no write can replace it. */
function parseSheetRow(row: typeof rpgSheets.$inferSelect): RpgSheetRow {
  // Tested before the schema, which defaults every field and would read the marker as an empty sheet.
  if (row.sheet instanceof UnreadableJsonText) {
    throw new RpgStateCorruptError("rpg_sheets", row.id, "sheet: the stored text is not JSON");
  }
  const parsed = rpgSheetSchema.safeParse(row.sheet);
  if (!parsed.success) {
    throw new RpgStateCorruptError("rpg_sheets", row.id, `sheet: ${parsed.error.message}`);
  }
  return { ...row, sheet: parsed.data };
}

/** All sheet rows for a game (parsed) — the verb layer projects these against the participants (participants ∪ rows). */
export async function listSheets(db: Db, gameId: RpgGameId): Promise<readonly RpgSheetRow[]> {
  const rows = await db.select().from(rpgSheets).where(eq(rpgSheets.gameId, gameId));
  return rows.map(parseSheetRow);
}

/** One actor's sheet row (character XOR user), parsed, or `undefined` (⇒ the verb renders the DEFAULT sheet). */
export async function findSheet(
  db: Db,
  gameId: RpgGameId,
  actor: { readonly characterId: CharacterId } | { readonly userId: UserId },
): Promise<RpgSheetRow | undefined> {
  const cond = "characterId" in actor ? eq(rpgSheets.characterId, actor.characterId) : eq(rpgSheets.userId, actor.userId);
  const rows = await db
    .select()
    .from(rpgSheets)
    .where(and(eq(rpgSheets.gameId, gameId), cond))
    .limit(1);
  return rows[0] ? parseSheetRow(rows[0]) : undefined;
}

/** Row-on-first-write: create the sheet row if the actor has none, else overwrite its `sheet` blob (the verb
 *  composes the MA-4 patch before calling — persistence writes the resolved sheet). `id`/`now` injected. Both arms
 *  write only into a game of the claimed room; a game outside it is refused as not-found. */
export async function upsertSheet(
  db: Db,
  claim: RoomClaim,
  input: {
    readonly id: RpgSheetId;
    readonly gameId: RpgGameId;
    readonly characterId: CharacterId | null;
    readonly userId: UserId | null;
    readonly sheet: RpgSheet;
    readonly now: number;
  },
): Promise<RpgSheetRow> {
  // The XOR (characterId XOR userId) is DB-enforced; exactly one is non-null.
  const actor = input.characterId !== null ? { characterId: input.characterId } : { userId: input.userId as UserId };
  const existing = await findSheet(db, input.gameId, actor);
  if (existing) {
    const updated = await db
      .update(rpgSheets)
      .set({ sheet: input.sheet, updatedAt: input.now })
      .where(and(eq(rpgSheets.id, existing.id), inClaimedRoom(claim, rpgSheets.gameId)))
      .returning({ id: rpgSheets.id });
    if (updated.length === 0) {
      throw gameOutsideClaim(claim);
    }
    return { ...existing, sheet: input.sheet, updatedAt: input.now };
  }
  return parseSheetRow(
    await insertIntoClaimedGame(db, claim, rpgSheets, {
      id: input.id,
      gameId: input.gameId,
      characterId: input.characterId,
      userId: input.userId,
      sheet: input.sheet,
      createdAt: input.now,
      updatedAt: input.now,
    }),
  );
}

/** Move ONE actor's sheet from a source card onto its host-handoff COPY, UNEXECUTED — chat folds it into the
 *  role-swap batch so the sheet and the seat change hands together (the `clearGmPresetStatement`
 *  co-statement seam). Scoped to `gameId` AND the source id: the same card playing in another table keeps its
 *  own sheet. The `(gameId, characterId)` unique cannot bite — a handoff copy id is freshly minted, so no row
 *  in this game can already carry it. */
export function rekeySheetCharacterStatement(db: Db, gameId: RpgGameId, from: CharacterId, to: CharacterId): BatchStmt {
  return batchStmt(
    db
      .update(rpgSheets)
      .set({ characterId: to })
      .where(and(eq(rpgSheets.gameId, gameId), eq(rpgSheets.characterId, from))),
  );
}
