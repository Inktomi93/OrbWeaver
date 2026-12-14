// domain/workloads/substrate/params — the two kind-indexed params helpers the verbs + the read path share.
// NEITHER the schemas NOR the lock partitions are decided here: each kind's validator is its owning domain's
// `WorkloadContribution.params` and each kind's concurrency unit is its `WorkloadContribution.admissionKey`,
// so this file only routes a blob to the right contribution and translates a parse failure into a domain
// error.

import { admitFunder } from "@orb/contracts/identity";
import type {
  ModelCallEstimate,
  PriorStageCount,
  StartWorkloadInput,
  WorkloadEstimateScope,
  WorkloadKind,
  WorkloadLane,
  WorkloadMode,
  WorkloadParamsByKind,
} from "@orb/contracts/workloads";
import {
  BUDDY_BUILD_WORKLOAD_KIND,
  DEFAULT_ADMISSION_KEY,
  importStWorkloadParams,
  OPERATOR_TREE_WORKLOAD_KIND,
  ROUTE_STARTED_WORKLOAD_KIND,
  WORKLOAD_ASKER_NOT_OWNER,
  WORKLOAD_KINDS,
  WORKLOAD_NOT_ADMISSIBLE,
  WORKLOAD_RUN_ACCOUNT_DISABLED,
  WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL,
  WORKLOAD_RUN_ACCOUNT_NOT_OWNER,
  WORKLOAD_RUN_ACCOUNT_REFUSAL,
  workloadKindSchema,
} from "@orb/contracts/workloads";
import { DomainForbiddenError, DomainOperationError } from "@orb/kit/errors";
import type { AdmittedFunder, UserId } from "@orb/kit/ids";
import { z } from "zod";
import type { WorkloadContributions } from "../contract/contribution.ts";
import type { RunAsker, WorkloadRunnerDeps, WorkloadServiceContext } from "../contract/service.ts";
import type { WorkloadReads } from "../contract/workload-row.ts";
import { WORKLOAD_OWNER_ONLY_REFUSAL, WORKLOAD_REFUSAL_CODE } from "./admission.ts";

/** Parse ONE kind's params blob against its contribution schema. Throws the raw Zod error — callers that
 *  face a client wrap it (`parseKindParams`); the row read path catches it for poison tolerance. */
function parseParamsForKind<K extends WorkloadKind>(contributions: WorkloadContributions, kind: K, params: unknown): WorkloadParamsByKind[K] {
  return contributions[kind].params.parse(params);
}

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

function parseKindParams(contributions: WorkloadContributions, input: StartWorkloadInput): StartWorkloadInput {
  const envelope = startWorkloadEnvelope.parse(input);
  try {
    const params = parseParamsForKind(contributions, envelope.kind, envelope.params);
    return { kind: envelope.kind, params } as StartWorkloadInput;
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    const invalid = new DomainOperationError(WORKLOAD_REFUSAL_CODE.invalidParams, `"${envelope.kind}" params failed validation: ${detail}`);
    invalid.cause = err;
    throw invalid;
  }
}

/** What a verb's row read narrows against: the registry as of this call, and the domain's log. */
export function workloadReads(ctx: Pick<WorkloadServiceContext, "getContributions" | "logger" | "reportedUnreadable">): WorkloadReads {
  return { contributions: ctx.getContributions(), logger: ctx.logger, reportedUnreadable: ctx.reportedUnreadable };
}

/** The account a stored run answers to. A bulk row's owner is only the account it targets, which the box owner may
 *  name freely (D340), so a bulk row answers to its funder, the account that started it. */
export function runAccount(row: { readonly mode: WorkloadMode; readonly ownerId: UserId | null; readonly funderUserId: UserId | null }): UserId | null {
  return row.mode === "bulk" ? row.funderUserId : row.ownerId;
}

/** Why a run its owning domain declares owner-only may not start, or `null` when every account behind it is the box
 *  owner: the person asking, when one is, and the account the run answers to. Nothing here skips a `null` caller, so a
 *  schedule tick and a dispatched row are judged like a door, whatever build stored them. A non-owner asking is refused
 *  as such; an owner-asked or stored run whose account is not the box owner gets the coded refusal a client can name. */
export async function runAuthorityRefusal<K extends WorkloadKind>(
  deps: Pick<WorkloadRunnerDeps, "contributions" | "isBoxOwner" | "isAccountEnabled">,
  asker: RunAsker,
  kind: K,
  params: WorkloadParamsByKind[K],
): Promise<DomainForbiddenError | DomainOperationError | null> {
  // A disabled account is treated exactly like a departed one, so no run answers to it, whatever its kind.
  if (asker.account !== null && !(await deps.isAccountEnabled(asker.account))) {
    return new DomainOperationError(WORKLOAD_RUN_ACCOUNT_DISABLED, WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL);
  }
  if (deps.contributions[kind].ownerOnly?.(params) !== true) {
    return null;
  }
  if (asker.caller !== null && !(await deps.isBoxOwner(asker.caller.userId))) {
    return new DomainForbiddenError(WORKLOAD_OWNER_ONLY_REFUSAL, WORKLOAD_ASKER_NOT_OWNER);
  }
  if (asker.account === null || !(await deps.isBoxOwner(asker.account))) {
    return new DomainOperationError(WORKLOAD_RUN_ACCOUNT_NOT_OWNER, WORKLOAD_RUN_ACCOUNT_REFUSAL);
  }
  return null;
}

/** A claimed run's stored funder, re-proved enabled at claim. The row keeps a plain `UserId`, so only this read brands
 *  it: a funder disabled after the row was stored stands as a departed one, and the run is refused before it spends. */
export async function admitRunFunder(deps: Pick<WorkloadRunnerDeps, "isAccountEnabled">, funderUserId: UserId | null): Promise<AdmittedFunder | null> {
  if (funderUserId === null) {
    return null;
  }
  const funder = await admitFunder(deps.isAccountEnabled, funderUserId);
  if (funder === null) {
    throw new DomainOperationError(WORKLOAD_RUN_ACCOUNT_DISABLED, WORKLOAD_RUN_ACCOUNT_DISABLED_REFUSAL);
  }
  return funder;
}

/** Throw {@link runAuthorityRefusal}'s answer when there is one. */
export async function assertRunAuthority<K extends WorkloadKind>(
  deps: Pick<WorkloadRunnerDeps, "contributions" | "isBoxOwner" | "isAccountEnabled">,
  asker: RunAsker,
  kind: K,
  params: WorkloadParamsByKind[K],
): Promise<void> {
  const refusal = await runAuthorityRefusal(deps, asker, kind, params);
  if (refusal !== null) {
    throw refusal;
  }
}

/**
 * The door input enters by: the envelope (a known kind + a params object), the OWNING domain's per-kind schema, then
 * the run's authority. It takes the asker so no door can read input without answering who asked. The
 * re-parse is defense in depth — the wire already validated its envelope, and mocked-procedure tests bypass it entirely.
 * A malformed params blob is a caller error, so it surfaces as a BAD_REQUEST-mapped domain error rather than an
 * escaping ZodError (which would 500).
 */
export async function parseWorkloadInput(
  ctx: Pick<WorkloadServiceContext, "getContributions" | "isBoxOwner" | "isAccountEnabled">,
  asker: RunAsker,
  input: StartWorkloadInput,
): Promise<StartWorkloadInput> {
  const contributions = ctx.getContributions();
  const parsed = parseKindParams(contributions, input);
  await assertRunAuthority({ contributions, isBoxOwner: ctx.isBoxOwner, isAccountEnabled: ctx.isAccountEnabled }, asker, parsed.kind, parsed.params);
  return parsed;
}

/**
 * The single-active lock partition a row inserts under. The queue spells NO kind here (D117 — that switch on
 * `kind === "index"` was the last of the junk-drawer's domain knowledge): the OWNING domain declares its
 * concurrency unit as `WorkloadContribution.admissionKey`, and a kind that declares none shares the `none`
 * bucket, which keeps its lock exactly per-(kind, owner) / per-(kind).
 */
export function resolveAdmissionKey<K extends WorkloadKind>(contributions: WorkloadContributions, kind: K, params: WorkloadParamsByKind[K]): string {
  return contributions[kind].admissionKey?.(params) ?? DEFAULT_ADMISSION_KEY;
}

/** The lane a row is stamped with: the kind's params-dependent answer when it declares one, else its fixed lane. */
export function resolveLane<K extends WorkloadKind>(contributions: WorkloadContributions, kind: K, params: WorkloadParamsByKind[K]): WorkloadLane {
  const contribution = contributions[kind];
  return contribution.laneFor?.(params) ?? contribution.lane;
}

/** Whether a row is stamped transient: the kind's params-dependent answer, else a run its owner keeps. */
export function resolveTransient<K extends WorkloadKind>(contributions: WorkloadContributions, kind: K, params: WorkloadParamsByKind[K]): boolean {
  return contributions[kind].transientFor?.(params) ?? false;
}

/**
 * The ADMISSION PRECONDITION check, shared by both enqueue doors (`start` and `retry` — the only two callers
 * of `insertWorkload`). The queue asks; the OWNING DOMAIN answers (`WorkloadContribution.admit`), because only
 * it knows when its own work is meaningless. A refusal is a CALLER error carrying the domain's own sentence,
 * so the client renders the reason instead of a job that runs and reports nothing.
 *
 * A kind that declares no precondition is always admissible — the check is a no-op for every other kind.
 */
export async function assertAdmissible<K extends WorkloadKind>(
  contributions: WorkloadContributions,
  kind: K,
  params: WorkloadParamsByKind[K],
  ownerId: UserId | null,
): Promise<void> {
  const refusal = await admissionRefusal(contributions, kind, params, ownerId);
  if (refusal !== null) {
    throw new DomainOperationError(WORKLOAD_NOT_ADMISSIBLE, refusal);
  }
}

/** The owning domain's refusal sentence for a run, or `null` when it would be admitted. The call estimate reads it
 *  too, so a count is never shown for a run the enqueue door would turn away. */
export async function admissionRefusal<K extends WorkloadKind>(
  contributions: WorkloadContributions,
  kind: K,
  params: WorkloadParamsByKind[K],
  ownerId: UserId | null,
): Promise<string | null> {
  return (await contributions[kind].admit?.({ ownerId, params })) ?? null;
}

/** The OWNING domain's count of the Utility-model calls a run would make (`WorkloadContribution.modelCalls`);
 *  `calls: null` when the kind declares no estimator because it calls no generative model. */
export async function countModelCalls<K extends WorkloadKind>(
  contributions: WorkloadContributions,
  kind: K,
  params: WorkloadParamsByKind[K],
  scope: WorkloadEstimateScope & { readonly funderUserId: AdmittedFunder | null; readonly before: readonly PriorStageCount[]; readonly signal: AbortSignal },
): Promise<ModelCallEstimate> {
  const estimate = contributions[kind].modelCalls;
  return estimate === undefined ? { calls: null, bound: "exact" } : await estimate({ ...scope, params });
}

/** Hand a row that ended before it ran back to its owning domain (`WorkloadContribution.releaseUnrun`). */
export async function releaseUnrun(contributions: WorkloadContributions, kind: string, params: unknown, ownerId: UserId | null): Promise<void> {
  // A stored row can name a kind this build no longer ships; nothing here owns what it held.
  const known = WORKLOAD_KINDS.find((candidate) => candidate === kind);
  if (known !== undefined) {
    await contributions[known].releaseUnrun?.({ ownerId, params });
  }
}

/**
 * The single-active refusal, as a sentence the person who hit it can ACT on. The admission key means a
 * conflict is never "this kind is busy" any more — it is "this exact unit of work is already in flight", so
 * the message names the state AND the two ways out (wait, or cancel the run that holds the slot). The old
 * text (`a "databank-ingest" workload is already active`) named an internal kind and no remedy, and the
 * client had nothing to render but a generic "Couldn't …" toast.
 */
export function activeConflictMessage(kind: WorkloadKind): string {
  return `That "${kind}" run is already in progress — wait for it to finish, or cancel it under Jobs before starting it again.`;
}
