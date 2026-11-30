// domain/buddy/substrate/pet-sheet — whether a drawn sheet fits the own-sheet pose grid (`BUDDY_OWN_SHEET_GRID`). An image
// model returns a picture of any size, and the pet plays its rows by cell, so a sheet of another size would play cells the
// picture does not hold or cut a creature across two.

import type { BuddyPet } from "@orb/contracts/buddy";
import { BUDDY_OWN_PET_PACK, BUDDY_OWN_SHEET_GRID } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import { sniffImageBytes } from "@orb/kit/image-sniff";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyContext } from "../contract/service.ts";

const { columns, rows, cellWidth, cellHeight } = BUDDY_OWN_SHEET_GRID;
const GRID_WIDTH = columns * cellWidth;
const GRID_HEIGHT = rows * cellHeight;

/** What is wrong with a sheet's size against the pose grid, or `null` when it fits. */
function petSheetFault(bytes: Uint8Array): string | null {
  const { width, height } = sniffImageBytes(bytes) ?? { width: null, height: null };
  if (width === GRID_WIDTH && height === GRID_HEIGHT) {
    return null;
  }
  const found = width === null || height === null ? "of a size that could not be read" : `${String(width)}x${String(height)}`;
  return `the drawn pet sheet is ${found}, not the pose grid's ${String(GRID_WIDTH)}x${String(GRID_HEIGHT)} (${String(columns)} columns by ${String(rows)} rows of ${String(cellWidth)}x${String(cellHeight)})`;
}

/** Why a made-your-own pet may not be worn, or `null` when it may: its sheet is not the caller's own image (another
 *  user's asset reads as one that does not exist) or is not the pose grid's size. A bundled creature has no sheet to check. */
export async function petSheetRefusal(
  ctx: Pick<BuddyContext, "ownsImageAsset" | "readOwnedAssetBytes">,
  caller: Principal,
  pet: BuddyPet,
): Promise<DomainNotFoundError | DomainOperationError | null> {
  if (pet.pack !== BUDDY_OWN_PET_PACK) {
    return null;
  }
  if (!(await ctx.ownsImageAsset(caller.userId, pet.sheetAssetId))) {
    return new DomainNotFoundError(notFoundIdRef("asset", pet.sheetAssetId));
  }
  const fault = petSheetFault((await ctx.readOwnedAssetBytes(caller, pet.sheetAssetId)).bytes);
  return fault === null ? null : new DomainOperationError(BUDDY_OP_CODES.petSheetMismatch, fault);
}

/** Refuse a pet {@link petSheetRefusal} refuses, before it becomes anyone's pet. */
export async function requirePetSheet(ctx: Pick<BuddyContext, "ownsImageAsset" | "readOwnedAssetBytes">, caller: Principal, pet: BuddyPet): Promise<void> {
  const refusal = await petSheetRefusal(ctx, caller, pet);
  if (refusal !== null) {
    throw refusal;
  }
}
