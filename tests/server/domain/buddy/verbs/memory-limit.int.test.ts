// @subject packages/server/src/domain/buddy/verbs/memory.ts
// @subject packages/server/src/domain/buddy/persistence/memory-calls.ts
// @subject packages/server/src/domain/buddy/persistence/limits.ts
// The buddy's memory model calls draw on the workspace limit (D364), through the composed root and the tRPC door with
// the model scripted at its HTTP edge: a digest counts toward the spend; at the limit it is not run; a keep that would
// consolidate at the limit is refused before anything is written.
import { spawn } from "node:child_process";
import { BUDDY_MEMORY_FAN_OUT } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import { BUDDY_TASK, builtinProvider } from "@orb/contracts/inference";
import type { BuddyBranchId } from "@orb/kit/ids";
import type { FiniteReplies } from "@orb/testkit/iso";
import { finiteReplies, PUBLIC_PEER_ADDRESS } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { builtResult, runBuild } from "./build-run.ts";

const PRICED = { promptTokens: 40, completionTokens: 8, costUsd: 0.01 };
const CALL_TOKENS = PRICED.promptTokens + PRICED.completionTokens;
const SLOW = { tags: ["slow" as const], timeout: 240_000 };
const reply = (text: string): { text: string; toolCalls: never[]; usage: typeof PRICED } => ({ text, toolCalls: [], usage: PRICED });
const limitReached = { cause: { code: BUDDY_OP_CODES.limitReached } };

type Caller = Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;

interface MemoryWorkspace {
  readonly principal: Principal;
  readonly caller: Caller;
  readonly sessionId: BuddyBranchId;
}

// The model's HTTP edge over a finite reply plan. `sent` counts the model calls that reached the wire.
function memoryEdge(replies: FiniteReplies<ReturnType<typeof reply>>): {
  readonly options: Parameters<typeof createServerHarness>[0];
  readonly sent: readonly string[];
} {
  const sent: string[] = [];
  const provider = createCorpusProviderExecution({
    baseUrl: builtinProvider("openrouter")?.baseUrl ?? "",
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
  const options: Parameters<typeof createServerHarness>[0] = {
    pluginSpawn: spawn,
    providerFetch: edge,
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
    networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) },
  };
  return { options, sent };
}

// A member with a hatched buddy, memory on, a priced hosted connection bound to the buddy task, and one session.
async function memoryWorkspace(root: ServerTestHarness): Promise<MemoryWorkspace> {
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
  const sessionId = (await caller.buddy.startSession({ name: "limited" })).id;
  return { principal, caller, sessionId };
}

const spentTokens = async (caller: Caller, sessionId: BuddyBranchId): Promise<number | undefined> =>
  (await caller.buddy.budget({ sessionId })).workspace?.spent.tokens;
const tokensLimit = (tokens: number): { tokens: number; usd: null } => ({ tokens, usd: null });

test("a build's digest is spend on its workspace: one step and its digest count two calls", SLOW, async () => {
  using replies = finiteReplies("digest spend", [reply("Made it."), reply("Made a thing together.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await memoryWorkspace(root);
  builtResult(await runBuild(root, principal, { sessionId, text: "Make it." }));
  expect(sent).toHaveLength(2);
  expect(await spentTokens(caller, sessionId)).toBe(2 * CALL_TOKENS);
});

test("at its limit a build's digest is not run, and a raised limit does not bring it back; with room the next one runs", SLOW, async () => {
  using replies = finiteReplies("limited digest", [reply("First done."), reply("Second done."), reply("Digest of the second.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await memoryWorkspace(root);

  // The step spends the whole limit, so its digest is not run: no call, no memory, no spend beyond the step.
  await caller.buddy.setLimit({ sessionId, limit: tokensLimit(CALL_TOKENS) });
  builtResult(await runBuild(root, principal, { sessionId, text: "First." }));
  expect(sent).toHaveLength(1);
  await expect(caller.buddy.listMemories()).resolves.toStrictEqual([]);
  expect(await spentTokens(caller, sessionId)).toBe(CALL_TOKENS);

  // Raising the limit runs nothing for the build that ended.
  await caller.buddy.setLimit({ sessionId, limit: tokensLimit(100 * CALL_TOKENS) });
  expect(sent).toHaveLength(1);

  // The control: with room, the next build's digest runs and waits for the user.
  builtResult(await runBuild(root, principal, { sessionId, text: "Second." }));
  expect(sent).toHaveLength(3);
  await expect(caller.buddy.listMemories()).resolves.toMatchObject([{ sessionId, tier: 0, blockIdx: 1, text: "Digest of the second.", kept: false }]);
  expect(await spentTokens(caller, sessionId)).toBe(3 * CALL_TOKENS);
});

test("a keep that would consolidate at the limit is refused before anything is written; with room it consolidates", SLOW, async () => {
  const builds = Array.from({ length: BUDDY_MEMORY_FAN_OUT }, (_, index) => [reply(`Build ${String(index)} done.`), reply(`Digest ${String(index)}.`)]).flat();
  using replies = finiteReplies("held keep", [...builds, reply("All four, joined.")]);
  const { options, sent } = memoryEdge(replies);
  await using root = await createServerHarness(options);
  const { principal, caller, sessionId } = await memoryWorkspace(root);
  for (let index = 0; index < BUDDY_MEMORY_FAN_OUT; index += 1) {
    builtResult(await runBuild(root, principal, { sessionId, text: `Build ${String(index)}.` }));
  }
  for (let index = 0; index < BUDDY_MEMORY_FAN_OUT - 1; index += 1) {
    await caller.buddy.keepMemory({ sessionId, tier: 0, blockIdx: index });
  }
  const last = { sessionId, tier: 0, blockIdx: BUDDY_MEMORY_FAN_OUT - 1 };
  const spent = 2 * BUDDY_MEMORY_FAN_OUT * CALL_TOKENS;
  expect(await spentTokens(caller, sessionId)).toBe(spent);

  // At the limit the completing keep is refused: the child still waits, nothing is consolidated, no call is made.
  await caller.buddy.setLimit({ sessionId, limit: tokensLimit(spent) });
  await expect(caller.buddy.keepMemory(last)).rejects.toMatchObject(limitReached);
  expect(sent).toHaveLength(2 * BUDDY_MEMORY_FAN_OUT);
  const memories = await caller.buddy.listMemories();
  expect(memories.filter((memory) => memory.tier === 1)).toStrictEqual([]);
  expect(memories).toContainEqual(expect.objectContaining({ tier: 0, blockIdx: BUDDY_MEMORY_FAN_OUT - 1, kept: false }));

  // With room the same keep writes the consolidation, and its call counts.
  await caller.buddy.setLimit({ sessionId, limit: tokensLimit(spent + 1) });
  await caller.buddy.keepMemory(last);
  await expect(caller.buddy.listMemories()).resolves.toContainEqual(expect.objectContaining({ tier: 1, blockIdx: 0, text: "All four, joined.", kept: true }));
  expect(await spentTokens(caller, sessionId)).toBe(spent + CALL_TOKENS);
});
