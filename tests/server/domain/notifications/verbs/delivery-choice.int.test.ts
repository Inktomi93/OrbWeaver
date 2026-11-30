// A user's per-kind delivery choice: toast and inbox, inbox only, or muted. Muted rows are still recorded, and the inbox's
// two reads (`list`, `replaySince`) withhold them and mark-all-read leaves them unread; the live room's frames are in the
// stream suite.
// The one exception: a muted invite or host nomination its recipient can still accept stays listed, because the inbox row's
// Accept is the only in-app door to it, and opening the inbox reads it. Resume and the live room still withhold it.
// Entry: the composed root's `notifications` service for record, list, replaySince, markAllRead and deliveryFor, the chat
// service's `acceptInvite`, and the owner's own tRPC caller for the settings write. Layer: server integration, because the rule spans the settings tier, the
// verbs and their SQL. Red: `withholding` dropped from either read (a muted kind lists) or from the read flip (a muted row
// is marked read and counted), `record` skipping a muted kind (un-muting brings nothing back), or `deliveryFor` ignoring
// the stored choice.
// @subject packages/server/src/domain/notifications/verbs/delivery.ts
// @subject packages/server/src/domain/notifications/substrate/muted.ts
// @subject packages/server/src/domain/notifications/persistence/queries.ts

import type { Principal } from "@orb/contracts/identity";
import type { InboxView, NotificationDelivery, NotificationEvent } from "@orb/contracts/notifications";
import { NOTIFICATION_DELIVERIES, NOTIFICATION_DELIVERY_DEFAULTS } from "@orb/contracts/notifications";
import { ID_PREFIX } from "@orb/kit/ids";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness, freshDb } from "@orb/testkit/node/composed";
import { describe } from "vitest";
import { expect, listEveryPage, recordPastOnePage, test } from "../_fixtures.ts";

type Kicked = Extract<NotificationEvent, { readonly type: "kicked" }>;

/** Whether a row of a kind chosen with this delivery is shown to its recipient. */
const SHOWN: Readonly<Record<NotificationDelivery, boolean>> = { toast: true, inbox: true, mute: false };

async function choose(harness: ServerTestHarness, userId: Kicked["recipientUserId"], delivery: Record<string, NotificationDelivery | null>): Promise<void> {
  const caller = await harness.internalCallerFor(userId);
  await caller.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery } });
}

async function shownTypes(
  harness: ServerTestHarness,
  principal: Parameters<ServerTestHarness["services"]["notifications"]["list"]>[0]["principal"],
): Promise<string[]> {
  return (await harness.services.notifications.list({ principal })).items.map((item) => item.type);
}

function kickedFor(recipient: Principal, actors: { readonly room: { readonly id: Kicked["chatId"] } }): Kicked {
  return { type: "kicked", recipientUserId: recipient.userId, chatId: actors.room.id };
}

function handoffAcceptedFor(recipient: Principal, actors: { readonly room: { readonly id: Kicked["chatId"] }; readonly host: Principal }): NotificationEvent {
  return { type: "handoff-accepted", recipientUserId: recipient.userId, chatId: actors.room.id, newHostHandle: actors.host.handle };
}

describe("a kind the user never chose", () => {
  test("follows its default, and the recorded row is shown", async ({ harness, notificationActors: actors }) => {
    const recorded = await harness.services.notifications.record({ event: actors.aliceInvite });

    expect(await harness.services.notifications.deliveryFor({ recipientUserId: actors.alice.userId, type: "invite" })).toBe(
      NOTIFICATION_DELIVERY_DEFAULTS.invite,
    );
    expect((await harness.services.notifications.list({ principal: actors.alice })).items.map((item) => item.id)).toEqual([recorded.id]);
  });
});

describe("each delivery, chosen for one kind", () => {
  test.for(NOTIFICATION_DELIVERIES)(
    "%s: the choice resolves, and the recorded row is shown only when the delivery shows it",
    async (delivery, { harness, notificationActors: actors }) => {
      await choose(harness, actors.alice.userId, { kicked: delivery });
      const recorded = await harness.services.notifications.record({ event: kickedFor(actors.alice, actors) });
      const listed = (await harness.services.notifications.list({ principal: actors.alice })).items.map((item) => item.id);
      const resumed = (await harness.services.notifications.replaySince({ principal: actors.alice, afterSeq: 0 })).map((item) => item.id);

      expect(await harness.services.notifications.deliveryFor({ recipientUserId: actors.alice.userId, type: "kicked" })).toBe(delivery);
      expect(listed).toEqual(SHOWN[delivery] ? [recorded.id] : []);
      expect(resumed).toEqual(SHOWN[delivery] ? [recorded.id] : []);
    },
  );
});

describe("a muted kind", () => {
  test("is withheld from list and replay beside a kind that is not, is still recorded, and returns when the choice is cleared", async ({
    harness,
    notificationActors: actors,
  }) => {
    await choose(harness, actors.alice.userId, { kicked: "mute" });
    const muted = await harness.services.notifications.record({ event: kickedFor(actors.alice, actors) });
    const shown = await harness.services.notifications.record({ event: handoffAcceptedFor(actors.alice, actors) });

    expect(await shownTypes(harness, actors.alice)).toEqual(["handoff-accepted"]);
    expect((await harness.services.notifications.replaySince({ principal: actors.alice, afterSeq: 0 })).map((row) => row.id)).toEqual([shown.id]);

    // Clearing the choice (`null`) returns the kind to its default, and the row recorded while it was muted is there.
    await choose(harness, actors.alice.userId, { kicked: null });
    expect((await harness.services.notifications.list({ principal: actors.alice })).items.map((item) => item.id)).toEqual([shown.id, muted.id]);
  });

  test("is withheld from the dismissed list too", async ({ harness, notificationActors: actors }) => {
    const recorded = await harness.services.notifications.record({ event: actors.aliceInvite });
    await harness.services.notifications.dismiss({ principal: actors.alice, notificationId: recorded.id });
    const before = (await harness.services.notifications.list({ principal: actors.alice, state: "dismissed" })).items.map((item) => item.id);
    await choose(harness, actors.alice.userId, { invite: "mute" });
    const after = (await harness.services.notifications.list({ principal: actors.alice, state: "dismissed" })).items.map((item) => item.id);

    expect(before).toContain(recorded.id);
    expect(after).toEqual([]);
  });

  test("never spends a replay page: a short page still means the log is exhausted", async ({ harness, notificationActors: actors }) => {
    const kicked: Kicked = { type: "kicked", recipientUserId: actors.alice.userId, chatId: actors.room.id };
    await choose(harness, actors.alice.userId, { invite: "mute" });
    const rows: InboxView[] = [];
    for (const event of [actors.aliceInvite, actors.aliceInvite, actors.aliceInvite, kicked, kicked]) {
      rows.push(await harness.services.notifications.record({ event }));
    }

    const page = await harness.services.notifications.replaySince({ principal: actors.alice, afterSeq: 0, limit: 2 });

    expect(page.map((row) => row.seq)).toEqual([rows[3]?.seq, rows[4]?.seq]);
  });

  test("is left unread by mark-all-read, which counts only the rows the reader saw, and returns unread when shown again", async ({
    harness,
    notificationActors: actors,
  }) => {
    await choose(harness, actors.alice.userId, { kicked: "mute" });
    const muted = await harness.services.notifications.record({ event: kickedFor(actors.alice, actors) });
    const shown = await harness.services.notifications.record({ event: handoffAcceptedFor(actors.alice, actors) });

    expect(await harness.services.notifications.markAllRead({ principal: actors.alice })).toEqual({ markedCount: 1 });

    await choose(harness, actors.alice.userId, { kicked: null });
    const rows = (await harness.services.notifications.list({ principal: actors.alice })).items;
    expect(rows.map((row) => [row.id, row.readAt !== null])).toEqual([
      [shown.id, true],
      [muted.id, false],
    ]);
  });

  test("withholds only the recipient's own choice: another recipient of the same kind still sees it", async ({ harness, notificationActors: actors }) => {
    await choose(harness, actors.alice.userId, { kicked: "mute" });
    await harness.services.notifications.record({ event: kickedFor(actors.alice, actors) });
    const bobsRow = await harness.services.notifications.record({ event: kickedFor(actors.bob, actors) });

    expect(await shownTypes(harness, actors.alice)).toEqual([]);
    expect((await harness.services.notifications.list({ principal: actors.bob })).items.map((item) => item.id)).toEqual([bobsRow.id]);
  });
});

describe("a muted invite or host nomination the recipient can still accept", () => {
  test("stays listed while it is open, leaves resume and the live room, and is gone once it is settled", async ({ harness, notificationActors: actors }) => {
    await choose(harness, actors.alice.userId, { invite: "mute" });
    const recorded = await harness.services.notifications.record({ event: actors.aliceInvite });

    const open = (await harness.services.notifications.list({ principal: actors.alice })).items;
    expect(open.map((item) => [item.id, item.actionable])).toEqual([[recorded.id, true]]);
    expect(await harness.services.notifications.replaySince({ principal: actors.alice, afterSeq: 0 })).toEqual([]);

    await harness.services.chat.acceptInvite({ principal: actors.alice, inviteId: actors.aliceInvite.inviteId });

    expect((await harness.services.notifications.list({ principal: actors.alice })).items).toEqual([]);
  });

  test("keeps a host nomination listed while it is open, and drops it once it is accepted", async ({
    harness,
    notificationActors: actors,
    notificationDecisions: decisions,
  }) => {
    await choose(harness, actors.alice.userId, { "handoff-nominated": "mute" });
    const recorded = await harness.services.notifications.record({ event: decisions.nomination });

    const open = (await harness.services.notifications.list({ principal: actors.alice })).items;
    expect(open.map((item) => [item.id, item.actionable])).toEqual([[recorded.id, true]]);
    expect(await harness.services.notifications.replaySince({ principal: actors.alice, afterSeq: 0 })).toEqual([]);
    expect(await harness.services.notifications.markAllRead({ principal: actors.alice })).toEqual({ markedCount: 1 });

    await harness.services.chat.acceptHostHandoff({ principal: actors.alice, chatId: decisions.nomination.chatId });

    expect((await harness.services.notifications.list({ principal: actors.alice })).items).toEqual([]);
  });

  test("is read when the inbox is opened, so it never keeps a new mark", async ({ harness, notificationActors: actors }) => {
    await choose(harness, actors.alice.userId, { invite: "mute" });
    const recorded = await harness.services.notifications.record({ event: actors.aliceInvite });

    expect(await harness.services.notifications.markAllRead({ principal: actors.alice })).toEqual({ markedCount: 1 });

    const [row] = (await harness.services.notifications.list({ principal: actors.alice })).items;
    expect([row?.id, row?.readAt !== null]).toEqual([recorded.id, true]);
  });

  test("hides an invite that was settled before it was recorded, and leaves a muted kind that asks nothing hidden", async ({
    harness,
    notificationActors: actors,
  }) => {
    await choose(harness, actors.alice.userId, { invite: "mute", kicked: "mute" });
    await harness.services.chat.acceptInvite({ principal: actors.alice, inviteId: actors.aliceInvite.inviteId });
    await harness.services.notifications.record({ event: actors.aliceInvite });
    await harness.services.notifications.record({ event: kickedFor(actors.alice, actors) });

    expect(await shownTypes(harness, actors.alice)).toEqual([]);
    // Opening the inbox reads nothing the reader was never shown.
    expect(await harness.services.notifications.markAllRead({ principal: actors.alice })).toEqual({ markedCount: 0 });
  });

  test("never spends a list page on a muted kind that asks nothing", async ({ harness, notificationActors: actors }) => {
    const shown = await harness.services.notifications.record({ event: handoffAcceptedFor(actors.alice, actors) });
    // The row the reader can see is the oldest, so a page spent on muted rows would end before it. The kind is shown while
    // the rows pile up, because production sets the page size and only an unmuted read reveals where a page ends.
    await recordPastOnePage(harness, actors.alice, kickedFor(actors.alice, actors));
    await choose(harness, actors.alice.userId, { kicked: "mute" });

    const [first] = await listEveryPage(harness, actors.alice);

    expect(first?.items.map((item) => item.id)).toEqual([shown.id]);
    expect(first?.nextCursor).toBeNull();
  });
});

describe("the stored choice", () => {
  test("patches one kind at a time: a sibling kind and a sibling section are untouched", async ({ harness, notificationActors: actors }) => {
    const caller = await harness.internalCallerFor(actors.alice.userId);
    await caller.settings.updateUserSettingsSection({ section: "chat", patch: { enterSends: false } });
    await choose(harness, actors.alice.userId, { invite: "mute", kicked: "toast" });
    await choose(harness, actors.alice.userId, { invite: "inbox" });

    const { config } = await caller.settings.getUserSettings();

    expect(config.notifications.delivery).toEqual({ invite: "inbox", kicked: "toast" });
    expect(config.chat.enterSends).toBe(false);
  });
});

test("survives a restart of the server over the same database", async () => {
  using held = await freshDb();
  let lineage: Pick<ServerTestHarness, "ownerId" | "clock" | "ids">;
  let recipient: Kicked["recipientUserId"];
  let chatId: Kicked["chatId"];
  {
    await using first = await createServerHarness({ db: held.db });
    recipient = (await first.actor()).id;
    chatId = first.idSource.typeId(ID_PREFIX.chat);
    await choose(first, recipient, { kicked: "mute" });
    lineage = { ownerId: first.ownerId, clock: first.clock, ids: first.ids };
  }

  await using second = await createServerHarness({ db: held.db, ...lineage });
  const principal = await second.principalFor(recipient);
  const recorded = await second.services.notifications.record({ event: { type: "kicked", recipientUserId: recipient, chatId } });
  const control = await second.services.notifications.record({
    event: { type: "handoff-accepted", recipientUserId: recipient, chatId, newHostHandle: principal.handle },
  });

  expect(await second.services.notifications.deliveryFor({ recipientUserId: recipient, type: "kicked" })).toBe("mute");
  expect((await second.services.notifications.list({ principal })).items.map((item) => item.id)).toEqual([control.id]);
  expect(recorded.type).toBe("kicked");
});
