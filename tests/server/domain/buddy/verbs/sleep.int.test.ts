// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/substrate/companion.ts
// The admin's inactivity ceiling over a running build, through the composed root with the model stuck at its HTTP
// edge and the harness's own timers. A user who comes back moves the deadline; once the user has been away past the
// ceiling the build is cancelled through its signal, nothing of the buddy is left running or active, and the buddy
// sleeps until its user's next message wakes it.

import { spawn } from "node:child_process";
import { BUDDY_TASK, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { ACTIVE_WORKLOAD_STATUSES } from "@orb/contracts/workloads";
import { toError } from "@orb/kit/error-message";
import { MS_PER_MINUTE } from "@orb/kit/time";
import { finiteReplies, nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { buddyModel } from "../buddy-model.ts";
import { runQueued } from "./build-run.ts";

const CEILING_MINUTES = 5;
const CEILING_MS = CEILING_MINUTES * MS_PER_MINUTE;
const BACK_AFTER_MS = 3 * MS_PER_MINUTE;

test("the inactivity ceiling cancels a stuck build once its user is away past it, a return moves the deadline, and a message wakes the buddy", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("sleep", []);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const { promise: reached, resolve: reach } = Promise.withResolvers<void>();
  // The model never answers: the call holds until its own signal ends it.
  const stuck: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (!(request.method === "POST" && request.url.endsWith("/chat/completions"))) {
      return await provider.execute(request);
    }
    reach();
    return await new Promise<Response>((_, reject) => {
      request.signal.addEventListener("abort", () => {
        reject(toError(request.signal.reason));
      });
    });
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: stuck, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({
    partial: { buddyEnabled: true, buddyIdleCeilingMinutes: CEILING_MINUTES },
  });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const connection = await root.services.connection.create({
    principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "stuck" })).id;
  const startedAt = root.clock.now();
  const { id } = await caller.buddy.send({ sessionId, text: "Build it." });
  const ended = runQueued(root, principal, id);
  await reached;
  await expect.poll(() => root.timers.armed()).toContain(CEILING_MS);

  // The user comes back before the ceiling — a play is an activity, so it stamps the return: when the first deadline
  // passes, the watch arms the rest of the new one.
  root.timers.advance(BACK_AFTER_MS);
  await caller.buddy.play();
  root.timers.advance(CEILING_MS - BACK_AFTER_MS);
  await expect.poll(() => root.timers.armed()).toContain(BACK_AFTER_MS);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: false });

  // Away past the ceiling from that return, the stuck build is cancelled through its own signal.
  root.timers.advance(BACK_AFTER_MS);
  await expect(ended).resolves.toMatchObject({ status: "failed" });
  await expect(caller.buddy.greet()).resolves.toMatchObject({
    endedSince: [{ sessionId, outcome: "cancelled", endedAt: startedAt + CEILING_MS + BACK_AFTER_MS }],
  });

  // Asleep: nothing of the buddy runs and no workload of it is active.
  root.timers.advance(CEILING_MS + MS_PER_MINUTE);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: true, pose: "sleeping" });
  const rows = await root.services.workloads.list({ caller: principal, kind: "buddy-build" });
  expect(nonEmpty(rows).filter((row) => ACTIVE_WORKLOAD_STATUSES.includes(row.status))).toStrictEqual([]);
  expect(rows).toHaveLength(1);

  // Its user's next message wakes it.
  await caller.buddy.send({ sessionId, text: "Try again." });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ asleep: false });
});
