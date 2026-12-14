import type { Principal, ResolveUserEnabled } from "@orb/contracts/identity";
import type { AdmittedFunder } from "@orb/kit/ids";
import type { Clock } from "@orb/kit/time";
import type { ResolveHostPrincipalOp } from "#src/ports/assets.ts";
import type { BundleImportDeps, BundleImportReport, StagedBundleImportDeps } from "./bundle.ts";
import type { ImportReport } from "./results.ts";
import type { ImportWorkloadDeps, SettleImportMemory } from "./workloads.ts";

export type ImportWorkloadDrivers = Pick<ImportWorkloadDeps, "runProfileDirImport" | "runBundleImport" | "runStagedDirImport">;
export interface ImportDriverDeps {
  readonly now: Clock;
  readonly quiet: <T>(run: () => Promise<T>) => Promise<T>;
  readonly resolveOwnerPrincipal: ResolveHostPrincipalOp;
  /** The import owner's enabled read: a profile import funds its documents' embed-space reads on the owner's account. */
  readonly isOwnerEnabled: ResolveUserEnabled;
  readonly profile: (principal: Principal, funder: AdmittedFunder, args: Parameters<ImportWorkloadDeps["runProfileDirImport"]>[0]) => Promise<ImportReport>;
  readonly bundle: (args: Pick<BundleImportDeps, "ownerId" | "archive" | "signal" | "extractOptions">) => Promise<BundleImportReport>;
  readonly staged: (
    args: Pick<StagedBundleImportDeps, "ownerId" | "signal"> & { readonly stagedPath: string; readonly digest: string },
  ) => Promise<BundleImportReport>;
  readonly writeReport: (markdown: string, generatedAt: number) => Promise<string>;
  readonly settleStats: ImportWorkloadDeps["settleImportStats"];
  readonly settleMemory: SettleImportMemory;
}
