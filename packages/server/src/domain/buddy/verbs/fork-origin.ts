// verbs: forkOriginOf and exampleList — what the session list says of a fork's source, and the shipped showcase plugins a
// session can fork (D365). The source's name comes from the manifest the import snapshot stored, so a source the user
// has since uninstalled still reads by name.
//
// OWNER-ONLY: the graph and the manifest are read under the caller's own user id.

import type { BuddyExample } from "@orb/contracts/buddy";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import type { BuddySnapshotId, UserId } from "@orb/kit/ids";
import type { BuddyForkOrigin } from "../contract/fork.ts";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddySnapshotNode } from "../contract/workspace.ts";
import { selectSnapshotFile } from "../persistence/workspace.ts";
import { manifestNameOf } from "../substrate/bundle.ts";
import { forkHistory } from "../substrate/fork.ts";

/** The source of the newest import a session's head reaches, or `null` when it reaches none. */
export async function forkOriginOf(
  ctx: BuddyContext,
  ownerUserId: UserId,
  graph: readonly BuddySnapshotNode[],
  headId: BuddySnapshotId,
): Promise<BuddyForkOrigin | null> {
  const history = forkHistory(graph, headId);
  if (history === undefined) {
    return null;
  }
  const { id, sourcePluginId, sourceVersion } = history.base;
  const sourceName = manifestNameOf(await selectSnapshotFile(ctx.buddyDb, ownerUserId, id, PLUGIN_MANIFEST_ENTRY));
  // An import whose manifest names nothing has no source to name, so the list reports no fork for it.
  return sourceName === undefined ? null : { sourceKind: sourcePluginId === null ? "showcase" : "install", sourceName, version: sourceVersion };
}

/** Every shipped showcase plugin, named by its authored manifest, in the order the build ships them. */
export async function exampleList(ctx: BuddyContext): Promise<readonly BuddyExample[]> {
  const listed = await Promise.all(
    ctx.showcaseSlugs.map(async (slug): Promise<BuddyExample> => {
      const files = await ctx.readShowcaseSource(slug);
      return { slug, name: manifestNameOf(files?.get(PLUGIN_MANIFEST_ENTRY)) ?? slug };
    }),
  );
  return listed;
}
