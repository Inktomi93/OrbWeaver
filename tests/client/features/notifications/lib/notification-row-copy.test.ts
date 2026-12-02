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

  expect(copy).toBe("A familiar build stopped at its step limit and is waiting for you to continue it");
  expect(copy).not.toMatch(/\b(error|failed)\b/iu);
});

test("the settings catalog names the step-limit kind for its ceiling, never as failed", () => {
  const kind = NOTIFICATION_KIND_COPY["buddy-step-limit"];

  expect(kind.label).toBe("Familiar builds that reached their step limit");
  expect(kind.summary).toBe("A build your familiar ran stopped at its step limit and waits for you. Continue it to go on.");
  expect(`${kind.label} ${kind.summary}`).not.toMatch(/\b(error|failed)\b/iu);
});
