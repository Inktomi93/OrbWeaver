// @subject packages/inference/src/backends/agent-sdk/runner.ts
// The session handle a turn keeps when later frames omit it. The vendor's frames carry `session_id` as an optional field, so
// a result or assistant frame without one must neither fail the turn nor erase the handle the init frame gave: the next
// turn resumes that session. The scripted child omits the field per frame type to prove it.

import { WIRE } from "@orb/contracts/inference";
import { expect, test } from "@orb/testkit/node";
import { initFrameMissingMessage } from "#inference/backends/agent-sdk/wire-read-copy.ts";
import { failedTurn, runTurn } from "./turn.fixtures.ts";

test("a result and an assistant frame without a session id finish the turn on the id the init frame gave", { tags: "slow" }, async () => {
  const withId = await runTurn();
  const handle = withId.turn.providerMetadata?.wire === WIRE.agentSdk ? withId.turn.providerMetadata.sdkSessionId : undefined;
  // The control: the handle is there when every frame states it.
  expect(handle).toBeDefined();
  const without = await runTurn({ scenario: { omitSessionIdOn: ["assistant", "result"] } });
  expect(without.turn.reply).toBe(withId.turn.reply);
  expect(without.turn.providerMetadata).toMatchObject({ sdkSessionId: handle });
});

test("an init frame without a session id is refused before any turn is reduced", { tags: "slow" }, async () => {
  const { error } = await failedTurn({ scenario: { omitSessionIdOn: ["system"] } });
  expect(error.message).toContain(initFrameMissingMessage("session_id"));
  expect({ kind: error.kind, retryable: error.retryable }).toEqual({ kind: "invalid", retryable: false });
});
