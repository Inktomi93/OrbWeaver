// All db access for the Word lists library (queries only). Every read and write is ownership-scoped in its WHERE, never
// a post-filter. The entries column is parsed at this seam, so no caller reads it raw.

import type { WordListSummary, WordListView } from "@orb/contracts/word-lists";
import { wordListSourceSchema } from "@orb/contracts/word-lists";
import type { Db } from "@orb/db";
import { wordLists } from "@orb/db";
import type { RowsAffectedStmt } from "@orb/db/query";
import { batchLed, batchMany } from "@orb/db/query";
import type { StatementToken } from "@orb/db/wiring";
import { statementForOwner } from "@orb/db/wiring-owner";
import type { UserId, WordListId } from "@orb/kit/ids";
import { and, asc, count, eq, inArray, ne } from "drizzle-orm";
import { z } from "zod";
import { WordListNotFoundError } from "../contract/errors.ts";

type WordListRow = typeof wordLists.$inferSelect;
type WordListInsert = typeof wordLists.$inferInsert;

// Only this domain's verbs write the column, each through the contract's phrase rules; the read still refuses a value
// of another shape loudly rather than handing a reader something it never wrote.
const storedEntriesSchema = z.array(z.string());
// A source is provenance a list's phrases never depend on, so a stored value of another shape reads as none.
const storedSourceSchema = wordListSourceSchema.nullable().catch(null);

export function viewOf(row: WordListRow): WordListView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    effect: row.effect,
    entries: storedEntriesSchema.parse(row.entries),
    source: storedSourceSchema.parse(row.source),
    updatedAt: row.updatedAt,
  };
}

export function summaryOfView(view: WordListView): WordListSummary {
  return {
    id: view.id,
    name: view.name,
    description: view.description,
    effect: view.effect,
    source: view.source,
    entryCount: view.entries.length,
    updatedAt: view.updatedAt,
  };
}

export function summaryOf(row: WordListRow): WordListSummary {
  return summaryOfView(viewOf(row));
}

/** One owned list row, or undefined when it is missing or another owner's (one answer). */
/** The owned list as it reads now; a list that vanished between a write and this read is the same not-found. */
export async function loadOwnedView(db: Db, ownerId: UserId, id: WordListId): Promise<WordListView> {
  const row = await loadOwnedRow(db, ownerId, id);
  if (row === undefined) {
    throw new WordListNotFoundError(id);
  }
  return viewOf(row);
}

export async function loadOwnedRow(db: Db, ownerId: UserId, id: WordListId): Promise<WordListRow | undefined> {
  const rows = await db
    .select()
    .from(wordLists)
    .where(and(eq(wordLists.id, id), eq(wordLists.ownerId, ownerId)))
    .limit(1);
  return rows[0];
}

/** The owner's lists, name-sorted (a preset picks a list by name). */
export async function listOwnedRows(db: Db, ownerId: UserId): Promise<WordListRow[]> {
  return await db.select().from(wordLists).where(eq(wordLists.ownerId, ownerId)).orderBy(asc(wordLists.name), asc(wordLists.id));
}

/** How many lists the owner holds: the Settings census, which never reads the rows. */
export async function countOwnedRows(db: Db, ownerId: UserId): Promise<number> {
  const rows = await db.select({ total: count() }).from(wordLists).where(eq(wordLists.ownerId, ownerId));
  return rows[0]?.total ?? 0;
}

/** The owner's lists with these names. */
export async function loadOwnedRowsByName(db: Db, ownerId: UserId, names: readonly string[]): Promise<WordListRow[]> {
  if (names.length === 0) {
    return [];
  }
  return await db
    .select()
    .from(wordLists)
    .where(and(eq(wordLists.ownerId, ownerId), inArray(wordLists.name, [...names])));
}

/** Does the owner hold another list under this name? The typed-conflict check the unique index backs. */
export async function ownedNameTaken(db: Db, ownerId: UserId, name: string, excludeId?: WordListId): Promise<boolean> {
  const clauses = [eq(wordLists.ownerId, ownerId), eq(wordLists.name, name)];
  if (excludeId !== undefined) {
    clauses.push(ne(wordLists.id, excludeId));
  }
  const rows = await db
    .select({ id: wordLists.id })
    .from(wordLists)
    .where(and(...clauses))
    .limit(1);
  return rows.length > 0;
}

export async function insertRow(db: Db, row: WordListInsert): Promise<void> {
  await db.insert(wordLists).values(row);
}

/** The fields one write changes on an owned list. */
export interface ListPatch {
  readonly name?: string | undefined;
  /** `null` clears the description. */
  readonly description?: string | null | undefined;
  readonly effect?: number | undefined;
  readonly entries?: readonly string[] | undefined;
  readonly updatedAt: number;
}

function updateStatement(db: Db, ownerId: UserId, id: WordListId, patch: ListPatch): RowsAffectedStmt {
  return db
    .update(wordLists)
    .set({
      ...(patch.name === undefined ? {} : { name: patch.name }),
      ...(patch.description === undefined ? {} : { description: patch.description }),
      ...(patch.effect === undefined ? {} : { effect: patch.effect }),
      ...(patch.entries === undefined ? {} : { entries: patch.entries }),
      updatedAt: patch.updatedAt,
    })
    .where(and(eq(wordLists.id, id), eq(wordLists.ownerId, ownerId)));
}

export async function updateRow(db: Db, ownerId: UserId, id: WordListId, patch: ListPatch): Promise<void> {
  await updateStatement(db, ownerId, id, patch);
}

/** Rename an owned list, batched with preset's statements that carry the new name into the presets naming it, so no
 *  preset is left naming a list the library no longer holds under that name. */
export async function renameRow(
  db: Db,
  ownerId: UserId,
  rename: { readonly id: WordListId; readonly patch: ListPatch; readonly presetStatements: readonly StatementToken[] },
): Promise<void> {
  await db.batch(batchLed(updateStatement(db, ownerId, rename.id, rename.patch), rename.presetStatements.map(statementForOwner)));
}

/** Two owned lists written as one batch: a move never leaves a phrase in both lists or in neither. */
export async function updateTwoRows(
  db: Db,
  ownerId: UserId,
  first: { readonly id: WordListId; readonly patch: ListPatch },
  second: { readonly id: WordListId; readonly patch: ListPatch },
): Promise<void> {
  await db.batch(batchMany([updateStatement(db, ownerId, first.id, first.patch), updateStatement(db, ownerId, second.id, second.patch)]));
}

export async function deleteRow(db: Db, ownerId: UserId, id: WordListId): Promise<void> {
  await db.delete(wordLists).where(and(eq(wordLists.id, id), eq(wordLists.ownerId, ownerId)));
}
