// @subject packages/server/src/domain/buddy/substrate/limits.ts
// @subject packages/server/src/domain/buddy/persistence/limits.ts
// @subject packages/server/src/domain/buddy/verbs/loop.ts
// A workspace's limit (D364, a D155 runaway guard) through the composed root, with the model scripted at its HTTP
// edge. The limit belongs to one session: every model call in it draws on it, a plain message turn too, and a send at
// it is refused by name. Another workspace's limit is its own, a plugin installed from the workspace carries none, a
// fork of that plugin starts with none, and a chat turn outside any workspace is never limited.

import { spawn } from "node:child_process";
import { BUDDY_REACTION_COOLDOWN_MS } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import type { TokenPricing } from "@orb/contracts/inference";
import { BUDDY_TASK, builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, LITEROUTER_PROVIDER_ID, OPENROUTER_PROVIDER_ID, WIRE } from "@orb/contracts/inference";
import type { PluginManifest } from "@orb/contracts/plugin";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { estimateTokens } from "@orb/kit/tokens";
import { finiteReplies, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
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
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_REACTION_FORMAT_NAME } from "#server/domain/buddy/substrate/index.ts";
import { COMPACTION_FORMAT } from "#server/domain/buddy/substrate/prompt.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, compactionSummaryOf, runBuild, runQueued } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const USAGE = { promptTokens: 100, completionTokens: 10 };
const STEP_TOKENS = USAGE.promptTokens + USAGE.completionTokens;
// A metered provider's connection carries a cost: a money limit applies to it and each of the buddy's calls charges the
// ledger. `hosted` reports each call's money on the wire, a whole number of dollars here so sums stay exact; `estimating`
// reports none, so its calls are charged at the connection's declared price.
const HOSTED_PROVIDERS = { hosted: OPENROUTER_PROVIDER_ID, estimating: LITEROUTER_PROVIDER_ID } as const;
type Hosted = keyof typeof HOSTED_PROVIDERS;
const STEP_USD = 2;
const priced = (reply: CorpusProviderCompletion, costUsd: number): CorpusProviderCompletion => ({ ...reply, usage: { ...USAGE, costUsd } });

const step = (calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = ""): CorpusProviderCompletion => ({
  text,
  toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  usage: USAGE,
});
const bash = (script: string): CorpusProviderCompletion => step([{ name: "bash", args: { script } }]);
const writeFile = (path: string, content: string): CorpusProviderCompletion => step([{ name: "write", args: { path, content } }]);
const done = (text: string): CorpusProviderCompletion => step([], text);
// The familiar's own line about a landed build, answered on the forced tool or as JSON text.
const reacted = (line: string): CorpusProviderCompletion => step([{ name: BUDDY_REACTION_FORMAT_NAME, args: { line } }], JSON.stringify({ line }));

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

// `hosted` scripts the model at the hosted provider's own address, the only place a connection with a cost runs.
async function limitHarness(replies: { readonly take: () => CorpusProviderCompletion }, hosted?: Hosted): Promise<ServerTestHarness> {
  const hostedUrl = hosted === undefined ? undefined : present(builtinProvider(HOSTED_PROVIDERS[hosted])?.baseUrl);
  const provider = createCorpusProviderExecution({
    ...(hostedUrl === undefined ? {} : { baseUrl: hostedUrl }),
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => replies.take(),
  });
  return await createServerHarness({
    pluginSpawn: spawn,
    providerFetch: provider.execute,
    // The hosted name resolves to a public address; any other name stays unresolved.
    ...(hostedUrl === undefined
      ? {}
      : {
          networkExecution: {
            resolver: (name) =>
              name === new URL(hostedUrl).hostname ? Promise.resolve([PUBLIC_PEER_ADDRESS]) : Promise.reject(new Error(`unscripted address: ${name}`)),
          },
        }),
    startJobs: false,
    secretBoxKey: SECRET_BOX_TEST_KEY,
  });
}

// A member with a hatched, granted buddy bound to the scripted connection, or with `hosted` to the hosted one that has a cost.
async function limitUser(root: ServerTestHarness, hosted?: Hosted, pricing?: TokenPricing): Promise<LimitUser> {
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const user = await root.actor();
  const principal = await root.principalFor(user.id);
  const caller = await root.internalCallerFor(user.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const credential = hosted === undefined ? null : await root.services.credentials.add({ principal, provider: HOSTED_PROVIDERS[hosted], key: "limit-key" });
  const connection = await root.services.connection.create({
    principal,
    providerId: hosted === undefined ? CUSTOM_OPENAI_PROVIDER_ID : HOSTED_PROVIDERS[hosted],
    credentialId: credential?.id ?? null,
    baseUrl: hosted === undefined ? CORPUS_PROVIDER_ENDPOINT : null,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: { input: ["text"], context: { window: 32_000 }, tools: { parallel: false } },
      server: { detectServer: false },
      ...(pricing === undefined
        ? {}
        : {
            routes: [
              { route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features: { pricing } },
              { route: { wire: WIRE.openaiCompat, api: null, path: null }, features: { pricing } },
            ],
          }),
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

test("a build whose next send, with the output stored since the last report, would land exactly on the token limit still runs it", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("exact-limit", [bash("echo one"), bash("echo two"), done("Done.")]);
  await using root = await limitHarness(replies);
  const { principal, caller } = await limitUser(root);
  const sessionId = (await caller.buddy.startSession({ name: "exact" })).id;
  // Two steps spent 2 * STEP_TOKENS and the third sends STEP_TOKENS and the second call's output more: the output
  // takes it past this limit.
  await caller.buddy.setLimit({ sessionId, limit: { tokens: 3 * STEP_TOKENS, usd: null } });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Count." }))).toMatchObject({ end: "capped", steps: 2 });
  const stored = (await caller.buddy.transcript({ sessionId })).findLast((entry) => entry.kind === "tool");
  const output = estimateTokens(stored?.kind === "tool" ? stored.result : "");
  expect(output).toBeGreaterThan(0);

  // The control: a limit of exactly that send is not past it, so the third step runs.
  const resumed = present(await caller.buddy.setLimit({ sessionId, limit: { tokens: 3 * STEP_TOKENS + output, usd: null } }));
  expect(builtResult(await runQueued(root, principal, resumed.id))).toMatchObject({ end: "replied", steps: 3 });
});

test("a model with a cost spends a money limit, charges the owner's cost, and a free step charges nothing", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("money-limit", [
    priced(bash("echo one"), STEP_USD),
    priced(done("Done."), STEP_USD),
    priced(done("Again."), STEP_USD),
    priced(done("Free."), 0),
  ]);
  await using root = await limitHarness(replies, "hosted");
  const { principal, caller } = await limitUser(root, "hosted");
  const sessionId = (await caller.buddy.startSession({ name: "priced" })).id;
  expect((await root.services.stats.overview(principal.userId))?.costUsd ?? null).toBeNull();

  // A money limit alone: the first step leaves room, so the build runs both steps and the second takes it past the limit.
  const limit = { tokens: null, usd: 2 * STEP_USD - 1 };
  await caller.buddy.setLimit({ sessionId, limit });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Go." }))).toMatchObject({ end: "replied", steps: 2 });
  await expect(caller.buddy.budget({ sessionId })).resolves.toMatchObject({
    workspace: { limit, spent: { tokens: 2 * STEP_TOKENS, usd: 2 * STEP_USD } },
  });
  await expect(caller.buddy.send({ sessionId, text: "Again." })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.limitReached } });
  // Spending the money limit exactly is reaching it.
  await caller.buddy.setLimit({ sessionId, limit: { tokens: null, usd: 2 * STEP_USD } });
  await expect(caller.buddy.send({ sessionId, text: "Again." })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.limitReached } });
  // The control: a limit above the spend lets the next build run, and its step is charged too.
  await caller.buddy.setLimit({ sessionId, limit: { tokens: null, usd: 2 * STEP_USD + 1 } });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Again." }))).toMatchObject({ reply: "Again." });
  // The service reported each call's money, so none of it is an estimate.
  expect(await root.services.stats.overview(principal.userId)).toMatchObject({ costUsd: 3 * STEP_USD, estimatedCostUsd: 0 });

  // A call the service reports at no cost spends tokens and no money, and owes the ledger nothing.
  const free = await limitUser(root, "hosted");
  const freeSession = (await free.caller.buddy.startSession({ name: "free" })).id;
  expect(builtResult(await runBuild(root, free.principal, { sessionId: freeSession, text: "Free." }))).toMatchObject({ reply: "Free." });
  await expect(free.caller.buddy.budget({ sessionId: freeSession })).resolves.toMatchObject({ workspace: { spent: { tokens: STEP_TOKENS, usd: 0 } } });
  expect((await root.services.stats.overview(free.principal.userId))?.costUsd ?? null).toBeNull();
});

test("a call the service reports no money for is charged at the connection's price as estimated spend, live and after Recompute", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const pricing = { inputPerMTok: 3, outputPerMTok: 15 };
  const estimatedUsd = (USAGE.promptTokens * pricing.inputPerMTok + USAGE.completionTokens * pricing.outputPerMTok) / 1_000_000;
  using replies = finiteReplies("estimated-spend", [done("Estimated."), done("Again.")]);
  await using root = await limitHarness(replies, "estimating");
  const { principal, caller } = await limitUser(root, "estimating", pricing);
  const sessionId = (await caller.buddy.startSession({ name: "estimated" })).id;
  const shown = async (): Promise<unknown> => {
    const overview = await root.services.stats.overview(principal.userId);
    return { costUsd: overview?.costUsd, estimatedCostUsd: overview?.estimatedCostUsd };
  };

  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Go." }))).toMatchObject({ reply: "Estimated." });
  expect(await shown()).toEqual({ costUsd: estimatedUsd, estimatedCostUsd: estimatedUsd });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Again." }))).toMatchObject({ reply: "Again." });
  const both = { costUsd: 2 * estimatedUsd, estimatedCostUsd: 2 * estimatedUsd };
  expect(await shown()).toEqual(both);
  await root.services.stats.reconcile(principal.userId);
  expect(await shown()).toEqual(both);
});

test("a build stopped at its limit shows on the companion and the greeting by its workspace: short of it a warning, at it reached, and none once it goes on", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("stopped-tokens", [bash("echo one"), bash("echo two"), done("Done.")]);
  await using root = await limitHarness(replies);
  const { principal, caller } = await limitUser(root);
  await caller.buddy.startSession({ name: "quiet" });
  const sessionId = (await caller.buddy.startSession({ name: "stopped" })).id;
  await expect(caller.buddy.companion()).resolves.toMatchObject({ stopped: null });

  // Two steps fit and the third would take it past the limit: the build stops before it, short of the limit.
  await caller.buddy.setLimit({ sessionId, limit: { tokens: 3 * STEP_TOKENS - 1, usd: null } });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Count." }))).toMatchObject({ end: "capped", steps: 2 });
  const warning = { sessionId, kind: "warning" };
  await expect(caller.buddy.companion()).resolves.toMatchObject({ stopped: warning });
  await expect(caller.buddy.greet()).resolves.toMatchObject({ stopped: warning });

  // A limit lowered to what the build has spent leaves it stopped, and now at the limit.
  expect(await caller.buddy.setLimit({ sessionId, limit: { tokens: 2 * STEP_TOKENS, usd: null } })).toBeNull();
  const reached = { sessionId, kind: "reached" };
  await expect(caller.buddy.companion()).resolves.toMatchObject({ stopped: reached });
  await expect(caller.buddy.greet()).resolves.toMatchObject({ stopped: reached });

  // Raising it carries the same build on, and nothing waits once it ends.
  const resumed = present(await caller.buddy.setLimit({ sessionId, limit: { tokens: 10 * STEP_TOKENS, usd: null } }));
  expect(builtResult(await runQueued(root, principal, resumed.id))).toMatchObject({ end: "replied", steps: 3 });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ stopped: null });
  await expect(caller.buddy.greet()).resolves.toMatchObject({ stopped: null });
});

test("a build stopped at a money limit reads as reached, as the connection's cost counts", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("stopped-money", [priced(bash("echo one"), STEP_USD), priced(bash("echo two"), STEP_USD)]);
  await using root = await limitHarness(replies, "hosted");
  const { principal, caller } = await limitUser(root, "hosted");
  const sessionId = (await caller.buddy.startSession({ name: "priced" })).id;
  // The first step leaves room and the second takes the spend past the limit, so the build stops before a third.
  await caller.buddy.setLimit({ sessionId, limit: { tokens: null, usd: 2 * STEP_USD - 1 } });
  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Go." }))).toMatchObject({ end: "capped", steps: 2 });
  await expect(caller.buddy.companion()).resolves.toMatchObject({ stopped: { sessionId, kind: "reached" } });
});

test("a refused compaction charges every attempt that answered, even though the session stays uncompacted", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A summary missing its next step is refused, so the turn retries; both attempts answered and are metered. The
  // session is left uncompacted, and the refusal is not a refund of what the provider answered.
  const { nextStep: _dropped, ...withoutNextStep } = compactionSummaryOf("unused");
  const partial = priced(step([{ name: COMPACTION_FORMAT.name, args: withoutNextStep }], ""), STEP_USD);
  using replies = finiteReplies("refused-compaction-charge", [priced(bash("echo hi"), STEP_USD), priced(done("Done."), STEP_USD), partial, partial]);
  await using root = await limitHarness(replies, "hosted");
  const { principal, caller } = await limitUser(root, "hosted");
  const sessionId = (await caller.buddy.startSession({ name: "refused" })).id;

  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Say hi." }))).toMatchObject({ end: "replied", steps: 2 });
  await expect(caller.buddy.compact({ sessionId })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.compactionRefused } });

  // The build's two steps and both answered compaction attempts, on the owner's ledger.
  expect((await root.services.stats.overview(principal.userId))?.costUsd).toBe(4 * STEP_USD);
});

test("a landed build's line from the familiar's own model charges the owner's cost and counts against the workspace's money", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("reaction-spend", [priced(done("Done."), STEP_USD), priced(reacted("Lit!"), STEP_USD)]);
  let tick = (): void => undefined;
  await using root = await limitHarness(
    {
      take: () => {
        tick();
        return replies.take();
      },
    },
    "hosted",
  );
  // Each call takes a whole cooldown, as a real build's step takes minutes, so the build's landing speaks.
  tick = (): void => {
    root.clock.advance(BUDDY_REACTION_COOLDOWN_MS);
  };
  const { principal, caller } = await limitUser(root, "hosted");
  const sessionId = (await caller.buddy.startSession({ name: "priced" })).id;

  expect(builtResult(await runBuild(root, principal, { sessionId, text: "Go." }))).toMatchObject({ end: "replied", steps: 1 });
  expect((await caller.buddy.companion()).reaction).toMatchObject({ event: "landed", source: "model", line: "Lit!" });
  expect((await root.services.stats.overview(principal.userId))?.costUsd).toBe(2 * STEP_USD);
  await expect(caller.buddy.budget({ sessionId })).resolves.toMatchObject({ workspace: { spent: { tokens: 2 * STEP_TOKENS, usd: 2 * STEP_USD } } });
});
