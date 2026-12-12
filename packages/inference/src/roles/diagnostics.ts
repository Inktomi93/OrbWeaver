// The DIAGNOSTIC front door: probe · accountCredits · inspect · verifyAuth · listModels. Each but inspect is dispatched on the
// protocol the connection's SERVER states (`features.diagnostics`, `diagnosticsOf`); inspect runs on the first route
// whose wire implements it (`WIRE_INSPECT_API`). A protocol whose wire's backend does not answer the diagnostic
// (`WIRE_DIAGNOSTICS`) is refused with a typed error. A diagnostic reads the server, not the route a turn takes: a connection pinned to
// another api is addressed by its server's route of that protocol first, so a pin never changes how the server is probed.
// Deliberately NOT inside the `provider.*` span: a probe or a list read is not inference, and folding it into
// `providerDurationMs` would make "time spent generating" mean something else.

import type { ProviderDef, ServerDiagnostics, Wire } from "@orb/contracts/inference";
import { DIAGNOSTICS_ROUTES, diagnosticsOf, diagnosticsOnRoutes, inspectsOnRoute } from "@orb/contracts/inference";
import type { ScrubbedInspection, ScrubbedListing } from "#contract";
import { joinedText, ownText } from "#contract";
import { backendMethod } from "../backends/dispatch.ts";
import type { BackendRegistry, Diagnostic, WiresAnswering } from "../contract/backend.ts";
import { WIRE_DIAGNOSTICS } from "../contract/backend.ts";
import type { DiagnosticRequestCommon, ListModelsRequest, ProviderDiagnostics } from "../contract/diagnostics.ts";
import { ProviderError } from "../contract/errors.ts";
import type { Resolved } from "../contract/resolved.ts";
import { onRoute } from "../contract/resolved.ts";

type DiagnosticTarget = NonNullable<(typeof DIAGNOSTICS_ROUTES)[ServerDiagnostics]>;

function targetOf(provider: ProviderDef, stated: ServerDiagnostics | undefined, task: Diagnostic): DiagnosticTarget {
  const protocol = diagnosticsOf(provider, stated);
  if (protocol === undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${task}: the ${provider.id} server speaks ${joinedText(
        diagnosticsOnRoutes(provider.routes).map((spoken) => ownText`${spoken}`),
        " and ",
      )} diagnostics and states none; set its diagnostics feature`,
    });
  }
  const target = DIAGNOSTICS_ROUTES[protocol];
  if (target === null) {
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`${task}: the ${provider.id} server states no diagnostics` });
  }
  return target;
}

// Every route the resolve folded, the pinned api's first and the others after, each as a connection.
function foldedRoutes(connection: Resolved): readonly Resolved[] {
  return [connection, ...(connection.routes ?? []), ...(connection.unpinnedRoutes ?? [])].map((route) => onRoute(connection, route));
}

// The connection addressed by its server's route of `target`: the route of that api, else (a task no chat api
// carries) a route on that wire. Every route the resolve folded is a candidate, the pinned api's and the others alike.
function onDiagnosticRoute(connection: Resolved, target: DiagnosticTarget, task: Diagnostic): Resolved {
  const onWire = foldedRoutes(connection).filter((candidate) => candidate.wire === target.wire);
  const chosen = onWire.find((candidate) => candidate.api === target.api) ?? onWire.find((candidate) => candidate.api === null);
  if (chosen === undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${task}: the ${connection.providerId} server is probed through its ${target.api} route, which this connection does not offer`,
    });
  }
  return chosen;
}

// Whether wire `candidate.wire`'s backend answers `diagnostic`, read from its `WIRE_DIAGNOSTICS` row.
function answers<C extends { readonly wire: Wire }, D extends Diagnostic>(candidate: C, diagnostic: D): candidate is C & { readonly wire: WiresAnswering<D> } {
  const answered: readonly Diagnostic[] = WIRE_DIAGNOSTICS[candidate.wire];
  return answered.includes(diagnostic);
}

// `candidate`, on a wire whose backend answers `diagnostic`; refused otherwise, since the server states the protocol.
function answering<C extends { readonly wire: Wire }, D extends Diagnostic>(candidate: C, diagnostic: D): C & { readonly wire: WiresAnswering<D> } {
  if (!answers(candidate, diagnostic)) {
    const named: Diagnostic = diagnostic;
    throw new ProviderError({ kind: "invalid", retryable: false, message: ownText`the "${candidate.wire}" backend does not implement "${named}"` });
  }
  return candidate;
}

// The connection addressed by its server's diagnostics route, on a wire that answers `diagnostic`.
function diagnosticRoute<D extends Diagnostic>(req: DiagnosticRequestCommon, diagnostic: D): Resolved & { readonly wire: WiresAnswering<D> } {
  const { connection } = req;
  const target = targetOf(connection.provider, connection.features.diagnostics, diagnostic);
  return answering(onDiagnosticRoute(connection, target, diagnostic), diagnostic);
}

// The test request runs on the first route of the connection whose wire inspects (`WIRE_INSPECT_API`), so the
// leading protocol's diagnostics never decide it: a Messages-first server that also answers chat completions is tested
// through chat.
async function inspectOnRoute(registry: BackendRegistry, req: DiagnosticRequestCommon): Promise<ScrubbedInspection> {
  const task = "inspect";
  const { connection } = req;
  const route = foldedRoutes(connection).find((candidate) => inspectsOnRoute(candidate.wire, candidate.api));
  if (route === undefined) {
    throw new ProviderError({
      kind: "invalid",
      retryable: false,
      message: ownText`${task}: no route of the ${connection.providerId} connection implements it`,
    });
  }
  const inspected = answering(route, task);
  return await backendMethod(registry, inspected.wire, task)({ ...req, connection: inspected });
}

export function createProviderDiagnostics(registry: BackendRegistry): ProviderDiagnostics {
  return {
    probe: async (req): ReturnType<ProviderDiagnostics["probe"]> => {
      const connection = diagnosticRoute(req, "probe");
      return await backendMethod(registry, connection.wire, "probe")({ ...req, connection });
    },
    accountCredits: async (req): ReturnType<ProviderDiagnostics["accountCredits"]> => {
      const connection = diagnosticRoute(req, "accountCredits");
      return await backendMethod(registry, connection.wire, "accountCredits")({ ...req, connection });
    },
    inspect: (req) => inspectOnRoute(registry, req),
    verifyAuth: async (req): ReturnType<ProviderDiagnostics["verifyAuth"]> => {
      const connection = diagnosticRoute(req, "verifyAuth");
      return await backendMethod(registry, connection.wire, "verifyAuth")({ ...req, connection });
    },
    // A list read names a row, not a resolved route: its one caller is a draft (`CatalogDraft`), which has no route and
    // states no diagnostics of its own, so the row's statement is the whole fold.
    listModels: async (req: ListModelsRequest): Promise<ScrubbedListing> => {
      const task = "listModels";
      const target = targetOf(req.connection.provider, undefined, task);
      const connection = answering({ ...req.connection, wire: target.wire }, task);
      return await backendMethod(registry, connection.wire, task)({ ...req, connection });
    },
  };
}
