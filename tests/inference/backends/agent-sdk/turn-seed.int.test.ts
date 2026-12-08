// @subject packages/inference/src/backends/agent-sdk/turn-input.ts
// @subject packages/inference/src/backends/agent-sdk/session/frames.ts
// The transcript an agent-sdk turn is seeded with, read where the runtime reads it: `runChatTurn` on the scripted SDK child,
// which reports the session the query materialized for the spawn. A wrong seed frame fails every later resumed turn with a
// vendor 400, so each case states the frames a history becomes, the prompt it asks with, and the pairing rule that keeps
// the wire from seeing half a tool exchange.
import { mintToolCallId } from "@orb/contracts/chat";
import { joinRoleText } from "@orb/contracts/inference";
import type { AssistantContentPart, ChatHistoryMessage, UserContentPart } from "@orb/inference";
import { expect, test } from "@orb/testkit/node";
import { z } from "zod";
import {
  AGENT_ROW_LABEL_COPY,
  DROPPED_FILE_COPY,
  DROPPED_MEDIA_COPY,
  DROPPED_PART_COPY,
  EMPTY_TOOL_RESULT_COPY,
  GREETING_USER_COPY,
} from "#inference/backends/agent-sdk/seed-copy.ts";
import { AGENT_CONTINUATION_PROMPT_STUB } from "#inference/contract/chat.ts";
import { runTurn } from "./turn.fixtures.ts";

const seedFrameSchema = z.object({ message: z.object({ role: z.enum(["user", "assistant"]), content: z.array(z.looseObject({ type: z.string() })) }) });

interface Seeded {
  /** The frames the runtime found in its resumed session, as role and content blocks. */
  readonly frames: readonly { readonly role: string; readonly content: readonly Record<string, unknown>[] }[];
  /** The prompt the query asked with. */
  readonly prompt: unknown;
}

const text = (value: string): Record<string, unknown> => ({ type: "text", text: value });
const userRow = (value: string): ChatHistoryMessage => ({ role: "user", content: [{ type: "text", text: value }] });
const assistantRow = (...content: AssistantContentPart[]): ChatHistoryMessage => ({ role: "assistant", content });
const toolRow = (...content: Extract<ChatHistoryMessage, { role: "tool" }>["content"]): ChatHistoryMessage => ({ role: "tool", content });

async function seedOf(history: readonly ChatHistoryMessage[]): Promise<Seeded> {
  const run = await runTurn({ scenario: { reportImport: true }, request: { history: [...history] } });
  const [imported, ...rest] = run.edge.imports;
  // One resumed spawn: a second import would mean the turn reseeded itself.
  expect(rest).toEqual([]);
  return {
    frames: (imported?.frames ?? []).map((frame) => {
      const { message } = seedFrameSchema.parse(frame);
      return { role: message.role, content: message.content };
    }),
    prompt: run.capture?.["prompt"],
  };
}

const CALL_A = mintToolCallId("call_a");
const CALL_B = mintToolCallId("call_b");
const CALL_C = mintToolCallId("call_c");

test("a tool exchange answered by the very next tool rows rides as native blocks, and a batch of answers folds into one user frame", {
  tags: "slow",
}, async () => {
  const seeded = await seedOf([
    userRow("first"),
    assistantRow(
      { type: "text", text: "calling" },
      { type: "tool-call", toolCallId: CALL_A, toolName: "lookup", input: { q: 1 } },
      { type: "tool-call", toolCallId: CALL_B, toolName: "lookup", input: { q: 2 } },
      { type: "tool-call", toolCallId: CALL_C, toolName: "lookup", input: { q: 3 } },
    ),
    toolRow({ type: "tool-result", toolCallId: CALL_A, toolName: "lookup", output: { type: "text", value: "found a" } }),
    toolRow({ type: "tool-result", toolCallId: CALL_B, toolName: "lookup", output: { type: "error-text", value: "b broke" } }),
    toolRow({ type: "tool-result", toolCallId: CALL_C, toolName: "lookup", output: { type: "text", value: "" } }),
    assistantRow({ type: "text", text: "done" }),
    userRow("next"),
  ]);
  expect(seeded.frames).toEqual([
    { role: "user", content: [text("first")] },
    {
      role: "assistant",
      content: [
        text("calling"),
        { type: "tool_use", id: CALL_A, name: "lookup", input: { q: 1 } },
        { type: "tool_use", id: CALL_B, name: "lookup", input: { q: 2 } },
        { type: "tool_use", id: CALL_C, name: "lookup", input: { q: 3 } },
      ],
    },
    // One user frame holds all three answers; an error output states `is_error`, and a result with no bytes takes the stand-in body.
    {
      role: "user",
      content: [
        { type: "tool_result", ["tool_use_id"]: CALL_A, content: "found a" },
        { type: "tool_result", ["tool_use_id"]: CALL_B, content: "b broke", ["is_error"]: true },
        { type: "tool_result", ["tool_use_id"]: CALL_C, content: EMPTY_TOOL_RESULT_COPY },
      ],
    },
    { role: "assistant", content: [text("done")] },
  ]);
  expect(seeded.prompt).toBe("next");
});

// A half pair is a 400 on every later turn of the lineage, so each broken pairing degrades both halves to announced text.
test("a call whose answer is not in the tool rows right after it, and an answer with no call, degrade to announced text", { tags: "slow" }, async () => {
  const callMarker = DROPPED_PART_COPY["tool-call"];
  const resultMarker = DROPPED_PART_COPY["tool-result"];
  const separated = await seedOf([
    userRow("first"),
    assistantRow({ type: "text", text: "calling" }, { type: "tool-call", toolCallId: CALL_A, toolName: "lookup", input: { q: 1 } }),
    userRow("interrupt"),
    toolRow({ type: "tool-result", toolCallId: CALL_A, toolName: "lookup", output: { type: "text", value: "late" } }),
    userRow("next"),
  ]);
  expect(separated.frames).toEqual([
    { role: "user", content: [text("first")] },
    { role: "assistant", content: [text(`calling${callMarker}`)] },
    { role: "user", content: [text("interrupt"), text(`${AGENT_ROW_LABEL_COPY.tool}: ${resultMarker}`)] },
  ]);
  const orphan = await seedOf([
    userRow("first"),
    assistantRow({ type: "text", text: "said" }),
    toolRow({ type: "tool-result", toolCallId: CALL_B, toolName: "lookup", output: { type: "text", value: "no call" } }),
    userRow("next"),
  ]);
  expect(orphan.frames).toEqual([
    { role: "user", content: [text("first")] },
    { role: "assistant", content: [text("said")] },
    { role: "user", content: [text(`${AGENT_ROW_LABEL_COPY.tool}: ${resultMarker}`)] },
  ]);
  // The control for both: the same call answered in the very next row stays native, so the degrade came from the pairing.
  const paired = await seedOf([
    userRow("first"),
    assistantRow({ type: "text", text: "calling" }, { type: "tool-call", toolCallId: CALL_A, toolName: "lookup", input: { q: 1 } }),
    toolRow({ type: "tool-result", toolCallId: CALL_A, toolName: "lookup", output: { type: "text", value: "found" } }),
    userRow("next"),
  ]);
  expect(paired.frames.map(({ content }) => content.map((block) => block["type"]))).toEqual([["text"], ["text", "tool_use"], ["tool_result"]]);
});

test("a call whose arguments are not an object degrades with its answer, since the wire's tool_use input is always an object", { tags: "slow" }, async () => {
  const seeded = await seedOf([
    userRow("first"),
    assistantRow({ type: "tool-call", toolCallId: CALL_A, toolName: "lookup", input: "not an object" }),
    toolRow({ type: "tool-result", toolCallId: CALL_A, toolName: "lookup", output: { type: "text", value: "found" } }),
    userRow("next"),
  ]);
  expect(seeded.frames).toEqual([
    { role: "user", content: [text("first")] },
    { role: "assistant", content: [text(DROPPED_PART_COPY["tool-call"])] },
    { role: "user", content: [text(`${AGENT_ROW_LABEL_COPY.tool}: ${DROPPED_PART_COPY["tool-result"]}`)] },
  ]);
});

const IMAGE_BYTES = { type: "data", data: "aGVsbG8=" } as const;
const file = (mediaType: string): Extract<UserContentPart, { type: "file" }> => ({ type: "file", mediaType, data: IMAGE_BYTES });

const OMITTED_ASSISTANT_PARTS = {
  reasoning: { part: { type: "reasoning", text: "hidden thought" }, marker: DROPPED_PART_COPY.reasoning },
  "reasoning-file": { part: { type: "reasoning-file", mediaType: "image/png", data: IMAGE_BYTES }, marker: DROPPED_PART_COPY["reasoning-file"] },
  custom: { part: { type: "custom", kind: "vendor.thing" }, marker: DROPPED_PART_COPY.custom },
  "tool-call": {
    part: { type: "tool-call", toolCallId: CALL_A, toolName: "lookup", input: { q: 1 } },
    marker: DROPPED_PART_COPY["tool-call"],
  },
} satisfies Partial<Record<keyof typeof DROPPED_PART_COPY, { part: AssistantContentPart; marker: string }>>;

test.for(Object.entries(OMITTED_ASSISTANT_PARTS))(
  "an assistant %s part leaves its marker where it stood, never a silent gap",
  { tags: "slow" },
  async ([, { part, marker }]) => {
    const seeded = await seedOf([userRow("first"), assistantRow({ type: "text", text: "said " }, part), userRow("next")]);
    expect(seeded.frames.at(-1)).toEqual({ role: "assistant", content: [text(`said ${marker}`)] });
  },
);

const OMITTED_MEDIA = {
  image: { mediaType: "image/png", marker: DROPPED_MEDIA_COPY.image },
  video: { mediaType: "video/mp4", marker: DROPPED_MEDIA_COPY.video },
  audio: { mediaType: "audio/mpeg", marker: DROPPED_MEDIA_COPY.audio },
  file: { mediaType: "application/pdf", marker: DROPPED_MEDIA_COPY.file },
} satisfies Record<keyof typeof DROPPED_MEDIA_COPY, { mediaType: string; marker: string }>;

test.for(Object.entries(OMITTED_MEDIA))(
  "a %s attachment in history names its kind in the frame, and an unclassifiable one says file",
  { tags: "slow" },
  async ([, { mediaType, marker }]) => {
    const seeded = await seedOf([
      { role: "user", content: [{ type: "text", text: "look " }, file(mediaType)] },
      assistantRow({ type: "text", text: "seen" }),
      userRow("next"),
    ]);
    expect(seeded.frames[0]).toEqual({ role: "user", content: [text(`look ${marker}`)] });
  },
);

test("a media type no kind covers leaves the generic file marker", { tags: "slow" }, async () => {
  const seeded = await seedOf([
    { role: "user", content: [{ type: "text", text: "zip " }, file("application/zip")] },
    assistantRow({ type: "text", text: "seen" }),
    userRow("next"),
  ]);
  expect(seeded.frames[0]).toEqual({ role: "user", content: [text(`zip ${DROPPED_FILE_COPY}`)] });
});

test("an approval part in a tool row leaves its marker under the tool label, and a system row below the last system run is announced as one", {
  tags: "slow",
}, async () => {
  const approval = await seedOf([
    userRow("first"),
    assistantRow({ type: "text", text: "asking" }),
    toolRow({ type: "tool-approval-response", approvalId: "approval-1", approved: true }),
    userRow("next"),
  ]);
  expect(approval.frames.at(-1)).toEqual({ role: "user", content: [text(`${AGENT_ROW_LABEL_COPY.tool}: ${DROPPED_PART_COPY["tool-approval-response"]}`)] });
  // Only the last run of system rows is the tail injection; an earlier one stays in the transcript as a user frame that says whose voice it is.
  const earlier = await seedOf([
    { role: "system", content: "Earlier rule" },
    userRow("a"),
    assistantRow({ type: "text", text: "b" }),
    { role: "system", content: "Latest note" },
    userRow("c"),
  ]);
  expect(earlier.frames).toEqual([
    { role: "user", content: [text(`${AGENT_ROW_LABEL_COPY.system}: Earlier rule`), text("a")] },
    { role: "assistant", content: [text("b")] },
  ]);
  expect(earlier.prompt).toBe("c");
});

test("a history that opens on the assistant is seeded user-first, and a row that renders to nothing is no frame", { tags: "slow" }, async () => {
  const greeted = await seedOf([assistantRow({ type: "text", text: "welcome" }), userRow("hi")]);
  expect(greeted.frames).toEqual([
    { role: "user", content: [text(GREETING_USER_COPY)] },
    { role: "assistant", content: [text("welcome")] },
  ]);
  const blank = await seedOf([userRow(""), assistantRow({ type: "text", text: "x" }), userRow("q")]);
  // The blank user row is no turn, so the history opens on the assistant and takes the same stand-in.
  expect(blank.frames).toEqual([
    { role: "user", content: [text(GREETING_USER_COPY)] },
    { role: "assistant", content: [text("x")] },
  ]);
});

test("a history with no trailing user row seeds whole and asks the continuation stub, and a run of user rows is one prompt", { tags: "slow" }, async () => {
  const open = await seedOf([userRow("a"), assistantRow({ type: "text", text: "b" })]);
  expect(open.frames).toEqual([
    { role: "user", content: [text("a")] },
    { role: "assistant", content: [text("b")] },
  ]);
  expect(open.prompt).toBe(AGENT_CONTINUATION_PROMPT_STUB);
  const tail = await seedOf([userRow("a"), assistantRow({ type: "text", text: "b" }), userRow("c"), userRow("d")]);
  expect(tail.prompt).toBe(joinRoleText(["c", "d"]));
  expect(tail.frames).toHaveLength(2);
});

test("a run of same-role rows inside the seed is one frame that keeps a block per row, so the seed alternates", { tags: "slow" }, async () => {
  const seeded = await seedOf([
    userRow("We knock."),
    userRow("Mira: We wait."),
    assistantRow({ type: "text", text: "Aria: The door opens." }),
    assistantRow({ type: "text", text: "Bran: Bran nods." }),
    userRow("Go on."),
  ]);
  expect(seeded.frames).toEqual([
    { role: "user", content: [text("We knock."), text("Mira: We wait.")] },
    { role: "assistant", content: [text("Aria: The door opens."), text("Bran: Bran nods.")] },
  ]);
  expect(seeded.prompt).toBe("Go on.");
});
