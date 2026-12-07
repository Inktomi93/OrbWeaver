// The DIAGNOSTIC front door: probe · accountCredits · inspect · verifyAuth · listModels. Each but inspect is dispatched on the
// protocol the connection's SERVER states (`features.diagnostics`, `diagnosticsOf`); inspect runs on the first route
// whose wire implements it (`WIRE_INSPECT_API`). All fail closed through the shared
// `requireBackend` + `requireMethod`. A diagnostic reads the server, not the route a turn takes: a connection pinned to
// another api is addressed by its server's route of that protocol first, so a pin never changes how the server is probed.
// Deliberately NOT inside the `provider.*` span: a probe or a list read is not inference, and folding it into
// `providerDurationMs` would make "time spent generating" mean something else.

import type { ModelListing, ProviderDef, ServerDiagnostics } from "@orb/contracts/inference";
import { DIAGNOSTICS_ROUTES, diagnosticsOf, diagnosticsOnRoutes, inspectsOnRoute } from "@orb/contracts/inference";
import type { EndpointInspection } from "@orb/contracts/providers";
import { requireBackend, requireMethod } from "../backends/dispatch.ts";
import type { BackendRegistry, ProviderBackend } from "../contract/backend.ts";
import type { DiagnosticRequestCommon, ListModelsRequest, ProviderDiagnostics } from "../contract/diagnostics.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { onRoute } from "../contract/resolved.ts";

type DiagnosticTarget = NonNullable<(typeof DIAGNOSTICS_ROUTES)[ServerDiagnostics]>;

function targetOf(provider: ProviderDef, stated: ServerDiagnostics | undefined, task: string): DiagnosticTarget {
  const protocol = diagnosticsOf(provider, stated);
  if (protocol === undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${task}: the ${provider.id} server speaks ${diagnosticsOnRoutes(provider.routes).join(" and ")} diagnostics and states none; set its diagnostics feature`,
    });
  }
  const target = DIAGNOSTICS_ROUTES[protocol];
  if (target === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${task}: the ${provider.id} server states no diagnostics` });
  }
  return target;
}

/** Every route the resolve folded, the pinned api's first and the others after, each as a connection. */
function foldedRoutes(connection: Resolved): readonly Resolved[] {
  return [connection, ...(connection.routes ?? []), ...(connection.unpinnedRoutes ?? [])].map((route) => onRoute(connection, route));
}

/** The connection addressed by its server's route of `target`: the route of that api, else (a task no chat api
 *  carries) a route on that wire. Every route the resolve folded is a candidate, the pinned api's and the others alike. */
function onDiagnosticRoute(connection: Resolved, target: DiagnosticTarget, task: string): Resolved {
  const onWire = foldedRoutes(connection).filter((candidate) => candidate.wire === target.wire);
  const chosen = onWire.find((candidate) => candidate.api === target.api) ?? onWire.find((candidate) => candidate.api === null);
  if (chosen === undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: `${task}: the ${connection.providerId} server is probed through its ${target.api} route, which this connection does not offer`,
    });
  }
  return chosen;
}

function bindResolved<Res>(
  registry: BackendRegistry,
  task: string,
  pick: (backend: ProviderBackend) => ((req: DiagnosticRequestCommon) => Promise<Res>) | undefined,
): (req: DiagnosticRequestCommon) => Promise<Res> {
  return async (req) => {
    const { connection } = req;
    const target = targetOf(connection.provider, connection.features.diagnostics, task);
    const backend = requireBackend(registry, target.wire, task);
    return await requireMethod(backend, pick(backend), task)({ ...req, connection: onDiagnosticRoute(connection, target, task) });
  };
}

/** The test request runs on the first route of the connection whose wire inspects ({@link WIRE_INSPECT_API}), so the
 *  leading protocol's diagnostics never decide it: a Messages-first server that also answers chat completions is tested
 *  through chat. */
async function inspectOnRoute(registry: BackendRegistry, req: DiagnosticRequestCommon): Promise<EndpointInspection> {
  const task = "inspect";
  const { connection } = req;
  const route = foldedRoutes(connection).find((candidate) => inspectsOnRoute(candidate.wire, candidate.api));
  if (route === undefined) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: `${task}: no route of the ${connection.providerId} connection implements it` });
  }
  const backend = requireBackend(registry, route.wire, task);
  return await requireMethod(backend, backend.inspect, task)({ ...req, connection: route });
}

export function createProviderDiagnostics(registry: BackendRegistry): ProviderDiagnostics {
  return {
    probe: bindResolved(registry, "probe", (b) => b.probe),
    accountCredits: bindResolved(registry, "accountCredits", (b) => b.accountCredits),
    inspect: (req) => inspectOnRoute(registry, req),
    verifyAuth: bindResolved(registry, "verifyAuth", (b) => b.verifyAuth),
    // A list read names a row, not a resolved route: its one caller is a draft (`CatalogDraft`), which has no route and
    // states no diagnostics of its own, so the row's statement is the whole fold.
    listModels: async (req: ListModelsRequest): Promise<ModelListing> => {
      const task = "listModels";
      const target = targetOf(req.connection.provider, undefined, task);
      const backend = requireBackend(registry, target.wire, task);
      return await requireMethod(backend, backend.listModels, task)({ ...req, connection: { ...req.connection, wire: target.wire } });
    },
  };
}
