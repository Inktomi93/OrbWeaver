// A running build's console fills step by step: the Den joins the workload's room, the socket carries the engine's own
// progress snapshots, and each one re-reads the transcript — so a step's reply and its tool call are on screen while the
// next step's model call is still in flight, never only once the build ends.
// ONE HOOK PER VIEW: the console's tail hook owns the console's subscription and invalidates; the Changes view
// mounts an invalidation-only hook, so one lifecycle event invalidates the transcript exactly once either way.
// Layer: CT, because the subject is what the composed Den shows while a real root runs the build. Red: an engine that
// reports only before a step starts (the console stalls a whole step behind), a console that never names a tool call, and
// two hooks on the same room (every step read twice).
// @subject packages/client/src/features/buddy/hooks/use-buddy-build-stream.ts
// @subject packages/client/src/features/buddy/components/den-console.tsx
// @subject packages/server/src/domain/buddy/verbs/loop.ts

import { spawn } from "node:child_process";
import type { StreamFrame } from "@orb/contracts/stream";
import type { WorkloadEvent } from "@orb/contracts/workloads";
import type { WorkloadId } from "@orb/kit/ids";
import { routeOrbSocket, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { INVALIDATION_PROBE_KEY, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import type { Page } from "@playwright/test";
import { DEN_LOG_NAME, DEN_VIEW_WORDS } from "#client/features/buddy/lib/buddy-copy.ts";
import type { CorpusProviderCompletion } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const DEN_STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const DESKTOP = { width: 1280, height: 800 } as const;
const SESSION = "dice";
const ASK = "Build me a dice roller.";
const FIRST_REPLY = "Wrote the first part.";
const SECOND_REPLY = "Wrote the second part.";
// The live-only stream delta: the frame a replay ring never holds, which an invalidation-only view must ignore.
const LIVE_TEXT = "half a sentence";
const FIRST_PATH = "src/one.js";
// The held build keeps a step open across the whole case, so the room has time to settle; the polls below are bounded
// tighter than the case so a wrong count fails on its own message.
const HELD_BUILD_TIMEOUT_MS = 120_000;
const ATTACH_TIMEOUT_MS = 20_000;
const ROOM_TIMEOUT_MS = 45_000;
const COUNT_TIMEOUT_MS = 45_000;
const STREAM_TIMEOUT_MS = 30_000;
const SETTLE_TIMEOUT_MS = 10_000;
const ABSENCE_TIMEOUT_MS = 5000;

// The frame a `workloads` room event rides: the room key plus the engine's own event.
function frameOf(workloadId: WorkloadId, event: WorkloadEvent): StreamFrame {
  return { channel: "workloads", workloadId, event };
}

/** How many times the central seam has invalidated the session transcript, read from the CT's invalidation probe. */
async function transcriptInvalidations(page: Page): Promise<number> {
  const readings = await page.evaluate((key) => {
    const raw: unknown = Reflect.get(globalThis, key);
    if (!Array.isArray(raw)) {
      return [];
    }
    return raw.flatMap((entry: unknown) => {
      const path: unknown = typeof entry === "object" && entry !== null ? Reflect.get(entry, "path") : undefined;
      return typeof path === "string" ? [{ path }] : [];
    });
  }, INVALIDATION_PROBE_KEY);
  return readings.filter((reading) => reading.path === "buddy.transcript").length;
}

// The loop's call for the step after a tool result: its history carries the tool-role row that call answered. The build's
// own traffic is identified by its history, never by a chat-call count — the root also reaches the model outside the build
// (a hatch that names itself is one such call), so a count holds whatever request happens to be second.
function afterToolResult(body: unknown): boolean {
  if (typeof body !== "object" || body === null) {
    return false;
  }
  const messages: unknown = Reflect.get(body, "messages");
  return (
    Array.isArray(messages) && messages.some((message: unknown) => typeof message === "object" && message !== null && Reflect.get(message, "role") === "tool")
  );
}

test("a running build's console shows a step while the next step's model call is still in flight", async ({ corpus, mount, page }) => {
  // The test holds the build's own step 2 — the request whose history carries step 1's tool result — so step 1's entries
  // are on the record while step 1's step is the newest thing the build has done: a real mid-build moment, not the
  // finished transcript.
  const stepTwoInFlight = Promise.withResolvers<void>();
  const releaseStepTwo = Promise.withResolvers<void>();
  let held = false;
  let completions = 0;
  const replies: readonly CorpusProviderCompletion[] = [
    step([{ name: "write", args: { path: FIRST_PATH, content: "// one\n" } }], FIRST_REPLY),
    step([], SECOND_REPLY),
  ];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies[completions++],
  });
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!held && request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      const body: unknown = await request.clone().json();
      if (afterToolResult(body)) {
        held = true;
        stepTwoInFlight.resolve();
        await releaseStepTwo.promise;
      }
    }
    return await provider.execute(request);
  };
  await using root = await createCorpusHarness(undefined, {
    pluginSpawn: spawn,
    providerFetch,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: SESSION });
  const { id } = await caller.buddy.send({ sessionId: session.id, text: ASK });

  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES, {
    "stream.attach": ({ ref }) =>
      ref.channel === "user" || ref.channel === "notifications" || ref.channel === "workloads" ? null : trpcError({ code: "NOT_FOUND" }),
    "stream.detach": ({ ref }) =>
      ref.channel === "user" || ref.channel === "notifications" || ref.channel === "workloads" ? null : trpcError({ code: "NOT_FOUND" }),
  });

  // The stub serves whole bodies, so each connection carries the NEXT event the engine emitted and then ends; the
  // reconnect's live edge re-reads the transcript. The events are the engine's own: the replay ring holds what was
  // emitted before the page joined, and the wake listener hands over each later one.
  let delivered = 0;
  const nextEvent = async (signal: AbortSignal): Promise<WorkloadEvent | undefined> => {
    while (true) {
      if (signal.aborted) {
        return undefined;
      }
      const woken = Promise.withResolvers<void>();
      const off = root.app.workloadEvents.subscribeWorkloadWake(() => woken.resolve());
      const next = root.app.workloadEvents.getRecentWorkloadEvents(id)[delivered];
      if (next !== undefined) {
        off();
        return next;
      }
      const onAbort = (): void => woken.resolve();
      signal.addEventListener("abort", onAbort, { once: true });
      try {
        await woken.promise;
      } finally {
        off();
        signal.removeEventListener("abort", onAbort);
      }
    }
  };
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "workloads", workloadId: id }],
    dropConnectionCount: Number.MAX_SAFE_INTEGER,
    frames: async (signal) => {
      const event = await nextEvent(signal);
      if (event === undefined) {
        return [];
      }
      delivered += 1;
      return [frameOf(id, event)];
    },
  });
  await denViewport(page, DESKTOP.width);
  await mount<typeof DenStory>(DEN_STORY, { probeInvalidations: true });
  await expect.poll(() => socket.attachedChannels()).toContain(`workloads:${id}`);

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  const build = runBuild(root, id);
  void build.catch(() => undefined);
  // The held step is released on every path: a wrong assertion then fails on its own message instead of leaving the build
  // running, where teardown waits on it and the case reports a test timeout instead.
  try {
    await stepTwoInFlight.promise;

    // The beat under test: the opening report names zero landed steps ("starting"), then step 1's assistant entry and its
    // tool call each get their own report. Reporting only before each step would leave one snapshot here, and the console
    // a step behind.
    const progress = root.app.workloadEvents.getRecentWorkloadEvents(id).flatMap((event) => (event.type === "progress" ? [event.progress] : []));
    expect(progress.map((snapshot) => snapshot.message)).toEqual(["starting", "step 1", "step 1"]);

    await expect(log).toContainText(FIRST_REPLY);
    // The step's write is a finished call, so the run between the two messages counts it — the console names the work in
    // the row's collapsed line rather than printing the call's path as a line of its own.
    await expect(log).toContainText("1 edit");
    await expect(log).not.toContainText(SECOND_REPLY);

    // ONE hook owns the console's room: every progress snapshot the room served re-read the transcript exactly once.
    // A second tail hook on the same build (a surface-level join beside the console's own) reads every step twice.
    const servedProgress = (): number =>
      root.app.workloadEvents
        .getRecentWorkloadEvents(id)
        .slice(0, delivered)
        .filter((event) => event.type === "progress").length;
    // The premise: the room served a progress snapshot, which a reconnect carries one connection at a time.
    await expect.poll(servedProgress, { timeout: SETTLE_TIMEOUT_MS }).toBeGreaterThan(0);
    const served = servedProgress();
    await expect.poll(() => transcriptInvalidations(page), { timeout: SETTLE_TIMEOUT_MS }).toBe(served);
  } finally {
    releaseStepTwo.resolve();
  }

  await build;
  await expect(log).toContainText(SECOND_REPLY);
});

test("the Changes view invalidates the transcript once per lifecycle event and paints no live tail", async ({ corpus, mount, page }) => {
  // A held step plus every record event the engine emitted before it runs past the default budget.
  test.setTimeout(HELD_BUILD_TIMEOUT_MS);
  const stepTwoInFlight = Promise.withResolvers<void>();
  const releaseStepTwo = Promise.withResolvers<void>();
  let held = false;
  let completions = 0;
  const replies: readonly CorpusProviderCompletion[] = [
    step([{ name: "write", args: { path: FIRST_PATH, content: "// one\n" } }], FIRST_REPLY),
    step([], SECOND_REPLY),
  ];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies[completions++],
  });
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!held && request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      const body: unknown = await request.clone().json();
      if (afterToolResult(body)) {
        held = true;
        stepTwoInFlight.resolve();
        await releaseStepTwo.promise;
      }
    }
    return await provider.execute(request);
  };
  await using root = await createCorpusHarness(undefined, {
    pluginSpawn: spawn,
    providerFetch,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: SESSION });
  const { id } = await caller.buddy.send({ sessionId: session.id, text: ASK });

  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES, {
    "stream.attach": ({ ref }) =>
      ref.channel === "user" || ref.channel === "notifications" || ref.channel === "workloads" ? null : trpcError({ code: "NOT_FOUND" }),
    "stream.detach": ({ ref }) =>
      ref.channel === "user" || ref.channel === "notifications" || ref.channel === "workloads" ? null : trpcError({ code: "NOT_FOUND" }),
  });

  // The frames are the ENGINE'S OWN record, in order, one per connection; the reconnect after each body asks for the
  // next. A connection waits on the engine's wake and re-checks the record after subscribing, so an emit landing between
  // the read and the subscription cannot be missed. Once the record is exhausted the test releases ONE live-only stream
  // frame — the member a replay ring never holds, which an invalidation-only view must ignore.
  let served = 0;
  let streamReleased = false;
  let streamSent = false;
  const waiting = new Set<() => void>();
  const releaseStream = (): void => {
    streamReleased = true;
    for (const wake of [...waiting]) {
      wake();
    }
  };
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "workloads", workloadId: id }],
    dropConnectionCount: Number.MAX_SAFE_INTEGER,
    frames: async (signal) => {
      while (true) {
        if (signal.aborted) {
          return [];
        }
        const next = root.app.workloadEvents.getRecentWorkloadEvents(id)[served];
        if (next !== undefined) {
          served += 1;
          return [frameOf(id, next)];
        }
        if (streamReleased && !streamSent) {
          streamSent = true;
          return [frameOf(id, { workloadId: id, at: 0, type: "stream", delta: { kind: "text", text: LIVE_TEXT } })];
        }
        const woke = Promise.withResolvers<void>();
        const wake = (): void => {
          woke.resolve();
        };
        waiting.add(wake);
        const off = root.app.workloadEvents.subscribeWorkloadWake(wake);
        const onAbort = (): void => {
          woke.resolve();
        };
        signal.addEventListener("abort", onAbort, { once: true });
        try {
          await woke.promise;
        } finally {
          off();
          waiting.delete(wake);
          signal.removeEventListener("abort", onAbort);
        }
      }
    },
  });
  await denViewport(page, DESKTOP.width);
  await mount<typeof DenStory>(DEN_STORY, { probeInvalidations: true });
  // The build row is already queued, so its room is live: switch to Changes BEFORE the engine runs, and this is the view
  // that owns the subscription. The console's tail hook is not mounted at all here.
  await page.getByRole("radio", { name: DEN_VIEW_WORDS.changes, exact: true }).click();
  await expect(page.getByRole("heading", { name: DEN_VIEW_WORDS.changes, exact: true })).toBeVisible();

  const build = runBuild(root, id);
  void build.catch(() => undefined);
  await stepTwoInFlight.promise;

  const record = root.app.workloadEvents.getRecentWorkloadEvents(id);
  const progressCount = record.filter((event) => event.type === "progress").length;
  if (progressCount === 0) {
    throw new Error("the engine reported no progress events; the room cannot be measured");
  }

  // The room is joined for real (the stub only serves frames to a room that attached).
  await expect.poll(() => socket.attachedChannels(), { timeout: ATTACH_TIMEOUT_MS }).toContain(`workloads:${id}`);
  // The held step is released on both paths, so a failed count reports its own message instead of a stalled teardown.
  try {
    // Every record event reaches the view, and each progress snapshot re-reads the transcript EXACTLY once — the count
    // matches the events, not twice the events, which is what two hooks on one room would produce.
    await expect.poll(() => served, { timeout: ROOM_TIMEOUT_MS }).toBe(record.length);
    await expect.poll(() => transcriptInvalidations(page), { timeout: COUNT_TIMEOUT_MS }).toBe(progressCount);
    // The read's own refetch has landed (the step's reply is painted), so a second invalidation from the same handler
    // would already be in the probe; the count is settled, not merely reached.
    await expect(page.getByText(FIRST_REPLY)).toBeVisible();
    expect(await transcriptInvalidations(page)).toBe(progressCount);

    // The live-only stream frame: no tail is built in this view, so it paints no row and moves no transcript read. (The
    // room's reconnect after the frame's body does re-read the workload row and the buddy root — never the transcript.)
    const beforeStream = await transcriptInvalidations(page);
    releaseStream();
    await expect.poll(() => streamSent, { timeout: STREAM_TIMEOUT_MS }).toBe(true);
    await expect.poll(() => transcriptInvalidations(page), { timeout: SETTLE_TIMEOUT_MS }).toBe(beforeStream);
    await expect(page.getByText(LIVE_TEXT)).toHaveCount(0, { timeout: ABSENCE_TIMEOUT_MS });
  } finally {
    releaseStepTwo.resolve();
  }

  await build;
});
