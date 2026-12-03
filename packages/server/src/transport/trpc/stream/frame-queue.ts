// The ONE bounded merge queue behind a multiplexed socket (SSE-1 §7). Every attached room's pump pushes
// here; the socket generator drains it and stamps the wire ordinal. Bounded because one socket is one
// consumer for N producers — a slow client (or a background tab) accumulates on THIS side, not upstream
// (each pump's `on(emitter, …)` still buffers exactly as it does today; this spec bounds the socket half).
//
// OVERFLOW IS NEVER A SILENT DROP. A room's policy is its source's `resumable` property (the socket hands it in
// as `FrameQueueOptions.resumable`), so a resumable room lags and a live-only room collapses, and no second
// table can disagree. Both policies ANNOUNCE:
//   • `lag`      — drop the room's pending live tail, emit `roomLagged{cursor}`, KEEP the room attached, and
//                  tell the socket to RESTART that room's pump from the shed room's last-delivered cursor
//                  (`onShed`). Legal only for a DURABLE (resumable) room, and the restart is what makes it legal: the
//                  pump's own high-water mark has already passed the shed rows, so nothing but a replay from
//                  the delivered cursor can refill them — with the identical per-viewer verdict.
//   • `collapse` — keep at most ONE collapsible pending frame per (room, event type): newest payload wins at the
//                  pending frame's own position, and the collapse is a NO-OP once any frame is queued behind it —
//                  the newer payload takes its own place at the tail, so it never moves backwards past content
//                  published after it (4605). Legal only for a channel whose client handler is a pure INVALIDATION
//                  trigger (N identical `chatsChanged` invalidate exactly like 1). A channel that carries CONTENT
//                  either is resumable, so that it lags, or its frames FOLD: a `stream` increment (one chunk of a
//                  run's generated output) is CONTENT, so it is keyed by its delta kind and CONCATENATES onto the
//                  pending increment of that kind instead of being replaced — newest-wins would drop painted words
//                  under backpressure. The fold is TAIL-ONLY: once any other frame is queued behind an increment,
//                  the next increment starts its own frame, so the wire order stays the generation order. The bound
//                  is the whole queue's: a collapse push for a new (room, type) that finds it full announces the lag
//                  too, with no cursor.
// That "pure invalidation trigger" property is not expressible to tsc: it is the review question for any new
// room source that declares `resumable: false`. A frame that carries content must say how the queue keeps it whole:
// `stream` folds. A live-only room whose queue is FULL still sheds like any other, and the client heals that from
// the step's stored entry — never from a word the queue dropped for being older.
//
// CONTROL FRAMES ARE NEVER DROPPED and never wait behind a full queue — a room's degradation notice is
// exactly what a saturated socket must still deliver, and it is what an UNRELATED room's client is waiting
// on. Repeat `roomLagged` for a room already announcing one collapses (one notice per burst), so the
// control lane cannot grow with the flood that triggered it.
//
// The lag policy and the collapse's newest-wins folding of repeats run end to end, through a real socket whose reader
// falls behind, in `tests/server/transport/trpc/stream/frame-queue-overflow.int.test.ts`. The increment fold — every
// published word arriving, in generation order, with no lag notice — and the `progress` collapse beside it run the
// same way in `tests/server/transport/trpc/stream/workload-stream-fold.int.test.ts`.

import type { StreamControlFrame, StreamDataFrame, StreamFrame, StreamRoomRef } from "@orb/contracts/stream";
import { roomKey } from "@orb/contracts/stream";
import type { WorkloadEvent } from "@orb/contracts/workloads";

/** Ratified hygiene bound (§14.6). Not load-bearing — it is the point where a room starts announcing that
 *  the client should heal instead of the socket growing without limit. */
const FRAME_QUEUE_CAPACITY = 512;

interface QueuedFrame {
  /** `roomKey(ref)` for a data frame; `null` for a control frame (never room-dropped). */
  readonly key: string | null;
  /** The (room, type) identity a `collapse` push replaces; `null` when the policy is `lag`. */
  readonly collapseKey: string | null;
  readonly frame: StreamFrame;
}

export interface FrameQueueOptions {
  /** Whether the room's source can resume from a cursor. A resumable room's overflow is `lag`, a live-only room's is `collapse`. */
  readonly resumable: (ref: StreamRoomRef) => boolean;
  /** The room's last DELIVERED durable seq (`null` for a live-only room) — what a `roomLagged` carries. */
  readonly cursorFor: (key: string) => number | null;
  /**
   * A room just SHED frames (a `lag` overflow). The socket heals by restarting that room's pump from the
   * room's (last-delivered) cursor, so the durable replay refills exactly what was shed — without this the
   * shed rows are gone for good: the pump's own high-water mark has already passed them, and nothing else
   * ever re-offers them. Fired once per emitted lag NOTICE, and a notice collapses while one is still
   * pending, so the restart rate is bounded by the drain rate (a permanently-stalled consumer cannot
   * thrash it).
   */
  readonly onShed?: ((ref: StreamRoomRef) => void) | undefined;
}

export interface FrameQueue {
  /** Enqueue one room DATA frame under its channel's overflow policy. */
  readonly push: (ref: StreamRoomRef, frame: StreamDataFrame) => void;
  /** Enqueue a control frame — admitted regardless of capacity (see the header). */
  readonly pushControl: (frame: StreamControlFrame) => void;
  /** End the stream: the drain loop finishes once the buffer empties. */
  readonly close: () => void;
  /** The single consumer. One socket generator per queue. */
  readonly drain: () => AsyncGenerator<StreamFrame>;
}

/** The (room, type) identity a collapse push replaces. Every non-notifications arm nests a bus event with
 *  its own `type`; notifications is a `lag` channel, so its key is never consulted. A `stream` increment keys by its
 *  delta kind instead, so a text run and a reasoning run never fold into one another. */
function collapseKeyOf(frame: StreamDataFrame): string {
  if (frame.channel === "notifications") {
    return `seq:${frame.seq}`;
  }
  return frame.event.type === "stream" ? `stream:${frame.event.delta.kind}` : frame.event.type;
}

/** One chunk of a run's generated output, as its room carries it. */
type StreamIncrement = Extract<StreamDataFrame, { readonly channel: "workloads" }> & {
  readonly event: Extract<WorkloadEvent, { readonly type: "stream" }>;
};

function isStreamIncrement(frame: StreamFrame): frame is StreamIncrement {
  return frame.channel === "workloads" && frame.event.type === "stream";
}

/** Fold a later increment onto the pending one: its text is CONTENT, so the queue appends where an invalidation
 *  payload would be replaced. The two are one delta kind (the collapse key names it) and the pending text is the
 *  older, so the concatenation is exactly the order the model generated. */
function foldIncrement(pending: StreamIncrement, next: StreamIncrement): StreamIncrement {
  const { kind, text } = next.event.delta;
  return { ...next, event: { ...next.event, delta: { kind, text: pending.event.delta.text + text } } };
}

function isPendingLagFor(item: QueuedFrame, key: string): boolean {
  const { frame } = item;
  return frame.channel === "control" && frame.type === "roomLagged" && roomKey(frame.ref) === key;
}

/**
 * Build a socket's frame queue. `cursorFor` reads the room's last delivered DURABLE seq (`null` for a
 * live-only room) — it is what a `roomLagged` frame carries so the client resumes at the right place; the
 * queue never reads a frame's payload beyond the routing fields (the byte-blind rule, §4.3).
 */
export function createFrameQueue(opts: FrameQueueOptions): FrameQueue {
  const items: QueuedFrame[] = [];
  let wake: (() => void) | null = null;
  let closed = false;

  function bump(): void {
    const w = wake;
    wake = null;
    w?.();
  }

  function pushControl(frame: StreamControlFrame): void {
    if (closed) {
      return;
    }
    if (frame.type === "roomLagged") {
      const key = roomKey(frame.ref);
      if (items.some((item) => isPendingLagFor(item, key))) {
        return; // one lag notice per burst — the flood must not grow the control lane
      }
    }
    items.push({ key: null, collapseKey: null, frame });
    bump();
  }

  /** Announce the shed AND ask the socket to heal it. The notice carries the room's last DELIVERED cursor,
   *  which is also where the healing pump restarts — one number, one meaning. `pushControl` collapses a
   *  repeat notice while one is pending, so a burst heals once. */
  function announceLag(ref: StreamRoomRef, key: string): void {
    // The PARK fires on EVERY shed; only the NOTICE is rate-limited. Skipping the park while a notice is
    // still pending would leave the room producing into a queue nobody is draining, shedding its own output
    // on every push — and it was the shape of a real hole: rows shed in that window had no resume to refill
    // them once the pump had been restarted by something else (a re-attach).
    opts.onShed?.(ref);
    pushControl({ channel: "control", type: "roomLagged", ref, cursor: opts.cursorFor(key) });
  }

  /** Enqueue one frame at the queue's tail, or announce the lag when the shared bound is full. */
  function pushTail(ref: StreamRoomRef, key: string, collapseKey: string | null, frame: StreamDataFrame): void {
    if (items.length >= FRAME_QUEUE_CAPACITY) {
      announceLag(ref, key);
      return;
    }
    items.push({ key, collapseKey, frame });
    bump();
  }

  /** `collapse`: at most ONE collapsible pending frame per (room, type). An invalidation's newest payload wins at
   *  the pending frame's own position, but only while that frame is the queue's tail — once anything is queued
   *  behind it the collapse is a no-op and the frame takes its own place at the tail, so a newer payload never
   *  lands ahead of content published after it (the header's ruling; the next increment must not fold across it).
   *  A `stream` increment is the other exception — its text is content, so it FOLDS by concatenation, only onto the
   *  tail. */
  function pushCollapsing(ref: StreamRoomRef, key: string, frame: StreamDataFrame): void {
    const collapseKey = collapseKeyOf(frame);
    if (isStreamIncrement(frame)) {
      const last = items.at(-1);
      if (last !== undefined && last.key === key && last.collapseKey === collapseKey && isStreamIncrement(last.frame)) {
        items[items.length - 1] = { key, collapseKey, frame: foldIncrement(last.frame, frame) };
        return;
      }
      pushTail(ref, key, collapseKey, frame);
      return;
    }
    const at = items.findLastIndex((item) => item.key === key && item.collapseKey === collapseKey);
    if (at !== -1 && at === items.length - 1) {
      items[at] = { key, collapseKey, frame };
      return;
    }
    pushTail(ref, key, collapseKey, frame);
  }

  /** `lag`: on overflow shed THIS room's pending tail (never another room's), announce, keep the room. */
  function pushLagging(ref: StreamRoomRef, key: string, frame: StreamDataFrame): void {
    if (items.length < FRAME_QUEUE_CAPACITY) {
      items.push({ key, collapseKey: null, frame });
      bump();
      return;
    }
    const kept = items.filter((item) => item.key !== key);
    items.length = 0;
    items.push(...kept);
    announceLag(ref, key);
  }

  function push(ref: StreamRoomRef, frame: StreamDataFrame): void {
    if (closed) {
      return;
    }
    const key = roomKey(ref);
    if (opts.resumable(ref)) {
      pushLagging(ref, key, frame);
      return;
    }
    pushCollapsing(ref, key, frame);
  }

  /** Park until `bump()` — the ONE await in the drain loop. Declared outside it so the resolver capture is
   *  not a closure over a loop variable. */
  function nextTick(): Promise<void> {
    const { promise, resolve } = Promise.withResolvers<void>();
    wake = resolve;
    return promise;
  }

  // Drains while the queue is open, and keeps draining after `close()` until the buffer empties — a socket
  // that is shutting down still owes its subscriber the frames it already accepted.
  async function* drain(): AsyncGenerator<StreamFrame> {
    while (!closed || items.length > 0) {
      const item = items.shift();
      if (item === undefined) {
        await nextTick();
        continue;
      }
      yield item.frame;
    }
  }

  return {
    push,
    pushControl,
    close: (): void => {
      closed = true;
      bump();
    },
    drain,
  };
}
