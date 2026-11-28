// @subject packages/client/src/features/notifications/components/notification-delivery-section.tsx
// Entry: the production notification-delivery section, mounted over the CT runtime with the corpus root's own settings verbs
// answering its read and its writes. Layer: CT, because the subject is the rendered control and the one-kind patch it sends;
// the merge and the storage are the server's, which the corpus root runs. Red: the control sending the whole `delivery` map
// (a sibling kind is overwritten with its default), a kind row reading another kind's choice, or a pick the server never stores.
import { NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import { routeTrpc, serveCorpusProcedures } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { DELIVERY_ITEMS, deliveryKindLabel } from "#client/features/notifications/lib/notification-delivery-model.ts";
import type { NotificationDeliveryStory } from "./_ct-stories.tsx";

const STORY = "tests/client/features/notifications/_ct-stories/NotificationDeliveryStory";
const PROCEDURES = ["settings.getUserSettings", "settings.updateUserSettingsSection"] as const;

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;

let root: Root;
test.beforeAll(async () => {
  root = await createCorpusHarness();
});

test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

function labelOf(value: (typeof DELIVERY_ITEMS)[number]["value"]): string {
  const item = DELIVERY_ITEMS.find((candidate) => candidate.value === value);
  if (item === undefined) {
    throw new Error(`The delivery options omit ${value}`);
  }
  return item.label;
}

test("each kind has its own row, reading its default until a choice is stored", async ({ mount, page }) => {
  const caller = await root.internalCallerFor(root.ownerId);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof NotificationDeliveryStory>(STORY, {});

  for (const type of NOTIFICATION_TYPES) {
    await expect(page.getByRole("combobox", { name: deliveryKindLabel(type), exact: true })).toHaveText(labelOf(NOTIFICATION_DELIVERY_DEFAULTS[type]));
  }
});

test("a pick stores that one kind and leaves a sibling kind's stored choice alone", async ({ mount, page }) => {
  const caller = await root.internalCallerFor(root.ownerId);
  await caller.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery: { kicked: "toast" } } });
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof NotificationDeliveryStory>(STORY, {});
  const invite = page.getByRole("combobox", { name: deliveryKindLabel("invite"), exact: true });
  await expect(page.getByRole("combobox", { name: deliveryKindLabel("kicked"), exact: true })).toHaveText(labelOf("toast"));

  for (const { value, label } of DELIVERY_ITEMS) {
    await invite.click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(invite).toHaveText(label);
    await expect.poll(async () => (await caller.settings.getUserSettings()).config.notifications.delivery.invite).toBe(value);
  }
  expect((await caller.settings.getUserSettings()).config.notifications.delivery.kicked).toBe("toast");
});
