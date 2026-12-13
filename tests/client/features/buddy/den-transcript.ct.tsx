// The Den console's transcript (D362, D364, items 4437 and 4439) over a real root and a real build: the session reads as
// messages with the work between two of them folded into ONE disclosure row. Collapsed, the row counts what finished and
// names nothing else; opened, it holds the exact command the build ran, the whole answer it stored (both output streams and
// the failing exit code) and the status word, and never the JSON the answer arrived in. And a step the model is still
// generating prints its reasoning and its reply UNDER the stored transcript while its model call is open, then
// disappears the moment the step's own entry lands.
// Layer: CT, because the subject is what the composed Den shows while a real root runs the build.
// Red: a console that prints the stored JSON, a collapsed row that shows the work it did not count, and a live tail that
// either never appears before the step lands or never clears after it.
// @subject packages/client/src/features/buddy/components/den-transcript.tsx
// @subject packages/client/src/features/buddy/lib/den-transcript.ts
// @subject packages/client/src/features/buddy/hooks/use-buddy-build-stream.ts

import { spawn } from "node:child_process";
import type { ModelDelta } from "@orb/contracts/inference";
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
import { DEN_ACTIVITY_LIVE, DEN_CALL_STATUS_WORDS, DEN_LOG_NAME, DEN_RUNNING_THOUGHT } from "#client/features/buddy/lib/buddy-copy.ts";
import type { CorpusProviderCompletion } from "./_buddy-world.ts";
import { DEN_PROCEDURES, denViewport, hatchedUser, runBuild, serveDenDoors, step } from "./_buddy-world.ts";
import type { DenStory } from "./_shell-stories.tsx";

const DEN_STORY = "tests/client/features/buddy/_shell-stories/DenStory";
const DESKTOP = { width: 1280, height: 800 } as const;
const SESSION = "transcript";
const ASK = "Build me one file.";
const REPLY = "Wrote the first part.";
const SCRIPT = "printf 'line one\\nline two\\n'; exit 3";
const THOUGHT = "Considering the workspace first.";
type CorpusHarness = Awaited<ReturnType<typeof createCorpusHarness>>;

function repliesOf(...completions: readonly CorpusProviderCompletion[]): () => CorpusProviderCompletion {
  let next = 0;
  return () => {
    const completion = completions[next];
    if (completion === undefined) {
      throw new Error("a model call ran past the scripted completions");
    }
    next += 1;
    return completion;
  };
}

async function rootWith(take: () => CorpusProviderCompletion, edge?: (request: Request) => Promise<void>): Promise<CorpusHarness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: take,
  });
  const providerFetch: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && new URL(request.url).pathname.endsWith("/chat/completions")) {
      await edge?.(request);
    }
    return await provider.execute(request);
  };
  return await createCorpusHarness(undefined, {
    pluginSpawn: spawn,
    providerFetch,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
}

test("a run of calls between two messages is one row that counts what finished, and opens on the command and its whole output", async ({
  corpus,
  mount,
  page,
}) => {
  await using root = await rootWith(repliesOf(step([{ name: "bash", args: { script: SCRIPT } }]), step([], REPLY)));
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const caller = await hatchedUser(root, "instanceOwner");
  const session = await caller.buddy.startSession({ name: SESSION });
  const build = await caller.buddy.send({ sessionId: session.id, text: ASK });
  await runBuild(root, build.id);
  await serveDenDoors({ page, corpus }, caller, DEN_PROCEDURES);
  await denViewport(page, DESKTOP.width);
  await mount<typeof DenStory>(DEN_STORY, {});

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  // The user's line and the familiar's reply are messages; the call between them is ONE row that counts it and shows
  // none of its work until asked.
  await expect(log).toContainText(ASK);
  await expect(log).toContainText(REPLY);
  const row = log.getByRole("button", { name: "1 command", exact: true });
  await expect(row).toBeVisible();
  await expect(row).toHaveAttribute("aria-expanded", "false");
  await expect(log).not.toContainText(SCRIPT);
  await expect(log).not.toContainText("line one");

  await row.click();
  await expect(row).toHaveAttribute("aria-expanded", "true");
  // The exact command, the whole stored answer under the names the Den prints them with, the failing exit code and the
  // status word that code means.
  await expect(log).toContainText(SCRIPT);
  await expect(log).toContainText("line one");
  await expect(log).toContainText("line two");
  await expect(log.getByText(DEN_CALL_STATUS_WORDS.failed, { exact: true })).toBeVisible();
  await expect(log.getByText("3", { exact: true })).toBeVisible();
  // Never the JSON the answer arrived in.
  await expect(log).not.toContainText('"exitCode"');
  await expect(log).not.toContainText('"stdout"');
});

test("a step's reasoning and reply print while its model call is still open, then give way to the stored step", async ({ corpus, mount, page }) => {
  // The first model call the build makes is held open, so the console is read at a real mid-generation moment.
  const callInFlight = Promise.withResolvers<void>();
  const releaseCall = Promise.withResolvers<void>();
  let armed = false;
  let held = false;
  const edge = async (): Promise<void> => {
    if (!armed || held) {
      return;
    }
    held = true;
    callInFlight.resolve();
    await releaseCall.promise;
  };
  await using root = await rootWith(repliesOf(step([], REPLY)), edge);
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

  // The live-only `stream` frames of 4437. The stub's provider serves whole bodies, so the tokens a streaming provider would
  // emit are scripted here, on the same room the engine emits the run's lifecycle on: one frame per connection, and the
  // ring's own events in between.
  const frameOf = (event: WorkloadEvent): StreamFrame => ({ channel: "workloads", workloadId: id, event });
  let delivered = 0;
  let queued: readonly WorkloadEvent[] = [];
  let wakeSupplier: (() => void) | null = null;
  const lastAt = (): number => root.app.workloadEvents.getRecentWorkloadEvents(id).at(-1)?.at ?? 0;
  const pushDelta = (kind: ModelDelta["kind"], text: string): void => {
    queued = [...queued, { type: "stream", workloadId: id, at: lastAt() + 1, delta: { kind, text } }];
    wakeSupplier?.();
  };
  const frames = async (signal: AbortSignal): Promise<readonly StreamFrame[]> => {
    while (true) {
      if (signal.aborted) {
        return [];
      }
      if (queued.length > 0) {
        const events = queued.map(frameOf);
        queued = [];
        return events;
      }
      const next = root.app.workloadEvents.getRecentWorkloadEvents(id)[delivered];
      if (next !== undefined) {
        delivered += 1;
        return [frameOf(next)];
      }
      const woken = Promise.withResolvers<void>();
      const off = root.app.workloadEvents.subscribeWorkloadWake(() => woken.resolve());
      const onAbort = (): void => woken.resolve();
      signal.addEventListener("abort", onAbort, { once: true });
      wakeSupplier = (): void => woken.resolve();
      try {
        await woken.promise;
      } finally {
        off();
        signal.removeEventListener("abort", onAbort);
        wakeSupplier = null;
      }
    }
  };
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "workloads", workloadId: id }],
    dropConnectionCount: Number.MAX_SAFE_INTEGER,
    frames,
  });
  await denViewport(page, DESKTOP.width);
  await mount<typeof DenStory>(DEN_STORY, {});
  await expect.poll(() => socket.attachedChannels()).toContain(`workloads:${id}`);

  armed = true;
  const build = runBuild(root, id);
  void build.catch(() => undefined);
  await callInFlight.promise;

  const log = page.getByRole("log", { name: DEN_LOG_NAME, exact: true });
  const askRow = log.locator('[data-slot="message-list-row"]').filter({ hasText: ASK });
  // Its thinking arrives first: the run it opens is live and names what it is doing, and opening it shows the thought.
  pushDelta("reasoning", THOUGHT);
  await expect(log).toContainText(DEN_RUNNING_THOUGHT);
  await expect(log).toContainText(DEN_ACTIVITY_LIVE);
  await expect(log).not.toContainText(REPLY);
  await log.getByRole("button", { name: DEN_RUNNING_THOUGHT, exact: true }).click();
  await expect(log).toContainText(THOUGHT);

  // The reply's own tokens follow: the thought has finished, and the familiar's partial message prints as it is written.
  // The live frames carry the same text the stored step will say, so a tail that fails to clear would print it twice.
  pushDelta("text", REPLY);
  const replyRows = log.locator('[data-slot="message-list-row"]').filter({ hasText: REPLY });
  await expect(replyRows).toHaveCount(1);
  await expect(log).toContainText("1 thought");
  const thoughtRow = log.getByRole("button", { name: "1 thought", exact: true });
  await expect(thoughtRow).toHaveAttribute("aria-expanded", "true");
  // Both the live thought and the live reply print UNDER the stored transcript, never above it or mixed into it.
  const askTop = (await askRow.boundingBox())?.y ?? Number.POSITIVE_INFINITY;
  expect((await thoughtRow.boundingBox())?.y ?? Number.NEGATIVE_INFINITY).toBeGreaterThan(askTop);
  expect((await replyRows.boundingBox())?.y ?? Number.NEGATIVE_INFINITY).toBeGreaterThan(askTop);

  // The step's model call ends and its entry is stored: the tail is replaced by the stored step, never shown beside it.
  // The harness clock is frozen, so the test moves it past the deltas it fabricated: a stored entry is always stamped
  // after the tokens it replaces (the real clock's guarantee), and the client is what decides from that stamp.
  root.clock.advance(2);
  releaseCall.resolve();
  await build;
  // One reply row, not two: the live row that streamed the same bytes is gone, and the stored row says the same thing.
  await expect(replyRows).toHaveCount(1);
  await expect(log).toContainText(REPLY);
  // The scripted step stores no reasoning, so the live thought, its running label and the live mark all clear.
  await expect(log).not.toContainText(THOUGHT);
  await expect(log).not.toContainText(DEN_RUNNING_THOUGHT);
  await expect(log).not.toContainText(DEN_ACTIVITY_LIVE);
  await expect(log.getByRole("button", { name: "1 thought", exact: true })).toHaveCount(0);
});
