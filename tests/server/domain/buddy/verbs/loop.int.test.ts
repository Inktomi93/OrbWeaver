// @subject packages/server/src/domain/buddy/verbs/loop.ts
// @subject packages/server/src/domain/buddy/verbs/agent-tools.ts
// @subject packages/server/src/domain/buddy/substrate/context.ts
// The buddy loop (D366) through the composed root, with the model scripted at its HTTP edge: each step is one chat
// turn on the buddy role's connection, the tools come from the tool-use registry, and the session record keeps
// everything while trimming, the batch reminder, compaction and the restatement shape only what a step sends.

import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { automationTriggerFor } from "@orb/contracts/automation";
import { BUDDY_ASK_TOOL, BUDDY_RULE_PROPOSALS_DIR, BUDDY_TOOL_NAMES } from "@orb/contracts/buddy";
import type { Principal } from "@orb/contracts/identity";
import type { EndpointFeatures } from "@orb/contracts/inference";
import { BUDDY_TASK } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import type { WorkloadEvent } from "@orb/contracts/workloads";
import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { MS_PER_MINUTE, UTC_TIME_ZONE } from "@orb/kit/time";
import { estimateTokens } from "@orb/kit/tokens";
import { appendedBy, finiteReplies, nonEmpty, present } from "@orb/testkit/iso";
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
import { GIT_SUBCOMMANDS } from "@orb/workbench";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import { BUDDY_HOST_COMMANDS, COMPACT_AT_SHARE, REPLY_RESERVE_SHARE, SMALL_WINDOW_TOKENS, TRIM_START_SHARE } from "#server/domain/buddy/contract/loop.ts";
import { PROPOSAL_ANSWERS_LABEL, proposalAnswerLine } from "#server/domain/buddy/substrate/companion.ts";
import {
  BATCH_NUDGE_LINE,
  BUDDY_PLAIN_TEXT_LINE,
  buddySystemPrompt,
  COMPACTION_FORMAT,
  COMPACTION_INSTRUCTION,
  RESTATE_LINE,
} from "#server/domain/buddy/substrate/prompt.ts";
import { HOST_REFUSED_EXIT } from "#workbench/refusal-line.ts";
import { buddyModel } from "../buddy-model.ts";
import { builtResult, compactionSummaryOf, runBuild, runQueued, startBuild } from "./build-run.ts";

type CorpusProviderCompletion = NonNullable<ReturnType<NonNullable<Parameters<typeof createCorpusProviderExecution>[0]["completion"]>>>;

const requestSchema = z.object({
  messages: z.array(z.looseObject({ role: z.string(), content: z.unknown() })),
  tools: z
    .array(z.object({ function: z.object({ name: z.string(), description: z.string(), parameters: z.unknown(), strict: z.boolean().optional() }) }))
    .optional(),
});
type SentRequest = z.infer<typeof requestSchema>;

const USAGE = { promptTokens: 100, completionTokens: 10 };

function step(calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = "", usage = USAGE): CorpusProviderCompletion {
  return { text, toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })), usage };
}
const bash = (script: string, usage = USAGE): CorpusProviderCompletion => step([{ name: "bash", args: { script } }], "", usage);
const done = (text: string): CorpusProviderCompletion => step([], text);
// The corpus connection declares no native structured output, so a compaction answers as its forced tool call.
const summarize = (nextStep: string): CorpusProviderCompletion => step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf(nextStep) }]);

function textOf(content: unknown): string {
  if (typeof content === "string") {
    return content;
  }
  return Array.isArray(content)
    ? content.map((part: unknown) => (typeof part === "object" && part !== null && "text" in part ? String(part.text) : "")).join("")
    : "";
}
const systemOf = (request: SentRequest): string => textOf(request.messages.find((message) => message.role === "system")?.content);
const lastOf = (request: SentRequest): string => textOf(request.messages.at(-1)?.content);
const toolTexts = (request: SentRequest): string[] => request.messages.filter((message) => message.role === "tool").map((message) => textOf(message.content));

/** The endpoint features a case sets on its scripted model: whether and how strict tool input rides. */
type StrictFeatures = Partial<Pick<EndpointFeatures, "strictJson" | "structuredMode">>;

interface LoopBuddy {
  readonly root: ServerTestHarness;
  readonly principal: Principal;
  readonly caller: Awaited<ReturnType<ServerTestHarness["internalCallerFor"]>>;
  readonly sessionId: BuddyBranchId;
  readonly sent: SentRequest[];
  readonly bind: (window: number, features?: StrictFeatures) => Promise<void>;
  /** Bind another user's buddy role to a scripted model of `window` tokens. */
  readonly bindFor: (principal: Principal, window: number) => Promise<void>;
}

/** A hatched buddy with its role bound to a scripted generation model of `window` tokens that makes tool calls. */
async function loopBuddy(replies: { readonly take: () => CorpusProviderCompletion }, window: number): Promise<LoopBuddy & AsyncDisposable> {
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(await createServerHarness({ pluginSpawn: spawn, providerFetch: provider.execute, startJobs: false }));
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const bindFor = async (owner: Principal, size: number, features: StrictFeatures = {}): Promise<void> => {
    const row = await root.services.connection.create({
      principal: owner,
      providerId: "custom-openai",
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: size }, tools: { parallel: false } },
        features: { detectServer: false, ...features },
      },
    });
    await (await root.internalCallerFor(owner.userId)).connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });
  };
  const bind = (size: number, features?: StrictFeatures): Promise<void> => bindFor(principal, size, features);
  await bind(window);
  const sessionId = (await caller.buddy.startSession({ name: "loop" })).id;
  const stack = construction.move();
  return { root, principal, caller, sessionId, sent, bind, bindFor, [Symbol.asyncDispose]: () => stack.disposeAsync() };
}

async function fileText(buddy: LoopBuddy, path: string): Promise<string> {
  const run = await buddy.root.services.buddy.runWorkbench({ principal: buddy.principal, sessionId: buddy.sessionId, script: `cat ${path}` });
  return run.kind === "finished" ? run.stdout : `stopped: ${run.detail}`;
}

/** Wait until the buddy's question is published, so an answer sent now lands in the open ask (4463). */
async function questionOpen(buddy: LoopBuddy): Promise<void> {
  await expect.poll(async () => (await buddy.caller.notifications.list()).items[0]?.payload.type, { timeout: 30_000 }).toBe("buddy-needs-input");
}

test("the loop offers bash, write and edit from the registry, shows the model the compressed copy, and refuses an edit of unseen text", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("loop", [
    step([{ name: "write", args: { path: "notes.txt", content: "alpha\nbeta\n" } }]),
    bash("for i in 1 2 3 4 5 6; do echo same; done"),
    step([{ name: "edit", args: { path: "notes.txt", oldText: "gamma\nbeta", newText: "x" } }]),
    step([{ name: "edit", args: { path: "notes.txt", oldText: "beta", newText: "delta" } }]),
    bash("printf 'hidden\\n' > hidden.txt"),
    step([{ name: "edit", args: { path: "hidden.txt", oldText: "hidden", newText: "shown" } }]),
    step([{ name: "edit", args: { path: "hidden.txt", oldText: "hidden", newText: "shown" } }]),
    step([{ name: "edit", args: { path: "notes.txt", oldText: "a", newText: "A" } }]),
    done("Done."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Make a notes file." }));

  expect(result).toMatchObject({
    end: "replied",
    reply: "Done.",
    steps: 9,
    spend: { tokens: 9 * (USAGE.promptTokens + USAGE.completionTokens), costUsd: null },
  });
  expect(buddy.sent[0]?.tools?.map((tool) => tool.function.name)).toStrictEqual(["bash", "write", "edit", "ask_user"]);
  // The system prompt names where skills load from and carries none of their text.
  const skills = await readFile(new URL("../../../../../packages/plugin-sdk/skills/getting-started.md", import.meta.url), "utf8");
  const skillLine = skills.split("\n").find((line) => line.length > 60) ?? "";
  expect(skillLine.length).toBeGreaterThan(60);
  expect(systemOf(buddy.sent[0] ?? { messages: [] })).toContain("/skills/README.md");
  // The console prints the model's words as typed, so the model is told to write plain text.
  expect(systemOf(buddy.sent[0] ?? { messages: [] })).toContain(BUDDY_PLAIN_TEXT_LINE);
  expect(systemOf(buddy.sent[0] ?? { messages: [] })).not.toContain(skillLine);
  // The model read the workbench's shown copy: six identical lines arrive as one line with a count.
  const bashResult = toolTexts(buddy.sent[2] ?? { messages: [] }).at(-1) ?? "";
  expect(bashResult).toContain("same [repeated 6 times]");
  expect(bashResult).not.toContain("same\\nsame");
  // The unseen edit is refused with the file's current text, and the seen one lands.
  expect(toolTexts(buddy.sent[3] ?? { messages: [] }).at(-1)).toContain(JSON.stringify("alpha\nbeta\n").slice(1, -1));
  expect(await fileText(buddy, "notes.txt")).toBe("alpha\ndelta\n");
  // A file the model never read is refused even though the text is there; the refusal shows it, so the retry lands.
  expect(await fileText(buddy, "hidden.txt")).toBe("shown\n");
  // Nothing after the last step: the fill is that step's reported prompt and reply.
  expect((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill).toBe(USAGE.promptTokens + USAGE.completionTokens);
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  expect(transcript.map((entry) => entry.kind)).toStrictEqual(["user", ...Array.from({ length: 8 }, () => ["assistant", "tool"]).flat(), "assistant"]);
  expect(transcript.filter((entry) => entry.kind === "tool").map((entry) => entry.isError)).toStrictEqual([
    false,
    false,
    true,
    false,
    false,
    true,
    false,
    true,
  ]);
});

test("old bulk is trimmed in the copy only, a trimmed write still counts as seen, the reminder rides the copy, and the prefix holds", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const big = `MARKER-ONE ${"lorem ipsum ".repeat(4000)}`;
  using replies = finiteReplies("trim", [
    step([{ name: "write", args: { path: "big.txt", content: big } }]),
    bash("echo one"),
    bash("echo two"),
    bash("echo three"),
    step([{ name: "edit", args: { path: "big.txt", oldText: "MARKER-ONE", newText: "MARKER-TWO" } }]),
    done("Edited."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);
  await buddy.caller.buddy.setContextSize({ tokens: 17_000 });

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Mark the big file." }));

  const [, second, third, , fifth] = buddy.sent;
  // Two steps before any block boundary moves: the later copy starts with every byte of the earlier one.
  expect(JSON.stringify(third?.messages.slice(0, second?.messages.length))).toBe(JSON.stringify(second?.messages));
  expect(third?.tools).toStrictEqual(second?.tools);
  expect(JSON.stringify(second?.messages)).toContain("lorem ipsum lorem");
  // By the fifth step the write's body is trimmed from the copy and the single-lookup run earned the reminder.
  expect(JSON.stringify(fifth?.messages)).not.toContain("lorem ipsum lorem");
  expect(lastOf(fifth ?? { messages: [] })).toBe(BATCH_NUDGE_LINE);
  // The edit named text the model saw only in the trimmed write: the stored record still holds it, so it landed.
  expect((await fileText(buddy, "big.txt")).startsWith("MARKER-TWO ")).toBe(true);
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  const write = transcript.find((entry) => entry.kind === "assistant" && entry.calls[0]?.name === "write");
  expect(write?.kind === "assistant" ? JSON.parse(write.calls[0]?.arguments ?? "{}") : null).toStrictEqual({ path: "big.txt", content: big });
  expect(JSON.stringify(transcript)).not.toContain(BATCH_NUDGE_LINE);
});

test("a small window loads only the core commands and a locked command loads for the next call", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("small", [bash("echo 'console.log(1 + 1)' | js"), bash("echo 'console.log(1 + 1)' | js"), done("Two.")]);
  await using buddy = await loopBuddy(replies, 8000);

  expect(await buddy.caller.buddy.context({})).toMatchObject({ size: 8000, window: 8000, smallWindow: true, clampReason: null });
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Add one and one." }));

  const tools = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => entry.asked)).toStrictEqual([["js"], []]);
  expect(tools.map((entry) => JSON.parse(entry.result))).toMatchObject([
    { exitCode: HOST_REFUSED_EXIT, stdout: "" },
    { exitCode: 0, stdout: "2\n" },
  ]);
});

test("a build offers every buddy tool, and the bash tool teaches every host command and git subcommand", async () => {
  using replies = finiteReplies("tools", [done("Hi.")]);
  await using buddy = await loopBuddy(replies, 32_000);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Hello." }));

  const tools = buddy.sent[0]?.tools ?? [];
  expect(tools.map((tool) => tool.function.name)).toStrictEqual([...BUDDY_TOOL_NAMES]);
  const shell = tools.find((tool) => tool.function.name === BUDDY_TOOL_NAMES[0])?.function.description ?? "";
  expect(BUDDY_HOST_COMMANDS.filter((command) => !new RegExp(`\`${command}[\` ]`, "u").test(shell))).toStrictEqual([]);
  expect(GIT_SUBCOMMANDS.filter((subcommand) => !shell.includes(`\`git ${subcommand}`))).toStrictEqual([]);
});

test("a small window's fixed prefix, its prompt and every tool definition, fits under the point where trimming starts", async () => {
  const size = 8000;
  using replies = finiteReplies("small prefix", [done("Hi.")]);
  await using buddy = await loopBuddy(replies, size);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Hello." }));

  // Trimming shortens only the history, so a fixed prefix past this point would leave every step trimming to no avail.
  const first = buddy.sent[0] ?? { messages: [] };
  expect(systemOf(first).startsWith(buddySystemPrompt(true))).toBe(true);
  expect(estimateTokens(buddySystemPrompt(true)) + estimateTokens(JSON.stringify(first.tools))).toBeLessThan(size * TRIM_START_SHARE);
});

test("the system prompt and the tool definitions are byte-identical across a build's question and the step its answer resumes", async () => {
  using replies = finiteReplies("resume", [step([{ name: BUDDY_ASK_TOOL, args: { question: "Which game is it for?" } }]), bash("ls"), done("Built.")]);
  await using buddy = await loopBuddy(replies, 32_000);

  const build = await startBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Make me a plugin." });
  await questionOpen(buddy);
  // The answer resumes THAT build as the call's result; the model's next step is the same build's second request.
  expect((await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Blades in the Dark." })).id).toBe(build.id);
  expect(builtResult(await build.ran).end).toBe("replied");

  expect(buddy.sent).toHaveLength(3);
  expect(buddy.sent.filter((request) => !systemOf(request).startsWith(buddySystemPrompt(false)))).toStrictEqual([]);
  expect(new Set(buddy.sent.map((request) => JSON.stringify(request.tools))).size).toBe(1);
});

test("the context size clamps to the window with a reason, a small size turns small-window on, and a new model clamps again", async () => {
  using replies = finiteReplies("size", []);
  await using buddy = await loopBuddy(replies, 32_000);

  expect(await buddy.caller.buddy.context({})).toStrictEqual({
    size: 32_000,
    window: 32_000,
    requested: null,
    clampReason: null,
    smallWindow: false,
    fill: null,
  });
  await buddy.caller.buddy.setContextSize({ tokens: 50_000 });
  expect(await buddy.caller.buddy.context({})).toMatchObject({ size: 32_000, requested: 50_000, clampReason: expect.stringMatching(/32000/u) });
  await buddy.caller.buddy.setContextSize({ tokens: 32_000 });
  expect(await buddy.caller.buddy.context({})).toMatchObject({ size: 32_000, requested: 32_000, clampReason: null });
  await buddy.caller.buddy.setContextSize({ tokens: SMALL_WINDOW_TOKENS });
  expect(await buddy.caller.buddy.context({})).toMatchObject({ size: SMALL_WINDOW_TOKENS, smallWindow: false });
  await buddy.caller.buddy.setContextSize({ tokens: 10_000 });
  const fresh = await buddy.caller.buddy.context({ sessionId: buddy.sessionId });
  expect(fresh).toMatchObject({ size: 10_000, clampReason: null, smallWindow: true });
  // An empty session is already as full as the prompt and tools its first step sends.
  expect(fresh.fill).toBeGreaterThan(0);
  await buddy.bind(8000);
  expect(await buddy.caller.buddy.context({})).toMatchObject({ size: 8000, window: 8000, requested: 10_000, clampReason: expect.stringMatching(/8000/u) });
  await buddy.caller.buddy.setContextSize({ tokens: null });
  expect(await buddy.caller.buddy.context({})).toMatchObject({ size: 8000, requested: null, clampReason: null });
});

test("compaction keeps the record, records the host's open state over the model's claim, restates before tools, and runs by hand", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const fake = `${ID_PREFIX.buddySnapshot}_01jzzzzzzzzzzzzzzzzzzzzzzz`;
  using replies = finiteReplies("compact", [
    bash("echo hi", { promptTokens: 17_000, completionTokens: 10 }),
    summarize(`stop at head snapshot ${fake}.`),
    done("Goal: say hi. Open state: hi ran. Next step: finish."),
    done("Finished."),
    summarize("finish."),
  ]);
  await using buddy = await loopBuddy(replies, 20_000);
  const before = (await buddy.caller.buddy.listSessions())[0];

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  const [, compaction, restatement, after] = buddy.sent;
  // The compaction is offered only its own summary tool, the structured vehicle of a wire with no native format, and
  // carries no tool rows: the call and its result arrive as text.
  expect(compaction?.tools?.map((tool) => tool.function.name)).toStrictEqual([COMPACTION_FORMAT.name]);
  expect(lastOf(compaction ?? { messages: [] })).toBe(COMPACTION_INSTRUCTION);
  expect(compaction?.messages.filter((message) => message.role === "tool" || "tool_calls" in message)).toStrictEqual([]);
  expect(JSON.stringify(compaction?.messages)).toContain("[called bash");
  expect(restatement?.tools).toBeUndefined();
  expect(lastOf(restatement ?? { messages: [] })).toBe(RESTATE_LINE);
  expect(after?.tools?.map((tool) => tool.function.name)).toStrictEqual(["bash", "write", "edit", "ask_user"]);
  const head = (await buddy.caller.buddy.listSessions())[0]?.headSnapshotId;
  expect(head).toBe(before?.headSnapshotId);
  const opening = textOf(after?.messages.find((message) => message.role === "user")?.content);
  expect(opening).toContain(`Head snapshot: ${String(head)}`);
  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  expect(transcript.slice(0, 3).map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool"]);
  const stored = transcript.find((entry) => entry.kind === "compaction");
  expect(stored).toMatchObject({ throughSeq: 3, manual: false, openState: expect.stringContaining(`Head snapshot: ${String(head)}`) });
  expect(stored?.kind === "compaction" ? stored.openState : fake).not.toContain(fake);

  await buddy.caller.buddy.compact({ sessionId: buddy.sessionId });
  expect(
    (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "compaction").map((entry) => entry.manual),
  ).toStrictEqual([false, true]);
  await expect(buddy.caller.buddy.compact({ sessionId: buddy.sessionId })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.nothingToCompact } });
});

test("a summary missing its next step is retried with the issue, then refused uncompacted; a whole one renders once and resumes byte-stable", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const { nextStep: _dropped, ...withoutNextStep } = compactionSummaryOf("unused");
  const partial = step([{ name: COMPACTION_FORMAT.name, args: withoutNextStep }]);
  const whole = { ...compactionSummaryOf("finish the greeting."), ruledOut: [{ approach: "printf", why: "echo is enough" }] };
  using replies = finiteReplies("structured summary", [
    bash("echo hi"),
    done("Done."),
    partial,
    partial,
    partial,
    step([{ name: COMPACTION_FORMAT.name, args: whole }]),
    done("Goal: greet. Next step: finish the greeting."),
    done("Greeted."),
    done("Greeted again."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  await expect(buddy.caller.buddy.compact({ sessionId: buddy.sessionId })).rejects.toMatchObject({
    cause: { code: BUDDY_OP_CODES.compactionRefused },
  });
  const [first, retry] = buddy.sent.slice(2);
  expect(lastOf(first ?? { messages: [] })).toBe(COMPACTION_INSTRUCTION);
  // The retry names the missing field to the model.
  expect(lastOf(retry ?? { messages: [] })).toContain("nextStep");
  const kinds = async (): Promise<readonly string[]> => (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind);
  expect(await kinds()).toStrictEqual(["user", "assistant", "tool", "assistant"]);

  // The positive control: a retry that completes the summary compacts, and the row is the rendered object.
  await buddy.caller.buddy.compact({ sessionId: buddy.sessionId });
  expect(await kinds()).toStrictEqual(["user", "assistant", "tool", "assistant", "compaction"]);
  const stored = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).at(-1);
  const summary = stored?.kind === "compaction" ? stored.summary : "";
  expect(summary).toContain("Next step: finish the greeting.");
  expect(summary).toContain("printf Why: echo is enough");
  expect(summary).not.toContain("{");

  // Two later builds send the compacted row with the same bytes.
  const sentBefore = buddy.sent.length;
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Greet." }));
  const sentBetween = buddy.sent.length;
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Greet again." }));
  const rowOf = (request: SentRequest | undefined): string | undefined =>
    request?.messages.map((message) => textOf(message.content)).find((text) => text.includes(summary));
  const firstRow = rowOf(buddy.sent[sentBefore]);
  expect(firstRow).toBeDefined();
  expect(rowOf(buddy.sent[sentBetween])).toBe(firstRow);
});

test("a refused compaction's attempts count toward the workspace, unseen by the model and the transcript", { tags: ["slow"], timeout: 120_000 }, async () => {
  const { nextStep: _dropped, ...withoutNextStep } = compactionSummaryOf("unused");
  const partial = step([{ name: COMPACTION_FORMAT.name, args: withoutNextStep }]);
  using replies = finiteReplies("refused spend", [bash("echo hi"), done("Done."), partial, partial, done("Still here.")]);
  await using buddy = await loopBuddy(replies, 32_000);
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));
  const step2 = USAGE.promptTokens + USAGE.completionTokens;
  const spent = async (): Promise<number | undefined> => (await buddy.caller.buddy.budget({ sessionId: buddy.sessionId })).workspace?.spent.tokens;
  expect(await spent()).toBe(2 * step2);

  await expect(buddy.caller.buddy.compact({ sessionId: buddy.sessionId })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.compactionRefused } });

  // Both answered attempts are spend.
  expect(await spent()).toBe(4 * step2);
  const kinds = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind);
  expect(kinds).toStrictEqual(["user", "assistant", "tool", "assistant"]);
  // The next step's copy carries nothing of the refusal: it ends on the user's new message.
  const next = await appendedBy(buddy.sent, () => runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Still there?" }));
  builtResult(next.outcome);
  expect(next.entries.map(lastOf)).toStrictEqual(["Still there?"]);
});

test("a compaction's open state names the waiting approval, the failing checks and the limit, from the host's rows", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A live model was told "Pending approvals: none" while its plugin change waited for the user, with no word of the
  // failing check or the limit; this build leaves all three for the compaction to find.
  const proposal = `${BUDDY_RULE_PROPOSALS_DIR}greet.json`;
  const pluginId = "greeter";
  const manifest = pluginManifestSchema.parse({
    id: pluginId,
    name: "Greeter",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Greets new players.",
    capabilities: [],
  });
  const full = { promptTokens: 17_000, completionTokens: 10 };
  using replies = finiteReplies("open state", [
    step([{ name: "write", args: { path: proposal, content: "{}" } }]),
    step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: JSON.stringify(manifest) } }]),
    step([{ name: "write", args: { path: PLUGIN_MAIN_ENTRY, content: "// greets\n" } }]),
    step([{ name: "write", args: { path: "main.ts", content: "const count: number = 'many';\n" } }]),
    bash("check", full),
    summarize("fix main.ts."),
    done("Goal: a greeting. Next step: fix main.ts."),
    done("Stopping here."),
  ]);
  await using buddy = await loopBuddy(replies, 20_000);
  const limitTokens = 1_000_000;
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: limitTokens, usd: null } });

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Greet new players." }));

  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  const failing = transcript.flatMap((entry) => (entry.kind === "tool" ? entry.checks : []));
  expect(failing.map((check) => check.exitCode)).not.toContain(0);
  const firstDiagnostic = failing[0]?.output.split("\n")[0] ?? "";
  expect(firstDiagnostic).not.toBe("");
  const compaction = transcript.find((entry) => entry.kind === "compaction");
  const openState = compaction?.kind === "compaction" ? compaction.openState : "";
  expect(openState).toContain(proposal);
  // The plugin's own files are one waiting change named by its id, never listed as files waiting beside it.
  expect(openState).not.toContain(PLUGIN_MANIFEST_ENTRY);
  expect(openState).toContain(pluginId);
  expect(openState).toContain(firstDiagnostic);
  expect(openState).toContain(String(limitTokens));
  // The five steps before the compaction: four at the scripted usage and the check step at the full one.
  expect(openState).toContain(String(4 * (USAGE.promptTokens + USAGE.completionTokens) + full.promptTokens + full.completionTokens));
  // The restatement step reads the same open state the record holds.
  expect(textOf(buddy.sent[6]?.messages.find((message) => message.role === "user")?.content)).toContain(proposal);
});

test("the build after the user applies one proposal and turns another down names both answers, and the next build does not repeat them", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A familiar that never hears a proposal was turned down proposes it again; its next turn context carries the answer.
  const kept = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
  const dropped = `${BUDDY_RULE_PROPOSALS_DIR}tally.json`;
  const rule = (name: string): string =>
    JSON.stringify({
      name,
      chatId: null,
      trigger: automationTriggerFor("character.updated"),
      actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
    });
  using replies = finiteReplies("answers", [
    step([{ name: "write", args: { path: kept, content: rule("Count edits") } }]),
    step([{ name: "write", args: { path: dropped, content: rule("Tally edits") } }]),
    done("Two rules wait for you."),
    done("Noted."),
    done("Still noted."),
  ]);
  await using buddy = await loopBuddy(replies, 20_000);
  await buddy.caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run", "propose"] });
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Count my edits." }));
  // The harness clock is frozen; the user answers, and later asks again, each a minute after the last.
  buddy.root.clock.advance(MS_PER_MINUTE);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  await buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [kept], timeZone: UTC_TIME_ZONE });
  await buddy.caller.buddy.discardProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [dropped] });
  // Positive control: the apply took effect, so the line names a change that happened.
  expect((await buddy.caller.automation.listOwnerRules()).map((row) => row.name)).toStrictEqual(["Count edits"]);

  buddy.root.clock.advance(MS_PER_MINUTE);
  const before = buddy.sent.length;
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "What did I do?" }));
  const answered = systemOf(buddy.sent[before] ?? { messages: [] });
  expect(answered).toContain([PROPOSAL_ANSWERS_LABEL, proposalAnswerLine("applied", kept), proposalAnswerLine("turned-down", dropped)].join("\n"));

  buddy.root.clock.advance(MS_PER_MINUTE);
  const third = buddy.sent.length;
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "And now?" }));
  expect(buddy.sent).toHaveLength(third + 1);
  expect(systemOf(buddy.sent[third] ?? { messages: [] })).not.toContain(PROPOSAL_ANSWERS_LABEL);
});

test("a step that would start past the context size even after compaction is refused with its reason", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("over", [bash("echo hi", { promptTokens: 19_000, completionTokens: 10 }), summarize("x ".repeat(60_000))]);
  await using buddy = await loopBuddy(replies, 20_000);

  // The build fails with the loop's reason as its named failure.
  expect(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." })).toMatchObject({
    status: "failed",
    error: expect.stringContaining("even after compaction"),
  });
  expect(buddy.sent).toHaveLength(2);
});

test("a step whose tool definitions would take it past the context size is refused before it reaches the model", async () => {
  // What the first step sends besides its history, measured at a roomy small-window size.
  const measured = await (async (): Promise<{ readonly system: number; readonly tools: number }> => {
    using replies = finiteReplies("measure", [done("Hi.")]);
    await using probe = await loopBuddy(replies, 8000);
    builtResult(await runBuild(probe.root, probe.principal, { sessionId: probe.sessionId, text: "Say hi." }));
    const first = probe.sent[0] ?? { messages: [] };
    return { system: estimateTokens(systemOf(first)), tools: estimateTokens(JSON.stringify(first.tools)) };
  })();
  // A size whose sendable share holds the prompt, the voice and the turn, with room for only half the tool definitions.
  const size = Math.ceil((measured.system + measured.tools / 2) / (1 - REPLY_RESERVE_SHARE));
  expect(size).toBeLessThan(SMALL_WINDOW_TOKENS);
  using replies = finiteReplies("tools over", []);
  await using buddy = await loopBuddy(replies, size);

  expect(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." })).toMatchObject({
    status: "failed",
    error: expect.stringContaining("even after compaction"),
  });
  expect(buddy.sent).toStrictEqual([]);
});

// The share the prompt and tools take of the small size the compaction case picks: a free choice that leaves the
// opening message most of the room.
const PREFIX_SHARE = 0.22;
// A fifth of the room between the compaction point and the reply reserve: the step the compaction case's shares sit
// apart by.
const SHARE_STEP = (1 - REPLY_RESERVE_SHARE - COMPACT_AT_SHARE) / 5;

test("before any step reports, compaction and the meter count the prompt and tools a step sends, and a lone first message never compacts", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const measured = await (async (): Promise<{ readonly prefix: number; readonly tools: number }> => {
    using replies = finiteReplies("measure", [done("Hi.")]);
    await using probe = await loopBuddy(replies, 8000);
    builtResult(await runBuild(probe.root, probe.principal, { sessionId: probe.sessionId, text: "Say hi." }));
    const first = probe.sent[0] ?? { messages: [] };
    const tools = estimateTokens(JSON.stringify(first.tools));
    return { prefix: estimateTokens(systemOf(first)) + tools, tools };
  })();
  // The prompt and tools take a fixed share of a small size, and the opening message fills it to just under the
  // compaction point: past it once the first step's call joins, though under the size check, while the message alone
  // never reaches it.
  const size = Math.ceil(measured.prefix / PREFIX_SHARE);
  expect(size).toBeLessThan(SMALL_WINDOW_TOKENS);
  const openingShare = COMPACT_AT_SHARE - PREFIX_SHARE - SHARE_STEP;
  const opening = "word ".repeat(Math.floor((size * openingShare * 4) / "word ".length));
  // A server that reports no usage, so every fill is the record's own estimate.
  using replies = finiteReplies("unreported", [
    { text: "", toolCalls: [{ name: "bash", argumentsJson: JSON.stringify({ script: "echo hi" }) }] },
    summarize("finish the greeting."),
    { text: "Goal: greet. Next step: none.", toolCalls: [] },
    { text: "Done.", toolCalls: [] },
  ]);
  await using buddy = await loopBuddy(replies, size);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: opening }));

  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  // The first step runs on the message alone; the step after it compacts first.
  expect(transcript.slice(0, 4).map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool", "compaction"]);
  expect(transcript.filter((entry) => entry.kind === "compaction")).toHaveLength(1);
  // The meter counts the tool definitions the next step sends beside the compacted history.
  expect((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill).toBeGreaterThan(measured.tools);

  // A reported prompt already holds the prompt and tools: this report stays under the compaction point, where adding
  // the prefix on top would pass it.
  const reportedShare = COMPACT_AT_SHARE - PREFIX_SHARE + 2 * SHARE_STEP;
  expect(reportedShare + PREFIX_SHARE).toBeGreaterThan(COMPACT_AT_SHARE);
  const controlKinds = await (async (): Promise<readonly string[]> => {
    using reported = finiteReplies("reported", [bash("echo hi", { promptTokens: Math.floor(size * reportedShare), completionTokens: 10 }), done("Done.")]);
    await using control = await loopBuddy(reported, size);
    builtResult(await runBuild(control.root, control.principal, { sessionId: control.sessionId, text: opening }));
    return (await control.caller.buddy.transcript({ sessionId: control.sessionId })).map((entry) => entry.kind);
  })();
  expect(controlKinds).toStrictEqual(["user", "assistant", "tool", "assistant"]);
});

test("the familiar's tools ask for strict input where the connection carries it, a row without strict sends them unchanged, and a null optional is no malformed call", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("strict", [
    done("Hi."),
    done("Hi again."),
    // Under the OpenAI strict grammar every key is required, so the model fills the optional choices with null.
    step([{ name: BUDDY_ASK_TOOL, args: { question: "Which city?", choices: null } }]),
    done("Showing Lisbon."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);
  const send = async (text: string): Promise<void> => {
    builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text }));
  };
  const strictness = (index: number): readonly (boolean | undefined)[] => buddy.sent[index]?.tools?.map((tool) => tool.function.strict) ?? [];

  // A row that states no strict mode carries the ask.
  await send("Say hi.");
  expect(strictness(0)).toStrictEqual([true, true, true, true]);
  // A row with no strict mode sends the tools as before.
  await buddy.bind(32_000, { strictJson: "never" });
  await send("Say hi again.");
  expect(strictness(1)).toStrictEqual([undefined, undefined, undefined, undefined]);
  // The OpenAI shape: strict only where asked, and the optional reshaped to accept null. A null choices is no malformed
  // call, so the ask opens and holds the turn; the answer resumes it on the same tools.
  await buddy.bind(32_000, { strictJson: "declared-only", structuredMode: "strict-compatible" });
  const build = await startBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Ask me something." });
  await questionOpen(buddy);
  expect((await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Lisbon." })).id).toBe(build.id);
  builtResult(await build.ran);
  expect(strictness(2)).toStrictEqual([true, true, true, true]);
  expect(strictness(3)).toStrictEqual([true, true, true, true]);
  const asked = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).findLast(
    (entry) => entry.kind === "tool" && entry.name === BUDDY_ASK_TOOL,
  );
  expect(asked).toMatchObject({ kind: "tool", name: BUDDY_ASK_TOOL, isError: false });
});

test("a reported prompt already counts the prompt and tools, so a step that fits by it is sent, not refused", async () => {
  // A fixed size, not one derived from the prompt's own byte length: the instruction text moves whenever a line is added,
  // and the boundary this case proves is about the reported prompt, never about how long the prompt happens to be.
  const size = 32_000;
  const measured = await (async (): Promise<number> => {
    using replies = finiteReplies("measure", [done("Hi.")]);
    await using probe = await loopBuddy(replies, size);
    builtResult(await runBuild(probe.root, probe.principal, { sessionId: probe.sessionId, text: "Say hi." }));
    const first = probe.sent[0] ?? { messages: [] };
    return estimateTokens(systemOf(first)) + estimateTokens(JSON.stringify(first.tools));
  })();
  // The first step reports a prompt just under the compaction point: counted once it fits under the reply reserve,
  // counted a second time with the prompt and tools it would not.
  const reported = Math.floor(size * 0.78);
  expect(measured).toBeGreaterThan(0);
  expect(reported).toBeLessThan(size * COMPACT_AT_SHARE);
  expect(reported + measured).toBeGreaterThan(size * (1 - REPLY_RESERVE_SHARE));
  using replies = finiteReplies("reported", [bash("echo hi", { promptTokens: reported, completionTokens: 10 }), done("Done.")]);
  await using buddy = await loopBuddy(replies, size);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));
  expect(buddy.sent).toHaveLength(2);
});

test("every loop door refuses before hatch and with the switch off, and another user's session reads as not found", async () => {
  using replies = finiteReplies("doors", []);
  await using buddy = await loopBuddy(replies, 32_000);
  const stranger = await buddy.root.actor();
  const strangerCaller = await buddy.root.internalCallerFor(stranger.id);
  const sessionId = buddy.sessionId;

  await expect(strangerCaller.buddy.setContextSize({ tokens: 9000 })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
  await expect(strangerCaller.buddy.context({})).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
  await expect(strangerCaller.buddy.compact({ sessionId })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });
  const strangerPrincipal = await buddy.root.principalFor(stranger.id);
  await expect(strangerCaller.buddy.send({ sessionId, text: "hi" })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.notHatched } });

  // A hatched admin and a hatched member each meet the same not-found an unknown id meets.
  await strangerCaller.buddy.hatch({ grants: [], connectionId: await buddyModel(strangerCaller) });
  const admin = await buddy.root.internalCallerFor(buddy.root.ownerId);
  await admin.buddy.hatch({ grants: [], connectionId: await buddyModel(admin) });
  const unknown = buddy.root.idSource.typeId(ID_PREFIX.buddyBranch);
  for (const other of [admin, strangerCaller]) {
    for (const id of [sessionId, unknown]) {
      await expect(other.buddy.transcript({ sessionId: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(other.buddy.compact({ sessionId: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(other.buddy.send({ sessionId: id, text: "hi" })).rejects.toMatchObject({ code: "NOT_FOUND" });
      await expect(other.buddy.context({ sessionId: id })).rejects.toMatchObject({ code: "NOT_FOUND" });
    }
  }
  // The stranger's size write before hatch wrote nothing: once hatched and bound, their view reads the default.
  await buddy.bindFor(strangerPrincipal, 32_000);
  expect(await strangerCaller.buddy.context({})).toMatchObject({ size: 32_000, requested: null });

  await admin.settings.updateAppSettings({ partial: { buddyEnabled: false } });
  await expect(buddy.caller.buddy.context({})).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  await expect(buddy.caller.buddy.setContextSize({ tokens: 9000 })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  await expect(buddy.caller.buddy.compact({ sessionId })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  await expect(buddy.caller.buddy.send({ sessionId, text: "hi" })).rejects.toMatchObject({ cause: { code: BUDDY_OP_CODES.disabled } });
  // Nothing was queued by any refused send.
  expect(await buddy.root.services.workloads.list({ caller: null, kind: BUDDY_BUILD_WORKLOAD_KIND })).toStrictEqual([]);
});

// A step's send is the last step's reported prompt and reply plus what the calls since stored, so a limit stop weighs
// the stored tool output, not only the last report. Each case runs a build against a limit the last report alone fits
// and the next send does not.
const LIMIT_OUTPUT = "x".repeat(16_000);
const echoBig = (usage = USAGE): CorpusProviderCompletion => bash(`echo ${LIMIT_OUTPUT}`, usage);

test("a step is refused before it runs when the tool output stored since the last report would take the build past its limit", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const limit = 600;
  using replies = finiteReplies("limit-step", [echoBig(), step([], "Done.", { promptTokens: 4200, completionTokens: 10 })]);
  await using buddy = await loopBuddy(replies, 32_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: limit, usd: null } });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Print it." }));

  expect(stopped).toMatchObject({ end: "capped", steps: 1 });
  expect(stopped.spend.tokens).toBeLessThanOrEqual(limit);
  // The control: the step the stop refused really sends the output, so the limit was right to hold it.
  const resumed = present(await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 10_000, usd: null } }));
  const finished = builtResult(await runQueued(buddy.root, buddy.principal, resumed.id));
  expect(finished).toMatchObject({ end: "replied", steps: 2 });
  expect(finished.spend.tokens).toBeGreaterThan(limit);
});

test("a compaction is refused when the stored record it would send takes the build past its limit", { tags: ["slow"], timeout: 120_000 }, async () => {
  // The last report (15,010) is under the compaction point of a 20,000 window, and the output stored since takes the
  // fill past it, so the next step compacts first: a send of the whole fill.
  const reported = { promptTokens: 15_000, completionTokens: 10 };
  const limit = 2 * (reported.promptTokens + reported.completionTokens) + 1000;
  using replies = finiteReplies("limit-compaction", [
    echoBig(reported),
    step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf("finish.") }], "", { promptTokens: 19_000, completionTokens: 100 }),
    done("Goal: print. Next step: none."),
    done("Done."),
  ]);
  await using buddy = await loopBuddy(replies, 20_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: limit, usd: null } });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Print it." }));

  expect(stopped).toMatchObject({ end: "capped", steps: 1 });
  expect(stopped.spend.tokens).toBeLessThanOrEqual(limit);
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool"]);
  // The control: with room, the same record compacts.
  const resumed = present(await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 200_000, usd: null } }));
  builtResult(await runQueued(buddy.root, buddy.principal, resumed.id));
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toContain("compaction");
});

test("the step after a compaction is refused when the compaction's own spend leaves no room for it", { tags: ["slow"], timeout: 120_000 }, async () => {
  const reported = { promptTokens: 17_000, completionTokens: 10 };
  const compacting = { promptTokens: 17_000, completionTokens: 100 };
  // Room for the report and a compaction as large as the fill, and not for the restatement step after it.
  const limit = reported.promptTokens + reported.completionTokens + compacting.promptTokens + compacting.completionTokens + 100;
  using replies = finiteReplies("limit-after-compaction", [
    bash("echo hi", reported),
    step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf("finish.") }], "", compacting),
    step([], "Goal: greet. Next step: none.", { promptTokens: 1500, completionTokens: 10 }),
    done("Done."),
  ]);
  await using buddy = await loopBuddy(replies, 20_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: limit, usd: null } });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  expect(stopped).toMatchObject({ end: "capped", steps: 1 });
  expect(stopped.spend.tokens).toBeLessThanOrEqual(limit);
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual([
    "user",
    "assistant",
    "tool",
    "compaction",
  ]);
  // The control: with room, the restatement step runs.
  const resumed = present(await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 200_000, usd: null } }));
  expect(builtResult(await runQueued(buddy.root, buddy.principal, resumed.id)).steps).toBeGreaterThan(1);
});

test("a build reports progress after each stored step and call, so the Den's live tail reads the entry its event names", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("progress", [bash("echo hi"), done("Done.")]);
  await using buddy = await loopBuddy(replies, 32_000);

  const row = await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." });

  const progress = buddy.root.app.workloadEvents.getRecentWorkloadEvents(row.id).flatMap((event) => (event.type === "progress" ? [event.progress] : []));
  // The opening report names no step, because none has landed: "starting". Every store after it reports the step that
  // landed, so step 1's assistant entry and its call each land before a report, and step 2's report follows them.
  expect(progress.map((snapshot) => snapshot.message)).toEqual(["starting", "step 1", "step 1", "step 2"]);
  const landed = USAGE.promptTokens + USAGE.completionTokens;
  expect(progress.map((snapshot) => snapshot.current)).toEqual([0, landed, landed, 2 * landed]);
});

test("a step's model output is a live stream frame on the run's room, never a token the replay ring keeps", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("stream", [done("Streamed reply.")]);
  await using buddy = await loopBuddy(replies, 32_000);
  const { id } = await buddy.root.services.buddy.send({ principal: buddy.principal, sessionId: buddy.sessionId, text: "Say hi." });

  // Subscribe before the run: a stream frame is live only, so what it says is observable only as it happens.
  const seen: WorkloadEvent[] = [];
  const drain = (async (): Promise<void> => {
    for await (const event of buddy.root.app.workloadEvents.subscribeWorkloadEvents(id, new AbortController().signal)) {
      seen.push(event);
    }
  })();
  void drain.catch(() => undefined);

  await runQueued(buddy.root, buddy.principal, id);

  const deltas = seen.flatMap((event) => (event.type === "stream" ? [event.delta] : []));
  expect(deltas.map((delta) => delta.text).join("")).toContain("Streamed reply.");
  expect(nonEmpty(seen).every((event) => event.workloadId === id)).toBe(true);
  // The ring a reconnecting client replays holds the run's lifecycle, never a token: the stored entry is what replaces it.
  expect(nonEmpty(buddy.root.app.workloadEvents.getRecentWorkloadEvents(id)).some((event) => event.type === "stream")).toBe(false);
});
