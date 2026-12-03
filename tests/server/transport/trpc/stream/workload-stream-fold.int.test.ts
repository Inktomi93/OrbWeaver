// The `workloads` room is live-only, so its overflow policy is `collapse`. A `stream` increment is the one frame on it
// that carries CONTENT — a run's generated words between stores — and collapse used to keep the newest pending
// increment and drop the older ones, so a reader behind by one chunk lost words no row could give back (4456). The
// queue now FOLDS an increment by delta kind: the pending text plus the next text, in generation order. The positive
// control beside it is `progress`, whose payload IS a snapshot: newest wins, and every older one is meant to be
// dropped (the Den re-reads the row's absolute progress from the surviving event).
// Entry: a real socket, the workloads room attached through `stream.attach`, one synchronous burst published while the
// reader is idle, and the frames read off the wire. Layer: server integration, because the bus, the room's source and
// the queue are three owners and only the socket shows their agreement under backpressure. The third case interleaves
// the two: a `progress` collapse must not leave an older increment at the tail for the next step's text to fold onto,
// so every frame drains in the order its step was generated (4605).
// @subject packages/server/src/transport/trpc/stream/frame-queue.ts
// @subject packages/server/src/transport/trpc/stream/sources/workloads.ts

import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import { streamConnectInputSchema } from "@orb/contracts/stream";
import type { WorkloadId } from "@orb/kit/ids";
import { decodeStreamChunk } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { z } from "zod";

// Far above the queue's bound, published in ONE synchronous burst with the reader idle — the same pressure the queue's
// overflow suite uses. Without the fold, the collapse replaces the pending increment and the replaced words are gone;
// with it, one pending increment per delta kind holds every word.
const FLOOD = 4096;
// The mixed case's burst: one progress and one increment per step. It is written to outrun the socket's own buffers
// (roughly a megabyte of increments) so the tail of the burst waits in the queue, where a collapse can starve a fold;
// at 480 frames it stays under the queue's bound, so a live-only room never sheds and the whole run is expected.
const MIXED_STEPS = 240;
const MIXED_TEXT_CHARS = 4096;
const BURST_TIMEOUT_MS = 20_000;

const wireFrameSchema = z.object({
  // The socket's first data event is `{"reconnectAfterInactivityMs":…}`, a preamble with no channel; every frame the
  // queue and the room source push carries one.
  channel: z.string().optional(),
  type: z.string().optional(),
  event: z
    .object({
      type: z.string(),
      at: z.number().optional(),
      delta: z.object({ kind: z.string(), text: z.string() }).optional(),
      progress: z.object({ message: z.string().optional() }).optional(),
    })
    .optional(),
});
type WireFrame = z.infer<typeof wireFrameSchema>;

interface Room {
  /** Read the socket until `done` holds over the frames read so far. */
  readonly readUntil: (done: () => boolean) => Promise<void>;
  readonly frames: () => readonly WireFrame[];
  readonly close: () => Promise<void>;
}

/** The owner's `workloads` room on one real socket, read frame by frame off the wire. */
async function attachOwnerRoom(harness: ServerTestHarness, workloadId: WorkloadId): Promise<Room> {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const { socketId } = streamConnectInputSchema.parse({ socketId: harness.ids.uuid() });
  const { address: host, port } = await harness.listen();
  const url = new URL(`http://${host}:${port}/api/trpc/stream.connect`);
  url.searchParams.set("input", JSON.stringify({ socketId }));
  const stop = new AbortController();
  const response = await fetch(url, { headers: { accept: "text/event-stream", [CSRF_HEADER]: "1" }, signal: stop.signal });
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error("the socket omitted its stream");
  }
  const decoder = new TextDecoder();
  const parsed: WireFrame[] = [];
  let pending = "";
  const readUntil = async (done: () => boolean): Promise<void> => {
    while (!done()) {
      const next = await reader.read();
      if (next.done) {
        throw new Error("the socket ended before its delivery barrier");
      }
      pending += decodeStreamChunk(decoder, next.value);
      const lines = pending.split("\n");
      pending = lines.pop() ?? "";
      for (const line of lines.filter((candidate) => candidate.startsWith("data: {"))) {
        parsed.push(wireFrameSchema.parse(JSON.parse(line.slice("data: ".length))));
      }
    }
  };
  await readUntil(() => parsed.some((frame) => frame.type === "serverReady"));
  await caller.stream.attach({ socketId, ref: { channel: "workloads", workloadId } });
  await readUntil(() => parsed.some((frame) => frame.type === "attached" && frame.channel === "control"));
  // The ack is pushed BEFORE the pump's own subscription starts; one macrotask turn lets the live half reach its
  // await and register the bus listener, so the burst below is not published into a gap (the overflow suite's flush).
  await new Promise((resolve) => setImmediate(resolve));
  return {
    readUntil,
    frames: () => parsed,
    close: async (): Promise<void> => {
      stop.abort();
      await reader.cancel().catch(() => undefined);
    },
  };
}

function ownerRoot(): Promise<ServerTestHarness> {
  return createServerHarness({
    physicalPeer: () => "127.0.0.1",
    env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" },
    // The queue's behavior is the subject; a started lane would publish its own lifecycle on the same room.
    startJobs: false,
  });
}

/** One admitted row the room's owner gate accepts; nothing runs it, so the room carries only what the test publishes. */
async function ownedWorkload(harness: ServerTestHarness): Promise<WorkloadId> {
  const caller = await harness.internalCallerFor(harness.ownerId);
  const admitted = await caller.workloads.start({ input: { kind: "reconcile-stats", params: {} }, mode: "singular" });
  return admitted.id;
}

const streamText = (frames: readonly WireFrame[], kind: string): string =>
  frames
    .flatMap((frame) => (frame.channel === "workloads" && frame.event?.type === "stream" && frame.event.delta?.kind === kind ? [frame.event.delta.text] : []))
    .join("");

const progressMessages = (frames: readonly WireFrame[]): readonly string[] =>
  frames.flatMap((frame) =>
    frame.channel === "workloads" && frame.event?.type === "progress" && frame.event.progress?.message !== undefined ? [frame.event.progress.message] : [],
  );

const lagged = (frames: readonly WireFrame[]): boolean => frames.some((frame) => frame.channel === "control" && frame.type === "roomLagged");

/** The two frame kinds the mixed case interleaves; anything else on the room is the attach's own replay. */
const mixedFrames = (frames: readonly WireFrame[]): readonly WireFrame[] =>
  frames.filter((frame) => frame.channel === "workloads" && (frame.event?.type === "progress" || frame.event?.type === "stream"));

/** One step's generated text, unique per step so a frame that absorbs two steps' text is told from an in-order pair. */
const incrementText = (step: number): string => `${String(step).padStart(4, "0")}|${"x".repeat(MIXED_TEXT_CHARS)}`;

test("a text run published into a full socket arrives whole and in order, with no lag notice", { timeout: BURST_TIMEOUT_MS }, async () => {
  await using harness = await ownerRoot();
  const workloadId = await ownedWorkload(harness);
  const room = await attachOwnerRoom(harness, workloadId);
  try {
    const published = Array.from({ length: FLOOD }, (_, index) => `${String(index).padStart(4, "0")}|`);
    for (const [index, text] of published.entries()) {
      harness.app.workloadEvents.emitWorkloadEvent({ type: "stream", workloadId, at: index + 1, delta: { kind: "text", text } });
    }
    // Every word the run generated, in the order it generated them: nothing dropped for being older than the next
    // increment, and no shed — a live-only room that shed this tail could only heal from the step's stored entry.
    await room.readUntil(() => streamText(room.frames(), "text") === published.join(""));
    expect(streamText(room.frames(), "text")).toBe(published.join(""));
    expect(lagged(room.frames())).toBe(false);
  } finally {
    await room.close();
  }
});

test("a burst of progress snapshots still collapses to the newest, under the bound and unlagged", { timeout: BURST_TIMEOUT_MS }, async () => {
  await using harness = await ownerRoot();
  const workloadId = await ownedWorkload(harness);
  const room = await attachOwnerRoom(harness, workloadId);
  try {
    for (let index = 0; index < FLOOD; index += 1) {
      harness.app.workloadEvents.emitWorkloadEvent({ type: "progress", workloadId, at: index + 1, progress: { message: `p${String(index)}` } });
    }
    const newest = `p${String(FLOOD - 1)}`;
    await room.readUntil(() => progressMessages(room.frames()).includes(newest));
    // Newest wins at the pending position: no older snapshot ever follows a newer, and the burst never trips the
    // shared bound, so the room is never told it lagged.
    const delivered = progressMessages(room.frames()).map((message) => Number(message.slice(1)));
    expect(delivered).toStrictEqual(delivered.toSorted((left, right) => left - right));
    expect(new Set(delivered).size).toBe(delivered.length);
    expect(delivered.at(-1)).toBe(FLOOD - 1);
    expect(lagged(room.frames())).toBe(false);
  } finally {
    await room.close();
  }
});

test("mixed progress and increments drain in generated order, so no step's text folds onto the previous step's frame", {
  timeout: BURST_TIMEOUT_MS,
}, async () => {
  await using harness = await ownerRoot();
  const workloadId = await ownedWorkload(harness);
  const room = await attachOwnerRoom(harness, workloadId);
  try {
    const texts = Array.from({ length: MIXED_STEPS }, (_, step) => incrementText(step));
    // Every event's own stamp, 1..2*MIXED_STEPS: the assertion below is that the wire holds one frame per stamp, in
    // this order. A collapsed progress would overwrite an earlier stamp's frame, and a fold would absorb a later one.
    const generatedAt = Array.from({ length: 2 * MIXED_STEPS }, (_, index) => index + 1);
    for (const [step, text] of texts.entries()) {
      harness.app.workloadEvents.emitWorkloadEvent({ type: "progress", workloadId, at: 2 * step + 1, progress: { message: `step ${String(step)}` } });
      harness.app.workloadEvents.emitWorkloadEvent({ type: "stream", workloadId, at: 2 * step + 2, delta: { kind: "text", text } });
    }
    // The burst's end is the same frame in either shape: an unfolded increment carries its own stamp, and a folded
    // one takes its stamp from the last increment it absorbed.
    const end = generatedAt.at(-1);
    await room.readUntil(() => room.frames().some((frame) => frame.channel === "workloads" && frame.event?.type === "stream" && frame.event.at === end));
    const mixed = mixedFrames(room.frames());
    expect(mixed.map((frame) => frame.event?.at)).toStrictEqual(generatedAt);
    expect(mixed.flatMap((frame) => (frame.event?.type === "stream" && frame.event.delta?.kind === "text" ? [frame.event.delta.text] : []))).toStrictEqual(
      texts,
    );
    expect(lagged(room.frames())).toBe(false);
  } finally {
    await room.close();
  }
});
