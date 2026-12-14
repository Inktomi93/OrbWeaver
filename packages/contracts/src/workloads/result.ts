// `@orb/contracts/workloads` — per-kind RESULT vocabulary: the terminal projection a contribution returns,
// stored verbatim in the `workloads.result` JSON column and read back by the client.
//
// A result is a domain↔domain wire shape, so it homes in `contracts`, beside its params: a kind whose OWNER
// has its own contracts module carries its result type there (the `IngestRunResult` precedent, now the rule),
// and the workloads contract references it rather than re-spelling a twin. This module carries the workload
// domain's own shapes and assembles the exhaustive map.

import { z } from "zod";
import type { FsckReport } from "#assets";
import type { BackfillPassResult, ImportWindow, MemoryBackfillResult } from "#chat";
import type { IngestRunResult } from "#databank";
import type { AnalyticsResult } from "#discovery";
import type { EmbedPassResult } from "#embeddings";
import type { CatalogRefreshResult } from "#inference";
import type { RefineryScoreSweepResult } from "#refinery";
import type { ReconcileStatsResult } from "#stats";
import { storedImportWindowSchema } from "../chat/backfill.ts";
import type { ImportKindCounts, ImportPreview } from "../import/preview.ts";
import { importKindCountsSchema, importPreviewSchema } from "../import/preview.ts";
import type { SettingNote } from "../portability/index.ts";
import { settingNoteSchema } from "../portability/index.ts";

/** A maintenance pass's counts + the `dryRun` echo (assets backfill/gc, import-st). */
export interface MaintenanceResult {
  readonly scanned: number;
  readonly changed: number;
  readonly dryRun: boolean;
  /** import-st: cards skipped by per-card isolation (a single card's defect never aborts the batch).
   *  assets-rebuild-index: owner folders skipped because no user owns them. assets-backfill: staged cards whose bytes
   *  do not match their recorded hash, left unlinked. Optional — other maintenance kinds
   *  have no per-item failure plane. */
  readonly failed?: number;
  /** import-st only: path to the written import report (what landed / what didn't). Absent on a dry run. */
  readonly reportPath?: string;
  /** import-st only: see {@link BundleImportWorkloadResult.memoryScope}. Absent on a dry run. */
  readonly memoryScope?: ImportWindow | null;
  /** import-st only: the folded names of personas linked to an owned persona of the same name (the merge
   *  choice). They are in `scanned`, not in `changed`, and not a skip. Keys, not a count: a split folder
   *  merges the same persona in every upload, and the client unions the keys. Absent when none. */
  readonly mergedKeys?: readonly string[];
  /** import-st dry run only: what the upload holds, by kind, and what a real run would skip. */
  readonly preview?: ImportPreview;
  /** import-st only: how many items of each kind the upload holds, counted the way the dry run's preview counts. */
  readonly found?: ImportKindCounts;
  /** import-st real run only, in `found`'s units: the entries it wrote nothing for because the library or an earlier
   *  entry of the upload held them. A merged persona is in `mergedKeys`, not here. */
  readonly inLibrary?: number;
  /** import-st real run only: the recorded skips the run never attempted. */
  readonly skipped?: number;
}

/** A portability bundle import's per-entity tallies. `notes` is what a file that DID import still
 *  left behind (a kept edited lorebook, a dropped overlay) — the same operator-facing notes the sync
 *  descriptor-level report surfaces, carried on the BACKGROUND workload's own result too so
 *  a run driven off-request is not silently cleaner than the same import run through the sync door. */
export interface BundleImportWorkloadResult {
  /** Files that wrote a row. */
  readonly imported: number;
  /** Files the library already held: each reused its row and wrote none (D376). */
  readonly inLibrary: number;
  /** Files never attempted: routed to no entity, or past an abort. */
  readonly skipped: number;
  readonly failed: number;
  readonly notes: readonly string[];
  /** The settings a restored backup carried that did not land as written. Absent when none. */
  readonly settingNotes?: readonly SettingNote[];
  /** The span in which this import wrote real conversations, or null when it wrote none (a deduped re-import
   *  writes none). The import enqueues only the free segment pass over it; the client offers "Build memory for
   *  imported chats" over it behind the model-run confirm, as a `memory-backfill` scoped by `importWindow`. */
  readonly memoryScope: ImportWindow | null;
}

/** The auditable terminal census for import's variant token catch-up. Every non-write has a named bucket. */
export interface ImportTokenUsageBackfillResult {
  readonly scanned: number;
  readonly exactRecovered: number;
  readonly legacyPromoted: number;
  readonly estimated: number;
  readonly alreadyMeasured: number;
  readonly alreadyEstimated: number;
  readonly compareAndSetSkipped: number;
  readonly dryRun: boolean;
}

/** `deferred:true` distinguishes an inert v2-stub run from a real zero-work pass. It is also the marker that keeps
 *  this result an inhabited shape: `tests/contracts/events/bus-payload-safety.test-d.ts` refuses an empty record on a
 *  bus payload as an open key space. */
export interface DeferredResult {
  readonly deferred: true;
}

/**
 * kind → its terminal result TYPE. A kind missing an entry here is a tsc error at `WorkloadContributions`
 * (the mapped-type registry indexes this map for every member).
 */
export interface WorkloadResultByKind {
  index: EmbedPassResult;
  "distill-characters": AnalyticsResult;
  "compute-themes": AnalyticsResult;
  "memory-backfill": MemoryBackfillResult;
  "group-character-backfill": BackfillPassResult;
  "compute-cooccurrence": AnalyticsResult;
  "find-duplicates": AnalyticsResult;
  csls: AnalyticsResult;
  "assets-backfill": MaintenanceResult;
  "assets-gc": MaintenanceResult;
  "assets-fsck": FsckReport;
  "assets-rebuild-index": MaintenanceResult;
  "import-st": MaintenanceResult;
  "import-token-usage-backfill": ImportTokenUsageBackfillResult;
  "import-bundle": BundleImportWorkloadResult;
  "reconcile-stats": ReconcileStatsResult;
  "refresh-model-catalog": CatalogRefreshResult;
  "reconcile-world-state": DeferredResult;
  "databank-ingest": IngestRunResult;
  "databank-reindex": IngestRunResult;
  "refine-score-sweep": RefineryScoreSweepResult;
  "buddy-build": BuddyBuildResult;
}

// Why a buddy build ended. `capped` and `failed-checks` stop and wait for the user: a build with no text and a raised
// cap continues the same session. `provider-failed` is the model provider failing the build, never its own code.
// `asked` is a build abandoned while its question was open — a cancel or the inactivity ceiling — so the ledger names
// the question it died at instead of claiming a reply. `truncated` is a step the model stopped writing mid-turn —
// its output cap ran out, or the provider's stream ended inside a tool call — so a cut that produced no reply is never
// recorded as one, and the build waits for the user to continue it.
export const BUDDY_BUILD_ENDS = ["replied", "step-limit", "capped", "failed-checks", "provider-failed", "asked", "truncated"] as const;
type BuddyBuildEnd = (typeof BUDDY_BUILD_ENDS)[number];

/** A buddy build's spend, from the connection's reported usage. `costUsd` is `null` on a connection with no money check. */
export interface BuddyBuildSpend {
  readonly tokens: number;
  readonly costUsd: number | null;
}

/** The `check` run that stopped a build, its output exactly as the checker wrote it. */
export interface BuddyFailedCheck {
  readonly exitCode: number;
  readonly output: string;
}

export interface BuddyBuildResult {
  readonly end: BuddyBuildEnd;
  /** The model's last reply text: shown to the user, never read by the host. */
  readonly reply: string;
  readonly steps: number;
  readonly spend: BuddyBuildSpend;
  /** Set when the build ended `failed-checks`. */
  readonly failedCheck: BuddyFailedCheck | null;
  /** Set when the workspace limit ended the build inside a step: the estimated tokens the host weighed, because a
   *  backend that runs the rounds itself reports usage only when the step ends. The host keeps it, since the runtime
   *  shows a stop's reason to no output. */
  readonly limitEstimate: number | null;
}

export const maintenanceResultSchema = z
  .strictObject({
    scanned: z.number(),
    changed: z.number(),
    dryRun: z.boolean(),
    failed: z.number().optional(),
    reportPath: z.string().optional(),
    memoryScope: storedImportWindowSchema.nullable().optional(),
    mergedKeys: z.array(z.string()).readonly().optional(),
    preview: importPreviewSchema.optional(),
    found: importKindCountsSchema.optional(),
    inLibrary: z.number().optional(),
    skipped: z.number().optional(),
  })
  .transform(({ failed, reportPath, memoryScope, mergedKeys, preview, found, inLibrary, skipped, ...view }) => ({
    ...view,
    ...(preview !== undefined ? { preview } : {}),
    ...(found !== undefined ? { found } : {}),
    ...(inLibrary !== undefined ? { inLibrary } : {}),
    ...(skipped !== undefined ? { skipped } : {}),
    ...(mergedKeys !== undefined ? { mergedKeys } : {}),
    ...(failed !== undefined ? { failed } : {}),
    ...(reportPath !== undefined ? { reportPath } : {}),
    ...(memoryScope !== undefined ? { memoryScope } : {}),
  })) satisfies z.ZodType<MaintenanceResult>;

export const bundleImportWorkloadResultSchema = z.strictObject({
  imported: z.number(),
  // A stored row can predate the held count and have counted its held files as imported; it reads as holding none.
  inLibrary: z.number().default(0),
  skipped: z.number(),
  failed: z.number(),
  notes: z.array(z.string()).readonly(),
  settingNotes: z.array(settingNoteSchema).readonly().exactOptional(),
  // A stored row can predate the import scope and reads as having none: it offers nothing, and still lists.
  memoryScope: storedImportWindowSchema.nullable().default(null),
}) satisfies z.ZodType<BundleImportWorkloadResult>;

// A stored row may still carry owner census keys this build does not declare: accept and drop, so the strict view
// never echoes them.
export const importTokenUsageBackfillResultSchema = z
  .strictObject({
    scanned: z.number(),
    exactRecovered: z.number(),
    legacyPromoted: z.number(),
    estimated: z.number(),
    alreadyMeasured: z.number(),
    alreadyEstimated: z.number(),
    compareAndSetSkipped: z.number(),
    dryRun: z.boolean(),
    ownersScanned: z.number().optional(),
    ownersReconciled: z.number().optional(),
  })
  .transform(({ ownersScanned: _ownersScanned, ownersReconciled: _ownersReconciled, ...view }) => view) satisfies z.ZodType<ImportTokenUsageBackfillResult>;

export const deferredResultSchema = z.strictObject({ deferred: z.literal(true) }) satisfies z.ZodType<DeferredResult>;

export const buddyBuildResultSchema = z.strictObject({
  end: z.enum(BUDDY_BUILD_ENDS),
  reply: z.string(),
  steps: z.int().nonnegative(),
  spend: z.strictObject({ tokens: z.number().nonnegative(), costUsd: z.number().nonnegative().nullable() }),
  failedCheck: z.strictObject({ exitCode: z.int(), output: z.string() }).nullable(),
  limitEstimate: z.int().nonnegative().nullable(),
}) satisfies z.ZodType<BuddyBuildResult>;
