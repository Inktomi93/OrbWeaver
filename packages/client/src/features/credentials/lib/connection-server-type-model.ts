// The connection editor's "What is it?" change: the declaration a pick would write, and what the pick changes on the saved
// connection, so the editor says it before Save. A pick sends the block without its stored routes and names the server
// type; the write then lends that type's routes (`withPickedRoutes`), so the routes a connection stated by hand are the
// one thing a pick replaces. Every other statement stays as stored.

import type { ConnectionApi, DeclaredCapability, ProviderDef, ProviderId } from "@orb/contracts/inference";
import {
  borrowedRoutes,
  CONNECTION_API_AUTO,
  connectionApiAllowed,
  DECLARABLE_APIS,
  declaredRouteKeysOf,
  sameDeclaredRoute,
  serverTypeRowOf,
  withOwnRoutes,
} from "@orb/contracts/inference";
import { stableStringify } from "@orb/kit/stable-stringify";
import { declaredRouteLabel } from "#lib";
import { protocolTicksOf, serverTypeItems } from "./add-connection-form-model.ts";
import {
  OWN_SERVER_COPY,
  serverTypeMovesLine,
  serverTypePinResetLine,
  serverTypeStaleLine,
  serverTypeStartsLine,
  serverTypeStopsLine,
} from "./credentials-names.ts";

/** The block the editor sends for a pick: the stored block less the routes and type it stated, then the type named. `null`
 *  when nothing is left to state. */
export function declaredWithServerType(stored: DeclaredCapability | null, type: ProviderId | ""): DeclaredCapability | null {
  const { ownRoutes: _replaced, serverType: _previous, ...kept } = stored ?? {};
  const next: DeclaredCapability = type === "" ? kept : { ...kept, serverType: type };
  return Object.keys(next).length === 0 ? null : next;
}

/** The block as the write stores it: the picked type lends its routes when the sent block states none. */
function landedDeclaration(sent: DeclaredCapability | null): DeclaredCapability | null {
  const row = sent?.serverType === undefined ? undefined : serverTypeRowOf(sent.serverType);
  const ownRoutes = row === undefined ? [] : borrowedRoutes(row);
  return sent === null || ownRoutes.length === 0 ? sent : { ...sent, ownRoutes };
}

/** What a pick changes on a saved connection. */
export interface ServerTypeChange {
  /** The columns Save writes: the block, and the Protocol pin set back to Auto where the new server does not answer it. */
  readonly patch: { readonly declared: DeclaredCapability | null; readonly api?: ConnectionApi };
  /** What changes, one sentence each; nothing when the pick alters no protocol, route or statement. */
  readonly lines: readonly string[];
  /** The connection states facts, samplers, parameters or route statements the pick leaves alone. */
  readonly keeps: boolean;
}

/** The change a pick of `type` makes to the connection's `stored` block on `provider` with its Protocol `pin`, as the write
 *  will make it. */
export function serverTypeChangeOf(provider: ProviderDef, stored: DeclaredCapability | null, pin: ConnectionApi, type: ProviderId | ""): ServerTypeChange {
  const declared = declaredWithServerType(stored, type);
  const landed = landedDeclaration(declared);
  const before = withOwnRoutes(provider, stored);
  const after = withOwnRoutes(provider, landed);
  const answered = protocolTicksOf(before);
  const answers = protocolTicksOf(after);

  const lines: string[] = DECLARABLE_APIS.flatMap((api): readonly string[] => {
    if (answered[api].answers !== answers[api].answers) {
      return [answers[api].answers ? serverTypeStartsLine(api) : serverTypeStopsLine(api)];
    }
    return answers[api].answers && answered[api].path !== answers[api].path ? [serverTypeMovesLine(api, answers[api].path)] : [];
  });
  // A route list the connection stated by hand differs from the one the pick lends: the pick replaces it, whatever its protocols.
  if (stored?.ownRoutes !== undefined && stableStringify(stored.ownRoutes) !== stableStringify(landed?.ownRoutes)) {
    lines.push(OWN_SERVER_COPY.replacesOwn);
  }
  // A statement for a route that stops being offered stays stored; Advanced names it and offers its removal.
  const reads = declaredRouteKeysOf(after, landed);
  const wasRead = declaredRouteKeysOf(before, stored);
  for (const entry of stored?.routes ?? []) {
    if (wasRead.some((key) => sameDeclaredRoute(key, entry.route)) && !reads.some((key) => sameDeclaredRoute(key, entry.route))) {
      lines.push(serverTypeStaleLine(declaredRouteLabel(entry.route)));
    }
  }
  const keeps = declaredWithServerType(stored, "") !== null;
  if (pin === CONNECTION_API_AUTO || connectionApiAllowed(after, pin)) {
    return { patch: { declared }, lines, keeps };
  }
  return { patch: { declared, api: CONNECTION_API_AUTO }, lines: [...lines, serverTypePinResetLine(pin)], keeps };
}

/** The picker's value: the user's pick, else the server type the connection states, else the server detection named when
 *  it is one a connection may pick, else the row as it is. */
export function shownServerType(
  provider: ProviderDef,
  picked: ProviderId | "" | undefined,
  stored: DeclaredCapability | null,
  detected: ProviderId | undefined,
): ProviderId | "" {
  if (picked !== undefined) {
    return picked;
  }
  const named = stored?.serverType ?? detected;
  return serverTypeItems(provider).find((item) => item.value === named)?.value ?? "";
}
