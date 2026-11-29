// @subject packages/server/src/domain/buddy/verbs/memory.ts
// @subject packages/server/src/domain/buddy/persistence/memories.ts
// @subject packages/server/src/domain/buddy/substrate/memory.ts
// The buddy's memory under its user's consent (D55's grid, owner ruling for the buddy), through the composed root and
// the tRPC door with the model scripted at its HTTP edge. With memory off a build writes and charges nothing; on, its
// digest waits for the user and is never recalled until kept; keeping a block's last child writes its consolidation;
// forgetting cascades up and down; deleting the buddy purges every memory.
import { spawn } from "node:child_process";
import { BUDDY_TASK, builtinProvider } from "@orb/contracts/inference";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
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
import { z } from "zod";
import { BUDDY_MEMORY_FAN_OUT } from "#server/domain/buddy/substrate/memory.ts";
import { builtResult, runBuild } from "./build-run.ts";

const PRICED = { promptTokens: 40, completionTokens: 8, costUsd: 0.01 };
const SECRET_LINE = "the vault code is 4417";
const bodySchema = z.object({ messages: z.array(z.object({ role: z.string(), content: z.unknown() })) });
// The system text a model request carried: the stable prompt and the build's companion block.
const systemOf = (body: string | undefined): string =>
  bodySchema
    .parse(JSON.parse(body ?? "{}"))
    .messages.filter((message) => message.role === "system")
    .map((message) => JSON.stringify(message.content))
    .join("\n");
const reply = (text: string): { text: string; toolCalls: never[]; usage: typeof PRICED } => ({ text, toolCalls: [], usage: PRICED });

test("memory waits for its user's consent: off writes and charges nothing, a waiting digest is never recalled, a kept one is", {
  tags: ["slow"],
  timeout: 180_000,
}, async () => {
  const sent: string[] = [];
  using replies = finiteReplies("memory", [
    // Memory off: one build, no digest call.
    reply(`Noted: ${SECRET_LINE}.`),
    // Memory on: the build, then its digest.
    reply("Made the weather note."),
    reply("Built a weather note together."),
    // The next build sends its preamble; then its digest.
    reply("Hello again."),
    reply("Said hello."),
    // The third build, after the keep, recalls the kept digest; then its digest.
    reply("Still here."),
    reply("Checked in."),
  ]);
  const hosted = builtinProvider("openrouter")?.baseUrl ?? "";
  const provider = createCorpusProviderExecution({
    baseUrl: hosted,
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  const edge: typeof fetch = async (input, init) => {
    const request = new Request(input, init);
    if (request.method === "POST" && request.url.endsWith("/chat/completions")) {
      sent.push(await request.clone().text());
    }
    return await provider.execute(request);
  };
  await using root = await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: edge,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ name: "Pip" });
  await caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run"] });
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: "memory-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: "openrouter",
    credentialId: credential.id,
    baseUrl: null,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } } },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  const sessionId = (await caller.buddy.startSession({ name: "memory" })).id;
  const spent = async (): Promise<number | null | undefined> => (await caller.stats.overview())?.costUsd;

  // Memory off: the build runs one model call, writes no memory and charges only that call.
  builtResult(await runBuild(root, principal, { sessionId, text: `Remember ${SECRET_LINE}.` }));
  expect(sent).toHaveLength(1);
  await expect(caller.buddy.listMemories()).resolves.toStrictEqual([]);
  expect(await spent()).toBeCloseTo(PRICED.costUsd);

  // Memory on: the build's digest is a second, charged call, and it waits for the user.
  await caller.buddy.setMemoryOn({ on: true });
  builtResult(await runBuild(root, principal, { sessionId, text: "Make a weather note." }));
  expect(sent).toHaveLength(3);
  expect(await spent()).toBeCloseTo(3 * PRICED.costUsd);
  await expect(caller.buddy.listMemories()).resolves.toMatchObject([{ sessionId, tier: 0, blockIdx: 1, text: "Built a weather note together.", kept: false }]);

  // A waiting digest is not recalled: the next build's companion block names the buddy and holds no memory.
  builtResult(await runBuild(root, principal, { sessionId, text: "Hello." }));
  expect(systemOf(sent[3])).toContain("Your name is Pip.");
  expect(systemOf(sent[3])).not.toContain("Built a weather note together.");

  // Kept, it is recalled, as the digest and never as a transcript line.
  await caller.buddy.keepMemory({ sessionId, tier: 0, blockIdx: 1 });
  builtResult(await runBuild(root, principal, { sessionId, text: "Still there?" }));
  const system = systemOf(sent[5]);
  expect(system).toContain("Built a weather note together.");
  expect(system).not.toContain(SECRET_LINE);
  await expect(caller.buddy.companion()).resolves.toMatchObject({ memoryOn: true, bond: { xp: expect.any(Number) } });
});

test("keeping a block's last child writes its consolidation; forgetting cascades up and down; deleting the buddy purges", {
  tags: ["slow"],
  timeout: 240_000,
}, async () => {
  const builds = Array.from({ length: BUDDY_MEMORY_FAN_OUT }, (_, index) => [reply(`Build ${String(index)} done.`), reply(`Digest ${String(index)}.`)]).flat();
  using replies = finiteReplies("consolidation", [...builds, reply("All four builds, joined.")]);
  const hosted = builtinProvider("openrouter")?.baseUrl ?? "";
  const provider = createCorpusProviderExecution({
    baseUrl: hosted,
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
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  });
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const principal = await root.principalFor(member.id);
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch();
  await caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run"] });
  const credential = await root.services.credentials.add({ principal, provider: "openrouter", key: "memory-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: "openrouter",
    credentialId: credential.id,
    baseUrl: null,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: { kind: "generation", generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } } },
  });
  await caller.connection.setBinding({ task: BUDDY_TASK, connectionId: connection.id });
  await caller.buddy.setMemoryOn({ on: true });
  const sessionId = (await caller.buddy.startSession({ name: "grid" })).id;
  for (let index = 0; index < BUDDY_MEMORY_FAN_OUT; index += 1) {
    builtResult(await runBuild(root, principal, { sessionId, text: `Build ${String(index)}.` }));
  }
  // Every child but the last kept writes nothing above; the last one writes the block's consolidation, kept.
  for (let index = 0; index < BUDDY_MEMORY_FAN_OUT - 1; index += 1) {
    await caller.buddy.keepMemory({ sessionId, tier: 0, blockIdx: index });
  }
  expect((await caller.buddy.listMemories()).filter((memory) => memory.tier === 1)).toStrictEqual([]);
  await caller.buddy.keepMemory({ sessionId, tier: 0, blockIdx: BUDDY_MEMORY_FAN_OUT - 1 });
  await expect(caller.buddy.listMemories()).resolves.toContainEqual(
    expect.objectContaining({ tier: 1, blockIdx: 0, text: "All four builds, joined.", kept: true }),
  );
  await expect(caller.buddy.keepMemory({ sessionId, tier: 0, blockIdx: 0 })).toThrowTRPCError("NOT_FOUND");

  // Forgetting one child takes the consolidation over it too, and leaves its siblings.
  await caller.buddy.forgetMemory({ sessionId, tier: 0, blockIdx: 1 });
  expect((await caller.buddy.listMemories()).map((memory) => [memory.tier, memory.blockIdx])).toStrictEqual([
    [0, 0],
    [0, 2],
    [0, 3],
  ]);

  // Deleting the buddy purges every memory: a new hatch finds none.
  await caller.buddy.delete();
  await caller.buddy.hatch();
  await expect(caller.buddy.listMemories()).resolves.toStrictEqual([]);
});
