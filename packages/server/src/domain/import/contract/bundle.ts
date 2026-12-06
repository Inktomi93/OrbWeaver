import type { PortabilityRegistry, PortableImportOutcome, PortableKind, PortableSettingsRestoreOutcome } from "@orb/contracts/portability";
import type { BundleImportWorkloadResult } from "@orb/contracts/workloads";
import type { UserId } from "@orb/kit/ids";
import type { Logger } from "#foundation/observability";
import type { ExtractOptions, StagedArchive, ZipSource } from "#infra/storage";

/** One file's bundle-import outcome, aggregated into the operator-auditable report. `kind: null` marks a
 *  file whose directory matched no registered entity (skipped, not failed); `notes` carries what a file that
 *  DID import still left behind. */
export type BundleImportFileOutcome =
  | (Extract<PortableSettingsRestoreOutcome, { readonly ok: true }> & { readonly kind: PortableKind; readonly path: string; readonly notAttempted?: never })
  | (Extract<PortableImportOutcome, { readonly ok: false }> & { readonly kind: PortableKind | null; readonly path: string; readonly notAttempted?: true });

/** The per-bundle report the route returns (or the workload records). */
export interface BundleImportReport {
  readonly outcomes: readonly BundleImportFileOutcome[];
  readonly imported: BundleImportWorkloadResult["imported"];
  readonly inLibrary: BundleImportWorkloadResult["inLibrary"];
  readonly skipped: BundleImportWorkloadResult["skipped"];
  readonly failed: BundleImportWorkloadResult["failed"];
}

export interface BundleImportDeps {
  readonly registry: PortabilityRegistry;
  readonly ownerId: UserId;
  readonly archive: ZipSource;
  /** The staging extractor the root wires from `infra/storage` (it writes the staging tree to disk). */
  readonly extractArchive: (archive: BundleImportDeps["archive"], options?: ExtractOptions) => Promise<StagedArchive>;
  readonly extractOptions?: ExtractOptions;
  readonly signal: AbortSignal;
  /** Where a file the database failed is logged with the driver's own words; the report carries only its code. */
  readonly logger: Logger;
}

/** What {@link importStagedArchive} needs: an already-staged tree (from `extractZip` OR `stageDirectory`)
 *  plus the routing registry + target owner. `staged.dispose()` runs in the finally regardless of outcome. */
export interface StagedBundleImportDeps {
  readonly registry: PortabilityRegistry;
  readonly ownerId: UserId;
  readonly staged: StagedArchive;
  readonly signal: AbortSignal;
  /** Where a file the database failed is logged with the driver's own words; the report carries only its code. */
  readonly logger: Logger;
}
