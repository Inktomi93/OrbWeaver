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
import { BUDDY_TASK, builtinProvider, CUSTOM_OPENAI_PROVIDER_ID, modelIdSchema, WIRE } from "@orb/contracts/inference";
import { PLUGIN_HOST_VERSIONS, PLUGIN_MAIN_ENTRY, PLUGIN_MANIFEST_ENTRY, pluginManifestSchema } from "@orb/contracts/plugin";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "@orb/contracts/preset";
import type { WorkloadEvent } from "@orb/contracts/workloads";
import { BUDDY_BUILD_WORKLOAD_KIND } from "@orb/contracts/workloads";
import type { BuddyBranchId } from "@orb/kit/ids";
import { ID_PREFIX } from "@orb/kit/ids";
import { MS_PER_MINUTE, UTC_TIME_ZONE } from "@orb/kit/time";
import { estimateTokens, windowInputRoom } from "@orb/kit/tokens";
import { appendedBy, finiteReplies, nonEmpty, PUBLIC_PEER_ADDRESS, present } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { OwnedBuddyDb, ServerTestHarness } from "@orb/testkit/node/composed";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusProviderExecution,
  createServerHarness,
  freshBuddyDb,
  SECRET_BOX_TEST_KEY,
} from "@orb/testkit/node/composed";
import type { AnthropicStreamEvent } from "@orb/testkit/node/helpers";
import { messageEnd, messageStart, textBlock } from "@orb/testkit/node/helpers";
import { GIT_SUBCOMMANDS } from "@orb/workbench";
import { z } from "zod";
import { BUDDY_OP_CODES } from "#server/domain/buddy/contract/errors.ts";
import {
  BUDDY_DEFAULT_MAX_OUTPUT_TOKENS,
  BUDDY_HOST_COMMANDS,
  buddyOutputCap,
  SMALL_WINDOW_TOKENS,
  TOOL_RESULT_CHARS_MAX,
  TRIM_START_SHARE,
} from "#server/domain/buddy/contract/loop.ts";
import { selectBuild } from "#server/domain/buddy/persistence/builds.ts";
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
  ["max_tokens"]: z.number().optional(),
  tools: z
    .array(z.object({ function: z.object({ name: z.string(), description: z.string(), parameters: z.unknown(), strict: z.boolean().optional() }) }))
    .optional(),
});
type SentRequest = z.infer<typeof requestSchema>;

/** A bash call's result as the workbench returned it: the run's stdout, which a build's next send carries. */
const bashResultSchema = z.object({ stdout: z.string() });

/** The exact text `seq 1 lines` writes: the digits one per line, a newline after each. */
function seqText(lines: number): string {
  return `${Array.from({ length: lines }, (_, index) => String(index + 1)).join("\n")}\n`;
}

/** The smallest window whose prompt room, beside the reply cap that same window earns, holds `room` tokens. The cap
 *  moves with the window (`buddyOutputCap`), so the room is a fixed point, not a constant reserve. */
function windowForRoom(room: number): number {
  for (let size = 1; size < 1_000_000; size += 1) {
    if (windowInputRoom(size, buddyOutputCap(undefined, size)) >= room) {
      return size;
    }
  }
  throw new Error(`no window gives a ${String(room)}-token prompt room`);
}

const USAGE = { promptTokens: 100, completionTokens: 10 };

function step(calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[], text = "", usage = USAGE): CorpusProviderCompletion {
  return { text, toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })), usage };
}
const bash = (script: string, usage = USAGE): CorpusProviderCompletion => step([{ name: "bash", args: { script } }], "", usage);
const done = (text: string): CorpusProviderCompletion => step([], text);
// The corpus connection declares no native structured output, so a compaction answers as its forced tool call.
const summarize = (nextStep: string): CorpusProviderCompletion => step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf(nextStep) }]);
// The provider's own 400 when the prompt is past the model's window, in Anthropic's words: the classifier reads the body
// for the context-overflow kind, which is the one refusal the loop can answer by sending less.
const tooLong = (): CorpusProviderCompletion => ({
  text: "",
  toolCalls: [],
  refusal: 400,
  refusalMessage: "prompt is too long: 208001 tokens > 200000 maximum",
});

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
// The text of each part of a message: a string content is one part.
function partsOf(content: unknown): readonly string[] {
  return Array.isArray(content) ? content.map((part: unknown) => textOf([part])) : [textOf(content)];
}
/** The last part of the last message: on a merging floor each row of a same-role run keeps its own part. */
const lastPartOf = (request: SentRequest): string | undefined => partsOf(request.messages.at(-1)?.content).at(-1);
const toolTexts = (request: SentRequest): string[] => request.messages.filter((message) => message.role === "tool").map((message) => textOf(message.content));

/** The endpoint features a case sets on its scripted model: whether and how strict tool input rides. */
type StrictFeatures = Partial<Pick<EndpointFeatures, "strictJson" | "structuredMode">>;

/** An Anthropic-wire script: the events one request answers with, consumed in order. That wire is where a cut reaches
 *  our reducer — `message_stop` is the only place its client enqueues a finish part, so a stream that stops before it
 *  ends with none, which is the truncated turn 4498 measured on Sonnet. */
interface AnthropicWire {
  readonly events: { readonly take: () => readonly AnthropicStreamEvent[] };
}

const ANTHROPIC_MODEL = modelIdSchema.parse("claude-opus-5");
const ANTHROPIC_BASE_URL = present(builtinProvider("anthropic")?.baseUrl);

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

/** A hatched buddy with its role bound to a scripted generation model of `window` tokens that makes tool calls. The
 *  optional `wire` binds a built-in Anthropic row instead, where a stream cut before `message_stop` is scriptable; the
 *  window then comes from the catalog, and `replies` is never asked for a completion (pass an empty plan). */
async function loopBuddy(
  replies: { readonly take: () => CorpusProviderCompletion },
  window: number,
  wire?: AnthropicWire,
  buddyDb?: OwnedBuddyDb["db"],
): Promise<LoopBuddy & AsyncDisposable> {
  const sent: SentRequest[] = [];
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL, ANTHROPIC_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: (body) => {
      sent.push(requestSchema.parse(JSON.parse(body)));
      return replies.take();
    },
    ...(wire === undefined ? {} : { baseUrl: ANTHROPIC_BASE_URL, anthropicMessages: () => wire.events.take() }),
  });
  await using construction = new AsyncDisposableStack();
  const root = construction.use(
    await createServerHarness({
      pluginSpawn: spawn,
      providerFetch: provider.execute,
      startJobs: false,
      ...(buddyDb === undefined ? {} : { buddyDb }),
      // A built-in row's host resolves through the network seam before the request, and its key is sealed at rest, so
      // the Anthropic wire needs the resolver and the box the other suites give a chat root.
      ...(wire === undefined ? {} : { secretBoxKey: SECRET_BOX_TEST_KEY, networkExecution: { resolver: () => Promise.resolve([PUBLIC_PEER_ADDRESS]) } }),
    }),
  );
  await (await root.internalCallerFor(root.ownerId)).settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const member = await root.actor();
  const caller = await root.internalCallerFor(member.id);
  await caller.buddy.hatch({ grants: ["workspace-write", "build", "test-run"], connectionId: await buddyModel(caller) });
  const principal = await root.principalFor(member.id);
  const bindFor = async (owner: Principal, size: number, features: StrictFeatures = {}): Promise<void> => {
    const ownerCaller = await root.internalCallerFor(owner.userId);
    if (wire !== undefined) {
      // `providerFetch` answers every request locally, so the key is the corpus's and the row's own base URL stands.
      const credential = await root.services.credentials.add({ principal: owner, provider: "anthropic", key: "controlled-corpus-key" });
      const row = await root.services.connection.create({
        principal: owner,
        providerId: "anthropic",
        credentialId: credential.id,
        baseUrl: null,
        model: ANTHROPIC_MODEL,
        allowBackground: true,
      });
      await ownerCaller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });
      return;
    }
    const row = await root.services.connection.create({
      principal: owner,
      providerId: CUSTOM_OPENAI_PROVIDER_ID,
      credentialId: null,
      baseUrl: CORPUS_PROVIDER_ENDPOINT,
      model: CORPUS_TEXT_MODEL,
      allowBackground: true,
      declared: {
        kind: "generation",
        generation: { input: ["text"], context: { window: size }, tools: { parallel: false } },
        server: { detectServer: false },
        routes: [{ route: { wire: WIRE.openaiCompat, api: "chat-completions", path: null }, features }],
      },
    });
    await ownerCaller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });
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

/** Wait until the buddy's question is published, so an answer sent now lands in the open ask. */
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
  // What the offered call says it does (D370): it holds the turn, and its answer is the call's result.
  const askTool = buddy.sent[0]?.tools?.find((tool) => tool.function.name === BUDDY_ASK_TOOL);
  expect(askTool?.function.description).toContain("holds your turn");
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
  const row = await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Add one and one." });
  builtResult(row);

  const tools = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "tool");
  expect(tools.map((entry) => entry.asked)).toStrictEqual([["js"], []]);
  // Asked and ran are different facts: the locked command was asked for and did nothing, and a `js` run reaches no trial,
  // so neither call names anything in `ran`.
  expect(tools.map((entry) => entry.ran)).toStrictEqual([[], []]);
  expect(tools.map((entry) => JSON.parse(entry.result))).toMatchObject([
    { exitCode: HOST_REFUSED_EXIT, stdout: "" },
    { exitCode: 0, stdout: "2\n" },
  ]);
  // The two calls share the step ref the loop set, and the refused one ran no script, so only the run records a frame.
  const trace = await (await buddy.root.internalCallerFor(buddy.root.ownerId)).buddy.trace({ workloadId: row.id });
  expect(present(trace.steps[0]).frames.map((frame) => frame.step)).toStrictEqual([{ runId: row.id, step: 1 }]);
});

test("a host trial run is the one thing a call's ran names", { tags: ["slow"], timeout: 120_000 }, async () => {
  const manifest = pluginManifestSchema.parse({
    id: "weather-note",
    name: "Weather note",
    version: "1.0.0",
    hostVersion: PLUGIN_HOST_VERSIONS[0],
    entry: PLUGIN_MAIN_ENTRY,
    description: "Shows the weather.",
    capabilities: [],
  });
  using replies = finiteReplies("trial ran", [
    step([{ name: "write", args: { path: PLUGIN_MANIFEST_ENTRY, content: JSON.stringify(manifest) } }]),
    step([{ name: "write", args: { path: "main.ts", content: "// weather\n" } }]),
    bash("build; run"),
    done("Ran it."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Make me a weather note." }));

  const tools = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "tool");
  // Only a run that reached the plugin host counts as ran: the two writes and the build's compile did not.
  expect(tools.map((entry) => entry.ran)).toStrictEqual([[], [], ["run"]]);
});

test("a build offers every buddy tool, and the bash tool teaches every host command and git subcommand", async () => {
  using replies = finiteReplies("tools", [bash("echo 'console.log(1 + 1)' | js"), done("Hi.")]);
  await using buddy = await loopBuddy(replies, 32_000);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Hello." }));

  const tools = buddy.sent[0]?.tools ?? [];
  expect(tools.map((tool) => tool.function.name)).toStrictEqual([...BUDDY_TOOL_NAMES]);
  const shell = tools.find((tool) => tool.function.name === BUDDY_TOOL_NAMES[0])?.function.description ?? "";
  expect(nonEmpty(BUDDY_HOST_COMMANDS).filter((command) => !new RegExp(`\`${command}[\` ]`, "u").test(shell))).toStrictEqual([]);
  expect(nonEmpty(GIT_SUBCOMMANDS).filter((subcommand) => !shell.includes(`\`git ${subcommand}`))).toStrictEqual([]);
  // A window wide enough to hold every command loads them all: the script's own host command runs with no ask first.
  const ran = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).find((entry) => entry.kind === "tool");
  expect(ran?.kind === "tool" ? JSON.parse(ran.result) : null).toMatchObject({ exitCode: 0, stdout: "2\n" });
  expect(ran?.kind === "tool" ? ran.asked : []).toStrictEqual([]);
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
  expect(nonEmpty(buddy.sent).filter((request) => !systemOf(request).startsWith(buddySystemPrompt(false)))).toStrictEqual([]);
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
  // An empty session is already as full as the prompt and tools its first step sends: the static prompt and every
  // buddy tool definition, strict, with no record and no build preamble (the empty fallback). Pinned because a
  // request cannot show the fallback: a small window sends only its core commands, and the estimate counts them all.
  expect(fresh.fill).toBe(2351);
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
  // The instruction follows the flattened result, a user row, so the unmeasured server's fail-closed floor makes them one turn.
  expect(lastPartOf(compaction ?? { messages: [] })).toBe(COMPACTION_INSTRUCTION);
  expect(nonEmpty(present(compaction).messages).filter((message) => message.role === "tool" || "tool_calls" in message)).toStrictEqual([]);
  expect(JSON.stringify(compaction?.messages)).toContain("[called bash");
  expect(restatement?.tools).toBeUndefined();
  expect(lastPartOf(restatement ?? { messages: [] })).toBe(RESTATE_LINE);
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
  // Every line the host writes reads from its own rows, and nothing else is there: a step with no check leaves the
  // check line at its empty case, a workspace with no limit says so, and the spend is the step's own reported usage.
  expect((stored?.kind === "compaction" ? stored.openState : "").split("\n")).toStrictEqual([
    `Session: loop (${String(buddy.sessionId)})`,
    `Head snapshot: ${String(head)}`,
    expect.stringMatching(/^Latest bash run: (none yet|exit 0, full output: logs \S+)$/u),
    "Checks: none run yet",
    "Pending approvals: none",
    `Spent so far: ${String(17_000 + 10)} tokens`,
    "Workspace limit: none set",
  ]);

  const sentBefore = buddy.sent.length;
  await buddy.caller.buddy.compact({ sessionId: buddy.sessionId });
  // A manual compaction belongs to no build, so it carries no build preamble: its system prompt is the static one.
  const manual = buddy.sent[sentBefore];
  expect(manual).toBeDefined();
  const view = await buddy.caller.buddy.context({ sessionId: buddy.sessionId });
  expect(systemOf(manual ?? { messages: [] })).toBe(buddySystemPrompt(view.smallWindow).trim());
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
  expect(lastPartOf(first ?? { messages: [] })).toBe(COMPACTION_INSTRUCTION);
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
    request?.messages.flatMap((message) => partsOf(message.content)).find((text) => text.includes(summary));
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
    step([
      {
        name: "write",
        args: {
          path: "main.ts",
          content:
            'const one: number = "one";\nconst two: string = 2;\nconst three: boolean = 3;\nconst four: number = "four";\nconst five: string = 5;\nconst six: boolean = 6;\nconst seven: number = "seven";\n',
        },
      },
    ]),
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
  // Every line is the host's own, in its own order: the run's log pointer, the failing run's count and head, the
  // waiting change, the spend and the limit. The check's output is cut to its first eight lines, so the approvals
  // line follows the block exactly.
  const stateLines = openState.split("\n");
  const head = (await buddy.caller.buddy.listSessions())[0]?.headSnapshotId;
  expect(stateLines[0]).toBe(`Session: loop (${String(buddy.sessionId)})`);
  expect(stateLines[1]).toBe(`Head snapshot: ${String(head)}`);
  expect(stateLines[2]).toMatch(/^Latest bash run: exit 1, full output: logs \S+$/u);
  expect(stateLines[3]).toBe(`Failing checks: ${String(failing.length)} in a row; the latest, exit ${String(failing.at(-1)?.exitCode)}:`);
  const checked = (failing.at(-1)?.output ?? "").split("\n");
  expect(checked.length).toBeGreaterThan(8);
  expect(stateLines.slice(4, 12)).toStrictEqual(checked.slice(0, 8));
  expect(stateLines[12]).toBe(`Pending approvals, waiting for the user: ${proposal}, the change to plugin ${pluginId}`);
  expect(stateLines[13]).toBe(`Spent so far: ${String(4 * (USAGE.promptTokens + USAGE.completionTokens) + full.promptTokens + full.completionTokens)} tokens`);
  expect(stateLines[14]).toBe(`Workspace limit: ${String(limitTokens)} tokens`);
  expect(stateLines).toHaveLength(15);
  // The restatement step reads the same open state the record holds.
  expect(textOf(buddy.sent[6]?.messages.find((message) => message.role === "user")?.content)).toContain(proposal);
});

test("a compaction of a session that ran no shell says there is no bash run at all", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A write saves files but runs no command, so there is no run row for the open state to point at. The line must say
  // so; the run template with its exit and log pointer is for a session that ran one.
  using replies = finiteReplies("no run", [
    step([{ name: "write", args: { path: "notes.md", content: "ok\n" } }]),
    done("Wrote it."),
    summarize("nothing to fix."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Write notes." }));
  await buddy.caller.buddy.compact({ sessionId: buddy.sessionId });

  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  const compaction = transcript.find((entry) => entry.kind === "compaction");
  const openState = compaction?.kind === "compaction" ? compaction.openState : "";
  expect(openState.split("\n")[2]).toBe("Latest bash run: none yet");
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

test("the fill counts each build's own preamble, so a turn that gained an answer reads fuller", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  const kept = `${BUDDY_RULE_PROPOSALS_DIR}count.json`;
  const rule = JSON.stringify({
    name: "Count edits",
    chatId: null,
    trigger: automationTriggerFor("character.updated"),
    actions: [{ type: "set_variable", scope: "global", key: "edits", op: "inc" }],
  });
  // No step reports usage, so the fill is the record's own estimate beside the fixed part of a send, and the build's
  // preamble is part of that part.
  const bare = (text: string, calls: readonly { readonly name: string; readonly args: Record<string, unknown> }[] = []): CorpusProviderCompletion => ({
    text,
    toolCalls: calls.map((call) => ({ name: call.name, argumentsJson: JSON.stringify(call.args) })),
  });
  const said = "Noted.";
  using held = await freshBuddyDb();
  using replies = finiteReplies("prefix-preamble", [
    bare("", [{ name: "write", args: { path: kept, content: rule } }]),
    bare("Counted."),
    bare(said),
    bare(said),
  ]);
  await using buddy = await loopBuddy(replies, 20_000, undefined, held.db);
  await buddy.caller.buddy.setGrants({ actions: ["workspace-write", "build", "test-run", "propose"] });
  const one = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "Count my edits." });
  builtResult(await runQueued(buddy.root, buddy.principal, one.id));
  const filled = present((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill);

  buddy.root.clock.advance(MS_PER_MINUTE);
  const screen = await buddy.caller.buddy.reviewSession({ sessionId: buddy.sessionId });
  await buddy.caller.buddy.applyProposals({ sessionId: buddy.sessionId, pin: screen.pin, items: [kept], timeZone: UTC_TIME_ZONE });
  // Positive control: the answer took effect, so the next build's companion block names it.
  expect((await buddy.caller.automation.listOwnerRules()).map((row) => row.name)).toStrictEqual(["Count edits"]);

  buddy.root.clock.advance(MS_PER_MINUTE);
  const answered = buddy.sent.length;
  const two = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "And now?" });
  builtResult(await runQueued(buddy.root, buddy.principal, two.id));
  const gained = present((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill);
  // The answer this build gained is in its companion block, so its preamble is not the one before it.
  expect(systemOf(present(buddy.sent[answered]))).toContain(proposalAnswerLine("applied", kept));

  buddy.root.clock.advance(MS_PER_MINUTE);
  const three = await buddy.caller.buddy.send({ sessionId: buddy.sessionId, text: "And now?" });
  builtResult(await runQueued(buddy.root, buddy.principal, three.id));
  const settled = present((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill);

  const pa = estimateTokens(present(await selectBuild(held.db, buddy.principal.userId, one.id)).preamble);
  const pb = estimateTokens(present(await selectBuild(held.db, buddy.principal.userId, two.id)).preamble);
  const pc = estimateTokens(present(await selectBuild(held.db, buddy.principal.userId, three.id)).preamble);
  // Three readings over steps that each add the same entries beside the same fixed part: the second difference of the
  // fills is the second difference of the three preambles alone. A prefix that SUBTRACTS the preamble flips its sign.
  const preambles = pc - pb - (pb - pa);
  expect(preambles).not.toBe(0);
  expect(settled - gained - (gained - filled)).toBe(preambles);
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
  // A size whose prompt room holds the prompt, the voice and the turn, with room for only half the tool definitions.
  const size = windowForRoom(measured.system + measured.tools / 2);
  expect(size).toBeLessThan(SMALL_WINDOW_TOKENS);
  const room = windowInputRoom(size, buddyOutputCap(undefined, size));
  expect(room).toBeLessThan(measured.system + measured.tools);
  expect(room).toBeGreaterThan(measured.system);
  using replies = finiteReplies("tools over", []);
  await using buddy = await loopBuddy(replies, size);

  expect(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." })).toMatchObject({
    status: "failed",
    error: expect.stringContaining("even after compaction"),
  });
  expect(buddy.sent).toStrictEqual([]);
});

test("a send whose estimate exactly fills the prompt room is sent, not refused at the boundary", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("room-boundary", [bash("echo hi"), done("Sized."), done("Next.")]);
  await using buddy = await loopBuddy(replies, 20_000);
  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Size it." }));
  // Both steps reported the scripted usage, so the fill is the last report alone: the prompt and reply it named, and
  // nothing since then.
  const filled = present((await buddy.caller.buddy.context({ sessionId: buddy.sessionId })).fill);
  expect(filled).toBe(USAGE.promptTokens + USAGE.completionTokens);

  const text = "Next.";
  // The next send is that report plus the one entry that arrived since it. A window whose prompt room is exactly that
  // send must send it: the refusal is for a send PAST the room, and a comparison that refuses at equality fails here.
  const sending = filled + estimateTokens(text);
  const size = windowForRoom(sending);
  expect(windowInputRoom(size, buddyOutputCap(undefined, size))).toBe(sending);
  await buddy.caller.buddy.setContextSize({ tokens: size });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text }));

  expect(result).toMatchObject({ end: "replied", reply: "Next." });
});

test("a small window reserves the reply cap the request actually sends", { tags: ["slow"], timeout: 120_000 }, async () => {
  const size = 8000;
  using replies = finiteReplies("reserve", [done("Hi.")]);
  await using buddy = await loopBuddy(replies, size);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  const first = present(buddy.sent[0]);
  const cap = present(first.max_tokens);
  // The wire is told the cap the prompt room was computed beside, not left to the vendor's default — and on a small
  // window that is already more than chat's shared 2048, because a familiar step thinks before it answers.
  expect(cap).toBe(buddyOutputCap(undefined, size));
  expect(cap).toBeGreaterThan(DEFAULT_MAX_OUTPUT_TOKENS);
  const prompt = estimateTokens(systemOf(first)) + estimateTokens(JSON.stringify(first.tools)) + estimateTokens("Say hi.");
  // The room the send was allowed in is the shared rule over that cap, and the prompt it let through still leaves the
  // whole cap free inside the context size: the reserve covers what the request sends.
  expect(prompt).toBeLessThanOrEqual(windowInputRoom(size, cap));
  expect(prompt + cap).toBeLessThanOrEqual(size);
});

test("a huge ordinary result is clipped before it can reach a send, and the record names the clip", { tags: ["slow"], timeout: 120_000 }, async () => {
  // 100 distinct ~200-character lines: the scrub's elision keeps 40 from each end, which is still past the clip cap. No
  // /work file is read and `logs` never runs, so the run's copy is ordinary output and the record keeps the clip.
  const pad = "p".repeat(200);
  using replies = finiteReplies("huge", [
    bash(`for i in ${Array.from({ length: 100 }, (_, at) => String(at + 1)).join(" ")}; do echo "${pad}$i"; done`),
    done("Counted."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Print a lot." }));
  expect(result).toMatchObject({ end: "replied", reply: "Counted.", steps: 2 });
  const tool = present((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).find((entry) => entry.kind === "tool"));
  const whole = present(tool.clipped);
  expect(whole).toBeGreaterThan(TOOL_RESULT_CHARS_MAX);
  expect(tool.result.length).toBeLessThan(whole);
  expect(tool.result).toContain("…[clipped:");
  // The next send carries the clipped text the record kept, never the whole result.
  const sentTool = present(toolTexts(buddy.sent[1] ?? { messages: [] }).at(-1));
  expect(sentTool).toBe(tool.result);
  expect(sentTool.length).toBeLessThan(whole);
});

test("a /work read past the clip cap is stored whole, so an edit against its tail lands", { tags: ["slow"], timeout: 120_000 }, async () => {
  // The marker sits past TOOL_RESULT_CHARS_MAX, so a head would hide it; the read is verbatim, and the whole fits the room.
  const content = `HEAD\n${"x".repeat(9000)}\nMARKER-END\n`;
  using replies = finiteReplies("verbatim", [
    step([{ name: "write", args: { path: "big.txt", content } }]),
    bash("cat big.txt"),
    step([{ name: "edit", args: { path: "big.txt", oldText: "MARKER-END", newText: "MARKER-FIXED" } }]),
    done("Done."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Mark the tail." }))).toMatchObject({
    end: "replied",
    reply: "Done.",
    steps: 4,
  });
  const tool = present((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).filter((entry) => entry.kind === "tool")[1]);
  expect(tool.clipped).toBeUndefined();
  expect(tool.result.length).toBeGreaterThan(TOOL_RESULT_CHARS_MAX);
  expect(tool.seen).toContain(content);
  // The model's copy of the read is the whole file, tail included, and the edit against that tail lands.
  const shown = bashResultSchema.parse(JSON.parse(present(toolTexts(buddy.sent[2] ?? { messages: [] }).at(-1))));
  expect(shown.stdout).toBe(content);
  expect(await fileText(buddy, "big.txt")).toBe(content.replace("MARKER-END", "MARKER-FIXED"));
});

test("a /work read past the step's prompt room is refused with a range read and shown in no part", { tags: ["slow"], timeout: 120_000 }, async () => {
  // The run reads its own /work file, so the model's copy is the full output: 9000 lines alone are past the small
  // window's prompt room, so the record keeps no head of them and the model is told to read a range instead.
  using replies = finiteReplies("huge read", [bash("seq 1 9000 > big.txt; cat big.txt"), done("Counted.")]);
  await using buddy = await loopBuddy(replies, 8000);

  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Print a lot." }))).toMatchObject({
    end: "replied",
    reply: "Counted.",
    steps: 2,
  });
  const tool = present((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).find((entry) => entry.kind === "tool"));
  expect(tool.isError).toBe(true);
  expect(tool.clipped).toBeUndefined();
  // None of the file was shown, so none of it counts as seen.
  expect(tool.seen).toStrictEqual([]);
  expect(tool.result).toContain("past this step's");
  expect(tool.result).toContain("sed -n '1,200p'");
  expect(tool.result).not.toContain("…[clipped:");
  // The next send carries the refusal, not a head of the output; the run itself happened, so its file is whole.
  const next = JSON.stringify(buddy.sent[1]);
  expect(next).toContain("sed -n '1,200p'");
  expect(next).not.toContain("…[clipped:");
  const file = await fileText(buddy, "big.txt");
  expect(file.startsWith("1\n2\n3\n")).toBe(true);
  expect(file.endsWith("9000\n")).toBe(true);
});

test("a /work read that fills the room left after the prefix is refused at store time, not left to fail the next send", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // 4513: the room a result may fill is the room left after the step's fixed prefix, not the whole room. A read inside
  // that band used to be stored whole, and the very next send then held prefix plus read and was refused `contextOver`:
  // a dead end. Sized from the prefix the case measures, the read below lands in exactly that band.
  const size = 8000;
  const room = windowInputRoom(size, buddyOutputCap(undefined, size));
  const prefix = await (async (): Promise<number> => {
    using probeReplies = finiteReplies("measure prefix", [done("Hi.")]);
    await using probe = await loopBuddy(probeReplies, size);
    builtResult(await runBuild(probe.root, probe.principal, { sessionId: probe.sessionId, text: "Say hi." }));
    const first = probe.sent[0] ?? { messages: [] };
    return estimateTokens(systemOf(first)) + estimateTokens(JSON.stringify(first.tools));
  })();
  expect(prefix).toBeGreaterThan(0);
  // Aim at the middle of the band, so the JSON envelope around the run's stdout cannot push the read out of it.
  const target = room - Math.floor(prefix / 2);
  // `seq 1 lines` writes the digits and their newlines exactly, so the case can walk to the first count that reaches the
  // target. Four characters a line underestimates: every line here is at least "1\n".
  let lines = Math.floor((target * 4) / 5);
  while (estimateTokens(seqText(lines)) < target) {
    lines += 1;
  }
  expect(estimateTokens(seqText(lines)), "the read is past the room left after the prefix").toBeGreaterThan(room - prefix);
  expect(estimateTokens(seqText(lines)), "the read still fits the whole room").toBeLessThanOrEqual(room);

  using replies = finiteReplies("banded read", [bash(`seq 1 ${String(lines)} > big.txt; cat big.txt`), done("Counted.")]);
  await using buddy = await loopBuddy(replies, size);

  // The old gate stored the read and the send after it died; the build now completes because the read is refused here.
  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Print a lot." }))).toMatchObject({
    end: "replied",
    reply: "Counted.",
    steps: 2,
  });
  const tool = present((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).find((entry) => entry.kind === "tool"));
  expect(tool.isError).toBe(true);
  expect(tool.clipped).toBeUndefined();
  expect(tool.seen).toStrictEqual([]);
  expect(tool.result).toContain("past this step's");
  expect(JSON.stringify(buddy.sent[1])).toContain("sed -n '1,200p'");
});

test("an edit may not name text the model was never shown, even when the file already holds it", { tags: ["slow"], timeout: 120_000 }, async () => {
  // `printf` sends its text to the file and nothing to stdout, so no call has shown it. The edit that follows names it and
  // must be refused: the shown corpus is exactly what the calls showed, never an entry a live array or a whole run starts
  // with. The file's sentence is Stryker's own sentinel, so a bogus entry a mutant plants cannot pass this as a real show.
  using replies = finiteReplies("unshown edit", [
    step([
      { name: "bash", args: { script: "printf 'Stryker was here' > f.txt" } },
      { name: "edit", args: { path: "f.txt", oldText: "Stryker", newText: "Nobody" } },
    ]),
    done("Refused it."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Edit f.txt." }))).toMatchObject({ end: "replied" });
  const calls = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
  // The create ran; the edit was refused and left the file alone.
  expect(calls.map((call) => call.isError)).toStrictEqual([false, true]);
  expect(await fileText(buddy, "f.txt")).toBe("Stryker was here");
});

test("a read in the same step counts as shown for the edit after it, on a wire that stores each call", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // On this wire each call is stored before the next, so the step's record shows the read's text to the edit beside it.
  // The file is created silently first, so only the read in the second call can have shown it. The other wire, where a
  // step is stored only when its turn ends, is proved in loop-rounds: the live step carries it there.
  using replies = finiteReplies("same step seen", [
    bash("printf 'MARKER' > f.txt"),
    step([
      { name: "bash", args: { script: "cat f.txt" } },
      { name: "edit", args: { path: "f.txt", oldText: "MARKER", newText: "FIXED" } },
    ]),
    done("Fixed it."),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);

  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Mark it." }))).toMatchObject({
    end: "replied",
    reply: "Fixed it.",
  });
  const calls = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
  expect(calls.map((call) => call.isError)).toStrictEqual([false, false, false]);
  expect(await fileText(buddy, "f.txt")).toBe("FIXED");
});

test("the workspace limit weighs a call's result before the call that follows it in the same round", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // One round holds both calls, and the read's whole result is stored (a /work read is verbatim), so the second call's own
  // send weighs what the first left. A gate that forgets the calls already run in the round weighs the second alone and
  // lets it through. The limit is far above the first call's gate and far below the second's.
  const limit = 1000;
  using replies = finiteReplies("batch weight", [
    step([
      { name: "bash", args: { script: "seq 1 3000 > big.txt; cat big.txt" } },
      { name: "bash", args: { script: "printf B > b.txt" } },
    ]),
  ]);
  await using buddy = await loopBuddy(replies, 32_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: limit, usd: null } });

  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Read it." }))).toMatchObject({
    end: "capped",
    steps: 1,
  });
  const calls = (await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).flatMap((entry) => (entry.kind === "tool" ? [entry] : []));
  expect(calls.map((call) => call.isError)).toStrictEqual([false, true]);
  // Positive control: the read was stored whole, and its own weight is past the limit the second call is refused against.
  const read = present(calls[0]);
  expect(read.clipped).toBeUndefined();
  expect(estimateTokens(read.result)).toBeGreaterThan(limit);
  // The refused call ran nothing: no file and nothing shown.
  expect(await fileText(buddy, "b.txt")).toBe("");
  expect(present(calls[1])).toMatchObject({ seen: [], asked: [], ran: [], checks: [] });
});

test("a prompt the provider refuses as past its window compacts once and sends the compacted copy again", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("too long", [bash("echo hi"), tooLong(), summarize("settle the greeting."), done("Restated."), done("Made it.")]);
  await using buddy = await loopBuddy(replies, 32_000);

  // The refusal never failed the build: the record was compacted and the send retried on the summary.
  const row = await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." });
  expect(builtResult(row)).toMatchObject({ end: "replied", reply: "Made it." });

  const transcript = await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId });
  // One compaction, then the restatement the compacted send asks for, then the step that finished.
  expect(transcript.map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool", "compaction", "assistant", "assistant"]);
  expect(transcript.filter((entry) => entry.kind === "compaction")).toHaveLength(1);
  // The restatement step offered no tools, and its record says so as an empty list — not a list the reader must take
  // on faith, and not the fallback's own sentinel. The first step's record is the control: tools are listed there.
  const trace = await (await buddy.root.internalCallerFor(buddy.root.ownerId)).buddy.trace({ workloadId: row.id });
  const listed = trace.steps.map((entry) => entry.record?.tools);
  expect(listed[0]).toContain("bash");
  expect(listed.filter((tools) => tools !== undefined && tools.length === 0)).toStrictEqual([[]]);
  // Five model sends: the first step, the refused step, the compaction, the restatement, and the step after it.
  expect(buddy.sent).toHaveLength(5);
  expect(JSON.stringify(buddy.sent[3])).toContain("settle the greeting.");
  // The buddy's copy holds the compaction summary and the restatement line as two adjacent user rows; the role floor
  // makes them one turn with a part each on this unmeasured server's fail-closed floor. A multi-call round still repeats
  // `tool` once per call, which every wire requires and neither ever merges.
  expect((buddy.sent[3] ?? { messages: [] }).messages.map((message) => message.role)).toStrictEqual(["system", "user"]);
});

test("a second overflow with nothing left to compact ends the build as provider-failed", { tags: ["slow"], timeout: 120_000 }, async () => {
  using replies = finiteReplies("too long twice", [bash("echo hi"), tooLong(), summarize("settle the greeting."), tooLong()]);
  await using buddy = await loopBuddy(replies, 32_000);

  // The first refusal compacts; the resend meets the same refusal with no step past the compaction to summarize, so the
  // build ends as the provider's failure rather than compacting a record that is already only the summary.
  expect(builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }))).toMatchObject({
    end: "provider-failed",
  });
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual([
    "user",
    "assistant",
    "tool",
    "compaction",
  ]);
  expect(buddy.sent).toHaveLength(4);
});

test("a step the model stopped for its output cap ends as a truncation, named in the ledger and the inbox", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // A real cap: `length` and no text. Before 4497 the loop read that empty step as the buddy's reply, so the ledger
  // claimed a reply the build never made; the named end says the model was cut off and the user continues it.
  using replies = finiteReplies("length", [{ text: "", toolCalls: [], finishReason: "length" }]);
  await using buddy = await loopBuddy(replies, 65_536);

  const cut = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Write the whole file." }));
  expect(cut).toMatchObject({ end: "truncated", reply: "", steps: 1 });
  // The ledger the Den and the Workshop read names the cut, and the inbox raises the cut-off notice — never the model
  // being unreachable, never a failed build.
  const ended = (await buddy.caller.buddy.greet()).endedSince.filter((row) => row.sessionId === buddy.sessionId);
  expect(ended.map((row) => row.outcome)).toStrictEqual(["truncated"]);
  expect((await buddy.caller.notifications.list()).items.map((item) => item.payload.type)).toContain("buddy-build-truncated");
});

test("a roomy window sends the familiar's own output cap, leaving a thinking model room to reply", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The cap a preset does not state used to be chat's shared 2048, which a thinking model can spend before it writes a
  // word. The familiar states its own, and the reserve the fit holds back is that same number.
  const size = 131_072;
  using replies = finiteReplies("cap", [done("Hi.")]);
  await using buddy = await loopBuddy(replies, size);

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  const first = present(buddy.sent[0]);
  const cap = present(first.max_tokens);
  expect(cap).toBe(BUDDY_DEFAULT_MAX_OUTPUT_TOKENS);
  expect(cap).toBeGreaterThan(DEFAULT_MAX_OUTPUT_TOKENS);
  expect(cap).toBe(buddyOutputCap(undefined, size));
  const prompt = estimateTokens(systemOf(first)) + estimateTokens(JSON.stringify(first.tools)) + estimateTokens("Say hi.");
  expect(prompt + cap).toBeLessThanOrEqual(size);
});

test("a stream cut mid-turn is retaken once, and the retake answers", { tags: ["slow"], timeout: 120_000 }, async () => {
  // The Sonnet shape 4498 measured: the text streams and the connection closes before `message_stop`, so the turn has no
  // finish part. The reducer fails it `truncated` and the loop resends the untouched request rather than ending a build
  // nothing refused. `replies` is the openai plan, unused on this wire.
  using replies = finiteReplies("openai replies", []);
  using events = finiteReplies<readonly AnthropicStreamEvent[]>("anthropic cut then answer", [
    [messageStart(ANTHROPIC_MODEL), ...textBlock(1, "half a sen")],
    [messageStart(ANTHROPIC_MODEL), ...textBlock(1, "Recovered."), ...messageEnd({ stopReason: "end_turn" })],
  ]);
  await using buddy = await loopBuddy(replies, 200_000, { events });

  const result = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));
  expect(result).toMatchObject({ end: "replied", reply: "Recovered." });
  // Two requests for the one step: the cut and its single retake. The plan's disposal fails the case if a third is asked.
});

test("a stream cut mid-turn twice ends as a truncation, never a provider failure", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // One retake, then the cut stands: the build ends on the named truncation so the user continues it, where the old
  // `server` kind ended it `provider-failed` and blamed a provider that had answered twice.
  using replies = finiteReplies("openai replies", []);
  using events = finiteReplies<readonly AnthropicStreamEvent[]>("anthropic cut twice", [
    [messageStart(ANTHROPIC_MODEL), ...textBlock(1, "half a sen")],
    [messageStart(ANTHROPIC_MODEL), ...textBlock(1, "half a sen")],
  ]);
  await using buddy = await loopBuddy(replies, 200_000, { events });

  const cut = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));
  expect(cut).toMatchObject({ end: "truncated" });
  const ended = (await buddy.caller.buddy.greet()).endedSince.filter((row) => row.sessionId === buddy.sessionId);
  expect(ended.map((row) => row.outcome)).toStrictEqual(["truncated"]);
});

// The size the compaction case runs at: small-window, so the loop sends the compact prompt and the core commands.
const COMPACT_CASE_SIZE = 15_000;
// The margin a send leaves under the prompt room: the first step runs, and the step that joins its call no longer fits.
// The call's own payload is sized past this margin, so the step it adds is what carries the record over the room.
const ROOM_MARGIN = 600;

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
  const size = COMPACT_CASE_SIZE;
  const room = windowInputRoom(size, buddyOutputCap(undefined, size));
  expect(size).toBeLessThan(SMALL_WINDOW_TOKENS);
  expect(measured.prefix, "the fixed prompt and tools fit the room the opening is measured against").toBeLessThan(room);
  // The opening fills the room to just under it: past it once the first step's call joins, while the message alone never
  // reaches it and the send itself stays on the near side.
  const opening = "word ".repeat(Math.max(1, Math.floor(((room - measured.prefix - ROOM_MARGIN) * 4) / "word ".length)));
  // A server that reports no usage, so every fill is the record's own estimate.
  using replies = finiteReplies("unreported", [
    { text: "", toolCalls: [{ name: "bash", argumentsJson: JSON.stringify({ script: `echo ${"x".repeat(3000)}` }) }] },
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

  // A reported prompt already holds the prompt and tools: this report stays under the room, where adding the prefix
  // on top would pass it.
  const controlKinds = await (async (): Promise<readonly string[]> => {
    using reported = finiteReplies("reported", [bash("echo hi", { promptTokens: room - ROOM_MARGIN, completionTokens: 10 }), done("Done.")]);
    expect(room - ROOM_MARGIN + measured.prefix, "the naive prefix add would pass the room the report stays under").toBeGreaterThan(room);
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
  const size = 20_000;
  const room = windowInputRoom(size, buddyOutputCap(undefined, size));
  const measured = await (async (): Promise<number> => {
    using replies = finiteReplies("measure", [done("Hi.")]);
    await using probe = await loopBuddy(replies, size);
    builtResult(await runBuild(probe.root, probe.principal, { sessionId: probe.sessionId, text: "Say hi." }));
    const first = probe.sent[0] ?? { messages: [] };
    return estimateTokens(systemOf(first)) + estimateTokens(JSON.stringify(first.tools));
  })();
  // The first step reports a prompt just under the room: counted once it fits, counted a second time with the prompt
  // and tools it would not.
  const reported = room - 100;
  expect(measured).toBeGreaterThan(0);
  expect(reported).toBeLessThan(room);
  expect(reported + 10, "the report plus its reply stays inside the room").toBeLessThan(room);
  expect(reported + measured, "the naive prefix add would pass the room the report fits").toBeGreaterThan(room);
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
// Four calls, because one stored result is clipped to TOOL_RESULT_CHARS_MAX: the step's stored output is what the calls
// since the report add up to, and each call contributes its cap.
const echoBig = (usage = USAGE): CorpusProviderCompletion =>
  step(
    [1, 2001, 4001, 6001].map((base) => ({ name: "bash", args: { script: `seq ${String(base)} ${String(base + 1999)}` } })),
    "",
    usage,
  );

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
  // The last report (15,010) is under the compaction point of a 20,000 window, and the four calls' stored output since
  // takes the fill past it, so the next step compacts first: a send of the whole fill.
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
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual([
    "user",
    "assistant",
    "tool",
    "tool",
    "tool",
    "tool",
  ]);
  // The control: with room, the same record compacts.
  const resumed = present(await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 200_000, usd: null } }));
  builtResult(await runQueued(buddy.root, buddy.principal, resumed.id));
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toContain("compaction");
});

test("a compaction the workspace limit refuses before the step runs ends the build with no compaction stored", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The reported prompt is far larger than step 1's own send. The gate that closes a step weighs the report twice
  // (spent plus the next send), so the limit sits above that sum but below it plus the tool output kept since: step 2
  // is due a compaction the limit refuses before it asks the provider.
  const reported = { promptTokens: 100_000, completionTokens: 10 };
  const plan = [bash("echo hi", reported), step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf("finish.") }])];
  let taken = 0;
  const counting = {
    take: (): CorpusProviderCompletion => {
      const reply = plan[taken];
      if (reply === undefined) {
        throw new Error("the reply plan is exhausted");
      }
      taken += 1;
      return reply;
    },
  };
  await using buddy = await loopBuddy(counting, 20_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 200_030, usd: null } });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  expect(stopped).toMatchObject({ end: "capped", steps: 1 });
  // The compaction send is refused, so the summary is never asked for and the record keeps no compaction row.
  expect(taken).toBe(1);
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool"]);
});

test("a fill between the share and the room of a large window still compacts", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // On a 300k window the compaction point is the share (240k), not the room (at least 259k) the min could pick. A fill
  // above the share and below the room must compact; the limit then refuses the restatement, so the summary is kept.
  const reported = { promptTokens: 249_990, completionTokens: 10 };
  const compacting = { promptTokens: 249_990, completionTokens: 1000 };
  using replies = finiteReplies("large-window-share", [
    bash("echo hi", reported),
    step([{ name: COMPACTION_FORMAT.name, args: compactionSummaryOf("finish.") }], "", compacting),
  ]);
  await using buddy = await loopBuddy(replies, 300_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 500_190, usd: null } });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  expect(stopped).toMatchObject({ end: "capped", steps: 1 });
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual([
    "user",
    "assistant",
    "tool",
    "compaction",
  ]);
});

test("a fill exactly at the compaction point does not compact a large window", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // The share is exactly 240k on a 300k window, and the recorded fill is exactly there: a fill at the point is not past
  // it, so the step sends and its text reply ends the build. A summary-shaped text serves both readings of the plan.
  const reported = { promptTokens: 239_979, completionTokens: 10 };
  using replies = finiteReplies("large-window-equality", [
    bash("echo hi", reported),
    step([], JSON.stringify(compactionSummaryOf("finish.")), { promptTokens: 240_000, completionTokens: 1000 }),
  ]);
  await using buddy = await loopBuddy(replies, 300_000);
  await buddy.caller.buddy.setLimit({ sessionId: buddy.sessionId, limit: { tokens: 479_999, usd: null } });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  expect(stopped).toMatchObject({ end: "replied", steps: 2 });
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual([
    "user",
    "assistant",
    "tool",
    "assistant",
  ]);
});

test("a provider that refuses a compaction's summary fails the build as the provider's, not as a refused compaction", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  // Step 1 reports a fill past the compaction point, so step 2 asks for a summary. The provider answers that request
  // with its own refusal: the run fails as the provider's, never as a summary the familiar wrote badly.
  using replies = finiteReplies("compaction-provider-refused", [
    bash("echo hi", { promptTokens: 17_000, completionTokens: 10 }),
    { text: "", toolCalls: [], refusal: 401, refusalMessage: "the corpus provider refused this key" },
  ]);
  await using buddy = await loopBuddy(replies, 20_000);

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  expect(stopped).toMatchObject({ end: "provider-failed", steps: 1 });
  // No compaction row: the summary was never answered, and a provider refusal is not a compaction the record keeps.
  expect((await buddy.caller.buddy.transcript({ sessionId: buddy.sessionId })).map((entry) => entry.kind)).toStrictEqual(["user", "assistant", "tool"]);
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

test("on a strict connection every step alternates: the compaction and restatement rows the loop adds join the user row before", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("strict floor", [
    bash("echo hi", { promptTokens: 17_000, completionTokens: 10 }),
    summarize("finish."),
    done("Goal: say hi. Open state: hi ran. Next step: finish."),
    done("Finished."),
  ]);
  await using buddy = await loopBuddy(replies, 20_000);
  // The connection states the strict floor and no system row past the prompt, as a strict server does.
  const row = await buddy.root.services.connection.create({
    principal: buddy.principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 20_000 },
        tools: { parallel: false },
        turns: { roleHandlingFloor: "strict", midConversationSystem: false, historySystemRows: false },
      },
      server: { detectServer: false },
    },
  });
  await buddy.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });

  builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  const [, compaction, restatement] = buddy.sent;
  // The compaction asks after the flattened result and the restatement after the summary: each adds a user row behind
  // a user row, and the strict server takes the pair only as one message.
  expect(lastOf(compaction ?? { messages: [] })).toContain(COMPACTION_INSTRUCTION);
  expect(lastOf(restatement ?? { messages: [] })).toContain(RESTATE_LINE);
  for (const request of buddy.sent) {
    const [prompt, ...history] = request.messages;
    expect(prompt?.role).toBe("system");
    expect(history.map((message) => message.role).includes("system")).toBe(false);
    expect(nonEmpty(history).every((message, index) => index === 0 || message.role !== history[index - 1]?.role || message.role === "tool")).toBe(true);
  }
});

test("a build whose step no route of the connection composes ends provider-failed and tells the user to fix the connection", {
  tags: ["slow"],
  timeout: 120_000,
}, async () => {
  using replies = finiteReplies("uncomposable", []);
  await using buddy = await loopBuddy(replies, 32_000);
  // The connection's own statement: tool calls need thinking off, while the model thinks. Every step offers the loop's
  // tools, so no step composes, and the user fixes it on the connection.
  const row = await buddy.root.services.connection.create({
    principal: buddy.principal,
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    allowBackground: true,
    declared: {
      kind: "generation",
      generation: {
        input: ["text"],
        context: { window: 32_000 },
        reasoning: { mode: "effort", enabled: true, effortLevels: ["low", "medium", "high"] },
        tools: { parallel: false, requiresReasoningOff: true },
      },
      server: { detectServer: false },
    },
  });
  await buddy.caller.connection.setBinding({ task: BUDDY_TASK, connectionId: row.id });

  const stopped = builtResult(await runBuild(buddy.root, buddy.principal, { sessionId: buddy.sessionId, text: "Say hi." }));

  expect(stopped).toMatchObject({ end: "provider-failed", steps: 0 });
  // Refused before a request existed: nothing reached the provider.
  expect(buddy.sent).toStrictEqual([]);
  await expect.poll(async () => (await buddy.caller.notifications.list()).items.map((item) => item.payload.type)).toContain("buddy-model-unreachable");
});
