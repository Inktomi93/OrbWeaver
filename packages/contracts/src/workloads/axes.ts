// `@orb/contracts/workloads` (axes) — the workload KIND + STATUS axes, promoted here so `@orb/db` can derive
// its `workloads.kind`/`workloads.status` enum columns (it cannot import a server-tier `domain/*/contract/`).
// These tuples ARE the canonical member lists — every other spelling derives from here.
//
// This module is the module's ROOT (imported by its siblings `params`/`result`/`contribution`, re-exported by
// `index.ts`); it imports nothing from them, so the directory-module has no cycle.

import { z } from "zod";

/** Every kind of bulk-work the durable queue drives. The one canonical tuple — do NOT invent or
 *  reorder members; several kinds below are STUBS (no real runner yet, v2-reserved). */
export const WORKLOAD_KINDS = [
  // `index`'s `source` param (text|image|all) is also its ADMISSION KEY: a text reindex and an image
  // reindex run concurrently while same-source runs are single-active.
  "index",
  "distill-characters",
  "compute-themes",
  "memory-backfill",
  "group-character-backfill",
  "compute-cooccurrence",
  "find-duplicates",
  "csls",
  "assets-backfill",
  "assets-gc",
  "assets-fsck",
  // Disaster recovery: re-derives index rows for blobs on disk that no row names, one asset kind per run.
  "assets-rebuild-index",
  "import-st",
  "import-token-usage-backfill",
  // Distinct from `import-st`: reads ONE staged bundle-zip via the entity-agnostic `runBundleImport`.
  "import-bundle",
  "reconcile-stats",
  "refresh-model-catalog",
  "reconcile-world-state",
  "databank-ingest",
  "databank-reindex",
  // The refinery's library score sweep — one score pass per card, stamped into `characters.refinery.score`
  // with no session (the sweep IS the no-session stamping path).
  "refine-score-sweep",
  // A buddy build: its loop works one session to its end or a cap; door-started by `buddy.build`, never the generic wire.
  "buddy-build",
] as const;

export type WorkloadKind = (typeof WORKLOAD_KINDS)[number];

export const workloadKindSchema = z.enum(WORKLOAD_KINDS) satisfies z.ZodType<WorkloadKind>;

/** The kind only an upload route starts: its params name bytes the server wrote, so a client never names this kind. */
export const ROUTE_STARTED_WORKLOAD_KIND = "import-bundle" satisfies WorkloadKind;

/** The kind that reads the operator's tree when no upload stands behind it, which only the box owner may do (D340). */
export const OPERATOR_TREE_WORKLOAD_KIND = "import-st" satisfies WorkloadKind;

/** The kind the buddy's own door starts: its params name the caller's session, which the buddy domain checks there. */
export const BUDDY_BUILD_WORKLOAD_KIND = "buddy-build" satisfies WorkloadKind;
/** The kinds a client may name at all. */
export type WireWorkloadKind = Exclude<WorkloadKind, typeof ROUTE_STARTED_WORKLOAD_KIND | typeof BUDDY_BUILD_WORKLOAD_KIND>;

/** A row that may still run, of any kind, with its params as stored: a row this build cannot parse still names what it holds. */
export interface ActiveWorkloadRow {
  readonly kind: WorkloadKind;
  readonly params: unknown;
}

/** The workload kinds an embedder change queues, one per scope search waits on: cards and pictures, documents, memory. */
export const EMBEDDER_REBUILD_KINDS = ["index", "databank-reindex", "memory-backfill"] as const satisfies readonly WorkloadKind[];

/** Which embed source(s) an `index` run sweeps. Also that kind's ADMISSION KEY (below): `text` and `image`
 *  runs hold different single-active slots (concurrent) while two `text` runs collide. */
export const INDEX_SOURCES = ["text", "image", "all"] as const;
export type IndexSource = (typeof INDEX_SOURCES)[number];
export const indexSourceSchema = z.enum(INDEX_SOURCES) satisfies z.ZodType<IndexSource>;

/** The `workloads.admission_key` a kind that declares NO sub-partition carries — the shared bucket that
 *  keeps its lock exactly per-(kind, owner) / per-(kind). NOT NULL and never empty: SQLite treats NULLs as
 *  DISTINCT in a unique index, so a nullable key would silently dissolve the single-active lock. */
export const DEFAULT_ADMISSION_KEY = "none";

/** Appended to an embed-scope sweep's admission key when an embedder change queued it: the rebuild holds its own
 *  slot, so it never folds into a plain run of the same unit that pinned the old generation. */
export const REBUILD_ADMISSION_KEY_SUFFIX = ":rebuild";

/** How a workload RUN is scoped. `singular` = one authed user's own data. `bulk` = the box-owner-only
 *  global pass (a maintenance sweep across all owners, or — for a create-kind — a mint into a target). */
export const WORKLOAD_MODES = ["singular", "bulk"] as const;
export type WorkloadMode = (typeof WORKLOAD_MODES)[number];
export const workloadModeSchema = z.enum(WORKLOAD_MODES) satisfies z.ZodType<WorkloadMode>;

/** A kind's mode policy — which modes it supports + (for bulk) whether it MINTS owner-owned rows. */
export interface WorkloadModePolicy {
  readonly singular: boolean;
  readonly bulk: boolean;
  /** In bulk mode, the kind MINTS owner-owned rows (a CREATE-kind), so the owner must designate a
   *  `targetOwnerId`. `false` = a SWEEP-kind (existing rows carry their own producer FK, no target). */
  readonly bulkRequiresTarget: boolean;
  /** The kind has NO real runner yet (v2-reserved stub) — hidden from the run UI. */
  readonly stub: boolean;
}

/** The per-kind mode policy map. `satisfies Record<WorkloadKind, WorkloadModePolicy>` pins
 *  exhaustiveness — a new kind missing its policy is a tsc error here. */
export const WORKLOAD_KIND_MODES = {
  index: { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "distill-characters": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "compute-themes": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "memory-backfill": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "group-character-backfill": {
    singular: true,
    bulk: true,
    bulkRequiresTarget: false,
    stub: false,
  },
  "find-duplicates": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  csls: { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "assets-backfill": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "assets-gc": { singular: false, bulk: true, bulkRequiresTarget: false, stub: false },
  "assets-fsck": { singular: false, bulk: true, bulkRequiresTarget: false, stub: false },
  "assets-rebuild-index": { singular: false, bulk: true, bulkRequiresTarget: false, stub: false },
  "import-st": { singular: true, bulk: true, bulkRequiresTarget: true, stub: false },
  "import-token-usage-backfill": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  // Singular only: a bundle is one user's own upload, never an all-owners sweep or a mint-into-X.
  "import-bundle": { singular: true, bulk: false, bulkRequiresTarget: false, stub: false },
  "reconcile-stats": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "refresh-model-catalog": { singular: false, bulk: true, bulkRequiresTarget: false, stub: false },
  "compute-cooccurrence": { singular: false, bulk: true, bulkRequiresTarget: false, stub: false },
  "reconcile-world-state": { singular: false, bulk: true, bulkRequiresTarget: false, stub: true },
  "databank-ingest": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "databank-reindex": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  // A SWEEP-kind over existing rows (each card carries its own owner FK), so bulk designates no target.
  "refine-score-sweep": { singular: true, bulk: true, bulkRequiresTarget: false, stub: false },
  "buddy-build": { singular: true, bulk: false, bulkRequiresTarget: false, stub: false },
} as const satisfies Record<WorkloadKind, WorkloadModePolicy>;

/** How often a `workload_schedule` auto-enqueues its workload — a NAMED interval preset (no cron string)
 *  resolved to a fixed period via {@link CADENCE_INTERVAL_MS}. `nextRunAt = lastRunAt + interval`
 *  (interval-from-last-run), so "nightly" is a daily interval, not a wall-clock time-of-day. */
export const SCHEDULE_CADENCES = ["hourly", "daily", "weekly", "monthly"] as const;
export type ScheduleCadence = (typeof SCHEDULE_CADENCES)[number];
export const scheduleCadenceSchema = z.enum(SCHEDULE_CADENCES) satisfies z.ZodType<ScheduleCadence>;

/** The interval (ms) each cadence advances by. `satisfies Record<ScheduleCadence, number>` pins
 *  exhaustiveness. `monthly` is a fixed 30-day interval (no calendar-month notion — KISS). */
export const CADENCE_INTERVAL_MS = {
  hourly: 3_600_000,
  daily: 86_400_000,
  weekly: 604_800_000,
  monthly: 2_592_000_000,
} as const satisfies Record<ScheduleCadence, number>;

/** The row's lifecycle state. `queued → running → {succeeded | failed | cancelled | worker_died}`, with
 *  `cancelling` the in-flight "stop requested" state before `cancelled`. `worker_died` is the reaper's
 *  terminal for an orphaned in-flight row. */
export const WORKLOAD_STATUSES = ["queued", "running", "succeeded", "failed", "cancelling", "cancelled", "worker_died"] as const;

export type WorkloadStatus = (typeof WORKLOAD_STATUSES)[number];

export const workloadStatusSchema = z.enum(WORKLOAD_STATUSES) satisfies z.ZodType<WorkloadStatus>;

/** The statuses that hold a kind's single-active slot — the db `workloads_kind_active` partial unique
 *  index derives its predicate list from this tuple. `cancelling` MUST stay in the set — dropping it
 *  wedges the kind forever after a mid-cancel crash. */
export const ACTIVE_WORKLOAD_STATUSES = ["queued", "running", "cancelling"] as const satisfies readonly WorkloadStatus[];
