// verbs: catalogModels · draftCatalogModels · refreshCatalog — delegations to the runtime's ONE catalog read
// (`runtime.catalogs.models`, a draft-shaped read). The door's job is the refusals, judged BEFORE any dial by the
// same substrate `create` uses: the provider is one the caller may use, an endpoint draft names an admitted
// server (the F12 admission; the SSRF guard judges the dial itself), and a named credential is the caller's. A
// dial that fails or lists nothing is `listed: false` with its reason, never a throw and never an empty success
// — the pane offers the typed-id fallback and says why (§7.4).
//   • `draftCatalogModels` — the add dialog, before the row exists: the provider being authored, its saved
//     credential or raw key, and an endpoint row's own server with the protocols it states (the leading one picks the
//     list's reader, as a saved row's does). The provider id is the one the key was sealed
//     under, so a re-list by a saved credential opens it (a probe judged under another id cannot decrypt).
//   • `catalogModels` — a saved row, read through the same draft built from the row.

import type { CatalogRefreshOutcome, ModelListing } from "@orb/contracts/inference";
import { withOwnRoutes } from "@orb/contracts/inference";
import { ConnectionNotFoundError } from "../contract/errors.ts";
import type { ConnectionContext, ConnectionService } from "../contract/service.ts";
import { fetchOwnedConnection } from "../persistence/connections.ts";
import { requireBaseUrl, requireCredential, requireProvider } from "../substrate/admission.ts";
import { requireDeclaredRoutes, withPickedRoutes } from "../substrate/connection-patch.ts";

function createCatalogModels(ctx: ConnectionContext): ConnectionService["catalogModels"] {
  return async (params): Promise<ModelListing> => {
    const row = await fetchOwnedConnection(ctx.db, params.principal.userId, params.connectionId);
    if (row === null) {
      throw new ConnectionNotFoundError(params.connectionId);
    }
    // A saved row is re-judged, not trusted: it may name a plugin provider the owner no longer holds enabled.
    // Its own server's routes decide which list it reads: a server answering Messages first lists as Anthropic does.
    const provider = withOwnRoutes(requireProvider(ctx, row.ownerId, row.providerId), row.declared);
    // The whole list, every kind: "Add another model on this key" lists it for a new row of any kind. On a built-in
    // row only, the editor's own picker narrows it to the row's kind on the client.
    return ctx.runtime.catalogs.models({
      principal: params.principal,
      provider,
      secret: { credentialId: row.credentialId },
      baseUrl: row.baseUrl,
      headers: row.transport?.headers,
      detectServer: false,
      signal: params.signal,
    });
  };
}

/** A named credential is gated even when a raw key rides beside it, so naming a stranger's id is always refused. */
function createDraftCatalogModels(ctx: ConnectionContext): ConnectionService["draftCatalogModels"] {
  return async (params): Promise<ModelListing> => {
    const registered = requireProvider(ctx, params.principal.userId, params.providerId);
    // The draft states its own server as `create` takes it, so a server answering Messages first lists as Anthropic does.
    const declared = withPickedRoutes(params.declared);
    requireDeclaredRoutes(registered, declared, null);
    const provider = withOwnRoutes(registered, declared);
    const baseUrl = params.baseUrl ?? null;
    const credentialId = params.credentialId ?? null;
    await requireBaseUrl(ctx, provider, baseUrl);
    await requireCredential(ctx, params.principal.userId, credentialId, provider);
    return ctx.runtime.catalogs.models({
      principal: params.principal,
      provider,
      secret: params.key !== undefined ? { key: params.key } : { credentialId },
      baseUrl,
      ...(params.headers !== undefined ? { headers: params.headers } : {}),
      detectServer: true,
      ...(params.model !== undefined ? { model: params.model } : {}),
      signal: params.signal,
    });
  };
}

function createRefreshCatalog(ctx: ConnectionContext): ConnectionService["refreshCatalog"] {
  return async (params): Promise<CatalogRefreshOutcome> => ctx.runtime.catalogs.refresh(params.providerId);
}

/** The slice of `ConnectionService` this grouped file owns. */
type CatalogVerbs = Pick<ConnectionService, "catalogModels" | "draftCatalogModels" | "refreshCatalog">;

/** The catalog verb bundle (one factory named for the file). */
export function createCatalogs(ctx: ConnectionContext): CatalogVerbs {
  return {
    catalogModels: createCatalogModels(ctx),
    draftCatalogModels: createDraftCatalogModels(ctx),
    refreshCatalog: createRefreshCatalog(ctx),
  };
}
