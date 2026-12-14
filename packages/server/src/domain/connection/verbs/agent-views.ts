// verbs: checkDraft · agentCatalog — what an agent acting for a user may know of connections, and how its draft of a new
// one is judged. Both answer for the caller's own registry view and rows only.
//
// SECURITY: neither verb dials, resolves a host name or reads a credential. A draft's base URL is untrusted text: a
// host-name lookup at check time would let an agent spell data into a name (`<data>.attacker.example`) and send it to
// that name's server, so the check runs the create door's rules that read no network, and the egress admission runs
// when the user applies the draft through `create`. The catalog is built field by field from registry data and the
// row's provider, model and base-URL origin; a label, credential id, header, body field, model listing, capability
// fact and test result never enter it.

import type { AgentConnectionEntry, AgentProviderEntry, ConnectionDraftCheck, UserConnection } from "@orb/contracts/inference";
import { coherentApis, connectionDraftSchema, keyNeedOf, providerDisplayLabel, providerTasks, withOwnRoutes } from "@orb/contracts/inference";
import { DomainOperationError } from "@orb/kit/errors";
import type { AgentConnectionCatalog } from "#src/ports/connection.ts";
import type { ConnectionContext, ConnectionService } from "../contract/service.ts";
import { listOwnedConnections } from "../persistence/connections.ts";
import { requireBaseUrlShape, requireProvider } from "../substrate/admission.ts";
import { requireApi, requireCatalogModel, requireDeclaredRoutes, withPickedRoutes } from "../substrate/connection-patch.ts";

function createCheckDraft(ctx: ConnectionContext): ConnectionService["checkDraft"] {
  return (params): Promise<ConnectionDraftCheck> => {
    const parsed = connectionDraftSchema.safeParse(params.draft);
    if (!parsed.success) {
      return Promise.resolve({ admitted: false, issues: parsed.error.issues.map((issue) => `${issue.path.join(".") || "draft"}: ${issue.message}`) });
    }
    const draft = parsed.data;
    const ownerId = params.principal.userId;
    try {
      const provider = requireProvider(ctx, ownerId, draft.providerId);
      const declared = withPickedRoutes(draft.declared);
      requireApi(withOwnRoutes(provider, declared), draft.api ?? "auto");
      requireDeclaredRoutes(provider, declared, null);
      requireBaseUrlShape(provider, draft.baseUrl);
      requireCatalogModel(ctx, ownerId, provider, draft.model);
      return Promise.resolve({
        admitted: true,
        draft,
        providerLabel: providerDisplayLabel(provider),
        endpoint: draft.baseUrl ?? provider.baseUrl ?? null,
        keyNeed: keyNeedOf(provider),
      });
    } catch (error) {
      if (error instanceof DomainOperationError) {
        return Promise.resolve({ admitted: false, issues: [error.message] });
      }
      throw error;
    }
  };
}

function connectionEntry(ctx: ConnectionContext, row: UserConnection): AgentConnectionEntry {
  const provider = ctx.runtime.providers.registry.get(row.providerId, row.ownerId);
  return {
    providerId: row.providerId,
    providerLabel: provider === undefined ? row.providerId : providerDisplayLabel(provider),
    model: row.model,
    // The origin alone: a stored URL's user name, password, path and query are the user's to show, and a key can sit there.
    origin: row.baseUrl === null ? null : (URL.parse(row.baseUrl)?.origin ?? null),
  };
}

function createAgentCatalog(ctx: ConnectionContext): ConnectionService["agentCatalog"] {
  return async (params): Promise<AgentConnectionCatalog> => {
    const providers = ctx.runtime.providers.available(params.principal).map(
      ({ provider, available }): AgentProviderEntry => ({
        id: provider.id,
        label: providerDisplayLabel(provider),
        auth: provider.auth,
        keyNeed: keyNeedOf(provider),
        endpoint: provider.baseUrl ?? null,
        apis: coherentApis(provider),
        serves: providerTasks(provider),
        metered: provider.metered,
        docsUrl: provider.docsUrl ?? null,
        available,
      }),
    );
    const rows = await listOwnedConnections(ctx.db, params.principal.userId);
    return { providers, connections: rows.map((row) => connectionEntry(ctx, row)) };
  };
}

/** The agent-facing slice of `ConnectionService` this grouped file owns. */
type AgentViewVerbs = Pick<ConnectionService, "checkDraft" | "agentCatalog">;

/** The agent-view verb bundle (one factory named for the file). */
export function createAgentViews(ctx: ConnectionContext): AgentViewVerbs {
  return { checkDraft: createCheckDraft(ctx), agentCatalog: createAgentCatalog(ctx) };
}
