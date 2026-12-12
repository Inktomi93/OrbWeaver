// @subject packages/inference/src/backends/agent-sdk/runtime-plugin.ts
// @subject packages/inference/src/backends/agent-sdk/env.ts
// What the real bundled runtime sends the model, read off its HTTP wire on loopback. On its own the runtime adds a
// reminder to every turn that names the server's platform, shell, OS version, working directory, repository and
// worktree state, the model id and the date. The spawn plugin leaves those reminders out, while the prompt, a history
// system row seeded as a transcript attachment and the hook that carries the tail system rows still arrive.
//
// The root's data directory sits inside a git worktree, as a source install launched from a clone does, and the turns
// cover a fresh seed, a true resume of the transcript the runtime wrote (which holds the reminders it recorded), and a
// reseed in place. The plugin directory is deleted before the resume, as a temp cleaner would, and the runtime skips a
// missing plugin path silently, so the resume reads the directory the spawn restored. The proxy also records every
// other call the runtime makes, so the sealed env's no-telemetry pin is read on the same wire.
import { execFile } from "node:child_process";
import { rmSync } from "node:fs";
import { rm } from "node:fs/promises";
import { release } from "node:os";
import { join } from "node:path";
import process from "node:process";
import { promisify } from "node:util";
import type { ChatHistoryMessage, ChatResult } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { builtinAgentSdkRow } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { seedRecallRoom, serveSdkWireProxy } from "@orb/testkit/node/composed";
import { ownedTempDir } from "@orb/testkit/node/helpers";
import { z } from "zod";
import { conformanceRoot } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";

const run = promisify(execFile);

// A model the curated facts let carry a history system row where it sits and a tail one beside the prompt on this wire.
const MODEL = "claude-opus-4-8";
const NOTE = "The lamp is low on oil.";
const TAIL = "Keep the reply to one line.";
const PROMPT = "Any ships tonight?";
const ORG_POLICY_READS = ["GET /api/claude_code/settings", "GET /api/claude_code/policy_limits"];
const ISO_DATE = /\b\d{4}-\d{2}-\d{2}\b/u;
// The plugin directory under `USER_RUNTIME_DIR`, spelled as the outcome.
const PLUGIN_DIR = "agent-sdk-plugin";
// How each turn found its session, in turn order: the runtime-written transcript matches the second seed exactly.
const SESSION_DECISIONS = ["seeded", "resumed", "reseeded"];
// The per-turn receipt line, read for the session decision the runner made.
const turnReceiptSchema = z.looseObject({ requestedModel: z.literal(MODEL), disposition: z.string() });

const textBlockSchema = z.looseObject({ type: z.string(), text: z.string().optional() });
const bodySchema = z.looseObject({
  system: z.array(textBlockSchema),
  messages: z.array(z.looseObject({ role: z.string(), content: z.union([z.string(), z.array(textBlockSchema)]) })),
});

interface SentMessage {
  readonly role: string;
  readonly text: string;
}

// Every message the model received, with its text joined, and the system prompt as its own first entry.
function sentMessages(body: unknown): SentMessage[] {
  const parsed = bodySchema.parse(body);
  const textOf = (content: string | readonly z.infer<typeof textBlockSchema>[]): string =>
    typeof content === "string" ? content : content.map((block) => block.text ?? "").join("\n");
  return [{ role: "system-prompt", text: textOf(parsed.system) }, ...parsed.messages.map((message) => ({ role: message.role, text: textOf(message.content) }))];
}

const userRow = (text: string): ChatHistoryMessage => ({ role: "user", content: [{ type: "text", text }] });
const assistantRow = (text: string): ChatHistoryMessage => ({ role: "assistant", content: [{ type: "text", text }] });

// A git repository with one linked worktree, the shape a clone with a lane checkout has.
async function gitWorktree(owner: AsyncDisposableStack): Promise<{ readonly repository: string; readonly worktree: string }> {
  const repository = await ownedTempDir(owner, "orb-host-context-repo-");
  const worktree = join(repository, "lane");
  const git = (args: readonly string[]): Promise<unknown> =>
    run("git", ["-C", repository, "-c", "user.name=fixture", "-c", "user.email=fixture@localhost", ...args]);
  await git(["init", "-q"]);
  await git(["commit", "-q", "--allow-empty", "-m", "fixture"]);
  await git(["worktree", "add", "-q", worktree]);
  return { repository, worktree };
}

// The Messages API's ceiling on cache breakpoints in one request (`docs/law/anthropic-api-surface.md`, prompt caching).
const MESSAGES_BREAKPOINT_LIMIT = 4;
const CACHE_CONTROL = "cache_control";

// Every cache directive a body carries, wherever the runtime or this backend placed it.
function cacheDirectives(value: unknown): unknown[] {
  if (Array.isArray(value)) {
    return value.flatMap(cacheDirectives);
  }
  if (value === null || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([key, child]: [string, unknown]) => (key === CACHE_CONTROL ? [child] : cacheDirectives(child)));
}

test("the runtime's requests carry no host fact, and the prompt, a seeded system row and the hook context still arrive", { tags: "slow" }, async () => {
  await using lifetime = new AsyncDisposableStack();
  const { repository, worktree } = await gitWorktree(lifetime);
  const home = await ownedTempDir(lifetime, "orb-host-context-home-");
  await using proxy = await serveSdkWireProxy();
  await using root = await conformanceRoot({
    // An empty native block runs the SDK's own query and spawn: the real bundled runtime, nothing scripted.
    sdkNative: {},
    temporaryParentDir: worktree,
    hostEnv: { ...proxy.hostEnv, ["HOME"]: home },
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const row = builtinAgentSdkRow("apiKey");
  const connection = await wireConnection(root, { task: "chat", providerId: row.id, model: MODEL, api: "agent-sdk" });
  const history = (opening: string): ChatHistoryMessage[] => [userRow(opening), { role: "system", content: NOTE }, assistantRow("Welcome."), userRow(PROMPT)];
  const turn = (rows: readonly ChatHistoryMessage[]): Promise<ChatResult> =>
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: [...rows, { role: "system", content: TAIL }],
        params: {},
        systemPrompt: { static: "You are Mira.", dynamic: "" },
        connection,
        chatId,
        signal: new AbortController().signal,
      }),
    );
  // A fresh seed; its resume, which commits the reply the runtime recorded, after the plugin directory is deleted; then
  // a history that shares nothing with it, which reseeds in place.
  const first = await turn(history("Hello."));
  await rm(join(root.env.USER_RUNTIME_DIR, PLUGIN_DIR), { recursive: true });
  await turn([...history("Hello."), assistantRow(first.reply), userRow(PROMPT)]);
  await turn(history("Good evening."));
  const decisions = root.observability
    .logLines()
    .flatMap((line) => {
      const receipt = turnReceiptSchema.safeParse(JSON.parse(line));
      return receipt.success ? [receipt.data.disposition] : [];
    })
    .toReversed();
  expect(decisions).toEqual(SESSION_DECISIONS);

  // Beside the turns, the runtime reads only the key's organization policy (its managed settings and limits); no
  // telemetry, evaluation, bootstrap or registry call leaves, and no other host is dialled.
  expect(new Set(proxy.contacts)).toEqual(new Set(ORG_POLICY_READS));
  expect(proxy.bodies.map((body) => z.looseObject({ model: z.string() }).parse(body).model)).toEqual([MODEL, MODEL, MODEL]);
  const sent = proxy.bodies.filter((body) => bodySchema.safeParse(body).success && z.looseObject({ model: z.literal(MODEL) }).safeParse(body).success);
  expect(sent).toHaveLength(3);
  for (const body of sent) {
    const messages = sentMessages(body);
    const text = messages.map((message) => message.text).join("\n");
    // The request is whole: the seeded row as the runtime's own system message, then the prompt and the hook's context
    // last, with nothing after them.
    expect(messages).toContainEqual({ role: "system", text: NOTE });
    expect(messages.slice(-2)).toEqual([
      { role: "user", text: PROMPT },
      { role: "system", text: expect.stringContaining(TAIL) },
    ]);
    // No host fact rides along.
    for (const fact of [repository, worktree, home, release(), process.platform, MODEL, "git", "worktree"]) {
      expect(text).not.toContain(fact);
    }
    expect(text).not.toMatch(ISO_DATE);
    // The runtime marks its two system blocks and the last message; with the one breakpoint this backend may add beside
    // them the request must stay within the Messages API's ceiling, and none may outlive another: a longer lifetime after
    // a shorter one is refused.
    const directives = cacheDirectives(body);
    expect(directives).toHaveLength(MESSAGES_BREAKPOINT_LIMIT - 1);
    expect(new Set(directives.map((directive) => JSON.stringify(directive))).size).toBe(1);
    // The model is offered no tool the runtime bundles: a bundled tool the denylist misses would ride here.
    expect(z.looseObject({ tools: z.array(z.unknown()) }).parse(body).tools).toEqual([]);
  }
});

test("a plugin deleted after the spawn's check fails the turn with a named error and sends nothing", { tags: "slow" }, async () => {
  await using lifetime = new AsyncDisposableStack();
  const home = await ownedTempDir(lifetime, "orb-host-context-late-home-");
  await using proxy = await serveSdkWireProxy();
  let deleteOnSpawn = true;
  await using root = await conformanceRoot({
    // The first spawn's check has passed when its child is created, so the delete lands between the check and the
    // runtime's own start: the late delete the check cannot see.
    sdkNative: {
      onNativeProcessCreated: (): void => {
        if (deleteOnSpawn) {
          deleteOnSpawn = false;
          rmSync(join(root.env.USER_RUNTIME_DIR, PLUGIN_DIR), { recursive: true });
        }
      },
    },
    hostEnv: { ...proxy.hostEnv, ["HOME"]: home },
  });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const row = builtinAgentSdkRow("apiKey");
  const connection = await wireConnection(root, { task: "chat", providerId: row.id, model: MODEL, api: "agent-sdk" });
  const turn = (): Promise<ChatResult> =>
    root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: [userRow(PROMPT)],
        params: {},
        systemPrompt: { static: "You are Mira.", dynamic: "" },
        connection,
        chatId,
        signal: new AbortController().signal,
      }),
    );
  await expect(turn()).rejects.toMatchObject({ kind: "server", retryable: true, message: expect.stringContaining("host-context plugin did not load") });
  expect(proxy.bodies, "the refused turn sent the model nothing").toEqual([]);
  // The control: the next spawn rewrites the plugin files, and its turn reaches the model.
  await turn();
  expect(proxy.bodies).toHaveLength(1);
});
