// The session the Den is on and where its newest build stands. The content, the familiar's band and the Workshop tab are
// separate shell subtrees, so each reads this from the same cached queries rather than from a parent. With no session
// picked the Den is on the newest one; a picked session that is gone (deleted elsewhere) falls back the same way.

import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { useSuspenseQuery, useTRPC } from "#data";
import { useDenSubject } from "#state";
import type { BuddyBuildRow, BuildState } from "../lib/den-model.ts";
import { buildState, isBuildActive, sessionBuild } from "../lib/den-model.ts";

export type BuddySession = inferOutput<Trpc["buddy"]["listSessions"]>[number];

/** Every session, newest first. */
export function useDenSessions(): readonly BuddySession[] {
  const trpc = useTRPC();
  const { data } = useSuspenseQuery(trpc.buddy.listSessions.queryOptions());
  return data.toSorted((a, b) => b.updatedAt - a.updatedAt);
}

/** The session the Den is on: the picked one, else the newest; `null` with no session at all. */
export function useDenSessionId(): BuddyBranchId | null {
  const subject = useDenSubject();
  const sessions = useDenSessions();
  const picked = subject?.kind === "session" ? sessions.find((entry) => entry.id === subject.sessionId) : undefined;
  return (picked ?? sessions[0])?.id ?? null;
}

export interface DenSessionBuild {
  readonly build: BuddyBuildRow | null;
  readonly state: BuildState;
  /** A build holds the session: sending waits. */
  readonly busy: boolean;
  readonly proposalWaiting: boolean;
  /** The server holds a turn on the user's answer, stored step or not. */
  readonly asking: boolean;
  /** A running build holds that turn: only a running build waits on an ask. A queued one has not asked yet, and a
   *  cancelling one abandons the question it holds. */
  readonly held: boolean;
}

export function useDenSessionBuild(sessionId: BuddyBranchId): DenSessionBuild {
  const trpc = useTRPC();
  const { data: builds } = useSuspenseQuery(trpc.workloads.list.queryOptions({ kind: BUDDY_BUILD_WORKLOAD_KIND }));
  const { data: proposals } = useSuspenseQuery(trpc.buddy.listProposals.queryOptions());
  const build = sessionBuild(builds, sessionId);
  const proposalWaiting = proposals.some((entry) => entry.id === sessionId);
  const asking = useDenSessions().find((entry) => entry.id === sessionId)?.asking ?? false;
  const held = build?.status === "running";
  return {
    build,
    state: buildState(build, { proposal: proposalWaiting, asking }),
    busy: build !== null && isBuildActive(build),
    proposalWaiting,
    asking,
    held,
  };
}
