// verbs: reviewSession, listProposals, installSession and applyProposals — the user's approval of what a buddy
// session built or proposed (D364).
//
// THE SCREEN RENDERS FROM THE BYTES, NEVER FROM THE BUDDY. reviewSession builds the bundle the head would install and
// hands it to the plugin domain's own funnel parse and widening rule, then adds the diff of the authored files from
// the diff base. Each proposal file is parsed with `parseBuddyProposals` and shown through its kind's host view; a file
// the schema refuses is an issue, never a card. The buddy's last reply rides beside them as plain text; nothing on the
// screen is read out of it, so a reply that leaves out an egress host cannot hide the host the manifest declares.
//
// THE PIN IS THE APPROVAL. The screen names its snapshot and each item's digest. An item applies only while the head
// still holds it with that digest, so an edit to one file stales that file and no other. What applies is read from
// the pinned snapshot, which is immutable, and parsed again there, so a head that moves after the check still cannot
// change what applies. Each kind's grant is re-read at approval through `canAgent`, and every check runs before the
// first item applies.
//
// APPROVAL CONSUMES THE FILE. An applied proposal file leaves the session in a snapshot the user authors, so a second
// review cannot apply it twice, and the buddy sees it gone on its next run. A rule is created and then enabled,
// because the approval is the user's consent; the buddy never reaches either door.
//
// THE DIFF BASE (design.md, sessions): the snapshot this session last installed while the caller's row still holds
// that snapshot's bundle; else the fork's import when the row is the plugin it forked; else the empty root.
//
// OWNER-ONLY: each verb acts for its caller's own buddy on one of the caller's sessions, so another user's session
// reads as not found, whatever the caller's role. The buddy has no door to any of them.

import type { BuddyProposalItemOf, BuddyProposalKind } from "@orb/contracts/buddy";
import { BUDDY_PROPOSAL_DEFS, isBuddyProposalPath, parseBuddyProposals } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { agentRefusalLabel } from "@orb/contracts/identity";
import type { PluginBundleReview, PluginView } from "@orb/contracts/plugin";
import { PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY } from "@orb/contracts/plugin";
import { DomainNotFoundError, DomainOperationError, notFoundIdRef } from "@orb/kit/errors";
import type { BuddySnapshotId, UserId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { builtBundle, compileWorkspace, storedBuildOutput } from "@orb/workbench";
import { BUDDY_OP_CODES } from "../contract/errors.ts";
import type {
  BuddyApplied,
  BuddyApproval,
  BuddyApprovalPin,
  BuddyDiffBase,
  BuddyFileChange,
  BuddyPinnedItem,
  BuddyPluginApproval,
  BuddyProposalCard,
} from "../contract/fork.ts";
import { BUDDY_PLUGIN_ITEM } from "../contract/fork.ts";
import type { ApplyBuddyProposalsParams, BuddySessionParams, InstallBuddySessionParams, ListBuddySessionsParams } from "../contract/params.ts";
import type { BuddyContext, BuddyService } from "../contract/service.ts";
import type { BuddySession } from "../contract/workspace.ts";
import { selectAgentGrants } from "../persistence/grants.ts";
import { selectLoopEntries } from "../persistence/loop.ts";
import { holdsProposal } from "../persistence/proposal.ts";
import {
  commitSnapshots,
  markInstalled,
  selectInstalledSnapshot,
  selectSession,
  selectSessions,
  selectSnapshotFiles,
  selectSnapshotGraph,
} from "../persistence/workspace.ts";
import { readAgentStanding, requireCallerAgent } from "../substrate/agent.ts";
import { isBundleEntry, storedBundle, zipBundle } from "../substrate/bundle.ts";
import { filesDigest, forkHistory } from "../substrate/fork.ts";
import { blobHash, sameFiles } from "../substrate/workspace.ts";

type Files = ReadonlyMap<string, Uint8Array>;

const notBundle = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.notBundle, `this session ${detail}`);
const stale = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.approvalStale, detail);
const refused = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.approvalRefused, detail);

// The message of the snapshot an approval writes when it takes the applied proposal files out of the session.
const APPLIED_COMMIT_MESSAGE = "approved proposals";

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

/** The authored files that differ between `base` and `head`, by path. Build output and proposal files are left out:
 *  the install checks the first against a fresh compile of the source shown here, and the second are their own cards. */
function fileChanges(base: Files, head: Files): readonly BuddyFileChange[] {
  const built = new Set([...storedBuildOutput(base).keys(), ...storedBuildOutput(head).keys()]);
  const paths = [...new Set([...base.keys(), ...head.keys()])].filter((path) => !(built.has(path) || isBuddyProposalPath(path))).toSorted();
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

/** The session's proposal files as text, with a file that is not UTF-8 named as an issue. */
function proposalTexts(files: Files): { readonly texts: ReadonlyMap<string, string>; readonly issues: readonly string[] } {
  const texts = new Map<string, string>();
  const issues: string[] = [];
  for (const [path, bytes] of files) {
    if (!isBuddyProposalPath(path)) {
      continue;
    }
    const text = textOf(bytes);
    if (text === null) {
      issues.push(`${path}: not UTF-8 text`);
    } else {
      texts.set(path, text);
    }
  }
  return { texts, issues };
}

type ItemOf<K extends BuddyProposalKind> = { readonly [P in BuddyProposalKind]: BuddyProposalItemOf<P> }[K];
type CardBuilders = { readonly [K in BuddyProposalKind]: (item: BuddyProposalItemOf<K>, digest: string) => Promise<BuddyProposalCard> };

// One row per kind, so each card is built at its own kind; a kind added to BUDDY_PROPOSAL_KINDS fails tsc here.
const cardBuilders = (ctx: BuddyContext, principal: Principal): CardBuilders => ({
  rule: async (item, digest) => ({ kind: item.kind, path: item.path, digest, view: await ctx.proposalOps.rule.view(principal, item.value) }),
  settings: async (item, digest) => ({ kind: item.kind, path: item.path, digest, view: await ctx.proposalOps.settings.view(principal, item.value) }),
  connection: async (item, digest) => ({ kind: item.kind, path: item.path, digest, view: await ctx.proposalOps.connection.view(principal, item.value) }),
});

const cardOf = <K extends BuddyProposalKind>(builders: CardBuilders, item: ItemOf<K>, digest: string): Promise<BuddyProposalCard> =>
  builders[item.kind](item, digest);

const applyItem = <K extends BuddyProposalKind>(ctx: BuddyContext, params: ApplyBuddyProposalsParams, item: ItemOf<K>): Promise<void> =>
  ctx.proposalOps[item.kind].apply(params.principal, item.value, params.timeZone);

/** The plugin half of a review, or `null` for a head with no manifest. */
async function pluginApproval(ctx: BuddyContext, params: BuddySessionParams, session: BuddySession, head: Files): Promise<BuddyPluginApproval | null> {
  if (!head.has(PLUGIN_MANIFEST_ENTRY)) {
    return null;
  }
  const entries = await installable(ctx, head);
  const review: PluginBundleReview = await ctx.reviewPluginBundle(params.principal, zipBundle(entries));
  const base = await diffBase(ctx, params, session.headSnapshotId, review.installed);
  const pin: BuddyApprovalPin = { snapshotId: session.headSnapshotId, digest: bundleDigest(entries) };
  return { pin, review, diffBase: base.kind, files: fileChanges(base.files, head) };
}

/** Every requested item, each still in the head with its pinned digest. */
async function checkedItems(ctx: BuddyContext, params: ApplyBuddyProposalsParams, head: Files, pinned: Files): Promise<readonly BuddyPinnedItem[]> {
  const byPath = new Map(params.pin.items.map((item) => [item.path, item]));
  const checked: BuddyPinnedItem[] = [];
  for (const path of new Set(params.items)) {
    const item = byPath.get(path);
    if (item === undefined) {
      throw stale(`${path} is not on the screen you reviewed; review it again`);
    }
    if (path === BUDDY_PLUGIN_ITEM) {
      if (bundleDigest(await installable(ctx, pinned)) !== item.digest || bundleDigest(await installable(ctx, head)) !== item.digest) {
        throw stale("this session's plugin is not the one you reviewed; review it again");
      }
    } else {
      const now = head.get(path);
      const then = pinned.get(path);
      if (now === undefined || then === undefined || blobHash(now) !== item.digest || blobHash(then) !== item.digest) {
        throw stale(`your buddy changed ${path} after you reviewed it; review it again`);
      }
    }
    checked.push(item);
  }
  return checked;
}

// Take the applied proposal files out of the session's current head, in one snapshot the user authors.
async function consumeProposals(ctx: BuddyContext, params: ApplyBuddyProposalsParams, agentUserId: UserId, paths: readonly string[]): Promise<void> {
  if (paths.length === 0) {
    return;
  }
  const ownerUserId = params.principal.userId;
  const session = await callerSession(ctx, params.principal, params.sessionId);
  const head = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
  const removed = new Set(paths);
  const files = new Map([...head].filter(([path]) => !removed.has(path)).map(([path, bytes]) => [path, blobHash(bytes)]));
  await commitSnapshots(ctx.buddyDb, { ownerUserId, agentUserId }, session.id, [
    {
      id: ctx.idSource.typeId(ID_PREFIX.buddySnapshot),
      parentId: session.headSnapshotId,
      message: APPLIED_COMMIT_MESSAGE,
      authorUserId: ownerUserId,
      files,
      blobs: new Map(),
      at: ctx.now(),
    },
  ]);
}

export function createApprovalVerbs(ctx: BuddyContext): Pick<BuddyService, "reviewSession" | "listProposals" | "installSession" | "applyProposals"> {
  return {
    reviewSession: async (params: BuddySessionParams): Promise<BuddyApproval> => {
      const session = await callerSession(ctx, params.principal, params.sessionId);
      const head = await selectSnapshotFiles(ctx.buddyDb, params.principal.userId, session.headSnapshotId);
      const { texts, issues: textIssues } = proposalTexts(head);
      const plugin = await pluginApproval(ctx, params, session, head);
      if (plugin === null && texts.size === 0 && textIssues.length === 0) {
        throw notBundle(`holds no ${PLUGIN_MANIFEST_ENTRY} and no proposal to review`);
      }
      const { items, issues } = parseBuddyProposals(texts);
      const builders = cardBuilders(ctx, params.principal);
      const proposals: BuddyProposalCard[] = [];
      for (const item of items) {
        const bytes = head.get(item.path);
        if (bytes !== undefined) {
          proposals.push(await cardOf(builders, item, blobHash(bytes)));
        }
      }
      const pinned: BuddyPinnedItem[] = [
        ...(plugin === null ? [] : [{ path: BUDDY_PLUGIN_ITEM, digest: plugin.pin.digest }]),
        ...proposals.map((card) => ({ path: card.path, digest: card.digest })),
      ];
      return {
        sessionId: session.id,
        pin: { snapshotId: session.headSnapshotId, items: pinned },
        plugin,
        proposals,
        issues: [...textIssues, ...issues],
        buddySays: await lastReply(ctx, params),
      };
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
        throw stale("your buddy changed this session after you reviewed it; review it again");
      }
      const entries = await installable(ctx, await selectSnapshotFiles(ctx.buddyDb, principal.userId, pin.snapshotId));
      if (bundleDigest(entries) !== pin.digest) {
        throw stale("this session's plugin is not the one you reviewed; review it again");
      }
      const view = await ctx.installPluginBundle(principal, zipBundle(entries));
      await markInstalled(ctx.buddyDb, principal.userId, { branchId: session.id, snapshotId: pin.snapshotId, at: ctx.now() });
      return view;
    },

    applyProposals: async (params: ApplyBuddyProposalsParams): Promise<BuddyApplied> => {
      const { principal } = params;
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      const session = await callerSession(ctx, principal, params.sessionId);
      const head = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
      const pinned = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, params.pin.snapshotId);
      const checked = await checkedItems(ctx, params, head, pinned);

      const proposalPaths = checked.map((item) => item.path).filter((path) => path !== BUDDY_PLUGIN_ITEM);
      const { items, issues } = parseBuddyProposals(
        proposalTexts(
          new Map(
            proposalPaths.flatMap((path) => {
              const bytes = pinned.get(path);
              return bytes === undefined ? [] : [[path, bytes] as const];
            }),
          ),
        ).texts,
      );
      if (issues.length > 0 || items.length !== proposalPaths.length) {
        throw refused(`your buddy's proposal no longer passes its check:\n${issues.join("\n")}`);
      }
      const standing = await readAgentStanding(ctx, agentUserId, ownerUserId, selectAgentGrants(ctx.db, agentUserId));
      for (const kind of new Set(items.map((item) => item.kind))) {
        const action = BUDDY_PROPOSAL_DEFS[kind].action;
        const verdict = ctx.canAgent(standing, action);
        if (!verdict.allowed) {
          throw refused(agentRefusalLabel(verdict.refusal, action));
        }
      }

      let plugin: PluginView | null = null;
      if (checked.some((item) => item.path === BUDDY_PLUGIN_ITEM)) {
        plugin = await ctx.installPluginBundle(principal, zipBundle(await installable(ctx, pinned)));
        await markInstalled(ctx.buddyDb, ownerUserId, { branchId: session.id, snapshotId: params.pin.snapshotId, at: ctx.now() });
      }
      const applied: string[] = [];
      try {
        for (const item of items) {
          await applyItem(ctx, params, item);
          applied.push(item.path);
        }
      } finally {
        await consumeProposals(ctx, params, agentUserId, applied);
      }
      return { plugin, applied: [...(plugin === null ? [] : [BUDDY_PLUGIN_ITEM]), ...applied] };
    },
  };
}
