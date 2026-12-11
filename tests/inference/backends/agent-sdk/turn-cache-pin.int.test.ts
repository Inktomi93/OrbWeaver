// @subject packages/inference/src/backends/agent-sdk/turn-input.ts
// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// The history breakpoint an agent-sdk turn carries, read where the runtime reads it: the transcript the native Query
// materialized for the spawn, and the user message it wrote to the child. The runtime marks only the system blocks and
// the last message, so without this pin consecutive group speakers share nothing below the system prompt; and the
// speaker after the first must fork from the shared prefix, never resume a session that holds another speaker's cue.
import type { ChatHistoryMessage } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario, seedRecallRoom } from "@orb/testkit/node/composed";
import { z } from "zod";
import type { SessionCache } from "#inference/backends/agent-sdk/session/store.ts";
import { AGENT_PROMPT_TAIL_JOINER } from "#inference/contract/chat.ts";
import { conformanceRoot } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";
import { FINISHED_TURN, flagValue, MODEL, REPLY } from "./turn.fixtures.ts";

// The directive every Anthropic breakpoint carries, checked against the turn store's own parameter type.
const EPHEMERAL_DIRECTIVE = { type: "ephemeral" } as const satisfies Parameters<SessionCache["turnStore"]>[2];

const CACHE_CONTROL = "cache_control";
const blockSchema = z.looseObject({ type: z.string(), text: z.string().optional() });
const frameSchema = z.object({ message: z.object({ role: z.enum(["user", "assistant"]), content: z.array(blockSchema) }) });
const promptSchema = z.object({ role: z.literal("user"), content: z.union([z.string(), z.array(blockSchema)]) });

const COMMITTED = "The harbor bell rings twice and the fog comes in.";
const FIRST_CUE = "[Write the next reply only as Mira.]";
const SECOND_CUE = "[Write the next reply only as Wren.]";

const userRow = (text: string, cue = false): ChatHistoryMessage => ({ role: "user", content: [{ type: "text", text }], ...(cue ? { turnCue: true } : {}) });
const assistantRow = (text: string): ChatHistoryMessage => ({ role: "assistant", content: [{ type: "text", text }] });

interface Spawned {
  /** The session the spawn was told to resume. */
  readonly resume: string | undefined;
  /** The transcript the spawn was seeded with, frame by frame. */
  readonly frames: readonly z.infer<typeof frameSchema>["message"][];
  /** The user message the query asked with. */
  readonly prompt: z.infer<typeof promptSchema>;
}

// Each request in order, as consecutive turns of one chat on one connection, and what each spawn was given.
async function spawnsOf(requests: readonly { readonly history: readonly ChatHistoryMessage[]; readonly depth?: number }[]): Promise<Spawned[]> {
  await using edge = physicalSdkScenario({ frames: [...FINISHED_TURN], reportImport: true, reportPrompt: true });
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" });
  for (const request of requests) {
    await root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: [...request.history],
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        ...(request.depth === undefined ? {} : { cacheBreakpointDepth: request.depth }),
        connection,
        chatId,
        signal: new AbortController().signal,
      }),
    );
  }
  expect(edge.imports).toHaveLength(requests.length);
  expect(edge.prompts).toHaveLength(requests.length);
  return edge.args.map((args, index) => ({
    resume: flagValue(args, "--resume"),
    frames: (edge.imports[index]?.frames ?? []).map((frame) => frameSchema.parse(frame).message),
    prompt: promptSchema.parse(edge.prompts[index]?.message),
  }));
}

// Each frame's blocks, with only the breakpoint each block carries.
function markers(frames: Spawned["frames"]): unknown[][] {
  return frames.map((frame) => frame.content.map((block) => block[CACHE_CONTROL]));
}

const withoutMarkers = (frames: Spawned["frames"]): unknown[] =>
  frames.map((frame) => ({ ...frame, content: frame.content.map(({ [CACHE_CONTROL]: _marker, ...block }) => block) }));

// The round a per-speaker group runs from a committed line: Mira answers it under her cue, then Wren under his.
const OPENING: readonly ChatHistoryMessage[] = [userRow("Hello."), assistantRow("Welcome to the harbor."), userRow(COMMITTED)];
const MIRA_TURN = [...OPENING, userRow(FIRST_CUE, true)];
const WREN_TURN = [...OPENING, assistantRow(REPLY), userRow(SECOND_CUE, true)];

test("a depth in the prompt's own user run marks the committed line as its own block, ahead of the cue", { tags: "slow" }, async () => {
  const [mira] = await spawnsOf([{ history: MIRA_TURN, depth: 0 }]);
  expect(mira?.prompt.content).toEqual([
    { type: "text", text: COMMITTED, [CACHE_CONTROL]: EPHEMERAL_DIRECTIVE },
    { type: "text", text: `${AGENT_PROMPT_TAIL_JOINER}${FIRST_CUE}` },
  ]);
  // The seed carries no marker of its own: the one this turn places is on the prompt.
  expect(
    markers(mira?.frames ?? [])
      .flat()
      .filter((marker) => marker !== undefined),
  ).toEqual([]);
});

test("the next speaker forks from the shared prefix without the first speaker's cue, and the pinned frame matches the first call byte for byte", {
  tags: "slow",
}, async () => {
  const [mira, wren] = await spawnsOf([
    { history: MIRA_TURN, depth: 0 },
    { history: WREN_TURN, depth: 1 },
  ]);
  if (mira === undefined || wren === undefined) {
    throw new Error("the round spawned fewer than two speakers");
  }
  // A fork: a session of its own, never Mira's, whose transcript holds her cue.
  expect(wren.resume).toBeDefined();
  expect(wren.resume).not.toBe(mira.resume);
  const texts = wren.frames.flatMap((frame) => frame.content.map((block) => block.text ?? ""));
  expect(nonEmpty(texts).some((text) => text.includes(FIRST_CUE))).toBe(false);
  // Wren's seed is Mira's seed plus the committed line and her reply; the committed line carries the pin.
  expect(withoutMarkers(wren.frames.slice(0, mira.frames.length))).toEqual(withoutMarkers(mira.frames));
  expect(wren.frames.slice(mira.frames.length)).toEqual([
    { role: "user", content: [{ type: "text", text: COMMITTED, [CACHE_CONTROL]: EPHEMERAL_DIRECTIVE }] },
    { role: "assistant", content: [{ type: "text", text: REPLY }] },
  ]);
  expect(wren.prompt.content).toEqual([{ type: "text", text: SECOND_CUE }]);
});

test("a turn that carries no depth places no breakpoint on its prompt or its seed", { tags: "slow" }, async () => {
  const [plain] = await spawnsOf([{ history: WREN_TURN }]);
  expect(plain?.prompt.content).toEqual([{ type: "text", text: SECOND_CUE }]);
  expect(plain?.frames.length).toBeGreaterThan(0);
  expect(
    markers(plain?.frames ?? [])
      .flat()
      .filter((marker) => marker !== undefined),
  ).toEqual([]);
});

// Every breakpoint a spawn was given, on its seed frames and its prompt blocks.
function placedMarkers(spawned: Spawned | undefined): unknown[] {
  const promptBlocks = typeof spawned?.prompt.content === "string" ? [] : (spawned?.prompt.content ?? []);
  return [...markers(spawned?.frames ?? []).flat(), ...promptBlocks.map((block) => block[CACHE_CONTROL])].filter((marker) => marker !== undefined);
}

const EMPTY_SEED_ROW = [...OPENING.slice(0, 2), userRow(""), assistantRow("Fine."), userRow(COMMITTED)];

test("a depth that lands on the prompt's last row, or on a row that renders to nothing, places no breakpoint of ours", { tags: "slow" }, async () => {
  const spawned = await spawnsOf([
    // The prompt's last row: the runtime marks the last message itself, so a pin there would only split the prompt.
    { history: OPENING, depth: 0 },
    // An empty committed line under the cue: the pin would split off an empty block ahead of the cue.
    { history: [...OPENING.slice(0, 2), userRow(""), userRow(FIRST_CUE, true)], depth: 0 },
    // An empty user row in the seed has no frame, so the frame above it must not take its pin.
    { history: EMPTY_SEED_ROW, depth: 2 },
  ]);
  expect(spawned.map(placedMarkers)).toEqual([[], [], []]);
  // The seed is still whole: the same frames a turn with no depth seeds.
  const [undepthed] = await spawnsOf([{ history: EMPTY_SEED_ROW }]);
  expect(spawned[2]?.frames).toEqual(undepthed?.frames);
  expect(undepthed?.frames.length).toBeGreaterThan(0);
  // Positive control: the same seed with the row filled pins that row's frame.
  const [filled] = await spawnsOf([{ history: [...OPENING.slice(0, 2), userRow("Ahoy."), assistantRow("Fine."), userRow(COMMITTED)], depth: 2 }]);
  expect(placedMarkers(filled)).toEqual([EPHEMERAL_DIRECTIVE]);
});
