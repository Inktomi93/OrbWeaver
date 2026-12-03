// An inbox row and its settings-catalog kind say what ended a familiar build without calling a ceiling stop a failure.
// Layer: client unit, because the subject is the row copy and the catalog's own kind words. Red: a step-limit build's
// notice reading "stopped with an error", or the catalog naming the kind "Familiar builds that failed".
// @subject packages/client/src/features/notifications/lib/notification-row-copy.ts
// @subject packages/contracts/src/settings-catalog/notifications.ts
import type { NotificationEvent } from "@orb/contracts/notifications";
import { NOTIFICATION_KIND_COPY } from "@orb/contracts/settings-catalog";
import { mintUserId } from "@orb/kit/ids";
import { createSeededIds } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import { rowCopy } from "#client/features/notifications/lib/notification-row-copy.ts";

const ids = createSeededIds();
const STEP_LIMIT_BUILD = {
  type: "buddy-step-limit",
  recipientUserId: mintUserId(ids.next),
  sessionId: ids.typeId("buddy_branch"),
} satisfies NotificationEvent;

test("a build that stopped at its step limit is not announced as a build that failed", () => {
  const copy = rowCopy(STEP_LIMIT_BUILD);
  // The behaviour is the ARM: a ceiling stop has its own notice and never borrows the failure notice's words.
  const failed = rowCopy({ ...STEP_LIMIT_BUILD, type: "buddy-build-failed" });

  expect(copy, "a ceiling stop is not the failure arm").not.toBe(failed);
  expect(copy).not.toMatch(/\b(error|failed)\b/iu);
});

test("the settings catalog names the step-limit kind for its ceiling, never as failed", () => {
  const kind = NOTIFICATION_KIND_COPY["buddy-step-limit"];
  const failed = NOTIFICATION_KIND_COPY["buddy-build-failed"];

  expect(kind.label, "the ceiling kind is not the failure kind").not.toBe(failed.label);
  expect(kind.summary, "its summary is its own").not.toBe(failed.summary);
  expect(`${kind.label} ${kind.summary}`).not.toMatch(/\b(error|failed)\b/iu);
});
