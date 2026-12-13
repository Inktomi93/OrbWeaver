// domain/gallery — the domain's own background work: the avatar backfill re-pairs staged card PNGs with their
// characters. The GATHER (the staged-card scan over `characters` plus a per-row CAS probe) lives here, not at the
// entry tier: the SQL half is `persistence/avatar-backfill.ts`, and what stays here is the per-row blob probe.

import type { MaintenanceResult } from "@orb/contracts/workloads";
import { maintenanceWorkloadParams } from "@orb/contracts/workloads";
import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { UserId } from "@orb/kit/ids";
import type { WorkloadContribution } from "#domain/workloads";
import { isAborted } from "#primitives/abort";
import type { BackfillCard } from "./contract/maintenance.ts";
import type { GalleryWorkloadDeps } from "./contract/service.ts";
import { loadAvatarBackfillCandidates } from "./persistence/avatar-backfill.ts";

/** The staged cards an avatar backfill would re-pair: characters with a recorded card but no linked avatar,
 *  whose card blob is still in the CAS. Grouped per owner (the backfill verb is per-owner). */
async function gatherStagedCards(deps: GalleryWorkloadDeps, ownerId: UserId | null, signal: AbortSignal): Promise<Map<UserId, BackfillCard[]>> {
  const byOwner = new Map<UserId, BackfillCard[]>();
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

export function createGalleryWorkloadContributions(input: DbAssemblyInput<GalleryWorkloadDeps>): readonly [WorkloadContribution<"assets-backfill">] {
  const deps: GalleryWorkloadDeps = { ...input, db: databaseForOwner(input.db) };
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
          const result = await deps.gallery.backfillAvatars({ ownerId: owner, cards, dryRun, signal });
          scanned += result.scanned;
          changed += result.linked;
          mismatched += result.mismatched;
        }
        // `failed` counts the staged cards whose bytes no longer match the hash the import recorded: they are left unlinked.
        return { scanned, changed, dryRun, ...(mismatched > 0 ? { failed: mismatched } : {}) };
      },
    },
  ];
}
