// The pre-send verdict (#54): "would this task run RIGHT NOW without firing a turn?" Deterministic-only —
// a configured hosted row reads available and is never pre-flighted (a bad key still fails at send with
// the provider error). The causes, in the order they are decided: `no-connection` · a revoked-key cause (the bound
// row's key is revoked, named by why) · `unavailable` (the
// wire's backend is not wired) · `runtime-missing` (the agent-sdk wire with no `claude` executable) ·
// `requirement-unmet` · `background-refused` · `model-load-failed` (a local-light row whose model's latest
// load failed) · `endpoint-unreachable` (a row whose HTTP route names no server, or an `auth: endpoint` row whose reachability probe says down — a
// SLEEPING server on a row whose folded `features.sleep` is set reads AVAILABLE, it wakes on the turn;
// without it, sleeping IS down).

import { revokedKeyCause } from "@orb/contracts/credentials";
import type { SendAvailability, UnavailableCause } from "@orb/contracts/inference";
import { canFund, WIRE_DEFS } from "@orb/contracts/inference";
import { DomainNoCredentialError } from "@orb/kit/errors";
import type { ModelId } from "@orb/kit/ids";
import { abortableWait, RESOLUTION_ABORTED_MESSAGE, requireActiveSignal } from "#backends/http";
import type { BackendRegistry } from "../contract/backend.ts";
import type { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import type { LocalLightModelCache, ReachabilityProbe } from "../contract/runtime.ts";
import type { ResolveArgs, ResolverContext } from "../contract/task-resolution.ts";
import { isResolveRefusal, NoConnectionError, resolveTask } from "./resolve-task.ts";
import { NoServerUrlError } from "./route-address.ts";

/** What the endpoint probe can say about a row's server — the axis, homed ONCE (§7.5). */
const UNAVAILABLE_RUNTIME: SendAvailability = { available: false, cause: "runtime-missing" };
const AVAILABLE: SendAvailability = { available: true };

/** Whether a local-light model's latest load failed — the backend's own record, read without a probe. */
type LocalLightLoadFailed = (modelId: ModelId) => boolean;

/** The two serving checks a resolved row still has to pass: the endpoint probe and the local-light load record. */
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
    if (!isResolveRefusal(err)) {
      throw err;
    }
    return { available: false, cause: refusalCause(err) };
  }
}

function staticVerdict(ctx: ResolverContext, registry: BackendRegistry, resolved: Resolved): SendAvailability | null {
  // The agent-sdk wire is UNBUILT exactly when the runtime is missing, so its cause is the actionable one
  // ("paste a token / install the runtime"), never the generic `unavailable`.
  if (WIRE_DEFS[resolved.wire].runtime === "subprocess" && ctx.deps.env.claudeExecutable === undefined) {
    return UNAVAILABLE_RUNTIME;
  }
  if (registry[resolved.wire] === undefined) {
    return { available: false, cause: "unavailable" };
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
    baseUrl: resolved.baseUrl,
    secret: resolved.credential.secret,
    headers: resolved.transport?.headers,
    sleepPath: resolved.features.sleep?.isSleepingPath,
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
  const refused = staticVerdict(ctx, registry, outcome);
  if (refused !== null) {
    return refused;
  }
  const loaded = loadVerdict(serving.loadFailed, outcome);
  return loaded.available ? await endpointVerdict(serving.probe, outcome) : loaded;
}

export async function checkAvailability(ctx: ResolverContext, registry: BackendRegistry, serving: ServingChecks, args: ResolveArgs): Promise<SendAvailability> {
  requireActiveSignal(args.signal);
  return await abortableWait(availabilityFold(ctx, registry, serving, args), args.signal, RESOLUTION_ABORTED_MESSAGE);
}
