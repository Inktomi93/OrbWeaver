// @subject packages/inference/src/backends/agent-sdk/session/frames.ts
// A history system row on the agent-sdk wire, read where the runtime reads it: the transcript the native Query
// materialized for the spawn. The runtime replays a rendered transcript attachment as its own mid-conversation
// `system` message, so a row the role floor keeps after a user turn seeds as one; a row in any other slot folds into
// user text, because the runtime would move it to the tail and the Messages API refuses it there.
import type { ChatHistoryMessage } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { physicalSdkScenario, seedRecallRoom } from "@orb/testkit/node/composed";
import { z } from "zod";
import { ORB_NOTE_ATTACHMENT } from "#inference/backends/agent-sdk/session/frames.ts";
import { conformanceRoot } from "../../conformance/runtime.fixtures.ts";
import { wireConnection } from "../../roles/runtime.fixtures.ts";
import { FINISHED_TURN, flagValue, runTurn } from "./turn.fixtures.ts";

// A model the Messages API takes a mid-conversation system message on.
const SYSTEM_ROW_MODEL = "claude-sonnet-5-5";
const NOTE = "The lamp is low on oil.";

const entrySchema = z.looseObject({ type: z.string() });
const userRow = (text: string): ChatHistoryMessage => ({ role: "user", content: [{ type: "text", text }] });
const assistantRow = (text: string): ChatHistoryMessage => ({ role: "assistant", content: [{ type: "text", text }] });
const systemRow = (content: string): ChatHistoryMessage => ({ role: "system", content });

async function seededEntries(history: readonly ChatHistoryMessage[]): Promise<z.infer<typeof entrySchema>[]> {
  const run = await runTurn({ scenario: { reportImport: true }, model: SYSTEM_ROW_MODEL, request: { history: [...history] } });
  const [imported] = run.edge.imports;
  return (imported?.frames ?? []).map((frame) => entrySchema.parse(frame));
}

test("a system row after a user turn seeds as a note the runtime replays as its own system message, in place", { tags: "slow" }, async () => {
  const entries = await seededEntries([userRow("Hello."), systemRow(NOTE), assistantRow("Welcome."), userRow("Any ships?")]);
  expect(entries.map((entry) => entry.type)).toEqual(["user", "attachment", "assistant"]);
  expect(entries[1]).toMatchObject({ attachment: { type: ORB_NOTE_ATTACHMENT, text: NOTE }, rendered: [{ content: NOTE }], renderedRole: "system" });
  // Chained where it sits: the runtime walks the parent chain and skips an entry off it.
  expect(entries[1]?.["parentUuid"]).toBe(entries[0]?.["uuid"]);
  expect(entries[2]?.["parentUuid"]).toBe(entries[1]?.["uuid"]);
});

test("a system row after an assistant turn folds into user text instead of seeding a note", { tags: "slow" }, async () => {
  const entries = await seededEntries([
    userRow("Hello."),
    assistantRow("Welcome."),
    systemRow(NOTE),
    userRow("Any ships?"),
    assistantRow("None."),
    userRow("And now?"),
  ]);
  expect(nonEmpty(entries).some((entry) => entry.type === "attachment")).toBe(false);
  expect(JSON.stringify(entries)).toContain(NOTE);
});

// The `--resume` session each request in order was given, as consecutive turns of one chat on one connection.
async function resumesOf(histories: readonly (readonly ChatHistoryMessage[])[]): Promise<(string | undefined)[]> {
  await using edge = physicalSdkScenario({ frames: [...FINISHED_TURN] });
  await using root = await conformanceRoot({ sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const connection = await wireConnection(root, { task: "chat", providerId: "claude-sub", model: SYSTEM_ROW_MODEL, api: "agent-sdk" });
  for (const history of histories) {
    await root.app.runtime.executor.runChatTurn(
      toChatRequest({
        history: [...history],
        params: {},
        systemPrompt: { static: "You are a fixture.", dynamic: "" },
        connection,
        chatId,
        signal: new AbortController().signal,
      }),
    );
  }
  return edge.args.map((args) => flagValue(args, "--resume"));
}

test("an unchanged note resumes its session, and an edited one does not", { tags: "slow" }, async () => {
  const history = (note: string): ChatHistoryMessage[] => [userRow("Hello."), systemRow(note), assistantRow("Welcome."), userRow("Any ships?")];
  const [first, same, edited] = await resumesOf([history(NOTE), history(NOTE), history("The lamp is full.")]);
  expect(same).toBe(first);
  expect(edited).toBeDefined();
  expect(edited).not.toBe(first);
});
