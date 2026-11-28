// foundation/observability/debug/inspect/stamps — the probes that show diagnostic provenance no product read
// uses: a plugin's retained asset links (`plugin_assets.fetched_at`) and the embedding generations and per-scope
// sweep state (`embed_generations.connection_ref`, `embed_space_state.completed_at`). Each field is picked by name
// into its row, behind the debug gate, principal-BLIND like every probe here (the no-principal read exemption's home
// is the comment above `characterDetailRow` in ./config.ts). `connectionRef` is shown, never resolved: resolving a
// historical connection id would bypass the refusal that deleted connections carry.

import type { ReadOnlyDb } from "@orb/db";
import { embedGenerations, embedSpaceState, pluginAssets } from "@orb/db";
import { asc, desc, eq } from "drizzle-orm";

import type {
  EmbedGenerationRow,
  EmbedSpaceStateRow,
  EmbedStateFilter,
  EmbedStateReport,
  PluginAssetFilter,
  PluginAssetRow,
} from "#src/foundation/observability/contract/inspect.ts";

/** Retained plugin-to-asset links, most recently fetched first, narrowed to one plugin when given. */
export async function pluginAssetRows(db: ReadOnlyDb, filter: PluginAssetFilter): Promise<PluginAssetRow[]> {
  const rows = await db
    .select()
    .from(pluginAssets)
    .where(filter.pluginId === undefined ? undefined : eq(pluginAssets.pluginId, filter.pluginId))
    .orderBy(desc(pluginAssets.fetchedAt), asc(pluginAssets.bundlePath), asc(pluginAssets.assetId))
    .limit(filter.limit);
  return rows.map((row) => ({ pluginId: row.pluginId, assetId: row.assetId, bundlePath: row.bundlePath, fetchedAt: row.fetchedAt }));
}

/** Every embedding generation and every per-scope sweep state, narrowed to one owner when given. */
export async function embedStateReport(db: ReadOnlyDb, filter: EmbedStateFilter): Promise<EmbedStateReport> {
  const generationRows = await db
    .select()
    .from(embedGenerations)
    .where(filter.ownerId === undefined ? undefined : eq(embedGenerations.ownerId, filter.ownerId))
    .orderBy(asc(embedGenerations.ownerId), asc(embedGenerations.task), asc(embedGenerations.id));
  const stateRows = await db
    .select()
    .from(embedSpaceState)
    .where(filter.ownerId === undefined ? undefined : eq(embedSpaceState.ownerId, filter.ownerId))
    .orderBy(asc(embedSpaceState.ownerId), asc(embedSpaceState.scope));
  const generations: EmbedGenerationRow[] = generationRows.map((row) => ({
    id: row.id,
    ownerId: row.ownerId,
    task: row.task,
    via: row.via,
    connectionId: row.connectionId,
    connectionRef: row.connectionRef,
    space: row.space,
  }));
  const spaceState: EmbedSpaceStateRow[] = stateRows.map((row) => ({
    ownerId: row.ownerId,
    scope: row.scope,
    activeGenerationId: row.activeGenerationId,
    candidateGenerationId: row.candidateGenerationId,
    candidateEpoch: row.candidateEpoch,
    completedAt: row.completedAt,
  }));
  return { generations, spaceState };
}
