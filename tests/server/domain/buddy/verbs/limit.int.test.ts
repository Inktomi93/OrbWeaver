// @subject packages/server/src/domain/buddy/substrate/limits.ts
// @subject packages/server/src/domain/buddy/persistence/limits.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A project's limit (D364, a D155 runaway guard) through the composed root, with the model scripted at its HTTP edge.
// Once a session's head holds a manifest its builds draw on the plugin's limit, keyed by the user and the slug, so
// every build of that project shares it and it outlives an install and an uninstall. A build stops before the step
// that would cross it, a send at the limit is refused by name, a chat turn is never refused by it, and raising it
// continues the stopped build.
import { spawn } from "node:child_process";
import { BUDDY_TASK } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { finiteReplies, present } from "@orb/testkit/iso";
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
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { builtResult, runBuild, runQueued } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
const SLUG = "limit-note";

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
    id: SLUG,
    name: "Limit note",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Notes a limit.",
    capabilities: [],
  } satisfies PluginManifest),
);

test("builds of one project share its limit through an install and an uninstall, and only a build is ever stopped by it", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  using replies = finiteReplies("project-limit", [
    // Before the head holds a manifest, the session's own limit applies.
    writeFile(PLUGIN_MANIFEST_ENTRY, MANIFEST),
    writeFile(PLUGIN_MAIN_ENTRY, "// note\n"),
    done("Made it."),
    bash("echo two"),
    done("Second."),
    bash("echo three"),
    bash("echo three again"),
    bash("echo four"),
    done("Still chatting."),
    done("Done."),
  ]);
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  await using root = await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const user = await root.actor();
  const principal = await root.principalFor(user.id);
  const caller = await root.internalCallerFor(user.id);
  await caller.buddy.hatch();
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
  const sessionId = (await caller.buddy.startSession({ name: "note" })).id;
  builtResult(await runBuild(root, principal, { sessionId, text: "Make a note plugin." }));

  // The head now holds the manifest, so the limit set is the plugin's, and the session's earlier spend is not on it.
  const limit = { tokens: 4 * STEP_TOKENS + STEP_TOKENS / 2, usd: null };
  await caller.buddy.setLimit({ sessionId, limit });
  const project = { key: { slug: SLUG }, limit };
  await expect(caller.buddy.budget({ sessionId })).resolves.toMatchObject({ project: { ...project, spent: { tokens: 0, usd: null } } });

  // The first build of the project spends two steps; the second stops at what the first left, before its third.
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Echo two." }))).toMatchObject({ end: "replied", steps: 2 });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Echo three." }))).toMatchObject({ end: "capped", steps: 2 });
  await expect(caller.buddy.budget({ sessionId })).resolves.toMatchObject({ project: { ...project, spent: { tokens: 4 * STEP_TOKENS, usd: null } } });

  // Install and uninstall the plugin: the limit and its spend stay with the project.
  const review = await caller.buddy.reviewSession({ sessionId });
  const installed = await caller.buddy.installSession({ sessionId, pin: present(review.plugin).pin });
  await caller.plugin.uninstall({ pluginId: installed.id });
  await expect(caller.buddy.budget({ sessionId })).resolves.toMatchObject({ project: { ...project, spent: { tokens: 4 * STEP_TOKENS, usd: null } } });

  // A build after the uninstall draws on the same limit: its one step spends the rest, and it stops there.
  const after = await caller.buddy.send({ sessionId, text: "Echo four." });
  expect(builtResult(await runQueued(root, principal, after.id))).toMatchObject({ end: "capped", steps: 1 });
  await expect(caller.buddy.send({ sessionId, text: "Echo five." })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.limitReached } });

  // A chat turn is never refused by a workspace limit, even a spent one.
  await expect(caller.buddy.chat({ text: "Are you there?" })).resolves.toStrictEqual({ reply: "Still chatting." });

  // The control: raising the limit continues the build that stopped at it.
  const resumed = await caller.buddy.setLimit({ sessionId, limit: { tokens: 10 * STEP_TOKENS, usd: null } });
  expect(builtResult(await runQueued(root, principal, present(resumed).id))).toMatchObject({ end: "replied", reply: "Done.", steps: 2 });
  expect((await caller.buddy.budget({ sessionId })).build?.workloadId).toBe(after.id);
});
