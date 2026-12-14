// The stored `notifications.delivery` map: read element-wise, so a kind this build no longer has or a mode it does not
// know costs that one entry and never the blob. Layer: contract, because the subject is the stored-blob parse.
// Red: the map parsed as a strict record, which refuses the whole blob over one retired kind (`intact` turns false and
// every settings write for that user is refused).
// @subject packages/contracts/src/settings/index.ts
// @subject packages/server/src/domain/settings/codec/user-settings.ts
// @subject packages/contracts/src/notifications/index.ts
// @subject packages/server/src/domain/notifications/substrate/index.ts
import { NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import { DEFAULT_USER_SETTINGS, USER_SETTINGS_SCHEMA_VERSION } from "@orb/contracts/settings";
import { expect, test } from "@orb/testkit/node";
import { mutedNotificationTypes, resolveNotificationDelivery } from "#server/domain/notifications/substrate/index.ts";
import { userSettingsConfig } from "#server/domain/settings/codec/user-settings.ts";

test("an account that never chose stores nothing, and every kind reads as its default", () => {
  expect(DEFAULT_USER_SETTINGS.notifications.delivery).toEqual({});
  for (const type of NOTIFICATION_TYPES) {
    expect(resolveNotificationDelivery(DEFAULT_USER_SETTINGS.notifications.delivery, type)).toBe(NOTIFICATION_DELIVERY_DEFAULTS[type]);
  }
  expect(mutedNotificationTypes(DEFAULT_USER_SETTINGS.notifications.delivery)).toEqual([]);
});

test("a retired kind and an unknown mode are dropped, the readable choices stay, and the blob stays intact", () => {
  const outcome = userSettingsConfig.parseOutcome(
    {
      schemaVersion: USER_SETTINGS_SCHEMA_VERSION,
      notifications: { delivery: { invite: "mute", "a-retired-kind": "mute", kicked: "shout", "plugin-disabled": "toast" } },
    },
    USER_SETTINGS_SCHEMA_VERSION,
  );

  expect(outcome.intact).toBe(true);
  expect(outcome.value.notifications.delivery).toEqual({ invite: "mute", "plugin-disabled": "toast" });
  expect(mutedNotificationTypes(outcome.value.notifications.delivery)).toEqual(["invite"]);
});

test("a delivery map that is not an object reads as no choices", () => {
  const outcome = userSettingsConfig.parseOutcome(
    { schemaVersion: USER_SETTINGS_SCHEMA_VERSION, notifications: { delivery: "mute" } },
    USER_SETTINGS_SCHEMA_VERSION,
  );

  expect(outcome.value.notifications.delivery).toEqual({});
});
