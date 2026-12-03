// @subject packages/server/src/domain/buddy/verbs/chat.ts
// A Den chat turn on a wire whose backend owns the tool loop (the Agent SDK), scripted at its external process with the
// frames the real runtime sends: the turn's own round ceiling is the tool offer's gate stop, so the runtime closes the
// turn as a success frame carrying the round's reply and usage, and the chat area stores and charges the rounds it ran
// instead of losing every one of them to the runtime's `error_max_turns`.

import { spawn } from "node:child_process";
import { BUDDY_TASK, declaredCapabilitySchema } from "@orb/contracts/inference";
import { finiteReplies, nonEmpty, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { createSdkProcessSpawner } from "@orb/testkit/node/helpers";
import { BUDDY_ROUNDS_MAX } from "#server/domain/buddy/contract/loop.ts";
import type { SdkRoundsScript } from "../../connection/verbs/sdk-rounds-child.ts";
import { SDK_ROUNDS_STOPPED } from "../../connection/verbs/sdk-rounds-child.ts";
import { MODEL, SDK_TOKEN } from "../../connection/verbs/sdk-wire.fixtures.ts";
import { buddyModel } from "../buddy-model.ts";

const SLOW = { tags: "slow", timeout: 120_000 } as const;
const USAGE = { input: 300, output: 20 };

test("a chat turn that keeps calling stops at its round ceiling, and the round it ran is stored with its spend", SLOW, async () => {
  // The chat tool a round calls: `connections` is registered on the chat area by compose. The stand-in repeats it once a
  // round, asking the host's hooks after each, until the gate or the runtime's own ceiling stops the turn.
  const script: SdkRoundsScript = { rounds: [], untilMaxTurns: { name: "connections", args: {} }, usage: USAGE };
  using replies = finiteReplies("hatch", []);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: provider.execute,
    startJobs: false,
    logLevel: "error",
    secretBoxKey: SECRET_BOX_TEST_KEY,
    sdkSpawn: createSdkProcessSpawner(new URL("../../connection/verbs/sdk-rounds-child.ts", import.meta.url), [JSON.stringify(script), MODEL]),
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  // `propose` is the grant the chat area's `connections` tool reads the catalog under.
  await caller.buddy.hatch({ grants: ["propose"], connectionId: await buddyModel(caller) });
  const credential = await root.services.credentials.add({ principal, provider: "claude-sub", key: SDK_TOKEN });
  const connection = await root.services.connection.create({
    principal,
    providerId: "claude-sub",
    credentialId: credential.id,
    baseUrl: null,
    model: MODEL,
    allowBackground: true,
    declared: declaredCapabilitySchema.parse({ kind: "generation", generation: { input: ["text"], context: { window: 8192 }, tools: { parallel: false } } }),
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });

  const { reply } = await caller.buddy.chat({ text: "Keep calling." });

  // The stop is the turn's own gate, not the runtime's max-turns error: the stand-in marks a hook stop with the round it
  // stopped after, where a runtime ceiling would reject the turn instead.
  expect(reply).toBe(`${SDK_ROUNDS_STOPPED}${String(BUDDY_ROUNDS_MAX)}`);
  const record = await caller.buddy.chatTranscript();
  expect(record.map((entry) => entry.kind)).toStrictEqual(["user", "assistant", ...Array.from({ length: BUDDY_ROUNDS_MAX }, () => "tool")]);
  const assistant = present(record.find((entry) => entry.kind === "assistant"));
  const tools = record.flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
  // Positive control: every round the ceiling admitted is on the record — the assistant names the calls and each has its
  // result entry, so a turn that ran one round fewer cannot pass.
  expect(assistant.calls).toHaveLength(BUDDY_ROUNDS_MAX);
  expect(tools).toHaveLength(BUDDY_ROUNDS_MAX);
  expect(nonEmpty(tools).every((tool) => tool.name === "connections")).toBe(true);
  // The round's usage is on its record, so the spend charger has a figure; the runtime's max-turns error carried none.
  expect(assistant.usage).toMatchObject({ tokensIn: USAGE.input, tokensOut: USAGE.output });
});
