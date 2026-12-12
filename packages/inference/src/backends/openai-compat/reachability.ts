// The endpoint reachability probe and the wake slice. Every `auth: endpoint` row alike: a cached
// `GET <baseUrl>/v1/models` says `up | down`; when the row's folded `features.sleep` names the pair, an
// `isSleepingPath` read that answers `true` says `asleep`, and one that does not answer says nothing. Before each
// task the backend asks `asleep` afresh and, when it is, `wake` POSTs `wakePath` once per server and polls until it
// answers awake. The `up | down` cache is per base URL and credential, with a short TTL so a burst of availability reads
// (every composer render) shares one probe: the model list is read with the connection's key, and a server that refuses
// one key and takes another is down for the first alone. The credential part of the key is the key and the extra headers
// as the read sends them, held in memory only beside the connection that already holds them.

import type { DeclaredPath } from "@orb/contracts/inference";
import { DEFAULT_SLEEPING_KEY, WIRE } from "@orb/contracts/inference";
import { toError } from "@orb/kit/error-message";
import { isFetchFailure } from "@orb/kit/fetch-failure";
import { isPlainObject } from "@orb/kit/guards";
import {
  abortableSleep,
  authHeaders,
  deadlineSignal,
  fetchJson,
  MODELS_PATH,
  openAiPath,
  SERVER_READ_TIMEOUT_MS,
  scrubbedCause,
  serverRootOf,
} from "#backends/http";
import type { FailureCause, ScrubbedText } from "#contract";
import { ownText, ProviderError } from "#contract";
import type { Reachability } from "#src/contract/runtime.ts";
import type { ProbeTarget, ReachabilityDeps, ReachabilityProber, SleepTarget } from "./contract.ts";

const PROBE_TTL_MS = 10_000;
const WAKE_POLL_MS = 1000;
const WAKE_TIMEOUT_MS = 120_000;

interface CacheEntry {
  readonly credential: string;
  readonly at: number;
  readonly state: Reachability;
}

// The credential a model-list read sends: the key and every extra header, in a stable order.
function credentialOf(target: ProbeTarget): string {
  return JSON.stringify([target.secret, Object.entries(target.headers ?? {}).toSorted(([a], [b]) => a.localeCompare(b))]);
}

// vLLM serves its sleep pair at the server root, never under `/v1`. SECURITY: the request carries the key; a
// `DeclaredPath` opens with `/` and holds no `@`, `\` or `%`, so the joined URL stays on the server root's origin.
function sleepUrl(baseUrl: string, path: DeclaredPath): string {
  return `${serverRootOf(baseUrl)}${path}`;
}

// The reply states the sleep as a literal `true` under the key the row declares (vLLM's `is_sleeping` where it declares none).
function readsAsleep(json: unknown, sleep: NonNullable<ProbeTarget["sleep"]>): boolean {
  return isPlainObject(json) && json[sleep.sleepingKey ?? DEFAULT_SLEEPING_KEY] === true;
}

function wakeAborted(cause?: FailureCause): ProviderError {
  return new ProviderError({ kind: "aborted", retryable: false, message: ownText`the wake was cancelled`, cause });
}

// One bounded GET's JSON body; throws when the server does not answer in time or `signal` aborts.
async function readJson(
  deps: ReachabilityDeps,
  target: ProbeTarget,
  { url, label }: { readonly url: string; readonly label: ScrubbedText },
  signal: AbortSignal,
): Promise<unknown> {
  const read = deadlineSignal(signal, SERVER_READ_TIMEOUT_MS, deps.scheduleTimeout);
  try {
    const answer = await fetchJson({
      fetch: deps.fetch,
      now: deps.now,
      url,
      headers: authHeaders(target.secret, target.headers),
      secrets: target.secrets,
      label,
      wire: WIRE.openaiCompat,
      signal: read.signal,
    });
    return answer.json;
  } finally {
    read.dispose();
  }
}

// Whether the server says it sleeps. The sleep route is optional evidence: a server or proxy that does not serve it
// is not asleep, and only the model list can call that server down.
async function readsSleeping(deps: ReachabilityDeps, target: ProbeTarget, sleep: NonNullable<ProbeTarget["sleep"]>, signal: AbortSignal): Promise<boolean> {
  // A sleep read the server does not answer is `false`: `probeOnce` then asks the model list, and `wakeBeforeSend` in
  // openai-compat/index.ts lets the task run, where it meets the same server and rejects with its own classified
  // ProviderError. A cancel is rethrown here as `wakeAborted`, and any fault that is not an unanswered read rejects.
  try {
    return readsAsleep(await readJson(deps, target, { url: sleepUrl(target.baseUrl, sleep.isSleepingPath), label: ownText`sleep probe` }, signal), sleep);
  } catch (err) {
    if (signal.aborted) {
      throw wakeAborted(scrubbedCause(err, target.secrets));
    }
    if (!(err instanceof ProviderError || isFetchFailure(err))) {
      throw err;
    }
    return false;
  }
}

async function probeOnce(deps: ReachabilityDeps, target: ProbeTarget, signal: AbortSignal): Promise<Reachability> {
  try {
    if (target.sleep !== undefined && (await readsSleeping(deps, target, target.sleep, signal))) {
      return "asleep";
    }
    await readJson(deps, target, { url: openAiPath(target.baseUrl, MODELS_PATH), label: ownText`reachability probe` }, signal);
    return "up";
  } catch (error) {
    // A model list that does not answer (a classified ProviderError, or a body read that fails on the network or the
    // deadline) is the returned `down` state, which the availability fold in resolve/availability.ts maps to
    // `endpoint-unreachable`; reachability is advisory and never authorizes a request. Any other fault rejects.
    if (!(error instanceof ProviderError || isFetchFailure(error))) {
      throw error;
    }
    return "down";
  }
}

interface WakeFlight {
  readonly controller: AbortController;
  readonly run: Promise<boolean>;
  waiters: number;
}

// Wait on a shared wake under this task's own cancel: a cancel rejects this task at once and leaves the wake running
// for the others; the last task to leave stops it.
function joinWake(flight: WakeFlight, signal: AbortSignal): Promise<boolean> {
  flight.waiters += 1;
  return new Promise<boolean>((resolve, reject) => {
    let left = false;
    // A task that cancelled has already left; the shared wake settling later must not count it out again.
    const leave = (): void => {
      if (left) {
        return;
      }
      left = true;
      signal.removeEventListener("abort", onAbort);
      flight.waiters -= 1;
    };
    const onAbort = (): void => {
      leave();
      if (flight.waiters === 0) {
        flight.controller.abort();
      }
      reject(wakeAborted());
    };
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) {
      onAbort();
    }
    flight.run.then(
      (woke) => {
        leave();
        resolve(woke);
      },
      (err: unknown) => {
        leave();
        reject(toError(err));
      },
    );
  });
}

export function createReachabilityProber(deps: ReachabilityDeps): ReachabilityProber {
  // Base URL, then connection: a wake invalidates every connection's verdict for its server at once, and a connection
  // holds one entry, so a rotated key's verdict (and the key it was read under) leaves memory at its next probe.
  const cache = new Map<string, Map<ProbeTarget["connectionId"], CacheEntry>>();
  const inFlight = new Map<string, Promise<Reachability>>();
  // Bumped by each invalidate of a base URL. A probe writes only under the generation it started in, so a verdict read
  // before a wake never lands after it, and a probe started after a wake never joins one started before it.
  const generations = new Map<string, number>();
  const generationOf = (baseUrl: string): number => generations.get(baseUrl) ?? 0;
  const hold = (target: ProbeTarget, entry: CacheEntry): void => {
    const byConnection = cache.get(target.baseUrl) ?? new Map<ProbeTarget["connectionId"], CacheEntry>();
    byConnection.set(target.connectionId, entry);
    cache.set(target.baseUrl, byConnection);
  };
  const remember = (target: ProbeTarget, state: Reachability, generation: number): void => {
    if (generationOf(target.baseUrl) === generation) {
      hold(target, { credential: credentialOf(target), at: deps.now(), state });
    }
  };
  // A fresh verdict read under this credential, by any connection on the server: a burst of reads shares one probe.
  const freshEntry = (baseUrl: string, credential: string): CacheEntry | undefined =>
    [...(cache.get(baseUrl)?.values() ?? [])].find((entry) => entry.credential === credential && deps.now() - entry.at < PROBE_TTL_MS);

  const probe = async (target: ProbeTarget): Promise<Reachability> => {
    const credential = credentialOf(target);
    const hit = freshEntry(target.baseUrl, credential);
    if (hit !== undefined) {
      // Held for this connection too, at the time it was read, so its entry under an earlier key is replaced now.
      hold(target, hit);
      return hit.state;
    }
    const generation = generationOf(target.baseUrl);
    const flight = JSON.stringify([target.baseUrl, generation, credential]);
    const pending = inFlight.get(flight);
    if (pending !== undefined) {
      return await pending;
    }
    // Every caller of this server under this credential joins one cached probe, so no one caller's cancel may end it;
    // each read keeps its own deadline (`SERVER_READ_TIMEOUT_MS`).
    const run = probeOnce(deps, target, new AbortController().signal)
      .then((state) => {
        remember(target, state, generation);
        return state;
      })
      .finally(() => inFlight.delete(flight));
    inFlight.set(flight, run);
    return await run;
  };

  const invalidate = (baseUrl: string): void => {
    cache.delete(baseUrl);
    generations.set(baseUrl, generationOf(baseUrl) + 1);
  };

  const asleep = (target: SleepTarget, signal: AbortSignal): Promise<boolean> => readsSleeping(deps, target, target.sleep, signal);

  const wakeOnce = async (target: SleepTarget, signal: AbortSignal): Promise<boolean> => {
    invalidate(target.baseUrl);
    const generation = generationOf(target.baseUrl);
    const post = deadlineSignal(signal, SERVER_READ_TIMEOUT_MS, deps.scheduleTimeout);
    // The poll below decides whether the server woke, so the POST's answer is never read for meaning: `answerAnyStatus`
    // keeps any status, the host pin still refuses to follow a redirect, and the reply body is read capped and dropped. A
    // wake POST the endpoint never takes (the network, its deadline, a refused endpoint) is the door's transport failure.
    // It falls through to the bounded probe loop below, whose final `false` makes `wakeBeforeSend` (openai-compat/index.ts)
    // throw a retryable `model_unavailable` ProviderError. A cancel of this task's own signal throws `wakeAborted` at once.
    const refused = await fetchJson({
      fetch: deps.fetch,
      now: deps.now,
      url: sleepUrl(target.baseUrl, target.sleep.wakePath),
      method: "POST",
      headers: authHeaders(target.secret, target.headers),
      secrets: target.secrets,
      label: ownText`wake`,
      wire: WIRE.openaiCompat,
      signal: post.signal,
      answerAnyStatus: true,
    })
      .then(
        (): { readonly error: unknown } | null => null,
        (error: unknown) => ({ error }),
      )
      .finally(post.dispose);
    if (refused !== null && signal.aborted) {
      throw wakeAborted(scrubbedCause(refused.error, target.secrets));
    }
    const deadline = deps.now() + WAKE_TIMEOUT_MS;
    while (deps.now() < deadline) {
      const state = await probeOnce(deps, target, signal);
      if (signal.aborted) {
        throw wakeAborted();
      }
      remember(target, state, generation);
      if (state === "up") {
        return true;
      }
      await abortableSleep(WAKE_POLL_MS, signal, deps.scheduleTimeout).catch((err: unknown) => {
        throw wakeAborted(scrubbedCause(err, target.secrets));
      });
    }
    return false;
  };

  // One wake per server, keyed on its root so every spelling of its base URL shares it: concurrent tasks on one
  // sleeping engine share its POST and its poll. Each task keeps its own cancel; the shared wake stops only when every
  // task waiting on it has cancelled.
  const wakes = new Map<string, WakeFlight>();
  const wake = async (target: SleepTarget, signal: AbortSignal): Promise<boolean> => {
    const server = serverRootOf(target.baseUrl);
    let flight = wakes.get(server);
    if (flight === undefined || flight.controller.signal.aborted) {
      const controller = new AbortController();
      const started: WakeFlight = {
        controller,
        waiters: 0,
        run: wakeOnce(target, controller.signal).finally(() => {
          if (wakes.get(server) === started) {
            wakes.delete(server);
          }
        }),
      };
      wakes.set(server, started);
      flight = started;
    }
    return await joinWake(flight, signal);
  };

  return { probe, asleep, wake };
}
