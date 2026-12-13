// @subject packages/inference/src/backends/agent-sdk/session/store.ts
// The `session_entries` row of a seeded lineage is a best-effort record: the in-memory session store is the correctness
// path, so a refused insert logs a warning and the turn runs on the seeded session. The case refuses the row's insert at
// the database and runs a chat turn through `runChatTurn` on the scripted SDK child; the control runs the same turn with
// the table open and reads no warning.
import { sessionEntries } from "@orb/db";
import type { ChatHistoryMessage } from "@orb/inference";
import { toChatRequest } from "@orb/inference";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { freshHeldDb, physicalSdkScenario, refuseWrites, seedRecallRoom } from "@orb/testkit/node/composed";
import { SESSION_PERSIST_FAILED_MESSAGE } from "#inference/backends/agent-sdk/session/store.ts";
import { FINISHED_TURN, MODEL, REPLY } from "../../../../inference/backends/agent-sdk/turn.fixtures.ts";
import { conformanceRoot } from "../../../../inference/conformance/runtime.fixtures.ts";
import { wireConnection } from "../../../../inference/roles/runtime.fixtures.ts";

const REFUSAL = "session entry refused";
// Three rows: the first two seed the session, the last is the turn's own prompt.
const HISTORY: ChatHistoryMessage[] = [
  { role: "user", content: [{ type: "text", text: "First." }] },
  { role: "assistant", content: [{ type: "text", text: "Reply." }] },
  { role: "user", content: [{ type: "text", text: "Next." }] },
];

/** One seeded turn on a root over its own database: the reply it ended with and every log line the root kept. */
async function seededTurn(refuse: boolean): Promise<{ readonly reply: string; readonly lines: readonly string[] }> {
  using held = await freshHeldDb();
  await using _fault = refuse ? await refuseWrites(held.db, { table: sessionEntries, event: "INSERT", message: REFUSAL }) : undefined;
  await using edge = physicalSdkScenario({ frames: [...FINISHED_TURN] });
  await using root = await conformanceRoot({ db: held.db, sdkSpawn: edge.spawn });
  const chatId = await seedRecallRoom(await root.internalCallerFor(root.ownerId));
  const turn = await root.app.runtime.executor.runChatTurn(
    toChatRequest({
      history: HISTORY,
      params: {},
      systemPrompt: { static: "You are a fixture.", dynamic: "" },
      connection: await wireConnection(root, { task: "chat", providerId: "claude-sub", model: MODEL, api: "agent-sdk" }),
      chatId,
      signal: new AbortController().signal,
    }),
  );
  return { reply: turn.reply, lines: root.observability.logLines(2000) };
}

test("a refused session_entries insert logs a warning and the seeded turn still answers, where an open table logs none", { tags: "slow" }, async () => {
  const control = await seededTurn(false);
  expect(control.reply).toBe(REPLY);
  expect(nonEmpty(control.lines).filter((line) => line.includes(SESSION_PERSIST_FAILED_MESSAGE))).toEqual([]);

  const refused = await seededTurn(true);
  expect(refused.reply).toBe(REPLY);
  const warned = refused.lines.filter((line) => line.includes(SESSION_PERSIST_FAILED_MESSAGE));
  expect(warned).toHaveLength(1);
  expect(warned[0]).toContain(REFUSAL);
});
