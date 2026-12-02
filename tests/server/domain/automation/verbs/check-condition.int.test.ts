// @subject packages/server/src/domain/automation/verbs/check-condition.ts
// The chat-less predicate refusal is the write-edge matrix's user-facing half: its sentence must name the WHOLE
// complement of `CHAT_KEYED_CEL_ROOTS`, so a root added to `AUTOMATION_CEL_ROOTS` cannot leave the refusal claiming the
// library-wide vocabulary is smaller than it is. The gate's other arm — a room's rule, which may read a room root — is
// the positive control, and a chat-less condition on a chat-less root is the admissibility control.

import { CHAT_LESS_CEL_ROOTS } from "@orb/contracts/automation";
import { expect, test } from "@orb/testkit/node";
import { createServerHarness } from "@orb/testkit/node/composed";

const ROOM_ROOT = "vars.edits == '0'";
const CHAT_LESS_ROOT = "global.edits == '0'";

test("a global condition's refusal names every root a chat-less rule may read", async () => {
  await using root = await createServerHarness();
  const { automation } = root.services;

  expect(automation.checkCondition({ global: true, predicateCel: ROOM_ROOT })).toContain(`Global conditions read ${CHAT_LESS_CEL_ROOTS.join(", ")}.`);
  expect(automation.checkCondition({ global: true, predicateCel: CHAT_LESS_ROOT })).toBeNull();
  expect(automation.checkCondition({ global: false, predicateCel: ROOM_ROOT })).toBeNull();
});
