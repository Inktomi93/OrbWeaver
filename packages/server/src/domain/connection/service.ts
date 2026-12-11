// domain/connection — COMPOSITION ROOT. Wires the verbs over the injected `ConnectionContext` (db + clock +
// THE RUNTIME + the cross-domain ownership reads). ZERO logic: it only calls the verb factories and assembles
// the `ConnectionService`.

import type { DbAssemblyInput } from "@orb/db/wiring";
import { databaseForOwner } from "@orb/db/wiring-owner";
import type { ConnectionContext, ConnectionService } from "./contract/service.ts";
import { createOwnerWriteQueue } from "./substrate/owner-queue.ts";
import { createAdminProviders } from "./verbs/admin-providers.ts";
import { createAgentViews } from "./verbs/agent-views.ts";
import { createBindings } from "./verbs/bindings.ts";
import { createCatalogs } from "./verbs/catalogs.ts";
import { createConnections } from "./verbs/connections.ts";
import { createDiagnostics } from "./verbs/diagnostics.ts";
import { createPreviewEmbedSpaceChange } from "./verbs/preview-embed-space-change.ts";
import { createProviders } from "./verbs/providers.ts";
import {
  createAvailability,
  createCapabilities,
  createResolve,
  createResolveChatCapability,
  createResolveExplain,
  createResolvePresetPreview,
  createTokenizeWords,
  createWordStatus,
} from "./verbs/resolve.ts";
import { createApplyServerFix } from "./verbs/server-fix.ts";

export function createConnectionService(input: DbAssemblyInput<ConnectionContext>): ConnectionService {
  const ctx: ConnectionContext = { ...input, db: databaseForOwner(input.db) };
  // Row and binding writes share one per-owner queue: either kind can move the owner's embed space.
  const ownerWrites = createOwnerWriteQueue();
  const capabilities = createCapabilities(ctx);
  const connections = createConnections(ctx, ownerWrites);
  return {
    withStableEmbeddingBinding: ownerWrites,
    resolve: createResolve(ctx),
    availability: createAvailability(ctx),
    resolveChatCapability: createResolveChatCapability(ctx),
    resolvePresetPreview: createResolvePresetPreview(ctx),
    capabilities,
    explain: createResolveExplain(ctx),
    tokenizeWords: createTokenizeWords(ctx),
    wordStatus: createWordStatus(ctx),
    previewEmbedSpaceChange: createPreviewEmbedSpaceChange(ctx),
    ...connections,
    applyServerFix: createApplyServerFix({ capabilities, get: connections.get, update: connections.update }),
    ...createBindings(ctx, ownerWrites),
    ...createCatalogs(ctx),
    ...createDiagnostics(ctx),
    ...createProviders(ctx),
    ...createAdminProviders(ctx),
    ...createAgentViews(ctx),
  };
}
