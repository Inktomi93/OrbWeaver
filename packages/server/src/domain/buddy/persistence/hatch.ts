// domain/buddy/persistence/hatch — a user's draw-your-own hatch run, its rows, and the packed sheets the picker lists.
// Keyed on the human user: a user draws before they hatch.
//
// A row is written only from the canonical image the run holds right now, and only once that image is approved. The
// guard is the write itself (an `insert().select()` whose WHERE reads the run row), so a row drawn from a canonical
// image the user replaced while the row was being drawn never lands.

import type { BuddyHatchLock, BuddyOwnSheetRow } from "@orb/contracts/buddy";
import type { Db } from "@orb/db";
import { buddyDrawnSheets, buddyHatchRows, buddyHatchRuns } from "@orb/db";
import { batchMany } from "@orb/db/query";
import type { AssetId, UserId } from "@orb/kit/ids";
import type { SQL } from "drizzle-orm";
import { and, desc, eq, isNotNull, sql } from "drizzle-orm";

/** One row of a run as stored: a drawn sheet, or a mirror (`sheetAssetId` null). */
export interface HatchRowRecord {
  readonly sheetAssetId: AssetId | null;
  readonly mirrored: boolean;
}

/** A hatch run as stored. */
export interface HatchRunRecord {
  readonly lock: BuddyHatchLock;
  readonly symmetric: boolean;
  readonly canonicalAssetId: AssetId | null;
  readonly canonicalApproved: boolean;
  readonly rows: ReadonlyMap<BuddyOwnSheetRow, HatchRowRecord>;
}

/** The user's run, or `undefined` before their first. */
export async function selectHatchRun(db: Db, ownerUserId: UserId): Promise<HatchRunRecord | undefined> {
  const [run] = await db.select().from(buddyHatchRuns).where(eq(buddyHatchRuns.ownerUserId, ownerUserId)).limit(1);
  if (run === undefined) {
    return undefined;
  }
  const rows = await db.select().from(buddyHatchRows).where(eq(buddyHatchRows.ownerUserId, ownerUserId));
  return {
    lock: { identity: run.identity, expression: run.expression, style: run.style, view: run.view },
    symmetric: run.symmetric,
    canonicalAssetId: run.canonicalAssetId,
    canonicalApproved: run.canonicalApprovedAt !== null,
    rows: new Map(rows.map((row) => [row.row, { sheetAssetId: row.sheetAssetId, mirrored: row.mirrored }])),
  };
}

/** Start a run: the old one and its rows go, and the new one holds only its lock. */
export async function replaceHatchRun(
  db: Db,
  ownerUserId: UserId,
  run: { readonly lock: BuddyHatchLock; readonly symmetric: boolean; readonly at: number },
): Promise<void> {
  await db.batch(
    batchMany([
      db.delete(buddyHatchRuns).where(eq(buddyHatchRuns.ownerUserId, ownerUserId)),
      db
        .insert(buddyHatchRuns)
        .values({ ownerUserId, ...run.lock, symmetric: run.symmetric, canonicalAssetId: null, canonicalApprovedAt: null, createdAt: run.at }),
    ]),
  );
}

/** A new canonical image: the approval and every row drawn from the old one go with it. */
export async function writeCanonical(db: Db, ownerUserId: UserId, canonicalAssetId: AssetId): Promise<void> {
  await db.batch(
    batchMany([
      db.update(buddyHatchRuns).set({ canonicalAssetId, canonicalApprovedAt: null }).where(eq(buddyHatchRuns.ownerUserId, ownerUserId)),
      db.delete(buddyHatchRows).where(eq(buddyHatchRows.ownerUserId, ownerUserId)),
    ]),
  );
}

/** Approve the canonical image the user saw. `false` when the run holds another one now. */
export async function approveCanonical(db: Db, ownerUserId: UserId, canonicalAssetId: AssetId, at: number): Promise<boolean> {
  const changed = await db
    .update(buddyHatchRuns)
    .set({ canonicalApprovedAt: at })
    .where(and(eq(buddyHatchRuns.ownerUserId, ownerUserId), eq(buddyHatchRuns.canonicalAssetId, canonicalAssetId)))
    .returning({ ownerUserId: buddyHatchRuns.ownerUserId });
  return changed.length === 1;
}

/** Write a row drawn (or mirrored) from `canonicalAssetId`, replacing the row's earlier sheet. Lands only while the run
 *  still holds that canonical image, approved; `false` otherwise. */
export async function writeHatchRow(
  db: Db,
  ownerUserId: UserId,
  write: { readonly row: BuddyOwnSheetRow; readonly sheetAssetId: AssetId | null; readonly canonicalAssetId: AssetId; readonly at: number },
): Promise<boolean> {
  const mirrored = write.sheetAssetId === null;
  const written = await db
    .insert(buddyHatchRows)
    .select((qb) =>
      qb
        .select({
          ownerUserId: sql<UserId>`${ownerUserId}`.as("owner_user_id"),
          row: sql<BuddyOwnSheetRow>`${write.row}`.as("row"),
          sheetAssetId: sql<AssetId | null>`${write.sheetAssetId}`.as("sheet_asset_id"),
          mirrored: sql<boolean>`${mirrored ? 1 : 0}`.as("mirrored"),
          drawnAt: sql<number>`${write.at}`.as("drawn_at"),
        })
        .from(buddyHatchRuns)
        .where(
          and(
            eq(buddyHatchRuns.ownerUserId, ownerUserId),
            eq(buddyHatchRuns.canonicalAssetId, write.canonicalAssetId),
            isNotNull(buddyHatchRuns.canonicalApprovedAt),
          ),
        ),
    )
    .onConflictDoUpdate({
      target: [buddyHatchRows.ownerUserId, buddyHatchRows.row],
      set: { sheetAssetId: write.sheetAssetId, mirrored, drawnAt: write.at },
    })
    .returning({ row: buddyHatchRows.row });
  return written.length === 1;
}

/** The place a new drawing takes, as a scalar subquery on the write itself: one past the highest number the owner
 *  holds. A deleted drawing leaves its number behind, so no later drawing is renumbered. */
function nextDrawingNumber(ownerUserId: UserId): SQL<number> {
  return sql<number>`(select coalesce(max(${buddyDrawnSheets.number}), 0) + 1 from ${buddyDrawnSheets} where ${buddyDrawnSheets.ownerUserId} = ${ownerUserId})`;
}

/** List a packed sheet in the user's drawings, at the place after its newest. */
export async function insertDrawnSheet(db: Db, ownerUserId: UserId, sheetAssetId: AssetId, at: number): Promise<void> {
  await db
    .insert(buddyDrawnSheets)
    .values({ ownerUserId, sheetAssetId, number: nextDrawingNumber(ownerUserId), createdAt: at })
    .onConflictDoNothing();
}

/** List restored packed sheets in the user's drawings, oldest first as the caller orders them, so each keeps its
 *  place; a sheet already listed stays as it is. */
export async function insertDrawnSheets(
  db: Db,
  ownerUserId: UserId,
  sheets: readonly { readonly assetId: AssetId; readonly createdAt: number }[],
): Promise<number> {
  if (sheets.length === 0) {
    return 0;
  }
  const written = await db
    .insert(buddyDrawnSheets)
    .values(
      sheets.map((sheet, index) => ({
        ownerUserId,
        sheetAssetId: sheet.assetId,
        number: sql<number>`${nextDrawingNumber(ownerUserId)} + ${index}`,
        createdAt: sheet.createdAt,
      })),
    )
    .onConflictDoNothing()
    .returning({ sheetAssetId: buddyDrawnSheets.sheetAssetId });
  return written.length;
}

/** Unlist every packed sheet in the user's drawings. The images themselves stay the user's assets. */
export async function deleteDrawnSheets(db: Db, ownerUserId: UserId): Promise<void> {
  await db.delete(buddyDrawnSheets).where(eq(buddyDrawnSheets.ownerUserId, ownerUserId));
}

/** Remove the user's hatch run and the rows it drew. The images themselves stay the user's assets. */
export async function deleteHatchRun(db: Db, ownerUserId: UserId): Promise<void> {
  await db.delete(buddyHatchRuns).where(eq(buddyHatchRuns.ownerUserId, ownerUserId));
}

/** The user's packed sheets, newest first, each with the place it was drawn in. */
export async function selectDrawnSheets(
  db: Db,
  ownerUserId: UserId,
): Promise<readonly { readonly assetId: AssetId; readonly createdAt: number; readonly number: number }[]> {
  const rows = await db
    .select({ assetId: buddyDrawnSheets.sheetAssetId, createdAt: buddyDrawnSheets.createdAt, number: buddyDrawnSheets.number })
    .from(buddyDrawnSheets)
    .where(eq(buddyDrawnSheets.ownerUserId, ownerUserId))
    .orderBy(desc(buddyDrawnSheets.number));
  return rows;
}

/** The owner of the hatch that wrote `assetId`, or `undefined` when no hatch did. Three tables hold an image the hatch
 *  run stores: the packed sheets it listed, the rows a run drew, and the run's canonical. Checked in that order, since
 *  the pack is the hatch's own act (4505). */
export async function selectHatchOwnerOfAsset(db: Db, assetId: AssetId): Promise<UserId | undefined> {
  const [listed] = await db
    .select({ ownerUserId: buddyDrawnSheets.ownerUserId })
    .from(buddyDrawnSheets)
    .where(eq(buddyDrawnSheets.sheetAssetId, assetId))
    .limit(1);
  if (listed !== undefined) {
    return listed.ownerUserId;
  }
  const [drawn] = await db.select({ ownerUserId: buddyHatchRows.ownerUserId }).from(buddyHatchRows).where(eq(buddyHatchRows.sheetAssetId, assetId)).limit(1);
  if (drawn !== undefined) {
    return drawn.ownerUserId;
  }
  const [canonical] = await db
    .select({ ownerUserId: buddyHatchRuns.ownerUserId })
    .from(buddyHatchRuns)
    .where(eq(buddyHatchRuns.canonicalAssetId, assetId))
    .limit(1);
  return canonical?.ownerUserId;
}
