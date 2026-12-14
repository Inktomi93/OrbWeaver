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
// that snapshot's bundle; else the fork's import while the row is the plugin it forked and still holds the import; else,
// when the row holds neither, the row's own bundle (`outside`: the plugin changed outside the buddy, and approving
// overwrites that change); else, with no row, the empty root.
//
// THE PIN NAMES THE INSTALL TOO. The plugin pin carries the digest of the row's bundle as the screen showed it, so a
// change to the install after the review, inside or outside the buddy, stales the approval instead of overwriting an
// edit the user never saw on the screen.
//
// THE ID PICKS THE UPGRADE TARGET, AND THE FAMILIAR WRITES THE ID. A bundle whose manifest reuses an installed plugin's id
// under another name would replace that plugin and keep its grants and data while the screen named something new. The
// review carries the refusal beside the plugin's own row, and both install doors refuse it through
// `requireInstallAsReviewed`. A bundle that keeps the installed name is an ordinary update. Refused rather than flagged:
// a flag is one line a user can miss, and the only case a refusal costs is renaming a plugin through the familiar.
//
// OWNER-ONLY: each verb acts for its caller's own buddy on one of the caller's sessions, so another user's session
// reads as not found, whatever the caller's role. The buddy has no door to any of them.

import { isUtf8 } from "node:buffer";

import { isBuddyProposalPath, parseBuddyProposals } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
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
import type {
  ApplyBuddyProposalsParams,
  BuddyReviewSessionParams,
  BuddySessionParams,
  DiscardBuddyProposalsParams,
  InstallBuddySessionParams,
  ListBuddySessionsParams,
} from "../contract/params.ts";
import type { BuddyContext, BuddyService, RecordHostEvent } from "../contract/service.ts";
import { POOL_VOICE } from "../contract/service.ts";
import type { BuddyProposalAnswer, BuddySession } from "../contract/workspace.ts";
import { BUDDY_PROPOSAL_ANSWER_MESSAGES } from "../contract/workspace.ts";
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
import { requireCallerAgent } from "../substrate/agent.ts";
import { isBundleEntry, manifestIdentityOf, manifestNameOf, storedBundle, zipBundle } from "../substrate/bundle.ts";
import { throwIfCancelled } from "../substrate/cancellation.ts";
import { filesDigest, forkHistory } from "../substrate/fork.ts";
import { BUDDY_PLUGIN_ITEM } from "../substrate/index.ts";
import { applyItem, approvalRefused, cardBuilders, cardOf, holdsInstallOf, humanReach, requireKindGrants } from "../substrate/proposals.ts";
import { blobHash, sameFiles } from "../substrate/workspace.ts";

type Files = ReadonlyMap<string, Uint8Array>;

const notBundle = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.notBundle, `this session ${detail}`);
const stale = (detail: string): DomainOperationError => new DomainOperationError(BUDDY_OP_CODES.approvalStale, detail);

/** The head's bundle entries: its own `main.js` as it stands, or else its build output while that output is current. */
async function installable(ctx: BuddyContext, head: Files, signal: AbortSignal): Promise<Files> {
  if (!head.has(PLUGIN_MANIFEST_ENTRY)) {
    throw notBundle(`holds no ${PLUGIN_MANIFEST_ENTRY} to install; build the plugin first`);
  }
  if (head.has(PLUGIN_MAIN_ENTRY)) {
    return new Map([...head].filter(([path]) => isBundleEntry(path)));
  }
  // The caller's request owns the compile: the checker's deadline still bounds it, and a caller who left stops it.
  let compiled: Awaited<ReturnType<typeof compileWorkspace>>;
  try {
    compiled = await compileWorkspace(head, (await ctx.readMounts()).sdk, signal);
  } catch (err) {
    throwIfCancelled(signal, err);
    throw err;
  }
  if (compiled.kind === "failed") {
    throw notBundle(`does not compile, so it has no build to install:\n${compiled.answer.stderr}${compiled.answer.stdout}`);
  }
  if (!sameFiles(storedBuildOutput(head), compiled.outputs)) {
    throw notBundle("holds no build of its current source; build it first");
  }
  return builtBundle(head, compiled.outputs);
}

const bundleDigest = (entries: Files): string => filesDigest(new Map([...entries].map(([path, bytes]) => [path, blobHash(bytes)])));

const utf8 = new TextDecoder();

// Bytes that are not UTF-8 have no text to show.
function textOf(bytes: Uint8Array | undefined): string | null {
  return bytes !== undefined && isUtf8(bytes) ? utf8.decode(bytes) : null;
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

type InstalledRow = NonNullable<Awaited<ReturnType<BuddyContext["readInstalledBundle"]>>>;

/** The caller's install with the slug `entries` name, or `null` when the caller holds none. */
async function installedRow(ctx: BuddyContext, principal: Principal, entries: Files): Promise<InstalledRow | null> {
  const identity = manifestIdentityOf(entries.get(PLUGIN_MANIFEST_ENTRY));
  return identity === undefined ? null : await ctx.readInstalledBundle(principal, identity.id);
}

/** Why the install doors refuse `entries` over `row`, or `null` when they take it: the bundle names the installed
 *  plugin's id under another name. The familiar writes the id, so a bundle it names as something new would otherwise
 *  upgrade the user's plugin of that id, which keeps that plugin's grants and data. */
function renamedUpgradeRefusal(entries: Files, row: InstalledRow | null): string | null {
  if (row === null) {
    return null;
  }
  const name = manifestNameOf(entries.get(PLUGIN_MANIFEST_ENTRY));
  return name === row.name
    ? null
    : `this plugin uses the id of your installed plugin "${row.name}" ${row.version} under the name "${name ?? ""}", so installing it would replace "${row.name}"; ask your familiar to give it its own id, or to keep the name "${row.name}"`;
}

async function diffBase(ctx: BuddyContext, params: BuddySessionParams, headId: BuddySnapshotId, row: InstalledRow | null): Promise<DiffBase> {
  const ownerUserId = params.principal.userId;
  if (row === null) {
    return { kind: "empty", files: new Map() };
  }
  const last = await selectInstalledSnapshot(ctx.buddyDb, ownerUserId, params.sessionId);
  if (last !== null && last !== undefined) {
    const files = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, last);
    const stored = storedBundle(files);
    if (stored !== undefined && sameFiles(stored, row.files)) {
      return { kind: "installed", files };
    }
  }
  const history = forkHistory(await selectSnapshotGraph(ctx.buddyDb, ownerUserId), headId);
  if (history !== undefined && history.base.sourcePluginId === row.pluginId) {
    const files = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, history.base.id);
    if (sameFiles(files, row.files)) {
      return { kind: "import", files };
    }
  }
  return { kind: "outside", files: row.files };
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

/** The plugin half of a review, or `null` for a head with no manifest. */
async function pluginApproval(ctx: BuddyContext, params: BuddyReviewSessionParams, session: BuddySession, head: Files): Promise<BuddyPluginApproval | null> {
  if (!head.has(PLUGIN_MANIFEST_ENTRY)) {
    return null;
  }
  const entries = await installable(ctx, head, params.signal);
  const review: PluginBundleReview = await ctx.reviewPluginBundle(params.principal, zipBundle(entries));
  const row = await installedRow(ctx, params.principal, entries);
  const base = await diffBase(ctx, params, session.headSnapshotId, row);
  const pin: BuddyApprovalPin = {
    snapshotId: session.headSnapshotId,
    digest: bundleDigest(entries),
    installedDigest: row === null ? null : bundleDigest(row.files),
  };
  const record = await selectLoopEntries(ctx.buddyDb, { ownerUserId: params.principal.userId, branchId: params.sessionId });
  const testRun = record.some((entry) => entry.kind === "tool" && entry.ran.includes("run"));
  return { pin, review, diffBase: base.kind, files: fileChanges(base.files, head), refusal: renamedUpgradeRefusal(entries, row), testRun };
}

/** Every requested item, each still in the head with its pinned digest. */
async function checkedItems(ctx: BuddyContext, params: DiscardBuddyProposalsParams, head: Files, pinned: Files): Promise<readonly BuddyPinnedItem[]> {
  const byPath = new Map(params.pin.items.map((item) => [item.path, item]));
  const checked: BuddyPinnedItem[] = [];
  for (const path of new Set(params.items)) {
    const item = byPath.get(path);
    if (item === undefined) {
      throw stale(`${path} is not on the screen you reviewed; review it again`);
    }
    if (path === BUDDY_PLUGIN_ITEM) {
      const entries = await installable(ctx, pinned, params.signal);
      if (bundleDigest(entries) !== item.digest || bundleDigest(await installable(ctx, head, params.signal)) !== item.digest) {
        throw stale("this session's plugin is not the one you reviewed; review it again");
      }
      await requireInstallAsReviewed(ctx, params.principal, entries, params.pin.installedDigest);
    } else {
      const now = head.get(path);
      const then = pinned.get(path);
      if (now === undefined || then === undefined || blobHash(now) !== item.digest || blobHash(then) !== item.digest) {
        throw stale(`your familiar changed ${path} after you reviewed it; review it again`);
      }
    }
    checked.push(item);
  }
  return checked;
}

// The caller's install still holds the bundle the screen showed, or still holds none, and the bundle does not take over
// an installed plugin under another name.
async function requireInstallAsReviewed(ctx: BuddyContext, principal: Principal, entries: Files, reviewed: string | null): Promise<void> {
  const row = await installedRow(ctx, principal, entries);
  if ((row === null ? null : bundleDigest(row.files)) !== reviewed) {
    throw stale("your installed plugin changed after you reviewed this; review it again");
  }
  const refusal = renamedUpgradeRefusal(entries, row);
  if (refusal !== null) {
    throw approvalRefused(refusal);
  }
}

// Take the answered proposal files out of the session's current head, in one snapshot the user authors.
async function consumeProposals(
  ctx: BuddyContext,
  params: DiscardBuddyProposalsParams,
  agentUserId: UserId,
  answered: { readonly paths: readonly string[]; readonly answer: BuddyProposalAnswer },
): Promise<void> {
  if (answered.paths.length === 0) {
    return;
  }
  const ownerUserId = params.principal.userId;
  const session = await callerSession(ctx, params.principal, params.sessionId);
  const head = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
  const removed = new Set(answered.paths);
  const files = new Map([...head].filter(([path]) => !removed.has(path)).map(([path, bytes]) => [path, blobHash(bytes)]));
  await commitSnapshots(ctx.buddyDb, { ownerUserId, agentUserId }, { id: session.id, from: session.headSnapshotId }, [
    {
      id: ctx.idSource.typeId(ID_PREFIX.buddySnapshot),
      parentId: session.headSnapshotId,
      message: BUDDY_PROPOSAL_ANSWER_MESSAGES[answered.answer],
      kind: answered.answer === "applied" ? "apply" : "discard",
      authorUserId: ownerUserId,
      files,
      blobs: new Map(),
      at: ctx.now(),
    },
  ]);
}

// Install and enable: the plugin starts on the reach the install read back from the approved bundle, never a reach the
// caller names. One that does not start stays installed and off, and the user hears the activation's own error instead
// of a success.
async function enabledAsApproved(ctx: BuddyContext, principal: Principal, installed: PluginView): Promise<PluginView> {
  const outcome = await ctx.enableInstalledPlugin(principal, installed);
  if (!outcome.ok) {
    throw new DomainOperationError(BUDDY_OP_CODES.notEnabled, `your plugin is installed but did not start: ${outcome.error}; it stays off`);
  }
  return outcome.view;
}

export function createApprovalVerbs(
  ctx: BuddyContext,
  react: RecordHostEvent,
): Pick<BuddyService, "reviewSession" | "listProposals" | "installSession" | "applyProposals" | "discardProposals"> {
  return {
    reviewSession: async (params: BuddyReviewSessionParams): Promise<BuddyApproval> => {
      const session = await callerSession(ctx, params.principal, params.sessionId);
      const head = await selectSnapshotFiles(ctx.buddyDb, params.principal.userId, session.headSnapshotId);
      const { texts, issues: textIssues } = proposalTexts(head);
      const plugin = await pluginApproval(ctx, params, session, head);
      if (plugin === null && texts.size === 0 && textIssues.length === 0) {
        throw notBundle(`holds no ${PLUGIN_MANIFEST_ENTRY} and no proposal to review`);
      }
      const { items, issues } = parseBuddyProposals(texts, humanReach(ctx, params.principal));
      const builders = cardBuilders(ctx, params.principal);
      const proposals: BuddyProposalCard[] = [];
      const viewIssues: string[] = [];
      for (const item of items) {
        const bytes = head.get(item.path);
        if (bytes !== undefined) {
          const shown = await cardOf(builders, item, blobHash(bytes));
          if ("card" in shown) {
            proposals.push(shown.card);
          } else {
            viewIssues.push(...shown.issues);
          }
        }
      }
      const pinned: BuddyPinnedItem[] = [
        ...(plugin === null ? [] : [{ path: BUDDY_PLUGIN_ITEM, digest: plugin.pin.digest }]),
        ...proposals.map((card) => ({ path: card.path, digest: card.digest })),
      ];
      return {
        sessionId: session.id,
        pin: { snapshotId: session.headSnapshotId, items: pinned, installedDigest: plugin?.pin.installedDigest ?? null },
        plugin,
        proposals,
        issues: [...textIssues, ...issues, ...viewIssues],
        buddySays: await lastReply(ctx, params),
      };
    },

    listProposals: async ({ principal }: ListBuddySessionsParams): Promise<readonly BuddySession[]> => {
      await requireCallerAgent(ctx, principal.userId);
      const sessions = await selectSessions(ctx.buddyDb, principal.userId);
      const flags = await Promise.all(sessions.map((session) => holdsProposal(ctx.buddyDb, principal.userId, session, holdsInstallOf(ctx, principal))));
      return sessions.filter((_, index) => flags[index] === true);
    },

    installSession: async ({ principal, sessionId, pin, enable, signal }: InstallBuddySessionParams): Promise<PluginView> => {
      const session = await callerSession(ctx, principal, sessionId);
      if (session.headSnapshotId !== pin.snapshotId) {
        throw stale("your familiar changed this session after you reviewed it; review it again");
      }
      const entries = await installable(ctx, await selectSnapshotFiles(ctx.buddyDb, principal.userId, pin.snapshotId), signal);
      if (bundleDigest(entries) !== pin.digest) {
        throw stale("this session's plugin is not the one you reviewed; review it again");
      }
      await requireInstallAsReviewed(ctx, principal, entries, pin.installedDigest);
      const view = await ctx.installPluginBundle(principal, zipBundle(entries));
      const agentUserId = await ctx.findAgentPrincipal(principal.userId);
      if (agentUserId !== null) {
        await react({ ownerUserId: principal.userId, agentUserId }, { event: "plugin-approved", record: pin.snapshotId }, POOL_VOICE);
      }
      await markInstalled(ctx.buddyDb, principal.userId, { branchId: session.id, snapshotId: pin.snapshotId, at: ctx.now() });
      return enable ? await enabledAsApproved(ctx, principal, view) : view;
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
        humanReach(ctx, principal),
      );
      if (items.length !== proposalPaths.length) {
        throw approvalRefused(`your familiar's proposal no longer passes its check:\n${issues.join("\n")}`);
      }
      await requireKindGrants(
        ctx,
        { agentUserId, ownerUserId, grants: selectAgentGrants(ctx.db, agentUserId) },
        items.map((item) => item.kind),
      );

      let plugin: PluginView | null = null;
      if (checked.some((item) => item.path === BUDDY_PLUGIN_ITEM)) {
        plugin = await ctx.installPluginBundle(principal, zipBundle(await installable(ctx, pinned, params.signal)));
        await markInstalled(ctx.buddyDb, ownerUserId, { branchId: session.id, snapshotId: params.pin.snapshotId, at: ctx.now() });
      }
      const applied: string[] = [];
      try {
        for (const item of items) {
          await applyItem(ctx, principal, params.timeZone, item);
          applied.push(item.path);
        }
      } finally {
        await consumeProposals(ctx, params, agentUserId, { paths: applied, answer: "applied" });
      }
      return { plugin, applied: [...(plugin === null ? [] : [BUDDY_PLUGIN_ITEM]), ...applied] };
    },

    discardProposals: async (params: DiscardBuddyProposalsParams): Promise<void> => {
      const { principal } = params;
      const ownerUserId = principal.userId;
      const agentUserId = await requireCallerAgent(ctx, ownerUserId);
      if (params.items.includes(BUDDY_PLUGIN_ITEM)) {
        throw approvalRefused("a plugin is installed or left in the session; it is not turned down here");
      }
      const session = await callerSession(ctx, principal, params.sessionId);
      const head = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, session.headSnapshotId);
      const pinned = await selectSnapshotFiles(ctx.buddyDb, ownerUserId, params.pin.snapshotId);
      const checked = await checkedItems(ctx, params, head, pinned);
      await consumeProposals(ctx, params, agentUserId, { paths: checked.map((item) => item.path), answer: "turned-down" });
    },
  };
}
