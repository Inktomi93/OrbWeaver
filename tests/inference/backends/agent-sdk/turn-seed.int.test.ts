// @subject packages/inference/src/backends/agent-sdk/turn-input.ts
// @subject packages/inference/src/backends/agent-sdk/session/frames.ts
// The transcript an agent-sdk turn is seeded with, read where the runtime reads it: `runChatTurn` on the scripted SDK child,
// which reports the session the query materialized for the spawn. A wrong seed frame fails every later resumed turn with a
// vendor 400, so each case states the frames a history becomes, the prompt it asks with, and the pairing rule that keeps
// the wire from seeing half a tool exchange.
import { mintToolCallId } from "@orb/contracts/chat";
import { joinRoleText, WARNING_CODE } from "@orb/contracts/inference";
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
import { resumeSessionsOfRepeats, runTurn } from "./turn.fixtures.ts";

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
    { role: "user", content: [text("interrupt")] },
    { role: "user", content: [text(`${AGENT_ROW_LABEL_COPY.tool}: ${resultMarker}`)] },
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

// The Messages API image block a user-row PNG rides as, in the seed and in the prompt alike.
const PNG_BLOCK = { type: "image", source: { type: "base64", ["media_type"]: "image/png", data: IMAGE_BYTES.data } };

// A user-row image rides as an image block, since the runtime records the prompt's images in its session; every other kind
// has no block on the Messages API, so it leaves its marker and the turn names it withheld.
const HISTORY_MEDIA = {
  image: { mediaType: "image/png", content: [text("look "), PNG_BLOCK], withheld: null },
  video: { mediaType: "video/mp4", content: [text(`look ${DROPPED_MEDIA_COPY.video}`)], withheld: WARNING_CODE.videoWithheld },
  audio: { mediaType: "audio/mpeg", content: [text(`look ${DROPPED_MEDIA_COPY.audio}`)], withheld: WARNING_CODE.audioWithheld },
  file: { mediaType: "application/pdf", content: [text(`look ${DROPPED_MEDIA_COPY.file}`)], withheld: WARNING_CODE.fileWithheld },
} satisfies Record<
  keyof typeof DROPPED_MEDIA_COPY,
  { mediaType: string; content: readonly Record<string, unknown>[]; withheld: (typeof WARNING_CODE)[keyof typeof WARNING_CODE] | null }
>;

test.for(Object.entries(HISTORY_MEDIA))(
  "a %s attachment in a seeded user row rides as its block or names its kind, and a withheld one is warned",
  { tags: "slow" },
  async ([, { mediaType, content, withheld }]) => {
    const history: ChatHistoryMessage[] = [
      { role: "user", content: [{ type: "text", text: "look " }, file(mediaType)] },
      assistantRow({ type: "text", text: "seen" }),
      userRow("next"),
    ];
    const seeded = await seedOf(history);
    expect(seeded.frames[0]).toEqual({ role: "user", content });
    const warned = (await runTurn({ request: { history } })).turn.events.flatMap((event) => (event.kind === "warning" ? [event.code] : []));
    // The control rides the same turn: an image no warning names, so the warning list is read and empty for the right reason.
    expect(warned).toEqual(withheld === null ? [] : [withheld]);
  },
);

test("an image the assistant row carries has no block on the Messages API, so it leaves its marker and is warned", { tags: "slow" }, async () => {
  const history: ChatHistoryMessage[] = [userRow("draw"), assistantRow({ type: "text", text: "here " }, file("image/png")), userRow("next")];
  const seeded = await seedOf(history);
  expect(seeded.frames[1]).toEqual({ role: "assistant", content: [text(`here ${DROPPED_MEDIA_COPY.image}`)] });
  const run = await runTurn({ request: { history } });
  expect(run.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.imageWithheld }));
});

test("an image in the last user row rides the prompt as an image block beside its text", { tags: "slow" }, async () => {
  const run = await runTurn({
    scenario: { reportPrompt: true },
    request: { history: [{ role: "user", content: [{ type: "text", text: "what is this" }, file("image/png")] }] },
  });
  expect(run.edge.prompts.map(({ message }) => message)).toEqual([{ role: "user", content: [text("what is this"), PNG_BLOCK] }]);
  expect(run.turn.events).not.toContainEqual(expect.objectContaining({ kind: "warning" }));
});

test("a seeded history holding an image resumes the one seeded session on every regenerate", { tags: "slow" }, async () => {
  const history: ChatHistoryMessage[] = [
    { role: "user", content: [{ type: "text", text: "look " }, file("image/png")] },
    assistantRow({ type: "text", text: "seen" }),
    userRow("next"),
  ];
  const sessions = await resumeSessionsOfRepeats({ request: { history } }, 3);
  expect(sessions[0]).toBeDefined();
  expect(new Set(sessions).size).toBe(1);
});

test("a media type no kind covers leaves the generic file marker", { tags: "slow" }, async () => {
  const seeded = await seedOf([
    { role: "user", content: [{ type: "text", text: "zip " }, file("application/zip")] },
    assistantRow({ type: "text", text: "seen" }),
    userRow("next"),
  ]);
  expect(seeded.frames[0]).toEqual({ role: "user", content: [text(`zip ${DROPPED_FILE_COPY}`)] });
});

test("an approval part in a tool row leaves its marker under the tool label, and a system row the model takes nowhere it sits folds into user text", {
  tags: "slow",
}, async () => {
  const approval = await seedOf([
    userRow("first"),
    assistantRow({ type: "text", text: "asking" }),
    toolRow({ type: "tool-approval-response", approvalId: "approval-1", approved: true }),
    userRow("next"),
  ]);
  expect(approval.frames.at(-1)).toEqual({ role: "user", content: [text(`${AGENT_ROW_LABEL_COPY.tool}: ${DROPPED_PART_COPY["tool-approval-response"]}`)] });
  // This model takes no system row inside the history, so the role-floor step folds each into the user text it leads, as SHAPE does.
  const earlier = await seedOf([
    { role: "system", content: "Earlier rule" },
    userRow("a"),
    assistantRow({ type: "text", text: "b" }),
    { role: "system", content: "Latest note" },
    userRow("c"),
  ]);
  expect(earlier.frames).toEqual([
    { role: "user", content: [text(joinRoleText(["Earlier rule", "a"]))] },
    { role: "assistant", content: [text("b")] },
  ]);
  expect(earlier.prompt).toBe(joinRoleText(["Latest note", "c"]));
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

test("a same-role pair the role-floor step keeps apart stays two frames, and a system row it folds before the last user row seeds as user text", {
  tags: "slow",
}, async () => {
  const apart = await seedOf([
    userRow("a"),
    { role: "user", content: [{ type: "text", text: "b" }], providerOptions: { fixture: { keep: "apart" } } },
    assistantRow({ type: "text", text: "c" }),
    userRow("next"),
  ]);
  expect(apart.frames).toEqual([
    { role: "user", content: [text("a")] },
    { role: "user", content: [text("b")] },
    { role: "assistant", content: [text("c")] },
  ]);
  // The model takes no system row in the middle of the history, so the step folds it into the user text that follows.
  const history: ChatHistoryMessage[] = [userRow("a"), assistantRow({ type: "text", text: "b" }), { role: "system", content: "Latest note" }, userRow("c")];
  const folded = await seedOf(history);
  expect(folded.prompt).toBe(joinRoleText(["Latest note", "c"]));
  // The fold is named, as it is on every wire that takes its history through the step.
  const run = await runTurn({ request: { history } });
  expect(run.turn.events).toContainEqual(expect.objectContaining({ kind: "warning", code: WARNING_CODE.historyReshapedForRoleFloor }));
  expect(folded.frames).toEqual([
    { role: "user", content: [text("a")] },
    { role: "assistant", content: [text("b")] },
  ]);
});

test("a regenerate of a seeded history whose two assistant rows carry thinking resumes the one seeded session every time", { tags: "slow" }, async () => {
  const thought = { type: "reasoning", text: "hidden thought" } as const;
  const history: ChatHistoryMessage[] = [
    userRow("hi"),
    assistantRow(thought, { type: "text", text: "Aria waves." }),
    assistantRow(thought, { type: "text", text: "Bran nods." }),
    userRow("go"),
  ];
  // More sends than the salts a diverged lineage walks, so a seed that never matches its own frames runs a send with no session.
  const sessions = await resumeSessionsOfRepeats({ request: { history } }, 6);
  expect(sessions).toHaveLength(6);
  expect(sessions[0]).toBeDefined();
  expect(new Set(sessions).size).toBe(1);
});

test("a run of same-role rows inside the seed is one frame of the step's joined text, so the seed alternates", { tags: "slow" }, async () => {
  const seeded = await seedOf([
    userRow("We knock."),
    userRow("Mira: We wait."),
    assistantRow({ type: "text", text: "Aria: The door opens." }),
    assistantRow({ type: "text", text: "Bran: Bran nods." }),
    userRow("Go on."),
  ]);
  expect(seeded.frames).toEqual([
    { role: "user", content: [text(joinRoleText(["We knock.", "Mira: We wait."]))] },
    { role: "assistant", content: [text(joinRoleText(["Aria: The door opens.", "Bran: Bran nods."]))] },
  ]);
  expect(seeded.prompt).toBe("Go on.");
});
