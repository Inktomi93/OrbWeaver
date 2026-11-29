// verbs: reviewSession, listProposals and installSession — the user's approval of what a buddy session built (D364).
//
// THE SCREEN RENDERS FROM THE BYTES, NEVER FROM THE BUDDY. reviewSession builds the bundle the head would install and
// hands it to the plugin domain's own funnel parse and widening rule, then adds the diff of the authored files from
// the diff base. The buddy's last reply rides beside them as plain text; nothing on the screen is read out of it, so
// a reply that leaves out an egress host cannot hide the host the manifest declares.
//
// THE PIN IS THE APPROVAL. installSession takes the head snapshot and the bundle digest the screen showed. A head that
// moved, or a bundle that changed, is refused. The bytes installed are read from the pinned snapshot, which is
// immutable, never from the head again, so a head that moves after the check still cannot change what installs. The
// plugin domain's `installOrUpgrade` answers the consent the way the shipped review does: approve-all.
//
// THE DIFF BASE (design.md, sessions): the snapshot this session last installed while the caller's row still holds
// that snapshot's bundle; else the fork's import when the row is the plugin it forked; else the empty root.
//
// OWNER-ONLY: each verb acts for its caller's own buddy on one of the caller's sessions, so another user's session
// reads as not found, whatever the caller's role. The buddy has no door to any of them.

import type { Principal } from "@orb/contracts/identity";
import type { PluginBundleReview, PluginView } from "@orb/contracts/plugin";
import { PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddySnapshotId } from "@orb/kit/ids";
import { builtBundle, compileWorkspace, storedBuildOutput } from "@orb/workbench";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type { BuddyApproval, BuddyApprovalPin, BuddyDiffBase, BuddyFileChange } from "../contract/fork.ts";
import type { BuddySessionParams, InstallBuddySessionParams, ListBuddySessionsParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { selectLoopEntries } from "../persistence/loop.ts";
import { holdsProposal } from "../persistence/proposal.ts";
import { markInstalled, selectInstalledSnapshot, selectSession, selectSessions, selectSnapshotFiles, selectSnapshotGraph } from "../persistence/workspace.ts";
import { requireCallerAgent } from "../substrate/agent.ts";
import { isBundleEntry, storedBundle, zipBundle } from "../substrate/bundle.ts";
import { filesDigest, forkHistory } from "../substrate/fork.ts";
import { blobHash, sameFiles } from "../substrate/workspace.ts";

type Files = ReadonlyMap<string, Uint8Array>;

const notBundle = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.notBundle, `this session ${detail}`);

/** The head's bundle entries: its own `main.js` as it stands, or else its build output while that output is current. */
async function installable(ctx: BuddyContext, head: Files): Promise<Files> {
  if (!head.has(PLUGIN_MANIFEST_ENTRY)) {
    throw notBundle(`holds no ${PLUGIN_MANIFEST_ENTRY} to install; build the plugin first`);
  }
  if (head.has(PLUGIN_MAIN_ENTRY)) {
    return new Map([...head].filter(([path]) => isBundleEntry(path)));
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

const bundleDigest = (entries: Files): string => filesDigest(new Map([...entries].map(([path, bytes]) => [path, blobHash(bytes)])));

const utf8 = new TextDecoder("utf-8", { fatal: true });

function textOf(bytes: Uint8Array | undefined): string | null {
  if (bytes === undefined) {
    return null;
  }
  try {
    return utf8.decode(bytes);
  } catch (err) {
    // Bytes that are not UTF-8 have no text to show; anything else is a fault.
    if (err instanceof TypeError) {
      return null;
    }
    throw err;
  }
}

function changeOf(before: Uint8Array | undefined, after: Uint8Array | undefined): BuddyFileChange["change"] {
  if (before === undefined) {
    return "added";
  }
  return after === undefined ? "removed" : "changed";
}

/** The authored files that differ between `base` and `head`, by path. Build output is left out: the install checks it
 *  against a fresh compile of the source shown here. */
function fileChanges(base: Files, head: Files): readonly BuddyFileChange[] {
  const built = new Set([...storedBuildOutput(base).keys(), ...storedBuildOutput(head).keys()]);
  const paths = [...new Set([...base.keys(), ...head.keys()])].filter((path) => !built.has(path)).toSorted();
  return paths.flatMap((path): BuddyFileChange[] => {
    const before = base.get(path);
    const after = head.get(path);
    if (before !== undefined && after !== undefined && Buffer.compare(before, after) === 0) {
      return [];
    }
    return [{ path, change: changeOf(before, after), before: textOf(before), after: textOf(after) }];
  });
}

interface DiffBase {
  readonly kind: BuddyDiffBase;
  readonly files: Files;
}

async function diffBase(ctx: BuddyContext, params: BuddySessionParams, headId: BuddySnapshotId, installed: PluginView | null): Promise<DiffBase> {
  const ownerUserId = params.principal.userId;
  if (installed === null) {
    return { kind: "empty", files: new Map() };
  }
  const installedBundle = (await ctx.readPluginBundle(params.principal, installed.id)).files;
  const last = await selectInstalledSnapshot(ctx.buddyDb, ownerUserId, params.sessionId);
  if (last !== null && last !== undefined) {
    const files = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, last);
    const stored = storedBundle(files);
    if (stored !== undefined && sameFiles(stored, installedBundle)) {
      return { kind: "installed", files };
    }
  }
  const history = forkHistory(await selectSnapshotGraph(ctx.buddyDb, ownerUserId), headId);
  if (history !== undefined && history.base.sourcePluginId === installed.id) {
    return { kind: "import", files: await selectSnapshotFiles(ctx.buddyDb, ownerUserId, history.base.id) };
  }
  return { kind: "empty", files: new Map() };
}

async function lastReply(ctx: BuddyContext, params: BuddySessionParams): Promise<string> {
  const entries = await selectLoopEntries(ctx.buddyDb, { ownerUserId: params.principal.userId, branchId: params.sessionId });
  return entries.findLast((entry) => entry.kind === "assistant")?.text ?? "";
}

// The caller's own session, read under the caller's own buddy; another user's reads as not found.
async function callerSession(ctx: BuddyContext, principal: Principal, sessionId: BuddySession["id"]): Promise<BuddySession> {
  await requireCallerAgent(ctx, principal.userId);
  const session = await selectSession(ctx.buddyDb, principal.userId, sessionId);
  if (session === undefined) {
    throw new DomainNotFoundError(notFoundIdRef("buddy_branch", sessionId));
  }
  return session;
}

export function createApprovalVerbs(ctx: BuddyContext): Pick<BuddyService, "reviewSession" | "listProposals" | "installSession"> {
  return {
    reviewSession: async (params: BuddySessionParams): Promise<BuddyApproval> => {
      const session = await callerSession(ctx, params.principal, params.sessionId);
      const head = await selectSnapshotFiles(ctx.buddyDb, params.principal.userId, session.headSnapshotId);
      const entries = await installable(ctx, head);
      const review: PluginBundleReview = await ctx.reviewPluginBundle(params.principal, zipBundle(entries));
      const base = await diffBase(ctx, params, session.headSnapshotId, review.installed);
      const pin: BuddyApprovalPin = { snapshotId: session.headSnapshotId, digest: bundleDigest(entries) };
      return { sessionId: session.id, pin, review, diffBase: base.kind, files: fileChanges(base.files, head), buddySays: await lastReply(ctx, params) };
    },

    listProposals: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddySession[]> => {
      await requireCallerAgent(ctx, principal.userId);
      const sessions = await selectSessions(ctx.buddyDb, principal.userId);
      const flags = await Promise.all(sessions.map((session) => holdsProposal(ctx.buddyDb, principal.userId, session)));
      return sessions.filter((_, index) => flags[index] === true);
    },

    installSession: async ({ principal, sessionId, pin }: InstallBuddySessionParams): Promise<PluginView> => {
      const session = await callerSession(ctx, principal, sessionId);
      if (session.headSnapshotId !== pin.snapshotId) {
        throw new DomainOperationError(BUDDY_OP_CODES.approvalStale, "your buddy changed this session after you reviewed it; review it again");
      }
      const entries = await installable(ctx, await selectSnapshotFiles(ctx.buddyDb, principal.userId, pin.snapshotId));
      if (bundleDigest(entries) !== pin.digest) {
        throw new DomainOperationError(BUDDY_OP_CODES.approvalStale, "this session's plugin is not the one you reviewed; review it again");
      }
      const view = await ctx.installPluginBundle(principal, zipBundle(entries));
      await markInstalled(ctx.buddyDb, principal.userId, { branchId: session.id, snapshotId: pin.snapshotId, at: ctx.now() });
      return view;
    },
  };
}
