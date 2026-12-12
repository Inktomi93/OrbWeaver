// The pre-send verdict: would this task run now, without firing a turn. Deterministic only: a configured hosted row
// reads available and is never pre-flighted, so a bad key still fails at send with the provider error. The causes are
// `UnavailableCause`, decided in the order the folds below run.
//
// A sleeping server on a row whose folded `features.sleep` is set reads available, because it wakes on the turn; without
// that feature a sleeping server is down.

import { revokedKeyCause } from "@orb/contracts/credentials";
import type { SendAvailability, UnavailableCause, Wire } from "@orb/contracts/inference";
import { canFund, WIRE_DEFS } from "@orb/contracts/inference";
import { DomainNoCredentialError } from "@orb/kit/errors";
import type { ModelId } from "@orb/kit/ids";
import { resolvedScrubSet } from "#backends/http";
import { abortableWait, RESOLUTION_ABORTED_MESSAGE, requireActiveSignal } from "#src/contract/abort-wait.ts";
import type { BackendRegistry } from "../contract/backend.ts";
import type { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { LocalLightModelCache, ReachabilityProbe } from "../contract/runtime.ts";
import type { ResolveArgs, ResolverContext } from "../contract/task-resolution.ts";
import { isResolveRefusal, isUnservedDtype, NoConnectionError, resolveTask } from "./resolve-task.ts";
import { NoServerUrlError } from "./route-address.ts";

const AVAILABLE: SendAvailability = { available: true };

// Whether a local-light model's latest load failed — the backend's own record, read without a probe.
type LocalLightLoadFailed = (modelId: ModelId) => boolean;

// The two serving checks a resolved row still has to pass: the endpoint probe and the local-light load record.
interface ServingChecks {
  readonly probe: ReachabilityProbe | undefined;
  readonly loadFailed: LocalLightModelCache["loadFailed"];
}

/** The deterministic verdict on a row that already resolved: a local-light row whose model failed its latest
 *  load cannot serve, even though nothing in the fold refused it. It does no I/O, so the Connections readout
 *  can ask it for every row. */
export function loadVerdict(loadFailed: LocalLightLoadFailed, resolved: Resolved): SendAvailability {
  return WIRE_DEFS[resolved.wire].runtime === "in-process" && loadFailed(resolved.model) ? { available: false, cause: "model-load-failed" } : AVAILABLE;
}

// A row that names no server has no endpoint to reach: the cause the readout already words for a server it cannot reach.
function refusalCause(err: ProviderError): UnavailableCause {
  if (err instanceof NoConnectionError) {
    return "no-connection";
  }
  return err instanceof NoServerUrlError ? "endpoint-unreachable" : "requirement-unmet";
}

async function resolveOrCause(ctx: ResolverContext, args: ResolveArgs): Promise<Resolved | SendAvailability> {
  try {
    return (await resolveTask(ctx, args)).resolved;
  } catch (err) {
    // A revoked key is this row's own state, not a failed read: the readout names why, and one dead key never fails
    // the list it sits in.
    if (err instanceof DomainNoCredentialError) {
      return { available: false, cause: revokedKeyCause(err.revokedReason) };
    }
    // An unserved encoder dtype is a fault to every binding reader, but here it is this row's own unmet requirement,
    // so one such row never fails a readout that lists every task.
    if (isUnservedDtype(err)) {
      return { available: false, cause: "requirement-unmet" };
    }
    if (!isResolveRefusal(err)) {
      throw err;
    }
    return { available: false, cause: refusalCause(err) };
  }
}

/** Why a wire with no backend cannot serve. A subprocess wire is unbuilt exactly when its runtime is missing, so that
 *  cause is the actionable one, never the generic `unavailable`. The send verdict and the provider list both read it. */
export function unbuiltCause(wire: Wire): Extract<UnavailableCause, "unavailable" | "runtime-missing"> {
  return UNBUILT_CAUSE[WIRE_DEFS[wire].runtime];
}

const UNBUILT_CAUSE = {
  subprocess: "runtime-missing",
  http: "unavailable",
  "in-process": "unavailable",
} as const satisfies Readonly<Record<(typeof WIRE_DEFS)[Wire]["runtime"], Extract<UnavailableCause, "unavailable" | "runtime-missing">>>;

function staticVerdict(registry: BackendRegistry, resolved: Resolved): SendAvailability | null {
  const { wire } = resolved;
  if (registry[wire] === undefined) {
    return { available: false, cause: unbuiltCause(wire) };
  }
  if (!resolved.requirement.ok) {
    return { available: false, cause: "requirement-unmet" };
  }
  if (!canFund(resolved, resolved.task)) {
    return { available: false, cause: "background-refused" };
  }
  return null;
}

function endpointVerdict(probe: ReachabilityProbe | undefined, resolved: Resolved): Promise<SendAvailability> {
  if (resolved.provider.auth !== "endpoint" || probe === undefined || resolved.baseUrl === null) {
    return Promise.resolve(AVAILABLE);
  }
  return probe({
    connectionId: resolved.connectionId,
    baseUrl: resolved.baseUrl,
    secret: resolved.credential.secret,
    headers: resolved.transport?.headers,
    secrets: resolvedScrubSet(resolved),
    sleep: resolved.features.sleep,
  }).then((state) => {
    const asleepWithoutWake = state === "asleep" && resolved.features.sleep === undefined;
    return state === "down" || asleepWithoutWake ? { available: false, cause: "endpoint-unreachable" } : AVAILABLE;
  });
}

async function availabilityFold(ctx: ResolverContext, registry: BackendRegistry, serving: ServingChecks, args: ResolveArgs): Promise<SendAvailability> {
  const outcome = await resolveOrCause(ctx, args);
  if ("available" in outcome) {
    return outcome;
  }
  const refused = staticVerdict(registry, outcome);
  if (refused !== null) {
    return refused;
  }
  const loaded = loadVerdict(serving.loadFailed, outcome);
  return loaded.available ? await endpointVerdict(serving.probe, outcome) : loaded;
}

export async function checkAvailability(ctx: ResolverContext, registry: BackendRegistry, serving: ServingChecks, args: ResolveArgs): Promise<SendAvailability> {
  requireActiveSignal(args.signal, RESOLUTION_ABORTED_MESSAGE);
  return await abortableWait(availabilityFold(ctx, registry, serving, args), args.signal, RESOLUTION_ABORTED_MESSAGE);
}
