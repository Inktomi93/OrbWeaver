// The scope every rpg room write takes from its claim (D166): a write lands only on a game whose chat is the claim's
// room. The doors key their rows on a game id the caller names, so without this scope a claim for one room licensed a
// write to another room's game. An update or delete adds the scope to its WHERE and matches no row; an insert is an
// INSERT … SELECT over the claimed game row, so a game outside the room inserts no row. Either way the door answers
// the leak-free not-found a chat without a game gives, never a constraint error.
//
// TRAP: an INSERT … SELECT names every insertable column in table order, and its select list binds no column default.
// `claimedInsertStatement` fills an absent column exactly as drizzle's VALUES path does, and binds each value with its
// own column so the column's encoder runs.
//
// TRAP: an upsert's conflict arm updates the row that owns the unique key, whichever game it sits in. A turn write keys
// on a message's variant, so its select also requires that message in the claim's room, and its conflict arm is limited
// to the claimed game: a variant from another room inserts nothing and updates nothing.

import type { RoomClaim } from "@orb/contracts/chat";
import type { Db } from "@orb/db";
import { messages, rpgGames } from "@orb/db";
import type { AwaitableBatchStmt } from "@orb/db/query";
import { DomainNotFoundError } from "@orb/kit/errors";
import type { MessageId, RpgGameId } from "@orb/kit/ids";
import { getTableColumns, is, SQL, sql } from "drizzle-orm";
import type { SQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

/** The game named by `gameId` (an id, or a row's game column) sits in the claim's room. */
export function inClaimedRoom(claim: RoomClaim, gameId: RpgGameId | SQLiteColumn): SQL {
  return sql`exists (select 1 from ${rpgGames} where ${rpgGames.id} = ${gameId} and ${rpgGames.chatId} = ${claim.chatId})`;
}

/** The message sits in the claim's room: the scope a turn write's variant key needs beyond its game. */
export function messageInClaimedRoom(claim: RoomClaim, messageId: MessageId): SQL {
  return sql`exists (select 1 from ${messages} where ${messages.id} = ${messageId} and ${messages.chatId} = ${claim.chatId})`;
}

/** The refusal a door gives for a game outside the claim's room: the same not-found as a chat without a game. */
export function gameOutsideClaim(claim: RoomClaim): DomainNotFoundError {
  return new DomainNotFoundError({ kind: "chat", id: claim.chatId });
}

// A row value as drizzle's VALUES path binds it: raw SQL as written, anything else through the column's encoder.
function boundValue(value: unknown, column: SQLiteColumn): SQL {
  return is(value, SQL) ? value : sql`${sql.param(value, column)}`;
}

// The value drizzle's VALUES path writes for a column the row leaves out: the static default, then the default
// function, then the update function, else null.
function absentValue(column: SQLiteColumn): SQL {
  if (column.default !== null && column.default !== undefined) {
    return boundValue(column.default, column);
  }
  const computed: unknown = column.defaultFn?.() ?? column.onUpdateFn?.();
  return computed === undefined ? sql`null` : boundValue(computed, column);
}

// Drizzle's VALUES path skips a column the database generates; the select list must skip it too.
function insertable(column: SQLiteColumn): boolean {
  return column.generated === undefined || column.generated.type === "byDefault";
}

/** The select an INSERT … SELECT writes `row` from: one row when its game sits in the claim's room, none otherwise. Its
 *  WHERE also keeps an upsert's ON CONFLICT unambiguous to SQLite's parser. */
export function claimedRowSelect<T extends SQLiteTable>(
  claim: RoomClaim,
  table: T,
  row: T["$inferInsert"] & { readonly gameId: RpgGameId },
  also: SQL = sql`1`,
): SQL {
  const columns: Readonly<Record<string, SQLiteColumn>> = getTableColumns(table);
  const values = Object.entries(columns)
    .filter(([, column]) => insertable(column))
    .map(([key, column]) => {
      const value: unknown = (row as Record<string, unknown>)[key];
      return value === undefined ? absentValue(column) : boundValue(value, column);
    });
  return sql`select ${sql.join(values, sql`, `)} from ${rpgGames} where ${rpgGames.id} = ${row.gameId} and ${rpgGames.chatId} = ${claim.chatId} and ${also}`;
}

/** Insert `row` into `table` only when its game sits in the claim's room, unexecuted so a batch can carry it. */
export function claimedInsertStatement<T extends SQLiteTable>(
  db: Db,
  claim: RoomClaim,
  table: T,
  row: T["$inferInsert"] & { readonly gameId: RpgGameId },
): AwaitableBatchStmt<T["$inferSelect"][]> {
  return db
    .insert(table)
    .select(claimedRowSelect(claim, table, row))
    .returning();
}

/** Insert `row` into `table` when its game sits in the claim's room, returning the row; refuses a game outside it. */
export async function insertIntoClaimedGame<T extends SQLiteTable>(
  db: Db,
  claim: RoomClaim,
  table: T,
  row: T["$inferInsert"] & { readonly gameId: RpgGameId },
): Promise<T["$inferSelect"]> {
  const [inserted] = await claimedInsertStatement(db, claim, table, row);
  if (inserted === undefined) {
    throw gameOutsideClaim(claim);
  }
  return inserted;
}
