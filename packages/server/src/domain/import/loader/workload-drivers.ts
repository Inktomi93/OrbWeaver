import { admitFunder } from "@orb/contracts/identity";
import { IMPORT_BUNDLE_MAX_BYTES, IMPORT_MAX_DECOMPRESSED_BYTES } from "@orb/contracts/uploads";
import type { BundleImportWorkloadResult } from "@orb/contracts/workloads";
import { WORKLOAD_RUN_ACCOUNT_DISABLED, WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL } from "@orb/contracts/workloads";
import { optimizeDb } from "@orb/db";
import type { DatabaseHandle } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import { DomainOperationError } from "@orb/kit/errors";
import type { UserId } from "@orb/kit/ids";
import type { BundleImportReport } from "../contract/bundle.ts";
import type { ImportDriverDeps, ImportWorkloadDrivers } from "../contract/drivers.ts";
import { bundleImportMemoryChatIds, bundleImportNotes, bundleImportSettingNotes } from "../substrate/bundle-report.ts";
import { formatImportReport } from "../substrate/report.ts";

async function settleBundle(deps: ImportDriverDeps, report: BundleImportReport, ownerId: UserId, from: number): Promise<BundleImportWorkloadResult> {
  // A held file still re-runs its planes (D376), so it settles like a written one.
  if (report.imported + report.inLibrary > 0) {
    await deps.settleStats({ ownerId });
  }
  const settingNotes = bundleImportSettingNotes(report);
  return {
    imported: report.imported,
    inLibrary: report.inLibrary,
    skipped: report.skipped,
    failed: report.failed,
    notes: bundleImportNotes(report),
    ...(settingNotes.length > 0 ? { settingNotes } : {}),
    memoryScope: await deps.settleMemory({ ownerId, from, memoryChatIds: bundleImportMemoryChatIds(report) }),
  };
}

/** Bulk run boundaries preserve quiet fanout, report effects and result settlement in write order. */
export function createImportWorkloadDrivers(deps: ImportDriverDeps): ImportWorkloadDrivers {
  return {
    runProfileDirImport: (args): ReturnType<ImportWorkloadDrivers["runProfileDirImport"]> =>
      deps.quiet(async () => {
        const principal = await deps.resolveOwnerPrincipal(args.ownerId);
        const funder = await admitFunder(deps.isOwnerEnabled, args.ownerId);
        if (funder === null) {
          throw new DomainOperationError(WORKLOAD_RUN_ACCOUNT_DISABLED, WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL);
        }
        const from = deps.now();
        const report = await deps.profile(principal, funder, args);
        let reportPath: string | undefined;
        if (!args.dryRun) {
          const generatedAt = deps.now();
          reportPath = await deps.writeReport(formatImportReport(report, generatedAt), generatedAt);
        }
        const counts = {
          scanned: report.scanned,
          changed: report.changed,
          failed: report.skippedCards.length,
          mergedKeys: report.personasMergedKeys,
          found: report.found,
          ...report.held,
          memoryScope: await deps.settleMemory({ ownerId: args.ownerId, from, memoryChatIds: report.memoryChatIds }),
        };
        if (reportPath !== undefined) {
          return { ...counts, reportPath };
        }
        return report.preview === null ? counts : { ...counts, preview: report.preview };
      }),
    runBundleImport: (args): ReturnType<ImportWorkloadDrivers["runBundleImport"]> =>
      deps.quiet(async () => {
        const from = deps.now();
        const report = await deps.bundle({
          ownerId: args.ownerId,
          archive: args.archive,
          extractOptions: { maxTotalBytes: IMPORT_BUNDLE_MAX_BYTES, maxTotalDecompressedBytes: IMPORT_MAX_DECOMPRESSED_BYTES, stagingRoot: args.stagingRoot },
          signal: args.signal,
        });
        return settleBundle(deps, report, args.ownerId, from);
      }),
    runStagedDirImport: (args): ReturnType<ImportWorkloadDrivers["runStagedDirImport"]> =>
      deps.quiet(async () => {
        const from = deps.now();
        const report = await deps.staged(args);
        return settleBundle(deps, report, args.ownerId, from);
      }),
  };
}

/** Planner maintenance follows the import owner's terminal settlement, not an entry-held query client. */
export function createRefreshImportPlannerStats(handle: DatabaseHandle): () => Promise<void> {
  const db = databaseForOwner(handle);
  return () => optimizeDb(db);
}
