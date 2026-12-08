// @subject packages/server/src/domain/buddy/verbs/hatch.ts
// @subject packages/server/src/domain/buddy/substrate/agent.ts
// @subject packages/server/src/domain/sessions/verbs/provision-agent-principal.ts
// The user's own buddy toggle (D60's agent switch) through the composed root and the tRPC door. Off, every buddy door
// but the toggle, status and delete refuses by name, the buddy role takes no model, and a running build stops at its
// next step. The admin's side of the toggle is in `tests/server/domain/buddy/persistence/hatch.int.test.ts`.

import { spawn } from "node:child_process";
import { BUDDY_TASK, CONNECTION_OP_CODES, CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { finiteReplies } from "@orb/testkit/iso";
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
import { BUDDY_MESSAGES, BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";
import { runQueued } from "./build-run.ts";

const USAGE = { promptTokens: 100, completionTokens: 10 };
const OFF = { cause: { code: BUDDY_OP_CODES.off } };

test("the toggle refuses while the instance switch is off, by that reason, and reads as unhatched once it returns", async () => {
  await using root = await createServerHarness();
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  const owner = await root.internalCallerFor(root.ownerId);
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  // The switch is judged before the agent row, so an unhatched caller hears the instance, never "hatch first".
  await expect(caller.buddy.setOn({ on: false })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  // The control: on again, the same caller is refused for never having hatched.
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  await expect(caller.buddy.setOn({ on: false })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
});

test("a buddy turned off refuses its doors by name and its role takes no model; turned on, it answers again", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("toggle", [{ text: "", toolCalls: [{ name: "bash", argumentsJson: JSON.stringify({ script: "echo one" }) }], usage: USAGE }]);
  let turnOff: (() => Promise<unknown>) | undefined;
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.url.endsWith("/chat/completions") && turnOff !== undefined) {
      await turnOff();
      turnOff = undefined;
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: edge, startJobs: false });
  const admin = await root.internalCallerFor(root.ownerId);
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await expect(caller.buddy.setOn({ on: false })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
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
  const session = await caller.buddy.startSession({ name: "toggle" });

  // Turned off while a step is with the model, the build fails at its next step.
  const running = await caller.buddy.send({ sessionId: session.id, text: "Echo." });
  turnOff = (): Promise<unknown> => caller.buddy.setOn({ on: false });
  expect(await runQueued(root, principal, running.id)).toMatchObject({ status: "failed", error: BUDDY_MESSAGES.off });

  await expect(caller.buddy.status()).resolves.toStrictEqual({ enabled: true, hatched: true, on: false, activity: "idle" });
  await expect(caller.buddy.listSessions()).rejects.toMatchObject(OFF);
  await expect(caller.buddy.send({ sessionId: session.id, text: "Again." })).rejects.toMatchObject(OFF);
  await expect(caller.buddy.chat({ text: "Hello?" })).rejects.toMatchObject(OFF);
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id })).rejects.toMatchObject({
    cause: { code: CONNECTION_OP_CODES.buddyOff },
  });
  // Clearing the role stays open, so the user can always drop what the buddy holds.
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: null })).resolves.not.toThrow();

  // The control: on again, the same doors answer.
  await caller.buddy.setOn({ on: true });
  await expect(caller.buddy.status()).resolves.toStrictEqual({ enabled: true, hatched: true, on: true, activity: "idle" });
  expect((await caller.buddy.listSessions()).map((listedSession) => listedSession.id)).toStrictEqual([session.id]);
  await expect(caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id })).resolves.not.toThrow();
});

test("a buddy whose user an admin disabled refuses with that reason, never as unhatched", async () => {
  await using root = await createServerHarness();
  const admin = await root.internalCallerFor(root.ownerId);
  await admin.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  await (await root.internalCallerFor(member.id)).buddy.hatch({ grants: [], connectionId: await buddyModel(await root.internalCallerFor(member.id)) });
  // The principal a running build holds from before the disable.
  const principal = await root.principalFor(member.id);
  await expect(root.services.buddy.listMemories({ principal })).resolves.toStrictEqual([]);

  await admin.admin.setEnabled({ userId: member.id, enabled: false });
  await expect(root.services.buddy.listMemories({ principal })).rejects.toMatchObject({ code: BUDDY_OP_CODES.accountDisabled });

  // A user who never hatched still reads as unhatched.
  const other = await root.actor();
  await expect(root.services.buddy.listMemories({ principal: await root.principalFor(other.id) })).rejects.toMatchObject({ code: BUDDY_OP_CODES.notHatched });
});
