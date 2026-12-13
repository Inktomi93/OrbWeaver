// The assets-portability IMPORT half: restores ONE blob under its ORIGINAL id, or answers success with a note
// when the owner already holds these bytes under another id, because every portable referrer re-links by
// content hash and the import keeps no cross-file channel (D136). Never throws; a refusal is `{ok:false}`.
// The filename's kinds and type get the store's signature checks before any write: a picture restores under the type
// its bytes are, and a bundle cannot add a use the bytes' medium is not or put other bytes under an image or video type.

import type { PortableEntity, PortableFile, PortableImportOutcome } from "@orb/contracts/portability";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { DomainInternalFaultError } from "@orb/kit/errors";
import type { AssetId, UserId } from "@orb/kit/ids";
import { AssetContentRejectedError } from "../contract/errors.ts";
import type { AssetsPortabilityContext, PortableAssetIdentity } from "../contract/portability.ts";
import { addAssetKinds, assetIdForHash, loadAssetCasRefById, storeBlob } from "../persistence/queries.ts";
import { restoredMime } from "../substrate/mime.ts";
import { hashAssetBytes, parsePortableAssetFilename } from "../substrate/portable-asset-file.ts";

// File-local: one restore in flight — the DI slice plus the file and the identity its name decoded.
interface ImportTarget {
  readonly ctx: AssetsPortabilityContext;
  readonly ownerId: UserId;
  readonly file: PortableFile;
  readonly identity: PortableAssetIdentity;
}

export function createImportAsset(input: DbAssemblyInput<AssetsPortabilityContext>): PortableEntity["importFile"] {
  const ctx: AssetsPortabilityContext = { ...input, db: databaseForOwner(input.db) };
  return async (ownerId: UserId, file: PortableFile): Promise<PortableImportOutcome> => {
    const claimed = parsePortableAssetFilename(file.filename);
    if (claimed === undefined) {
      return { ok: false, error: `unrecognized assets filename: ${file.filename}` };
    }

    // Check 1 — poison defense: the bytes MUST hash to the address the name claims.
    if (hashAssetBytes(file.bytes) !== claimed.hash) {
      return { ok: false, error: "content hash does not match the claimed asset address" };
    }
    // The name's kinds and type are claims too. Every branch below writes a use or bytes, so they are checked first.
    const admitted = admitClaims(file.bytes, claimed);
    if ("refused" in admitted) {
      return admitted.refused;
    }
    const { identity } = admitted;
    const target: ImportTarget = { ctx, ownerId, file, identity };

    // Checks 2 + 3 — id-collision checks (un-owner-scoped: the id is a global PK).
    const existing = await loadAssetCasRefById(ctx.db, identity.id);
    if (existing !== undefined) {
      return await importOverExistingRow(target, existing.ownerId, existing.hash);
    }

    // `assets_owner_hash_unique` allows one row per `(ownerId, hash)`, so the owner's existing row for these
    // bytes (a fresh box's first-login plates and avatars) is the one every referrer resolves to. Its blob may
    // be gone while the row stays, and the bundle file in hand repairs it, as the same-id replay does.
    const held = await assetIdForHash(ctx.db, ownerId, identity.hash);
    if (held !== undefined) {
      if (!(await ctx.cas.exists(ownerId, identity.hash))) {
        await restoreBlob(target);
      }
      // The row this library already holds takes the file's uses, so a reader by kind finds it as the source did.
      await addAssetKinds(ctx.db, held, identity.kinds);
      return alreadyHeld(identity.id, held);
    }

    const stored = await restoreBlob(target);
    // A concurrent store can land the same bytes between the check and here; the upsert then resolves to
    // THAT id — the same outcome, decided on what the write actually did.
    return stored.assetId === identity.id ? { ok: true, created: stored.created } : alreadyHeld(identity.id, stored.assetId);
  };
}

// The file's identity under the type its bytes are, or the store's refusal of bytes its kinds or type do not describe,
// as the file's outcome with its code.
function admitClaims(
  bytes: Uint8Array,
  claimed: PortableAssetIdentity,
): { readonly identity: PortableAssetIdentity } | { readonly refused: PortableImportOutcome } {
  try {
    return { identity: { ...claimed, mime: restoredMime(bytes, claimed.kinds, claimed.mime) } };
  } catch (err) {
    if (err instanceof AssetContentRejectedError) {
      return { refused: { ok: false, error: `${err.reason} (${err.refusal})` } };
    }
    throw err;
  }
}

/** Checks 2 + 3 plus the idempotent replay. The row is right; the BYTES may not be (an interrupted restore,
 *  or a GC that raced the link), so a matching replay re-runs the coherence writer — which re-puts the bytes
 *  and leaves the existing row untouched. Returning `{ok:true}` without that check is the failure mode: the
 *  authoritative bundle file is in hand and the asset stays unreadable. */
async function importOverExistingRow(target: ImportTarget, rowOwnerId: UserId, rowHash: string): Promise<PortableImportOutcome> {
  if (rowOwnerId !== target.ownerId) {
    return { ok: false, error: "asset id already owned by another user" };
  }
  if (rowHash !== target.identity.hash) {
    return { ok: false, error: "asset id already bound to different content" };
  }
  await addAssetKinds(target.ctx.db, target.identity.id, target.identity.kinds);
  if (await target.ctx.cas.exists(target.ownerId, target.identity.hash)) {
    return { ok: true, created: false };
  }
  const repaired = await restoreBlob(target);
  return { ok: true, created: repaired.created };
}

/** The one call into the CAS+row coherence writer this verb makes (both the fresh restore and the repair). The writer
 *  records the first kind with the row, and the rest follow on whichever row the bytes resolved to. */
async function restoreBlob(target: ImportTarget): ReturnType<typeof storeBlob> {
  const [first, ...rest] = target.identity.kinds;
  if (first === undefined) {
    throw new DomainInternalFaultError(`assets.import: ${target.identity.id} names no kind`);
  }
  const stored = await storeBlob(target.ctx.db, target.ctx.cas, {
    ownerId: target.ownerId,
    bytes: target.file.bytes,
    kind: first,
    mime: target.identity.mime,
    candidateId: target.identity.id,
    now: target.ctx.now(),
    enforceMagic: false,
  });
  await addAssetKinds(target.ctx.db, stored.assetId, rest);
  return stored;
}

/** The bytes are already in this library under another id; the restore keeps that row and names both ids. */
function alreadyHeld(claimedId: AssetId, heldId: AssetId): PortableImportOutcome {
  return { ok: true, created: false, notes: [`asset ${claimedId} is already in this library as ${heldId}; references to it re-link by content`] };
}
