// The Den's rail state: what the user's buddy is doing, read from `buddy.status`. A running build breathes, and a question
// or any change waiting for approval wears the attention mark: the inbox's own count, the sessions with proposals plus the
// drafts. A sleeping buddy is named and wears nothing. The buddy has no bus room, so the read refreshes on its own only
// while a build runs; a send or an answer refetches it through the buddy path's invalidation, and the question or the
// result that ends a build lands on the next poll.

import { useQuery } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import type { Trpc } from "#data";
import { useTRPC } from "#data";
import type { RailMark, RailStatus } from "#state";
import { DEN_RAIL_NAMES, denRailWaitingName } from "../lib/buddy-copy.ts";

type BuddyActivity = inferOutput<Trpc["buddy"]["status"]>["activity"];

const DEN_RAIL_MARKS = { idle: null, working: "busy", asking: "attention", asleep: null } as const satisfies Record<BuddyActivity, RailMark | null>;

// How often a running build's status is read again, so its end reaches the rail without the Den open.
const WORKING_POLL_MS = 5000;

/** The Den section's `rail.useStatus`. A buddy that is not hatched is idle: it has nothing to show. */
export function useDenRailStatus(): RailStatus {
  const trpc = useTRPC();
  const status = useQuery({
    ...trpc.buddy.status.queryOptions(),
    refetchInterval: (query): number | false => (query.state.data?.activity === "working" ? WORKING_POLL_MS : false),
  }).data;
  const hatched = status?.hatched === true;
  const { data: proposals } = useQuery({ ...trpc.buddy.listProposals.queryOptions(), enabled: hatched });
  const { data: review } = useQuery({ ...trpc.buddy.reviewDrafts.queryOptions(), enabled: hatched });
  const waiting = (proposals?.length ?? 0) + (review?.drafts.length ?? 0);
  const activity: BuddyActivity = status?.hatched === true ? status.activity : "idle";
  if (activity !== "asking" && waiting > 0) {
    return { mark: "attention", name: denRailWaitingName(waiting) };
  }
  return { mark: DEN_RAIL_MARKS[activity], name: DEN_RAIL_NAMES[activity] };
}
