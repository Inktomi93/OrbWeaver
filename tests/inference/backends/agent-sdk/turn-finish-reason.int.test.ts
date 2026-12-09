// @subject packages/inference/src/backends/agent-sdk/turn-stream.ts
// The agent runtime's turn is the one result that can state no finish: a turn that reports neither a stop word nor a loop
// terminal reason has no normalized finish to name, and says so with null rather than a guess.
import { expect, test } from "@orb/testkit/node";
import { assistantFrame, INIT, MODEL, REPLY, resultFrame, runTurn } from "./turn.fixtures.ts";

const USAGE = { ["input_tokens"]: 4, ["output_tokens"]: 2, ["cache_read_input_tokens"]: 0, ["cache_creation_input_tokens"]: 0 };
const UNSTOPPED = assistantFrame([{ type: "text", text: REPLY }], {
  message: { role: "assistant", model: MODEL, content: [{ type: "text", text: REPLY }], ["stop_reason"]: null, usage: USAGE },
});

test("a turn that reports no stop word and no terminal reason has a null finish", { tags: "slow" }, async () => {
  const run = await runTurn({ frames: [INIT, UNSTOPPED, resultFrame()] });
  await using _edge = run.edge;
  expect(run.turn.reply).toBe(REPLY);
  expect(run.turn.finishReason).toBeNull();
  expect(run.turn.stopReason).toBeNull();
});

test("the same turn with a stop word names its finish", { tags: "slow" }, async () => {
  const run = await runTurn();
  await using _edge = run.edge;
  expect(run.turn.finishReason).toBe("stop");
});
