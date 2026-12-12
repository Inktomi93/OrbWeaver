// Room source: `user` — the per-user "an entity you own changed" live stream (SSE-1 §4.2), MOVED verbatim
// from `routers/sessions.ts::streamUserEvents`. Nothing about the stream changed: it attaches the
// process-local `user-events-bus` channel for the caller's own `userId` and relays; the client gap-heals
// every (re)connect with a blanket invalidate, so a dropped tick costs one refetch and no durable log is
// warranted.
//
// AUTHZ: there is nothing to gate. The channel key IS `principal.userId` (never client input, and the room
// ref carries no field that could widen it), so `authorizeAttach` is a no-op and there is no per-yield
// re-gate — the same posture the deleted procedure had. This room is deliberately NOT behind the
// multi-human belt: a user with two browsers is not a multi-human deployment, and cross-device freshness is
// the whole point of the lane. No room carries that belt today — the inbox was the last one and it is
// off (its sources address a single human), so `sources/notifications.ts` now holds this same posture.

import type { StreamDataFrame } from "@orb/contracts/stream";

import type { RoomSourceDef } from "#src/transport/trpc/contract/room-source.ts";

export const userRoomSource: RoomSourceDef<"user"> = {
  // LIVE-ONLY: no durable log, no cursor — the client's blanket gap-heal is this room's recovery. Overflow
  // collapses, which is legal because every member is a coarse invalidation trigger (`USER_BUS_FILTERS` in `data/invalidation-user.ts`).
  resumable: false,
  authorizeAttach: () => Promise.resolve(),
  async *run({ principal, liveBuses, signal }): AsyncGenerator<StreamDataFrame> {
    for await (const event of liveBuses.user.subscribeUserEvents(principal.userId, signal)) {
      yield { channel: "user", event };
    }
  },
};
