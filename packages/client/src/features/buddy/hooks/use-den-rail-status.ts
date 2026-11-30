// The Den's rail state: what the user's buddy is doing, read from `buddy.status`. A running build breathes, and a question
// or any change waiting for approval wears the attention mark: the inbox's own count, the sessions with proposals plus the
// drafts. A sleeping buddy is named and wears nothing, and a switched-off buddy is not asked at all. The buddy has no bus
// room, so the read refreshes on its own only while a build runs; a send or an answer refetches it through the buddy
// path's invalidation, the question or the result that ends a build lands on the next poll, and each change of activity
// reads the waiting items again.

import { useQuery } from "@tanstack/react-query";
import type { inferOutput } from "@trpc/tanstack-react-query";
import { useEffect, useRef } from "react";
import type { Trpc } from "#data";
import { useInvalidation, useTRPC } from "#data";
import type { RailMark, RailStatus } from "#state";
import { DEN_RAIL_NAMES, denRailWaitingName } from "../lib/buddy-copy.ts";

type BuddyActivity = inferOutput<Trpc["buddy"]["status"]>["activity"];

const DEN_RAIL_MARKS = { idle: null, working: "busy", asking: "attention", asleep: null } as const satisfies Record<BuddyActivity, RailMark | null>;

// How often a running build's status is read again, so its end reaches the rail without the Den open.
const WORKING_POLL_MS = 5000;

/** The Den section's `rail.useStatus`. A buddy that is not hatched is idle: it has nothing to show. */
export function useDenRailStatus(): RailStatus {
  const trpc = useTRPC();
  const invalidation = useInvalidation();
  const status = useQuery({
    ...trpc.buddy.status.queryOptions(),
    refetchInterval: (query): number | false => (query.state.data?.activity === "working" ? WORKING_POLL_MS : false),
  }).data;
  // A switched-off buddy refuses both reads, so they are asked only while it is on.
  const usable = status?.hatched === true && status.on;
  const { data: proposals } = useQuery({ ...trpc.buddy.listProposals.queryOptions(), enabled: usable });
  const { data: review } = useQuery({ ...trpc.buddy.reviewDrafts.queryOptions(), enabled: usable });
  const waiting = (proposals?.length ?? 0) + (review?.drafts.length ?? 0);
  const activity: BuddyActivity = status?.hatched === true ? status.activity : "idle";
  // A build's proposals and the drafts the buddy writes land while its activity moves, and nothing outside the Den hears
  // the build's room, so each change of activity reads the waiting items again.
  const seen = useRef(activity);
  useEffect(() => {
    if (seen.current === activity) {
      return;
    }
    seen.current = activity;
    invalidation.invalidateFilters([trpc.buddy.listProposals.pathFilter(), trpc.buddy.reviewDrafts.pathFilter()]);
  }, [activity, invalidation, trpc]);
  if (activity !== "asking" && waiting > 0) {
    return { mark: "attention", name: denRailWaitingName(waiting) };
  }
  return { mark: DEN_RAIL_MARKS[activity], name: DEN_RAIL_NAMES[activity] };
}
