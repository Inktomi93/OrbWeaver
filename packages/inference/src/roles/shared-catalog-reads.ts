// The catalog reads that many callers share: an OpenRouter model's upstream list, a proxy's readiness for a model, the
// proxy's stated lane and a listed model's late probe. Each runs once for all of its waiters, so it dials on a cancel no
// caller holds (`sharedCatalogDial`), and each waiter races its own abort against the shared answer. This module is the
// only holder of that dial, and every verb below takes the read's arguments without a dial and hands none back, so a
// warm's callback (`roles/catalog-warms.ts`), which must dial through the dial it is handed, has no way to reach it:
// policy `catalog-dial-mint-importers` refuses `catalog-warms.ts` the mint, and `CatalogMirrors` states no shared dial.

import type { ModelCatalogEntry } from "@orb/contracts/inference";
import { OPENROUTER_PROVIDER_ID } from "@orb/contracts/inference";
import { errorMessage } from "@orb/kit/error-message";
import type { ModelId } from "@orb/kit/ids";
import { NO_PROVIDER_SECRETS, quotedText, resolvedScrubSet, scrubbedText } from "#backends/http";
import type { ProxyReadiness } from "#backends/openai-compat";
import { proxySilentLine } from "#backends/openai-compat";
import { fetchOpenRouterUpstreams, fetchProxyLane, probeListedModel, proxyModelReady } from "#catalog";
import type { ScrubbedText } from "#contract";
import { ownText } from "#contract";
import { findModel } from "#identity";
import type { CatalogDial } from "#src/contract/catalog-dial.ts";
import { sharedCatalogDial } from "#src/contract/catalog-dial.ts";
import type { DetectArgs, EndpointFetchArgs, Mirror } from "../contract/catalog.ts";
import { ProviderError } from "../contract/errors.ts";
import type { ProviderRegistry } from "../contract/registry.ts";
import type { EndpointModel, InferenceDeps } from "../contract/runtime.ts";
import type { CatalogMirrors } from "./catalog-mirrors.ts";

/** The warn line for a model whose per-upstream list names no upstream. */
export function upstreamListEmptyLine(model: string): string {
  return `${model}: the per-upstream list names no upstream, so its model-level facts stand`;
}

/** The start of the warn line for a model whose per-upstream list did not answer; the failure's reason follows it. */
export function upstreamListUnansweredLine(model: string): string {
  return `${model}: the per-upstream list did not answer, so its model-level facts stand`;
}

/** The OpenRouter provider row's base URL, which the catalog read and the upstream list both dial. */
export function openRouterBaseUrlOf(registry: ProviderRegistry): string {
  const row = registry.deploymentRow(OPENROUTER_PROVIDER_ID);
  if (row?.baseUrl === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`the openrouter provider row carries no baseUrl` });
  }
  return row.baseUrl;
}

/** What the proxy at `baseUrl` says about one model. A proxy that does not answer is reported through `warn`, and the
 *  caller reads it as not loaded, so the connection keeps working on what it already holds. */
export type UpstreamReadiness = (
  target: { readonly model: string; readonly headers: Readonly<Record<string, string>> | undefined },
  baseUrl: string,
  secret: string | null,
  warn: (message: ScrubbedText) => void,
) => Promise<ProxyReadiness>;

/** The shared reads, each a verb that runs one read and hands out no dial. */
export interface SharedCatalogReads {
  /** Fills one OpenRouter row's per-upstream list into the held catalog, once per row. */
  readonly readUpstreams: (model: ModelId) => Promise<void>;
  readonly upstreamReadiness: UpstreamReadiness;
  /** The lane a proxy states for `model`, or `undefined` when its lane list names none. */
  readonly proxyLane: (probe: Omit<DetectArgs, "dial">, model: ModelId) => Promise<EndpointModel | undefined>;
  /** Probes `model`'s listed row on its own server once, reading through the arguments `argsUnder` builds on the shared dial. */
  readonly probeModel: (mirror: Mirror<EndpointModel[]>, argsUnder: (dial: CatalogDial) => EndpointFetchArgs, model: ModelId) => Promise<void>;
}

export function createSharedCatalogReads(deps: InferenceDeps, registry: ProviderRegistry, mirrors: CatalogMirrors): SharedCatalogReads {
  const { openRouterCatalog, mirrorDeps } = mirrors;
  const sharedDial = sharedCatalogDial(deps.sdkFetch);
  // One upstream read per catalog row, kept after a failure too: a model whose list will not answer is not asked again
  // on every turn. A refreshed catalog has new rows, so it reads each model's upstreams afresh.
  const upstreamReads = new WeakMap<ModelCatalogEntry, Promise<void>>();
  const readUpstreams = (model: ModelId): Promise<void> => {
    const row = openRouterCatalog.get()?.find((entry) => entry.id === model);
    if (row === undefined || row.upstreams !== undefined) {
      return Promise.resolve();
    }
    const pending = upstreamReads.get(row);
    if (pending !== undefined) {
      return pending;
    }
    const warn = (message: ScrubbedText): void => mirrorDeps.warn({ providerId: OPENROUTER_PROVIDER_ID }, message);
    // The read is shared by every caller of this row, so it runs under its own deadline, never one caller's abort.
    const args = {
      dial: sharedDial,
      baseUrl: openRouterBaseUrlOf(registry),
      warn,
      scheduleTimeout: deps.scheduleTimeout,
      now: deps.now,
    };
    const run = fetchOpenRouterUpstreams(args, model).then(
      async (upstreams) => {
        if (upstreams.endpoints.length === 0) {
          warn(quotedText(upstreamListEmptyLine(model), NO_PROVIDER_SECRETS));
        }
        await openRouterCatalog.amend((rows) => rows.map((candidate) => (candidate === row ? { ...row, upstreams } : candidate)));
      },
      (error: unknown) => {
        warn(scrubbedText(`${upstreamListUnansweredLine(model)}: ${errorMessage(error)}`, NO_PROVIDER_SECRETS));
      },
    );
    upstreamReads.set(row, run);
    return run;
  };
  // One late probe per listed row: a burst of turns on a newly bound model shares one. Keyed by the row object, so a
  // refreshed list (new rows) never joins, or is overwritten by, a probe that started on the list it replaced.
  const modelProbes = new WeakMap<EndpointModel, Promise<void>>();
  const probeModel: SharedCatalogReads["probeModel"] = (mirror, argsUnder, model) => {
    const listed = mirror.get();
    const row = listed === null ? undefined : findModel(listed, model);
    if (row === undefined || row.probed === true) {
      return Promise.resolve();
    }
    const pending = modelProbes.get(row);
    if (pending !== undefined) {
      return pending;
    }
    const run = probeListedModel(argsUnder(sharedDial), row)
      .then((probed) => mirror.amend((rows) => rows.map((candidate) => (candidate === row ? probed : candidate))))
      .finally(() => modelProbes.delete(row));
    modelProbes.set(row, run);
    return run;
  };
  const upstreamReadiness: UpstreamReadiness = async ({ model, headers }, baseUrl, secret, warn) => {
    const args = {
      dial: sharedDial,
      baseUrl,
      secret,
      headers,
      scheduleTimeout: deps.scheduleTimeout,
      now: deps.now,
    };
    try {
      return (await proxyModelReady(args, model)) ? "ready" : "stopped";
    } catch (error) {
      warn(
        scrubbedText(
          `${proxySilentLine(model)}: ${errorMessage(error)}`,
          resolvedScrubSet({ credential: { secret }, transport: headers === undefined ? null : { headers } }),
        ),
      );
      return "silent";
    }
  };
  const proxyLane: SharedCatalogReads["proxyLane"] = (probe, model) => fetchProxyLane({ ...probe, dial: sharedDial, model });
  return { readUpstreams, upstreamReadiness, proxyLane, probeModel };
}
