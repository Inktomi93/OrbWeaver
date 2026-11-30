// @subject packages/server/src/domain/buddy/substrate/limits.ts
// @subject packages/server/src/domain/buddy/persistence/limits.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A workspace's limit (D364, a D155 runaway guard) through the composed root, with the model scripted at its HTTP
// edge. The limit belongs to one session: every model call in it draws on it, a plain message turn too, and a send at
// it is refused by name. Another workspace's limit is its own, a plugin installed from the workspace carries none, a
// fork of that plugin starts with none, and a chat turn outside any workspace is never limited.

import { spawn } from "node:child_process";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { finiteReplies, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
} from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, runBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: "write", args: { path, content } }]);
const done = (text: string): CorpusProviderCompletion => step([], text);

const MANIFEST = JSON.stringify(
  pluginManifestSchema.parse({
    id: "limit-note",
    name: "Limit note",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Notes a limit.",
    capabilities: [],
  } satisfies PluginManifest),
);

interface LimitUser {
  readonly principal: Principal;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
}

async function limitHarness(replies: { readonly take: () => CorpusProviderCompletion }): Promise<ServerTestHarness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  return await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
}

// A member with a hatched, granted buddy bound to the scripted connection.
async function limitUser(root: ServerTestHarness): Promise<LimitUser> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const user = await root.actor();
  const principal = await root.principalFor(user.id);
  const caller = await root.internalCallerFor(user.id);
  await caller.buddy.hatch({ connectionId: await buddyModel(caller) });
  await caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run"] });
  const connection = await root.services.connection.create({
    principal,
    providerId: "custom-openai",
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      features: { detectServer: false },
    },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  return { principal, caller };
}

test("a plain message turn draws on its workspace's limit and is refused at it; another workspace and the chat area are not", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("workspace-limit", [done("Hello."), done("Hello from the other one."), done("Still chatting."), done("Again.")]);
  await using root = await limitHarness(replies);
  const { principal, caller } = await limitUser(root);
  const limited = (await caller.buddy.startSession({ name: "limited" })).id;
  const open = (await caller.buddy.startSession({ name: "open" })).id;
  await caller.buddy.setLimit({ sessionId: limited, limit: { tokens: STEP_TOKENS, usd: null } });

  // A message that runs no tool is one model turn, and it spends the whole limit.
  expect(builtResult(await runBuild(root, principal, { sessionId: limited, text: "Hi." }))).toMatchObject({ end: "replied", steps: 1 });
  await expect(caller.buddy.send({ sessionId: limited, text: "Hi again." })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.limitReached } });
  await expect(caller.buddy.compact({ sessionId: limited })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.limitReached } });
  await expect(caller.buddy.budget({ sessionId: limited })).resolves.toMatchObject({
    workspace: { sessionId: limited, limit: { tokens: STEP_TOKENS, usd: null }, spent: { tokens: STEP_TOKENS, usd: null } },
  });

  // The other workspace has no limit and spends on its own; the limited one's spend is not on it.
  expect(builtResult(await runBuild(root, principal, { sessionId: open, text: "Hi." }))).toMatchObject({ end: "replied" });
  await expect(caller.buddy.budget({ sessionId: open })).resolves.toMatchObject({
    workspace: { sessionId: open, limit: null, spent: { tokens: STEP_TOKENS, usd: null } },
  });

  // A chat turn outside any workspace is never limited.
  await expect(caller.buddy.chat({ text: "Are you there?" })).resolves.toStrictEqual({ reply: "Still chatting." });
  // The control: a raised limit lets the limited workspace go on.
  await caller.buddy.setLimit({ sessionId: limited, limit: { tokens: 10 * STEP_TOKENS, usd: null } });
  expect(builtResult(await runBuild(root, principal, { sessionId: limited, text: "Hi again." }))).toMatchObject({ reply: "Again." });
});

test("a plugin installed from a limited workspace carries no limit, and a fork of it starts a workspace with none", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  using replies = finiteReplies("no-carry", [
    writeFile(PLUGIN_MANIFEST_ENTRY, MANIFEST),
    writeFile(PLUGIN_MAIN_ENTRY, "// note\n"),
    done("Made it."),
    bash("echo fork"),
    done("Forked."),
  ]);
  await using root = await limitHarness(replies);
  const { principal, caller } = await limitUser(root);
  const sessionId = (await caller.buddy.startSession({ name: "note" })).id;
  const limit = { tokens: 10 * STEP_TOKENS, usd: null };
  await caller.buddy.setLimit({ sessionId, limit });
  builtResult(await runBuild(root, principal, { sessionId, text: "Make a note plugin." }));
  const review = await caller.buddy.reviewSession({ sessionId });
  const installed = await caller.buddy.installSession({ sessionId, pin: present(review.plugin).pin, enable: false });

  // The fork is a new workspace: no limit, and none of the source workspace's spend.
  const fork = await caller.buddy.forkPlugin({ name: "fork", source: { kind: "install", pluginId: installed.id } });
  await expect(caller.buddy.budget({ sessionId: fork.id })).resolves.toMatchObject({ workspace: { sessionId: fork.id, limit: null, spent: { tokens: 0 } } });
  expect(builtResult(await runBuild(root, principal, { sessionId: fork.id, text: "Echo." }))).toMatchObject({ end: "replied", steps: 2 });

  // Uninstalling changes nothing on either side: the source keeps its own limit, the fork still has none.
  await caller.plugin.uninstall({ pluginId: installed.id });
  await expect(caller.buddy.budget({ sessionId })).resolves.toMatchObject({ workspace: { limit, spent: { tokens: 3 * STEP_TOKENS } } });
  await expect(caller.buddy.budget({ sessionId: fork.id })).resolves.toMatchObject({ workspace: { limit: null, spent: { tokens: 2 * STEP_TOKENS } } });
});
