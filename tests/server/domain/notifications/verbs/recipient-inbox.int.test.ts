// @subject packages/server/src/domain/notifications/verbs/list.ts
// @subject packages/server/src/domain/notifications/persistence/queries.ts

import { nonEmpty, present } from "@orb/testkit/iso";
import { seedChatInvite } from "@orb/testkit/node/composed";
import { describe } from "vitest";
import { expect, listEveryPage, recordPastOnePage, test } from "../_fixtures.ts";

describe("list — recipient-scope", () => {
  test("returns only the caller's own notifications", async ({ harness, notificationActors: actors }) => {
    const svc = harness.services.notifications;
    const first = await svc.record({ event: actors.aliceInvite });
    const second = await svc.record({ event: actors.aliceInvite });
    const foreign = await svc.record({ event: actors.bobInvite });
    const alice = await svc.list({ principal: actors.alice });
    expect(alice.items.map((row) => [row.id, row.payload])).toEqual([
      [second.id, actors.aliceInvite],
      [first.id, actors.aliceInvite],
    ]);
    const bob = await svc.list({ principal: actors.bob });
    expect(bob.items.map((row) => [row.id, row.payload])).toEqual([[foreign.id, actors.bobInvite]]);
  });
});

describe("list — ordering + paging", () => {
  test("a page that ends the list offers no cursor, in either state", async ({ harness, notificationActors: actors }) => {
    const svc = harness.services.notifications;
    await svc.record({ event: actors.aliceInvite });
    await svc.record({ event: actors.aliceInvite });
    const active = await svc.list({ principal: actors.alice });
    expect(active.items).toHaveLength(2);
    expect(active.nextCursor).toBeNull();
    for (const { id } of active.items) {
      await svc.dismiss({ principal: actors.alice, notificationId: id });
    }
    const dismissed = await svc.list({ principal: actors.alice, state: "dismissed" });
    expect(dismissed.items.map((item) => item.id)).toEqual([...active.items.map((item) => item.id), actors.aliceRaised.id]);
    expect(dismissed.nextCursor).toBeNull();
  });

  test("newest-first by seq; each cursor pages the remainder, then null", async ({ harness, notificationActors: actors }) => {
    const svc = harness.services.notifications;
    const recorded = await recordPastOnePage(harness, actors.alice, actors.aliceInvite);

    const pages = await listEveryPage(harness, actors.alice);
    expect(pages.length).toBeGreaterThan(1);
    expect(pages.flatMap((page) => page.items.map((item) => item.seq))).toEqual(recorded.map((row) => row.seq).reverse());
    for (const page of pages.slice(0, -1)) {
      expect(page.nextCursor).toBe(page.items.at(-1)?.seq);
    }
    expect(pages.at(-1)?.nextCursor).toBeNull();
    // The cursor is a position, not a snapshot: a row recorded after the first page lands above it and changes no later page.
    const [first] = pages;
    const late = await svc.record({ event: actors.aliceInvite });
    const again = await svc.list({ principal: actors.alice, cursor: first?.nextCursor ?? 0 });
    expect(again.items.map((item) => item.seq)).toEqual(pages[1]?.items.map((item) => item.seq));
    expect(again.items.map((item) => item.seq)).not.toContain(late.seq);
  });

  test("dismissed notifications are excluded", async ({ harness, notificationActors: actors }) => {
    const svc = harness.services.notifications;
    const a = await svc.record({ event: actors.aliceInvite });
    await svc.record({ event: actors.aliceInvite });
    await svc.dismiss({ principal: actors.alice, notificationId: a.id });
    const page = await svc.list({ principal: actors.alice });
    expect(page.items).toHaveLength(1);
    expect(present(page.items[0]).id).not.toBe(a.id);
  });
});

describe("list — dismissed state", () => {
  test("the dismissed state pages the caller's own dismissed rows, settled, and keeps every foreign row out", async ({
    harness,
    notificationActors: actors,
  }) => {
    const svc = harness.services.notifications;
    const older = await svc.record({ event: actors.aliceInvite });
    const newer = await svc.record({ event: actors.aliceInvite });
    const active = await svc.record({ event: actors.aliceInvite });
    await svc.dismiss({ principal: actors.alice, notificationId: older.id });
    await svc.dismiss({ principal: actors.alice, notificationId: newer.id });

    const pages = await listEveryPage(harness, actors.alice, "dismissed");
    const items = pages.flatMap((page) => page.items);
    expect(items.map((item) => item.id)).toEqual([newer.id, older.id, actors.aliceRaised.id]);
    for (const item of items.slice(0, 2)) {
      expect([item.actionable, item.dismissedAt]).toEqual([false, harness.clock.now()]);
    }
    expect(pages.at(-1)?.nextCursor).toBeNull();

    const bob = await svc.list({ principal: actors.bob, state: "dismissed" });
    expect(bob.items.map((item) => item.id)).toEqual([actors.bobRaised.id]);
    expect((await svc.list({ principal: actors.alice })).items.map((item) => item.id)).toEqual([active.id]);
  });

  test("a standing ask the producer superseded or withdrew never reads as the reader's dismissal", async ({
    harness,
    notificationActors: actors,
    consentSnapshots: consent,
  }) => {
    const svc = harness.services.notifications;
    await svc.record({ event: consent.small, supersedeActiveOfSameType: true });
    await svc.record({ event: consent.large, supersedeActiveOfSameType: true });
    await svc.retract({ recipientUserId: actors.alice.userId, type: consent.large.type });
    const page = await svc.list({ principal: actors.alice, state: "dismissed" });
    expect(nonEmpty(page.items).filter((item) => item.type === consent.large.type)).toEqual([]);
    expect(page.items.length).toBeGreaterThan(0);
  });
});

describe("list — actionable (#1799)", () => {
  test("an invite the chat domain still holds open is actionable; a settled one is not, with the row unmoved", async ({
    harness,
    notificationActors: actors,
  }) => {
    const svc = harness.services.notifications;
    const host = actors.host;
    const settled = await seedChatInvite(harness, { principal: host, chatId: actors.room.id, input: { invitedHandle: actors.alice.handle } });
    const settledPage = await svc.list({ principal: actors.alice });
    const [settledView] = settledPage.items.filter((item) => item.payload.type === "invite" && item.payload.inviteId === settled.inviteId);
    if (settledView === undefined) {
      throw new Error("actual settled invite has no delivery");
    }
    await harness.services.chat.declineInvite({ principal: actors.alice, inviteId: settled.inviteId });
    await svc.record({ event: actors.aliceInvite });

    const page = await svc.list({ principal: actors.alice });

    expect(page.items.map((i) => i.actionable)).toEqual([true, false]);
    expect(page.items.filter((item) => item.id === settledView.id)).toMatchObject([{ id: settledView.id, payload: settledView.payload, dismissedAt: null }]);
  });

  test("an informational row is never actionable", async ({ harness, notificationActors: actors, notificationDecisions: decisions }) => {
    const svc = harness.services.notifications;
    await svc.record({ event: decisions.kicked });
    const page = await svc.list({ principal: actors.alice });
    expect(page.items[0]?.actionable).toBe(false);
  });

  test("the RESUME wire agrees with the list wire, row for row", async ({ harness, notificationActors: actors, notificationDecisions: decisions }) => {
    const svc = harness.services.notifications;
    await svc.record({ event: actors.aliceInvite });
    await svc.record({ event: decisions.kicked });

    const listed = await svc.list({ principal: actors.alice });
    const resumed = await svc.replaySince({ principal: actors.alice, afterSeq: 0 });

    expect(new Map(listed.items.map((i) => [i.id, i.actionable]))).toEqual(new Map(resumed.map((i) => [i.id, i.actionable])));
    expect([...resumed].map((i) => i.actionable)).toEqual([true, false]);
  });
});
