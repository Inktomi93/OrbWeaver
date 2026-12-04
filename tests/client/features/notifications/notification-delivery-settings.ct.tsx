// @subject packages/client/src/features/notifications/components/notification-delivery-section.tsx
// Entry: the registered notification-delivery section inside the production config-group body, the corpus root's own settings
// verbs answering its read and its writes, and, for the Reset, the root's own `settingsChanged` event carried to the page over the
// scripted socket. Layer: CT, because the subject is the rendered rows, their modified mark and Reset, and the one-kind patch they
// send; the merge and the storage are the server's, which the corpus root runs. Red: the control sending the whole `delivery` map
// (every untouched kind is stored as its default and stops following the app), a Reset that stores a value instead of clearing the
// entry, a row reading another kind's choice, or a single-human install still listing the shared-chat rows.
import type { AuthConfig } from "@orb/contracts/auth-config";
import type { NotificationDelivery, NotificationType } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERY_DEFAULTS, NOTIFICATION_TYPES } from "@orb/contracts/notifications";
import type { TrpcRoutes } from "@orb/testkit/ct";
import { routeAuthConfig, routeTrpc, SETTINGS_VIEWER_PROCEDURES, serveCorpusProcedures, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { TEST_BASE_URL, TEST_PROVIDER_ID } from "@orb/testkit/node/helpers";
import type { Page } from "@playwright/test";
import { settingResetName } from "#client/components/shared-control-names.ts";
import { DELIVERY_GROUPS, DELIVERY_ITEMS, deliveryKindLabel } from "#client/features/notifications/lib/notification-delivery-model.ts";
import { forwardUserEvent } from "../../components/_forward-user-event.ts";
import type { NotificationDeliveryBusStory, NotificationDeliveryStory } from "./_ct-stories.tsx";

const STORY = "tests/client/features/notifications/_ct-stories/NotificationDeliveryStory";
const BUS_STORY = "tests/client/features/notifications/_ct-stories/NotificationDeliveryBusStory";
const PROCEDURES = [...SETTINGS_VIEWER_PROCEDURES, "settings.getUserSettings", "settings.updateUserSettingsSection"] as const;
const STREAM_ROUTES: TrpcRoutes<"stream.attach" | "stream.detach"> = {
  "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
};
const SHARED_CHAT_KINDS = DELIVERY_GROUPS.filter((group) => group.gate === "multi-human").flatMap((group) => group.kinds);
const OTHER_KINDS = NOTIFICATION_TYPES.filter((type) => !SHARED_CHAT_KINDS.includes(type));

type Root = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Root["internalCallerFor"]>>;

let root: Root;
test.beforeAll(async () => {
  root = await createCorpusHarness();
  // The buddy's rows show only to a viewer who hatched one (D362), so the owner hatches and every kind has its row.
  const owner = await root.internalCallerFor(root.ownerId);
  await owner.settings.updateAppSettings({ partial: { buddyEnabled: true } });
  const tooled = await owner.connection.create({
    providerId: TEST_PROVIDER_ID,
    credentialId: null,
    baseUrl: TEST_BASE_URL,
    model: "corpus-buddy-tools-v1",
    allowBackground: true,
    // The hatch refuses a connection whose window is guessed, so this one states it: a familiar on the floor window
    // would compact after every read. Same fixture rule as the hatch suite's own tooled row.
    declared: {
      kind: "generation",
      features: { detectServer: false },
      generation: { context: { window: 32_000 }, tools: { parallel: false } },
    },
  });
  await owner.buddy.hatch({ grants: [], connectionId: tooled.id });
});

test.afterAll(async () => {
  await root[Symbol.asyncDispose]();
});

function labelOf(value: NotificationDelivery): string {
  const item = DELIVERY_ITEMS.find((candidate) => candidate.value === value);
  if (item === undefined) {
    throw new Error(`The delivery options omit ${value}`);
  }
  return item.label;
}

async function storedDelivery(caller: Caller): Promise<Partial<Record<NotificationType, NotificationDelivery>>> {
  return (await caller.settings.getUserSettings()).config.notifications.delivery;
}

/** The corpus owner's settings are shared across the file's tests, so each starts with every kind unstored. */
async function clearStored(caller: Caller): Promise<void> {
  const cleared = Object.fromEntries(NOTIFICATION_TYPES.map((type) => [type, null]));
  await caller.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery: cleared } });
}

async function routeAuth(page: Page, multiHumanCapable: boolean, config: AuthConfig): Promise<void> {
  await routeAuthConfig(page, { ...config, multiHumanCapable });
}

test("each kind has its own row, reading its default until a choice is stored", async ({ corpus, mount, page }) => {
  const caller = await root.internalCallerFor(root.ownerId);
  await clearStored(caller);
  await routeAuth(page, true, corpus.auth.signedInConfig);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof NotificationDeliveryStory>(STORY, {});

  for (const type of NOTIFICATION_TYPES) {
    await expect(page.getByRole("combobox", { name: deliveryKindLabel(type), exact: true })).toHaveText(labelOf(NOTIFICATION_DELIVERY_DEFAULTS[type]));
  }
  // No kind is modified yet, so no row offers a Reset.
  await expect(page.getByRole("button", { name: settingResetName(deliveryKindLabel("invite")), exact: true })).toHaveCount(0);
});

test("a single-human install lists only the kinds it can receive", async ({ corpus, mount, page }) => {
  const caller = await root.internalCallerFor(root.ownerId);
  await routeAuth(page, false, corpus.auth.signedInConfig);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof NotificationDeliveryStory>(STORY, {});

  for (const type of OTHER_KINDS) {
    await expect(page.getByRole("combobox", { name: deliveryKindLabel(type), exact: true })).toBeVisible();
  }
  for (const type of SHARED_CHAT_KINDS) {
    await expect(page.getByRole("combobox", { name: deliveryKindLabel(type), exact: true })).toHaveCount(0);
  }
});

test("a pick stores that one kind and leaves every other kind following its default", async ({ corpus, mount, page }) => {
  const caller = await root.internalCallerFor(root.ownerId);
  await clearStored(caller);
  await caller.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery: { kicked: "toast" } } });
  await routeAuth(page, true, corpus.auth.signedInConfig);
  await routeTrpc(page, serveCorpusProcedures(caller, PROCEDURES));
  await mount<typeof NotificationDeliveryStory>(STORY, {});
  const invite = page.getByRole("combobox", { name: deliveryKindLabel("invite"), exact: true });
  await expect(page.getByRole("combobox", { name: deliveryKindLabel("kicked"), exact: true })).toHaveText(labelOf("toast"));

  // Picking what the row already shows changes nothing, so only the other choices are written.
  const picks = DELIVERY_ITEMS.filter((item) => item.value !== NOTIFICATION_DELIVERY_DEFAULTS.invite);
  for (const { value, label } of picks) {
    await invite.click();
    await page.getByRole("option", { name: label, exact: true }).click();
    await expect(invite).toHaveText(label);
    await expect.poll(async () => (await storedDelivery(caller)).invite).toBe(value);
  }
  // The invite pick stored the invite entry beside the kicked entry that was already there, and nothing else.
  expect(await storedDelivery(caller)).toEqual({ kicked: "toast", invite: picks.at(-1)?.value });
});

test("a Reset clears the kind's stored choice, so the kind follows the app default again", async ({ corpus, mount, page }) => {
  await using cleanup = new AsyncDisposableStack();
  const caller = await root.internalCallerFor(root.ownerId);
  await clearStored(caller);
  // A choice that differs from the default, so the row is modified and the default is visibly different.
  const stored = DELIVERY_ITEMS.find((item) => item.value !== NOTIFICATION_DELIVERY_DEFAULTS.invite);
  if (stored === undefined) {
    throw new Error("The delivery options offer no choice other than the default");
  }
  await caller.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery: { invite: stored.value, kicked: "mute" } } });
  await routeAuth(page, true, corpus.auth.signedInConfig);
  await routeTrpc(page, { ...serveCorpusProcedures(caller, PROCEDURES), ...STREAM_ROUTES });
  await forwardUserEvent(page, root, "settingsChanged", cleanup);
  await mount<typeof NotificationDeliveryBusStory>(BUS_STORY, {});
  const invite = page.getByRole("combobox", { name: deliveryKindLabel("invite"), exact: true });
  await expect(invite).toHaveText(stored.label);

  await page.getByRole("button", { name: settingResetName(deliveryKindLabel("invite")), exact: true }).click();

  await expect(invite).toHaveText(labelOf(NOTIFICATION_DELIVERY_DEFAULTS.invite));
  // The entry is gone, not rewritten with the default: the sibling kind's stored choice is untouched.
  expect(await storedDelivery(caller)).toEqual({ kicked: "mute" });
  await expect(page.getByRole("button", { name: settingResetName(deliveryKindLabel("invite")), exact: true })).toHaveCount(0);
});
