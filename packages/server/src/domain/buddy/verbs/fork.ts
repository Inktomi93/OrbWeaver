// verbs: forkPlugin and mergeUpstream — a buddy fork and its upstream (D365).
//
// A fork's root is an import snapshot of the source's files, which records the source plugin (an install's id, or
// none for a showcase plugin) and its version. The merge base is the newest import the session's head reaches;
// upstream is read fresh on every call, so the verb keeps no merge state between calls.
//
// A showcase fork imports the authored source alone, never the shipped bundle's `main.js` beside it, so its head
// compiles as it stands and installs only what `build` made of it (`verbs/approval.ts`).
//
// OWNER-ONLY: each verb acts for its caller's own buddy. An install is read through the plugin domain's owner-scoped
// `getBundle`, so another user's install answers its leak-free NOT_FOUND, whatever the caller's role.
//
// A FORK THE USER INSTALLED replaces its source row's bundle, so that row then holds the session's own output. An
// upstream whose files equal any snapshot the head reaches is therefore `current`, never a change to merge.
//
// A MERGE FROM THE INSTALL (`from: "install"`) brings a change the user made to the install outside the buddy into the
// session. Upstream is the caller's install with the head's slug; the base is what the session last installed, else
// the import while the install is the plugin it forked, else nothing. It merges bundle entries only, so a session file
// the bundle never carries is kept as it is. The install's files are stored as the merge's second parent and never as
// an import, so the fork's own source and merge base stay where they were, and a second merge from the same install
// reads `current`.

import type { BuddyMergeChoice } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddySnapshotId, PluginId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyConflictFile, BuddyForkSource, BuddyMergeResolutions, BuddyUpstreamMerge } from "../contract/fork.ts";
import type { ForkBuddyPluginParams, MergeBuddyUpstreamParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession, BuddySnapshotWrite, StartNamedSession } from "../contract/workspace.ts";
import {
  commitSnapshots,
  selectInstalledSnapshot,
  selectSession,
  selectSnapshotFiles,
  selectSnapshotGraph,
  selectSnapshotHashes,
} from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { isBundleEntry, manifestIdentityOf, storedBundle } from "../substrate/bundle.ts";
import { admittedFiles, conflictFile, filesDigest, forkHistory, reachableFrom, settled, threeWay } from "../substrate/fork.ts";

type Files = ReadonlyMap<string, Uint8Array>;

/** One read of a fork's source as it stands now. */
interface Upstream {
  readonly slug: string;
  readonly version: string;
  readonly pluginId: PluginId | null;
  readonly files: Files;
}

function manifestIdentity(bytes: Uint8Array | undefined, what: string): NonNullable<ReturnType<typeof manifestIdentityOf>> {
  const identity = manifestIdentityOf(bytes);
  if (identity === undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.importRefused, `${what} has no readable ${PLUGIN_MANIFEST_ENTRY}`);
  }
  return identity;
}

async function readShowcase(ctx: BuddyContext, slug: string): Promise<Upstream> {
  const files = await ctx.readShowcaseSource(slug);
  if (files === null) {
    throw new DomainOperationError(BUDDY_OP_CODES.importRefused, `this server ships no showcase plugin named ${JSON.stringify(slug)}`);
  }
  return { slug, version: manifestIdentity(files.get(PLUGIN_MANIFEST_ENTRY), `the showcase plugin ${slug}`).version, pluginId: null, files };
}

async function readUpstream(ctx: BuddyContext, caller: Principal, source: BuddyForkSource): Promise<Upstream> {
  if (source.kind === "showcase") {
    return await readShowcase(ctx, source.slug);
  }
  const installed = await ctx.readPluginBundle(caller, source.pluginId);
  return { slug: installed.slug, version: installed.version, pluginId: source.pluginId, files: installed.files };
}

async function callerSession(
  ctx: BuddyContext,
  principal: Principal,
  sessionId: BuddySession["id"],
): Promise<BuddySession & { readonly agentUserId: Principal["userId"] }> {
  const agentUserId = await requireCallerAgent(ctx, principal.userId);
  const session = await selectSession(ctx.buddyDb, principal.userId, sessionId);
  if (session === undefined) {
    throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
  }
  return { ...session, agentUserId };
}

/** The merged files with each conflict settled by its choice, and the paths handed to the buddy. */
function settleConflicts(merge: {
  readonly merged: Files;
  readonly conflicts: readonly string[];
  readonly choices: ReadonlyMap<string, BuddyMergeChoice>;
  readonly labels: { readonly base: string; readonly theirs: string };
  readonly base: Files;
  readonly ours: Files;
  readonly theirs: Files;
}): { readonly files: Files; readonly handedToBuddy: readonly string[] } {
  const files = new Map(merge.merged);
  const handedToBuddy: string[] = [];
  for (const path of merge.conflicts) {
    const choice = merge.choices.get(path) ?? "keep-theirs";
    const bytes = settled(choice, path, { base: merge.base.get(path), ours: merge.ours.get(path), theirs: merge.theirs.get(path) }, merge.labels);
    if (bytes !== undefined) {
      files.set(path, bytes);
    }
    if (choice === "hand-to-buddy") {
      handedToBuddy.push(path);
    }
  }
  return { files, handedToBuddy };
}

const bundleOnly = (files: Files): Files => new Map([...files].filter(([path]) => isBundleEntry(path)));

const staleMerge = (upstream: string): DomainOperationError =>
  new DomainOperationError(BUDDY_OP_CODES.mergeStale, `upstream is now ${upstream}, not the version these choices were made for; review the conflicts again`);

/** The base a merge from the install starts from: the bundle the session last installed, else the fork's import while
 *  the install is the plugin it forked, else nothing. */
async function installMergeBase(
  ctx: BuddyContext,
  of: {
    readonly ownerUserId: Principal["userId"];
    readonly session: BuddySession;
    readonly history: ReturnType<typeof forkHistory>;
    readonly pluginId: PluginId;
  },
): Promise<{ readonly id: BuddySnapshotId | null; readonly files: Files }> {
  const { ownerUserId, session, history, pluginId } = of;
  const last = await selectInstalledSnapshot(ctx.buddyDb, ownerUserId, session.id);
  if (last !== null && last !== undefined) {
    return { id: last, files: storedBundle(await selectSnapshotFiles(ctx.buddyDb, ownerUserId, last)) ?? new Map() };
  }
  if (history !== undefined && history.base.sourcePluginId === pluginId) {
    return { id: history.base.id, files: bundleOnly(await selectSnapshotFiles(ctx.buddyDb, ownerUserId, history.base.id)) };
  }
  return { id: null, files: new Map() };
}

async function mergeFromInstall(
  ctx: BuddyContext,
  principal: Principal,
  session: BuddySession & { readonly agentUserId: Principal["userId"] },
  resolutions: BuddyMergeResolutions | undefined,
): Promise<BuddyUpstreamMerge> {
  const ownerUserId = principal.userId;
  const graph = await selectSnapshotGraph(ctx.buddyDb, ownerUserId);
  const ours = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
  const identity = manifestIdentityOf(ours.get(PLUGIN_MANIFEST_ENTRY));
  const row = identity === undefined ? null : await ctx.readInstalledBundle(principal, identity.id);
  if (row === null) {
    throw new DomainOperationError(BUDDY_OP_CODES.notInstalled, "you hold no install of this session's plugin, so there is nothing to merge from it");
  }
  const label = `the installed ${row.slug} ${row.version}`;
  const theirs = admittedFiles(row.files, label);
  const digest = filesDigest(theirs.files);
  const known = await selectSnapshotHashes(ctx.buddyDb, ownerUserId, reachableFrom(graph, session.headSnapshotId));
  if ([...known.values()].some((hashes) => filesDigest(hashes) === digest)) {
    return { kind: "current", version: row.version };
  }
  if (resolutions !== undefined && (resolutions.upstream.version !== row.version || resolutions.upstream.digest !== digest)) {
    throw staleMerge(label);
  }
  const base = await installMergeBase(ctx, { ownerUserId, session, history: forkHistory(graph, session.headSnapshotId), pluginId: row.pluginId });
  const oursBundle = bundleOnly(ours);
  const { merged, conflicts } = threeWay(base.files, oursBundle, row.files);
  const choices = new Map(resolutions?.choices.map(({ path, choice }) => [path, choice]));
  const fromVersion = manifestIdentityOf(base.files.get(PLUGIN_MANIFEST_ENTRY))?.version ?? identity?.version ?? row.version;
  if (conflicts.some((path) => !choices.has(path))) {
    const sides = (path: string): BuddyConflictFile =>
      conflictFile(path, { base: base.files.get(path), ours: oursBundle.get(path), theirs: row.files.get(path) });
    return { kind: "conflicts", fromVersion, toVersion: row.version, digest, conflicts: conflicts.map(sides) };
  }
  const labels = { base: `${row.slug} ${fromVersion}`, theirs: label };
  const settledBundle = settleConflicts({ merged, conflicts, choices, labels, base: base.files, ours: oursBundle, theirs: row.files });
  const result = new Map([...ours].filter(([path]) => !isBundleEntry(path)));
  for (const [path, bytes] of settledBundle.files) {
    result.set(path, bytes);
  }
  const at = ctx.now();
  const installId: BuddySnapshotId = ctx.idSource.typeId(ID_PREFIX.buddySnapshot);
  const snapshotId: BuddySnapshotId = ctx.idSource.typeId(ID_PREFIX.buddySnapshot);
  const handed = settledBundle.handedToBuddy.length === 0 ? "" : `; conflicts handed to the familiar: ${settledBundle.handedToBuddy.join(", ")}`;
  await commitSnapshots(ctx.buddyDb, { ownerUserId, agentUserId: session.agentUserId }, { id: session.id, from: session.headSnapshotId }, [
    { ...theirs, id: installId, parentId: base.id, message: label, kind: "import", authorUserId: ownerUserId, at },
    {
      ...admittedFiles(result, "the merge"),
      id: snapshotId,
      parentId: session.headSnapshotId,
      mergeParentId: installId,
      message: `merge ${label}${handed}`,
      kind: "merge",
      authorUserId: ownerUserId,
      at,
    },
  ]);
  return { kind: "merged", fromVersion, toVersion: row.version, snapshotId, handedToBuddy: settledBundle.handedToBuddy };
}

async function mergeFromSource(
  ctx: BuddyContext,
  principal: Principal,
  session: BuddySession & { readonly agentUserId: Principal["userId"] },
  resolutions: BuddyMergeResolutions | undefined,
): Promise<BuddyUpstreamMerge> {
  const ownerUserId = principal.userId;
  const history = forkHistory(await selectSnapshotGraph(ctx.buddyDb, ownerUserId), session.headSnapshotId);
  if (history === undefined) {
    throw new DomainOperationError(BUDDY_OP_CODES.notFork, "this session did not start from a plugin, so it has no upstream");
  }
  const { base, reachable } = history;
  const [baseFiles, ours] = await Promise.all([
    selectSnapshotFiles(ctx.buddyDb, ownerUserId, base.id),
    selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId),
  ]);
  const source: BuddyForkSource =
    base.sourcePluginId === null
      ? { kind: "showcase", slug: manifestIdentity(baseFiles.get(PLUGIN_MANIFEST_ENTRY), "the fork's import").id }
      : { kind: "install", pluginId: base.sourcePluginId };
  const upstream = await readUpstream(ctx, principal, source);
  const theirs = admittedFiles(upstream.files, `${upstream.slug} ${upstream.version}`);
  const digest = filesDigest(theirs.files);
  const known = await selectSnapshotHashes(ctx.buddyDb, ownerUserId, reachable);
  if ([...known.values()].some((hashes) => filesDigest(hashes) === digest)) {
    return { kind: "current", version: upstream.version };
  }
  if (resolutions !== undefined && (resolutions.upstream.version !== upstream.version || resolutions.upstream.digest !== digest)) {
    throw staleMerge(`${upstream.slug} ${upstream.version}`);
  }
  const { merged, conflicts } = threeWay(baseFiles, ours, upstream.files);
  const choices = new Map(resolutions?.choices.map(({ path, choice }) => [path, choice]));
  const toVersion = upstream.version;
  if (conflicts.some((path) => !choices.has(path))) {
    const sides = (path: string): BuddyConflictFile =>
      conflictFile(path, { base: baseFiles.get(path), ours: ours.get(path), theirs: upstream.files.get(path) });
    return { kind: "conflicts", fromVersion: base.sourceVersion, toVersion, digest, conflicts: conflicts.map(sides) };
  }
  const labels = { base: `${upstream.slug} ${base.sourceVersion}`, theirs: `${upstream.slug} ${toVersion}` };
  const { files: result, handedToBuddy } = settleConflicts({ merged, conflicts, choices, labels, base: baseFiles, ours, theirs: upstream.files });
  const at = ctx.now();
  const importId: BuddySnapshotId = ctx.idSource.typeId(ID_PREFIX.buddySnapshot);
  const snapshotId: BuddySnapshotId = ctx.idSource.typeId(ID_PREFIX.buddySnapshot);
  const importWrite: BuddySnapshotWrite = {
    ...theirs,
    id: importId,
    parentId: base.id,
    source: { pluginId: upstream.pluginId, version: toVersion },
    message: labels.theirs,
    kind: "import",
    authorUserId: ownerUserId,
    at,
  };
  const handed = handedToBuddy.length === 0 ? "" : `; conflicts handed to the familiar: ${handedToBuddy.join(", ")}`;
  const mergeWrite: BuddySnapshotWrite = {
    ...admittedFiles(result, "the merge"),
    id: snapshotId,
    parentId: session.headSnapshotId,
    mergeParentId: importId,
    message: `merge ${labels.theirs}${handed}`,
    kind: "merge",
    authorUserId: ownerUserId,
    at,
  };
  await commitSnapshots(ctx.buddyDb, { ownerUserId, agentUserId: session.agentUserId }, { id: session.id, from: session.headSnapshotId }, [
    importWrite,
    mergeWrite,
  ]);
  return { kind: "merged", fromVersion: base.sourceVersion, toVersion, snapshotId, handedToBuddy };
}

export function createForkVerbs(ctx: BuddyContext, startNamedSession: StartNamedSession): Pick<BuddyService, "forkPlugin" | "mergeUpstream"> {
  return {
    forkPlugin: async ({ principal, name, source }: ForkBuddyPluginParams): Promise<BuddySession> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      const upstream = await readUpstream(ctx, principal, source);
      return await startNamedSession({ ownerUserId, agentUserId }, name, {
        ...admittedFiles(upstream.files, `${upstream.slug} ${upstream.version}`),
        source: { pluginId: upstream.pluginId, version: upstream.version },
        message: `${upstream.slug} ${upstream.version}`,
        kind: "fork",
      });
    },

    mergeUpstream: async ({ principal, sessionId, resolutions, from = "source" }: MergeBuddyUpstreamParams): Promise<BuddyUpstreamMerge> => {
      const session = await callerSession(ctx, principal, sessionId);
      return from === "install" ? await mergeFromInstall(ctx, principal, session, resolutions) : await mergeFromSource(ctx, principal, session, resolutions);
    },
  };
}
