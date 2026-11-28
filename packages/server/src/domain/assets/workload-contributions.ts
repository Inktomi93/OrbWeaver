// domain/assets — the domain's OWN background work, raised as `WorkloadContribution`s (the workloads
// junk-drawer exit: domains raise seams, the worker skims them). Four kinds: the CAS maintenance passes.
//
// The `assets-backfill` GATHER (a `db.select` over `characters` plus a per-row CAS probe) lives here, not at
// the ENTRY tier: domain reads belong in the domain, and the compose file contains no `db.select` at all.
// The SQL half lives in
// `persistence/maintenance.ts::loadAvatarBackfillCandidates`: `characters` is CHARACTER's table, and a
// domain's cross-domain read lives in its db-access slot, never in a root seam (Tier-1-DB.md §"Cross-tier
// composition"). What stays here is the CAS half — the per-row blob probe.

import type { FsckReport } from "@orb/contracts/assets";
import type { MaintenanceResult } from "@orb/contracts/workloads";
import { assetsRebuildIndexWorkloadParams, emptyWorkloadParams, maintenanceWorkloadParams } from "@orb/contracts/workloads";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { CharacterId, UserId } from "@orb/kit/ids";
import type { WorkloadContribution } from "#domain/workloads";
import { isAborted } from "#primitives/abort";
import type { AssetsWorkloadDeps } from "./contract/service.ts";
import { loadAvatarBackfillCandidates } from "./persistence/maintenance.ts";

type AssetsContributions = readonly [
  WorkloadContribution<"assets-backfill">,
  WorkloadContribution<"assets-gc">,
  WorkloadContribution<"assets-fsck">,
  WorkloadContribution<"assets-rebuild-index">,
];

/** The staged cards an avatar backfill would re-pair: characters with a recorded card but no linked avatar,
 *  whose card blob is still in the CAS. Grouped per owner (the backfill verb is per-owner). */
async function gatherStagedCards(
  deps: AssetsWorkloadDeps,
  ownerId: UserId | null,
  signal: AbortSignal,
): Promise<Map<UserId, { characterId: CharacterId; bytes: Uint8Array; importHash: string }[]>> {
  const byOwner = new Map<UserId, { characterId: CharacterId; bytes: Uint8Array; importHash: string }[]>();
  if (isAborted(signal)) {
    return byOwner;
  }
  const rows = await loadAvatarBackfillCandidates(deps.db, ownerId);
  for (const row of rows) {
    if (isAborted(signal)) {
      break;
    }
    const importHash = row.importHash;
    if (importHash === null || !(await deps.cas.exists(row.ownerId, importHash))) {
      continue;
    }
    if (isAborted(signal)) {
      break;
    }
    const bytes = await deps.cas.read(row.ownerId, importHash);
    const cards = byOwner.get(row.ownerId) ?? [];
    cards.push({ characterId: row.id, bytes, importHash });
    byOwner.set(row.ownerId, cards);
  }
  return byOwner;
}

export function createAssetsWorkloadContributions(input: DbAssemblyInput<AssetsWorkloadDeps>): AssetsContributions {
  const deps: AssetsWorkloadDeps = { ...input, db: databaseForOwner(input.db) };
  return [
    {
      kind: "assets-backfill",
      params: maintenanceWorkloadParams,
      // Per-candidate CAS probes over the whole character table — medium, and never latency-sensitive.
      lane: "sweep",
      // Re-pairing an already-paired avatar is a no-op, so a retry re-runs the whole pass safely.
      resume: "idempotent-restart",
      run: async (ctx, params, report, signal): Promise<MaintenanceResult> => {
        const dryRun = params.dryRun ?? false;
        report({ message: dryRun ? "assets backfill (dry run)" : "backfilling avatars" });
        const byOwner = await gatherStagedCards(deps, ctx.ownerId, signal);
        let scanned = 0;
        let changed = 0;
        let mismatched = 0;
        for (const [owner, cards] of byOwner) {
          if (isAborted(signal)) {
            break;
          }
          const result = await deps.assets.backfillAvatars({ ownerId: owner, cards, dryRun, signal });
          scanned += result.scanned;
          changed += result.linked;
          mismatched += result.mismatched;
        }
        // `failed` counts the staged cards whose bytes no longer match the hash the import recorded: they are left unlinked.
        return { scanned, changed, dryRun, ...(mismatched > 0 ? { failed: mismatched } : {}) };
      },
    },
    {
      kind: "assets-gc",
      params: maintenanceWorkloadParams,
      // A whole-CAS mark-sweep that DELETES blobs — potentially long, and two concurrent GCs are a
      // corruption class (the bulk single-active lock is load-bearing, not a nicety).
      lane: "sweep",
      // A restore writes its blobs before the rows that reference them, and a long one outlives the grace
      // window, so the sweep never runs beside an import and an import never starts mid-sweep.
      excludes: ["import-bundle", "import-st"],
      resume: "idempotent-restart",
      run: async (_ctx, params, report, signal): Promise<MaintenanceResult> => {
        const dryRun = params.dryRun ?? false;
        report({ message: dryRun ? "assets GC (dry run)" : "collecting garbage" });
        const result = await deps.assets.collectGarbage({ dryRun, signal });
        return { scanned: result.scanned, changed: result.reclaimed, dryRun };
      },
    },
    {
      kind: "assets-fsck",
      params: emptyWorkloadParams,
      // A read-only integrity walk — mutates nothing; the REPORT is the product of the run.
      lane: "sweep",
      resume: "idempotent-restart",
      run: async (_ctx, _params, report, signal): Promise<FsckReport> => {
        report({ message: "checking asset integrity" });
        const result = await deps.assets.fsck({ signal });
        return {
          scannedRows: result.scannedRows,
          scannedBlobs: result.scannedBlobs,
          danglingRows: result.danglingRows,
          corruptBlobs: result.corruptBlobs,
          orphanBlobs: result.orphanBlobs,
        };
      },
    },
    {
      kind: "assets-rebuild-index",
      params: assetsRebuildIndexWorkloadParams,
      // Walks and hashes every owner's blob tree — bulk maintenance, never latency-sensitive.
      lane: "sweep",
      // The rebuild writes rows for blobs no row names, which is exactly what a sweep reclaims; the sweep never
      // runs beside it, and neither runs beside an import that writes blobs before the rows that name them.
      excludes: ["assets-gc", "import-bundle", "import-st"],
      // A blob that already has a row is skipped, so a retry re-runs the whole walk safely.
      resume: "idempotent-restart",
      run: async (_ctx, params, report, signal): Promise<MaintenanceResult> => {
        report({ message: `rebuilding the ${params.kind} index from the files on disk` });
        const result = await deps.assets.rebuildFromTree({
          kind: params.kind,
          signal,
          onOwner: ({ ownersWalked, scanned, rebuilt }) => {
            report({ message: `rebuilding the ${params.kind} index — ${ownersWalked} owner folders walked, ${scanned} files seen, ${rebuilt} rows created` });
          },
        });
        for (const owner of result.skippedOwners) {
          report({ message: `skipped the files folder ${owner}: it belongs to no user` });
        }
        // `failed` counts the owner folders skipped; the sweep that remains is theirs to resolve by hand.
        return {
          scanned: result.scanned,
          changed: result.rebuilt,
          dryRun: false,
          ...(result.skippedOwners.length > 0 ? { failed: result.skippedOwners.length } : {}),
        };
      },
    },
  ];
}
