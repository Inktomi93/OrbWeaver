// domain/buddy/substrate/history — one run's view of its session's history (D365): the port the workbench's `git`
// command reaches for commit, log, branch and checkout, and the head it moves. Every read and write names the
// caller's own user id (the store is scoped to the owner), so a snapshot id or session name of another user answers
// as unknown and returns no files.

import type { BuddySnapshotKind } from "@orb/contracts/buddy";
import { BUDDY_SESSION_NAME_MAX } from "@orb/contracts/buddy";
import type { BuddySnapshotId, UserId } from "@orb/kit/ids";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import type { GitAnswer, WorkbenchGit } from "@orb/workbench";
import type { BuddyContext } from "../contract/service.ts";
import type { BuddyBranchStart, BuddySession, BuddySessionStore } from "../contract/workspace.ts";
import { blobHash, sameFiles, workspaceFullRefusal } from "./workspace.ts";

/** The most entries `git log` prints. */
const LOG_ENTRIES_MAX = 50;

const answered = (stdout: string): GitAnswer => ({ stdout, stderr: "", exitCode: 0 });
const refused = (text: string): GitAnswer => ({ stdout: "", stderr: `git: ${text}\n`, exitCode: 1 });

// A write past a workspace cap answers the script as git's refusal; any other failure stays a host fault.
function refusedPastCap(error: unknown): GitAnswer {
  const refusal = workspaceFullRefusal(error);
  if (refusal === undefined) {
    throw error;
  }
  return refused(refusal);
}

export interface SessionHistory {
  readonly git: WorkbenchGit;
  /** Commit `files` on the session's branch unless they equal the head; the end of a run calls it once. */
  readonly commitIfChanged: (
    files: ReadonlyMap<string, Uint8Array>,
    change: { readonly message: string; readonly kind: BuddySnapshotKind },
  ) => Promise<BuddySnapshotId | undefined>;
}

/** `start` is the session as the run was seeded: its branch and the head snapshot's files. */
export function createSessionHistory(
  ctx: Pick<BuddyContext, "idSource" | "now">,
  store: BuddySessionStore,
  agentUserId: UserId,
  start: { readonly session: BuddySession; readonly files: ReadonlyMap<string, Uint8Array> },
): SessionHistory {
  const { session } = start;
  let head = { id: session.headSnapshotId, files: start.files };

  const commitIfChanged = async (
    files: ReadonlyMap<string, Uint8Array>,
    { message, kind }: { readonly message: string; readonly kind: BuddySnapshotKind },
  ): Promise<BuddySnapshotId | undefined> => {
    if (sameFiles(files, head.files)) {
      return undefined;
    }
    const id = ctx.idSource.typeId(ID_PREFIX.buddySnapshot);
    const entries = [...files].map(([path, bytes]) => ({ path, bytes, hash: blobHash(bytes) }));
    await store.commit({
      id,
      parentId: head.id,
      message,
      kind,
      authorUserId: agentUserId,
      files: new Map(entries.map(({ path, hash }) => [path, hash])),
      blobs: new Map(entries.map(({ hash, bytes }) => [hash, bytes])),
      at: ctx.now(),
    });
    head = { id, files };
    return id;
  };

  const log = async (): Promise<GitAnswer> => {
    const rows: string[] = [];
    let at: BuddySnapshotId | null = head.id;
    while (at !== null && rows.length < LOG_ENTRIES_MAX) {
      const snapshot = await store.snapshot(at);
      if (snapshot === undefined) {
        break;
      }
      rows.push(`${snapshot.id} ${snapshot.message}\n`);
      at = snapshot.parentId;
    }
    return answered(rows.join(""));
  };

  const branch = async (raw: string | undefined): Promise<GitAnswer> => {
    if (raw === undefined) {
      const sessions = await store.sessions();
      return answered(sessions.map((listed) => `${listed.id === session.id ? "*" : " "} ${listed.name}\n`).join(""));
    }
    const name = raw.trim();
    if (name === "" || name.length > BUDDY_SESSION_NAME_MAX) {
      return refused(`a session name is 1 to ${String(BUDDY_SESSION_NAME_MAX)} characters`);
    }
    let started: BuddyBranchStart;
    try {
      started = await store.startBranch({ id: ctx.idSource.typeId(ID_PREFIX.buddyBranch), name, headSnapshotId: head.id, at: ctx.now() });
    } catch (error) {
      return refusedPastCap(error);
    }
    return started === "taken" ? refused(`a session named '${name}' already exists`) : answered(`started session '${name}' at ${head.id}\n`);
  };

  // A ref is one of the caller's snapshot ids, or the name of one of the caller's sessions.
  const checkout = async (ref: string): Promise<GitAnswer> => {
    const id = typeIdSchema(ID_PREFIX.buddySnapshot).safeParse(ref);
    const snapshot = id.success ? await store.snapshot(id.data) : undefined;
    const target = snapshot?.id ?? (await store.sessions()).find(({ name }) => name === ref)?.headSnapshotId;
    if (target === undefined) {
      return refused(`no snapshot or session named '${ref}'`);
    }
    const files = await store.files(target);
    return { ...answered(`checked out ${target} into /work\n`), files };
  };

  return {
    commitIfChanged,
    git: {
      commit: async (files, message, signal): Promise<GitAnswer> => {
        // A commit the run's end overtook writes nothing: a stopped run commits nothing, and a finished run never has a
        // commit open when its closing commit starts.
        if (signal.aborted) {
          return refused("the run ended before this commit");
        }
        // A script's own `git commit` is a run's work.
        let id: BuddySnapshotId | undefined;
        try {
          id = await commitIfChanged(files, { message, kind: "run" });
        } catch (error) {
          return refusedPastCap(error);
        }
        return id === undefined ? refused("nothing to commit") : answered(`[${session.name} ${id}] ${message}\n`);
      },
      log,
      branch,
      checkout,
    },
  };
}
