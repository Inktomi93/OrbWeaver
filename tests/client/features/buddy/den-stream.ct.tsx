// A running build's console fills step by step: the Den joins the workload's room, the socket carries the engine's own
// progress snapshots, and each one re-reads the transcript — so a step's reply and its tool call are on screen while the
// next step's model call is still in flight, never only once the build ends.
// Layer: CT, because the subject is what the composed Den shows while a real root runs the build. Red: an engine that
// reports only before a step starts (the console stalls a whole step behind), and a console that never names a tool call.
// @subject packages/client/src/features/buddy/hooks/use-buddy-build-stream.ts
// @subject packages/client/src/features/buddy/components/den-console.tsx
// @subject packages/server/src/domain/buddy/verbs/loop.ts

import { spawn } from "node:child_process";
import type { StreamFrame } from "@orb/contracts/stream";
import type { WorkloadEvent } from "@orb/contracts/workloads";
import { routeOrbSocket, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { DEN_LOG_NAME } from "#client/features/buddy/lib/buddy-copy.ts";
import type { CorpusProviderCompletion } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const DEN_STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const DESKTOP = { width: 1280, height: 800 } as const;
const SESSION = "dice";
const ASK = "Build me a dice roller.";
const FIRST_REPLY = "Wrote the first part.";
const SECOND_REPLY = "Wrote the second part.";
const FIRST_PATH = "src/one.js";

test("a running build's console shows a step while the next step's model call is still in flight", async ({ corpus, mount, page }) => {
  // Chat completion #2 is step 2, and the test holds it: step 1's entries are on the record while step 1's step is the
  // newest thing the build has done, so the console's read is a real mid-build moment, not the finished transcript.
  const stepTwoInFlight = Promise.withResolvers<void>();
  const releaseStepTwo = Promise.withResolvers<void>();
  let chatCalls = 0;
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
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      chatCalls += 1;
      if (chatCalls === 2) {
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
    for (;;) {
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
  const frameOf = (event: WorkloadEvent): StreamFrame => ({ channel: "workloads", workloadId: id, event });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "workloads", workloadId: id }],
    dropConnectionCount: Number.MAX_SAFE_INTEGER,
    frames: async (signal) => {
      const event = await nextEvent(signal);
      if (event === undefined) {
        return [];
      }
      delivered += 1;
      return [frameOf(event)];
    },
  });
  await denViewport(page, DESKTOP.width);
  await mount<typeof DenStory>(DEN_STORY, {});
  await expect.poll(() => socket.attachedChannels()).toContain(`workloads:${id}`);

  const build = runBuild(root, id);
  void build.catch(() => undefined);
  await stepTwoInFlight.promise;

  // The beat under test: the engine reported the opening entries, then step 1's assistant entry, then its tool call.
  // Reporting only before each step would leave one snapshot here, and the console a step behind.
  const progress = root.app.workloadEvents.getRecentWorkloadEvents(id).flatMap((event) => (event.type === "progress" ? [event.progress] : []));
  expect(progress.map((snapshot) => snapshot.message)).toEqual(["step 1", "step 1", "step 1"]);

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  await expect(log).toContainText(FIRST_REPLY);
  // The step's write is a finished call, so the run between the two messages counts it — the console names the work in
  // the row's collapsed line rather than printing the call's path as a line of its own.
  await expect(log).toContainText("1 edit");
  await expect(log).not.toContainText(SECOND_REPLY);

  releaseStepTwo.resolve();
  await build;
  await expect(log).toContainText(SECOND_REPLY);
});
