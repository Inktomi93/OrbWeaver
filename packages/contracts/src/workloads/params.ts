// `@orb/contracts/workloads` — per-kind PARAMS vocabulary: one Zod schema per WorkloadKind plus the
// `WorkloadParamsByKind` type map the wire + the row projection index by kind.
//
// The schemas live in `contracts` (not `domain/workloads/contract/`) because a workload's params are a
// domain↔domain wire shape: the OWNING domain authors the schema and hands it to the engine on its
// `WorkloadContribution`; the workloads domain never spells another domain's vocabulary. Kinds whose owner
// has its own contracts module are promoted there (the `IngestRunResult` precedent) — this
// module carries the rest and assembles the exhaustive map.
//
// Tunables are optional (no Zod `.default()`) — precedence (param → user setting → the owner's floor)
// resolves inside the contribution's run body. A kind with no tunables keeps an explicit `z.object({})` so
// every kind validates uniformly.

// Strip mode: these schemas also read stored rows, which can carry keys this release does not declare; the wire parses a strict form (`strictTwin` or a `.strict()` view).
import { isAssetHash } from "@orb/kit/assets";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { z } from "zod";
import { assetKindSchema } from "#assets";
import type { MemoryBackfillWorkloadParams } from "#chat";
import { documentIdSchema, reindexModeSchema, reindexScopeSchema } from "#databank";
import type { ComputeThemesWorkloadParams, FindDuplicatesWorkloadParams } from "#discovery";
import { personaCollisionChoicesSchema } from "#import";
import type { RefineScoreSweepWorkloadParams } from "#refinery";
import type { WorkloadKind } from "./axes.ts";
import { BUDDY_BUILD_WORKLOAD_KIND, indexSourceSchema, OPERATOR_TREE_WORKLOAD_KIND, ROUTE_STARTED_WORKLOAD_KIND, workloadKindSchema } from "./axes.ts";

const noParams = z.object({}).strip();

/** The `workloads.list` row cap: the read never returns an unbounded run history. */
export const WORKLOAD_LIST_MAX_LIMIT = 500;

// The params of a kind with no tunables (`{}`) — the shared type for every tunable-less kind.
type NoWorkloadParams = z.infer<typeof noParams>;

/** A staged-upload handle is a SINGLE path segment minted by the import HTTP routes
 *  (`import-tree-<uuid>` / `import-bundle-<uuid>.zip`) — never a path. The wire cannot name one, so this outer belt
 *  judges what a route or a stored row hands the domain door: `".."`, `"."`, `"/etc"`, `"a/b"`, or `"a\\b"` fails here,
 *  before the import contribution ever resolves it. The contribution's resolve-and-contain check
 *  (`resolveStagedPath`) is the authoritative inner belt. Charset admits exactly the minted tokens: alphanumerics,
 *  `-`, `.`, `_`, first char alphanumeric (so a leading-dot `.`/`..`/`.hidden` is rejected), and no `..` substring. */
const STAGED_HANDLE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
/** Common single-segment filename ceiling — a UUID token is ~50 chars; this is just a sane upper bound. */
const STAGED_HANDLE_MAX = 255;
const stagedHandleSchema = z
  .string()
  .max(STAGED_HANDLE_MAX)
  .regex(STAGED_HANDLE, "must be a single safe path segment (no separators, no leading dot)")
  .refine((s) => !s.includes(".."), "must not contain a `..` traversal segment");

/** The sha256 the upload route recorded for a staged upload: of its manifest for a tree, of the file for a zip. Only
 *  an upload route writes it, and a run reads only bytes that hash to it. Optional here because a stored row can
 *  carry none and must still parse and reach the run's refusal, which asks for a new upload; the kind's `admit`
 *  refuses a new row without one. */
const stagedDigestSchema = z.string().refine(isAssetHash, "must be a sha-256 hex digest");

/** databank-ingest: chunk+embed+prune ONE document (the post-upload path). `documentId` is required; the row
 *  owner (`ctx.ownerId`) scopes the run. */
export const databankIngestWorkloadParams = z.object({ documentId: documentIdSchema }).strip();

/** databank-reindex: bulk derived-layer maintenance (param/model change, extractor upgrade). `scope` selects
 *  one document or every document the row owner owns; `mode` is a tunable (the contribution floors it to
 *  `chunk-embed`). The owner is `ctx.ownerId` (`null` = the box-wide bulk sweep). `embedderChanged` marks the
 *  rebuild an embedder change queued. */
export const databankReindexWorkloadParams = z
  .object({
    scope: reindexScopeSchema,
    mode: reindexModeSchema.optional(),
    embedderChanged: z.boolean().optional(),
  })
  .strip();

/** index: the embeddings reindex. Its ONE required field is `source` — which is the queue's OWN
 *  single-active lock sub-partition (stamped into `workloads.source`), so unlike every other kind this
 *  schema stays here rather than in `@orb/contracts/embeddings`: the field is queue vocabulary, and moving
 *  it would make `contracts/embeddings` and `contracts/workloads` import each other. */
export const indexWorkloadParams = z
  .object({
    source: indexSourceSchema,
    force: z.boolean().optional(),
    /** The run rebuilds an index the owner's new embedder emptied; its progress row says so. */
    embedderChanged: z.boolean().optional(),
  })
  .strip();

/** The shared maintenance tunable — `dryRun` reports what a pass WOULD change without mutating. */
export const maintenanceWorkloadParams = z.object({ dryRun: z.boolean().optional() }).strip();

/** assets-rebuild-index: the asset kind stamped on every row the rebuild re-derives. A rebuild targets one kind
 *  at a time because a blob on disk carries no kind of its own. */
export const assetsRebuildIndexWorkloadParams = z.object({ kind: assetKindSchema }).strip();

/** import-st tunables: the maintenance `dryRun` plus an optional folder-upload `stagedDir` override (a
 *  server-minted staging handle — a single safe path segment; the import contribution resolves it to a
 *  strict descendant of the staging root). Absent `stagedDir` ⇒ the env-configured ST profile dir, which only the
 *  box owner reads. `personaCollisions` is the review's per-collision choice; an unlisted collision merges. */
export const importStWorkloadParams = z
  .object({
    dryRun: z.boolean().optional(),
    stagedDir: stagedHandleSchema.optional(),
    stagedDigest: stagedDigestSchema.optional(),
    personaCollisions: personaCollisionChoicesSchema.optional(),
  })
  .strip();

/** Whether an `import-st` run reads the operator's tree: no upload stands behind it (D340). */
export function readsOperatorTree(params: Pick<z.infer<typeof importStWorkloadParams>, "stagedDir">): boolean {
  return params.stagedDir === undefined;
}

/** import-bundle: a server-minted staging handle (a single safe path segment); the import contribution
 *  resolves it to a strict descendant of the staging root (path-traversal-safe). `source` selects the staged
 *  shape: `zip` (a single archive, the default) or `dir` (a folder-upload tree). Every field is the route's, so this
 *  kind has no wire form. */
export const importBundleWorkloadParams = z
  .object({
    token: stagedHandleSchema,
    stagedDigest: stagedDigestSchema.optional(),
    source: z.enum(["zip", "dir"]).optional(),
  })
  .strip();

/** No-tunable kinds share this schema — the explicit empty object every uniform parse runs against. */
export const emptyWorkloadParams = noParams;

/** The token cap a buddy build gets when its user sets none: input and output of every step it runs. */
export const BUDDY_BUILD_TOKEN_CAP_DEFAULT = 2_000_000;
/** The money cap a buddy build gets on a metered connection when its user sets none, in US dollars. */
export const BUDDY_BUILD_USD_CAP_DEFAULT = 2;

/** buddy-build: one build in one of the user's buddy sessions (D364). `text` is the user's message; `null` continues
 *  the session where an earlier build stopped. A `null` money cap sets none. */
export const buddyBuildWorkloadParams = z
  .object({
    sessionId: typeIdSchema(ID_PREFIX.buddyBranch),
    text: z.string().min(1).nullable(),
    tokenCap: z.int().positive(),
    usdCap: z.number().positive().nullable(),
  })
  .strip();

/**
 * kind → its params TYPE. The map the wire (`StartWorkloadInput`), the row projection
 * (`WorkloadRowAnyKind`), and every `WorkloadContribution<K>` index by kind. A kind missing an entry here is
 * a tsc error at `WorkloadContributions` (the mapped-type registry indexes this map for every member).
 */
export interface WorkloadParamsByKind {
  index: z.infer<typeof indexWorkloadParams>;
  "distill-characters": NoWorkloadParams;
  "compute-themes": ComputeThemesWorkloadParams;
  "memory-backfill": MemoryBackfillWorkloadParams;
  "group-character-backfill": NoWorkloadParams;
  "compute-cooccurrence": NoWorkloadParams;
  "find-duplicates": FindDuplicatesWorkloadParams;
  csls: NoWorkloadParams;
  "assets-backfill": z.infer<typeof maintenanceWorkloadParams>;
  "assets-gc": z.infer<typeof maintenanceWorkloadParams>;
  "assets-fsck": NoWorkloadParams;
  "assets-rebuild-index": z.infer<typeof assetsRebuildIndexWorkloadParams>;
  "import-st": z.infer<typeof importStWorkloadParams>;
  "import-token-usage-backfill": z.infer<typeof maintenanceWorkloadParams>;
  "import-bundle": z.infer<typeof importBundleWorkloadParams>;
  "reconcile-stats": NoWorkloadParams;
  "refresh-model-catalog": NoWorkloadParams;
  "reconcile-world-state": NoWorkloadParams;
  "databank-ingest": z.infer<typeof databankIngestWorkloadParams>;
  "databank-reindex": z.infer<typeof databankReindexWorkloadParams>;
  "refine-score-sweep": RefineScoreSweepWorkloadParams;
  "buddy-build": z.infer<typeof buddyBuildWorkloadParams>;
}

/**
 * The enqueue wire shape — a kind correlated with ITS params. Derived mechanically from
 * {@link WorkloadParamsByKind} (there is no hand-written arm-per-kind union to drift): the per-kind VALIDATOR is
 * the owning domain's `WorkloadContribution.params`, re-parsed at the `start` door.
 */
export type StartWorkloadInput = { [K in WorkloadKind]: { readonly kind: K; readonly params: WorkloadParamsByKind[K] } }[WorkloadKind];

/**
 * The envelope the domain door re-parses: a known `kind` + a params OBJECT, and nothing more. An upload route reaches
 * that door with params it minted, so this form names every kind. The wire uses {@link wireStartWorkloadEnvelope}.
 *
 * It deliberately does NOT enforce the kind's own params shape — the per-kind schemas live with their
 * owners (there is no central schema map to build a discriminated union from), so the
 * AUTHORITATIVE validator is `contributions[kind].params.parse(...)` at the `start` door, which maps a parse
 * failure to a BAD_REQUEST domain error. A malformed blob is still rejected — one layer later, never
 * accepted.
 */
export const startWorkloadEnvelope = z.strictObject({ kind: workloadKindSchema, params: z.record(z.string(), z.unknown()) });

/**
 * What a client may send to `start`, `createSchedule`, `updateSchedule` and `estimateModelCalls` (D340). A staged handle
 * and its digest are the server's: `import-bundle` has no wire form, and `import-st` has no wire spelling of either, so
 * every wire `import-st` reads the operator's tree. `buddy-build` starts only through the buddy's own door. Any other
 * kind keeps the plain envelope.
 */
export const wireStartWorkloadEnvelope = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: workloadKindSchema.exclude([ROUTE_STARTED_WORKLOAD_KIND, OPERATOR_TREE_WORKLOAD_KIND, BUDDY_BUILD_WORKLOAD_KIND]),
    params: z.record(z.string(), z.unknown()),
  }),
  z.strictObject({ kind: z.literal(OPERATOR_TREE_WORKLOAD_KIND), params: importStWorkloadParams.pick({ dryRun: true, personaCollisions: true }).strict() }),
]);

type WireStartWorkloadInput = z.infer<typeof wireStartWorkloadEnvelope>;

/** The ONE home of the wire→per-kind widening (the transport hands the domain door a not-yet-per-kind-validated input;
 *  the door re-parses it). Contained here so no call site spells a bare cast. */
export function asStartWorkloadInput(envelope: WireStartWorkloadInput): StartWorkloadInput {
  return envelope as StartWorkloadInput;
}
