// verbs: forkPlugin, mergeUpstream and installSession — a buddy fork and its upstream (D365).
//
// A fork's root is an import snapshot of the source's files, which records the source plugin (an install's id, or
// none for a showcase plugin) and its version. The merge base is the newest import the session's head reaches;
// upstream is read fresh on every call, so the verb keeps no merge state between calls.
//
// A showcase fork imports the authored source alone, never the shipped bundle's `main.js` beside it, so its head
// compiles as it stands and installs only what `build` made of it. A head with no `main.js` of its own installs its
// build output, and only while a fresh compile of its source gives those bytes exactly; anything else is stale, and
// the user is told to build it first.
//
// OWNER-ONLY: each verb acts for its caller's own buddy. An install is read through the plugin domain's owner-scoped
// `getBundle`, so another user's install answers its leak-free NOT_FOUND, whatever the caller's role. installSession is
// the user's act and goes through the plugin domain's own install and consent path; the buddy has no door to it.
//
// A FORK THE USER INSTALLED replaces its source row's bundle, so that row then holds the session's own output. An
// upstream whose files equal any snapshot the head reaches is therefore `current`, never a change to merge.

import type { Principal } from "@orb/contracts/identity";
import type { PluginView } from "@orb/contracts/plugin";
import { PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, PLUGIN_UI_ASSET_ENTRY_RE, PLUGIN_UI_ENTRY } from "@orb/contracts/plugin";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddySnapshotId, PluginId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { builtBundle, compileWorkspace, storedBuildOutput } from "@orb/workbench";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyForkSource, BuddyMergeChoice, BuddyUpstreamMerge } from "../contract/fork.ts";
import type { BuddySessionParams, ForkBuddyPluginParams, MergeBuddyUpstreamParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession, BuddySnapshotWrite, StartNamedSession } from "../contract/workspace.ts";
import { commitSnapshots, selectSession, selectSnapshotFiles, selectSnapshotGraph, selectSnapshotHashes } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { manifestIdentityOf, zipBundle } from "../substrate/bundle.ts";
import { admittedFiles, filesDigest, forkHistory, settled, threeWay } from "../substrate/fork.ts";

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

const notBundle = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.notBundle, `this session ${detail}`);

const sameFiles = (a: Files, b: Files): boolean =>
  a.size === b.size &&
  [...a].every(([path, bytes]) => {
    const other = b.get(path);
    return other !== undefined && Buffer.compare(other, bytes) === 0;
  });

/** The head's bundle entries: its own `main.js` as it stands, or else its build output while that output is current. */
async function installable(ctx: BuddyContext, head: Files): Promise<Files> {
  if (!head.has(PLUGIN_MANIFEST_ENTRY)) {
    throw notBundle(`holds no ${PLUGIN_MANIFEST_ENTRY} to install; build the plugin first`);
  }
  if (head.has(PLUGIN_MAIN_ENTRY)) {
    return new Map(
      [...head].filter(
        ([path]) => path === PLUGIN_MANIFEST_ENTRY || path === PLUGIN_MAIN_ENTRY || path === PLUGIN_UI_ENTRY || PLUGIN_UI_ASSET_ENTRY_RE.test(path),
      ),
    );
  }
  // The install is the user's request, which nothing cancels; the checker's own deadline bounds the compile.
  const compiled = await compileWorkspace(head, (await ctx.readMounts()).sdk, new AbortController().signal);
  if (compiled.kind === "failed") {
    throw notBundle(`does not compile, so it has no build to install:\n${compiled.answer.stderr}${compiled.answer.stdout}`);
  }
  if (!sameFiles(storedBuildOutput(head), compiled.outputs)) {
    throw notBundle("holds no build of its current source; build it first");
  }
  return builtBundle(head, compiled.outputs);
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

export function createForkVerbs(
  ctx: BuddyContext,
  startNamedSession: StartNamedSession,
): Pick<BuddyService, "forkPlugin" | "mergeUpstream" | "installSession"> {
  return {
    forkPlugin: async ({ principal, name, source }: ForkBuddyPluginParams): Promise<BuddySession> => {
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      const upstream = await readUpstream(ctx, principal, source);
      return await startNamedSession({ ownerUserId, agentUserId }, name, {
        ...admittedFiles(upstream.files, `${upstream.slug} ${upstream.version}`),
        source: { pluginId: upstream.pluginId, version: upstream.version },
        message: `${upstream.slug} ${upstream.version}`,
      });
    },

    mergeUpstream: async ({ principal, sessionId, resolutions }: MergeBuddyUpstreamParams): Promise<BuddyUpstreamMerge> => {
      const ownerUserId = principal.userId;
      const session = await callerSession(ctx, principal, sessionId);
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
        throw new DomainOperationError(
          BUDDY_OP_CODES.mergeStale,
          `upstream is now ${upstream.slug} ${upstream.version}, not the version these choices were made for; review the conflicts again`,
        );
      }
      const { merged, conflicts } = threeWay(baseFiles, ours, upstream.files);
      const choices = new Map(resolutions?.choices.map(({ path, choice }) => [path, choice]));
      const toVersion = upstream.version;
      if (conflicts.some((path) => !choices.has(path))) {
        return { kind: "conflicts", fromVersion: base.sourceVersion, toVersion, digest, conflicts };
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
        authorUserId: ownerUserId,
        at,
      };
      const handed = handedToBuddy.length === 0 ? "" : `; conflicts handed to the buddy: ${handedToBuddy.join(", ")}`;
      const mergeWrite: BuddySnapshotWrite = {
        ...admittedFiles(result, "the merge"),
        id: snapshotId,
        parentId: session.headSnapshotId,
        mergeParentId: importId,
        message: `merge ${labels.theirs}${handed}`,
        authorUserId: ownerUserId,
        at,
      };
      await commitSnapshots(ctx.buddyDb, { ownerUserId, agentUserId: session.agentUserId }, session.id, [importWrite, mergeWrite]);
      return { kind: "merged", fromVersion: base.sourceVersion, toVersion, snapshotId, handedToBuddy };
    },

    installSession: async ({ principal, sessionId }: BuddySessionParams): Promise<PluginView> => {
      const session = await callerSession(ctx, principal, sessionId);
      const head = await selectSnapshotFiles(ctx.buddyDb, principal.userId, session.headSnapshotId);
      return await ctx.installPluginBundle(principal, zipBundle(await installable(ctx, head)));
    },
  };
}
