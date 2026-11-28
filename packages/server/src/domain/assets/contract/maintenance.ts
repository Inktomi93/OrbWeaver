// domain/assets/contract/maintenance — the param/result vocabulary for the maintenance/DR wave:
// `backfillAvatars` · `collectGarbage` · `reapIfOrphan` · `fsck` · `rebuildFromTree`. These types are
// DOMAIN-INTERNAL (§7.4 one type home): the ONLY consumers are the CLI/ops scripts + the workload runners
// (no client, no wire), so they live HERE and NOT in `@orb/contracts` — the front door (`index.ts`) does not
// re-export them (a CLI/workload imports the service type directly). The verbs join `AssetsService` in
// `contract/service.ts`.

import type { AssetKind } from "@orb/contracts/assets";
import type { CharacterId, UserId } from "@orb/kit/ids";
import type { AnySQLiteColumn, SQLiteTable } from "drizzle-orm/sqlite-core";

/** One asset-bearing column in the `@orb/db` schema: the table + the `AssetId`-branded column. The registry
 *  (`persistence/asset-refs.ts`) is a list of these; both GC paths iterate it to build the live-reference set.
 *  Type lives here (contract), values live in persistence (`domain-feature-front-door` / §7.4). */
export interface AssetRef {
  readonly table: SQLiteTable;
  readonly column: AnySQLiteColumn;
}

// ── backfillAvatars ──────────────────────────────────────────────────────────────────────────────────────

/** One staged card to (re)link: the character it belongs to + its card PNG bytes + the whole-file hash the
 *  flat `characters` row recorded at import (`importHash`, sha-256). The verb stores the bytes through the
 *  coherence writer, then links ONLY if the stored blob's hash matches this — a mismatch is a corrupt/wrong
 *  staging file, recorded not linked. */
export interface BackfillCard {
  readonly characterId: CharacterId;
  readonly bytes: Uint8Array;
  readonly importHash: string;
}

/** `backfillAvatars` input: the owner whose cards these are + the staged cards + the validate-only switch. */
export interface BackfillParams {
  readonly ownerId: UserId;
  readonly cards: readonly BackfillCard[];
  /** Report what WOULD link without storing bytes or writing the `avatarAssetId` UPDATE. */
  readonly dryRun?: boolean;
  /** Stop before the next store wave; already-started stores finish with their avatar links. */
  readonly signal: AbortSignal;
}

/** `backfillAvatars` outcome: cards scanned, avatars actually (re)linked, and `mismatched` cards whose bytes did not match
 *  their recorded hash — neither stored nor linked. */
export interface BackfillResult {
  readonly scanned: number;
  readonly linked: number;
  readonly mismatched: number;
}

// ── collectGarbage (mark-sweep, grace-windowed) ──────────────────────────────────────────────────────────

/** `collectGarbage` options. A fixed grace window on the CAS mtime protects a just-put-but-not-yet-linked blob
 *  (the put→link gap). `dryRun` reports without deleting. `signal` aborts the (potentially long) whole-CAS sweep
 *  (workload cancel / SIGTERM). */
export interface GcOptions {
  readonly dryRun?: boolean;
  readonly signal: AbortSignal;
}

/** `collectGarbage` outcome: blobs walked vs blobs reclaimed (or would-be, under `dryRun`). */
export interface GcResult {
  readonly scanned: number;
  readonly reclaimed: number;
}

// ── fsck (read-only integrity report) ────────────────────────────────────────────────────────────────────

/** `fsck` options — `signal` aborts the read-only whole-store scan. */
export interface FsckOptions {
  readonly signal: AbortSignal;
}

/** `fsck` report — the three integrity faults + the populations they were derived from. `danglingRows` (row,
 *  no blob) is the never-supposed-to-happen fault (the drop-row-before-blob ordering prevents it);
 *  `corruptBlobs` (present blob, re-hash mismatch) is silent bit-rot; `orphanBlobs` (blob, no row) is the
 *  benign leak GC/`rebuildFromTree` reclaim. */
export interface FsckResult {
  readonly scannedRows: number;
  readonly scannedBlobs: number;
  readonly danglingRows: number;
  readonly corruptBlobs: number;
  readonly orphanBlobs: number;
}

// ── rebuildFromTree (DR) ─────────────────────────────────────────────────────────────────────────────────

/** `rebuildFromTree` options — `signal` aborts the walk-and-hash disaster-recovery pass. */
export interface RebuildOptions {
  readonly kind: AssetKind;
  readonly signal: AbortSignal;
  /** Called after each owner folder is walked or skipped, so a long walk can report where it is. */
  readonly onOwner?: (progress: RebuildProgress) => void;
}

/** Where a rebuild walk stands after one owner folder. */
export interface RebuildProgress {
  readonly ownersWalked: number;
  readonly scanned: number;
  readonly rebuilt: number;
}

/** `rebuildFromTree` outcome: blobs walked vs index rows newly created for blobs no row named. An owner folder
 *  with no user is skipped whole and listed by its folder name; the rest of the walk still runs. */
export interface RebuildResult {
  readonly scanned: number;
  readonly rebuilt: number;
  readonly skippedOwners: readonly UserId[];
}
