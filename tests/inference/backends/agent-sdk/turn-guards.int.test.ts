// @subject packages/inference/src/backends/agent-sdk/env.ts
// @subject packages/inference/src/backends/agent-sdk/execution.ts
// @subject packages/inference/src/backends/agent-sdk/wire-read.ts
// The refusals a turn meets before or while the runtime speaks: a preset hatch the child must not carry, a context cap the
// runtime fails on, an execution scope already closed for shutdown, and a frame the wire reader cannot read. Each refusal
// states its kind and what it leaves undone, and is paired with the turn that passes when the refused input is absent.
import { WARNING_CODE } from "@orb/contracts/inference";
import { CLAUDE_CONFIG_DIR_ENV, CLAUDE_MAX_CONTEXT_TOKENS_ENV } from "@orb/contracts/preset";
import { nonEmpty } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { MALFORMED_EXTERNAL_MESSAGE } from "#inference/backends/agent-sdk/wire-read-copy.ts";
import { assistantFrame, failedTurn, INIT, REPLY, resultFrame, runTurn } from "./turn.fixtures.ts";

const CAP_KNOB = CLAUDE_MAX_CONTEXT_TOKENS_ENV;
const CAP = "50000";

test("a hatch key outside the runtime knobs refuses the turn before any child starts, and a reserved key is dropped silently", { tags: "slow" }, async () => {
  const { error, edge } = await failedTurn({ request: { params: { advanced: { claudeEnv: { ["PATH"]: "/tmp/planted" } } } } });
  expect(error).toMatchObject({ kind: "invalid", retryable: false });
  expect(error.message).toContain("PATH");
  expect(edge.children).toHaveLength(0);
  // The control: a reserved name is a stale pin, not a defect, so the turn runs and the child keeps the host's own value.
  const reserved = await runTurn({ request: { params: { advanced: { claudeEnv: { [CLAUDE_CONFIG_DIR_ENV]: "/tmp/planted" } } } } });
  expect(nonEmpty(reserved.edge.environments)[0][CLAUDE_CONFIG_DIR_ENV]).not.toBe("/tmp/planted");
});

test("a context cap beside auto-compaction off is refused before the spawn, and the same cap beside auto-compaction runs", { tags: "slow" }, async () => {
  const { error, edge } = await failedTurn({ request: { params: { advanced: { claudeEnv: { [CAP_KNOB]: CAP } } } } });
  expect(error).toMatchObject({ kind: "invalid", retryable: false });
  expect(error.message).toContain(CAP_KNOB);
  expect(edge.children).toHaveLength(0);
  const auto = await runTurn({ request: { params: { compaction: { mode: "auto", thresholdPct: 0.5 }, advanced: { claudeEnv: { [CAP_KNOB]: CAP } } } } });
  expect(auto.edge.environments[0]?.[CAP_KNOB]).toBe(CAP);
});

test("a turn started after the execution scope closed is refused as cancelled, and the same turn runs before it", { tags: "slow" }, async () => {
  const before = await runTurn();
  expect(before.turn.reply).toBe(REPLY);
  const { error, edge } = await failedTurn({ beforeTurn: (root) => root.app.runtime.agentSdk.cancel() });
  expect(error).toMatchObject({ kind: "aborted", retryable: false });
  expect(edge.children).toHaveLength(0);
});

test("a system frame with a subtype this build does not name, or none, is witnessed as a warning and the turn goes on", { tags: "slow" }, async () => {
  const future = { type: "system", subtype: "a_future_notice", ["session_id"]: INIT["session_id"] };
  const nameless = { type: "system", ["session_id"]: INIT["session_id"] };
  const run = await runTurn({ frames: [INIT, future, nameless, assistantFrame([{ type: "text", text: REPLY }]), resultFrame()] });
  expect(run.turn.reply).toBe(REPLY);
  const witnessed = run.turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField ? [event.key] : []));
  expect(witnessed).toHaveLength(2);
  expect(witnessed[0]).toBe("system.a_future_notice");
  // The control: a subtype the table names as ignored passes without a word.
  const ignored = { type: "system", subtype: "hook_started", ["session_id"]: INIT["session_id"] };
  const quiet = await runTurn({ frames: [INIT, ignored, assistantFrame([{ type: "text", text: REPLY }]), resultFrame()] });
  expect(quiet.turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toEqual([]);
});

test("a top-level frame type outside the SDK union is witnessed as a warning and the turn goes on, and a declared unread type passes in silence", {
  tags: "slow",
}, async () => {
  const future = { type: "a_future_frame", ["session_id"]: INIT["session_id"] };
  const run = await runTurn({ frames: [INIT, future, assistantFrame([{ type: "text", text: REPLY }]), resultFrame()] });
  expect(run.turn.reply).toBe(REPLY);
  const witnessed = run.turn.events.flatMap((event) => (event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField ? [event.key] : []));
  expect(witnessed).toEqual(["a_future_frame"]);
  // The control: a declared type the dispatch names as unread leaves no witness.
  const declared = { type: "tool_progress", ["session_id"]: INIT["session_id"] };
  const quiet = await runTurn({ frames: [INIT, declared, assistantFrame([{ type: "text", text: REPLY }]), resultFrame()] });
  expect(quiet.turn.events.filter((event) => event.kind === "warning" && event.code === WARNING_CODE.unmodelledWireField)).toEqual([]);
});

test("an assistant tool block the wire reader cannot read refuses the turn whole, and the block with its fields runs", { tags: "slow" }, async () => {
  const block = { type: "tool_use", id: "toolu_1", name: "mcp__orbweaver__lookup", input: {} };
  const read = await runTurn({ frames: [INIT, assistantFrame([{ type: "text", text: REPLY }, block]), resultFrame()] });
  expect(read.turn.reply).toBe(REPLY);
  const { id: _id, ...unreadable } = block;
  const { error } = await failedTurn({ frames: [INIT, assistantFrame([{ type: "text", text: REPLY }, unreadable]), resultFrame()] });
  expect(error.message).toContain(MALFORMED_EXTERNAL_MESSAGE);
});
