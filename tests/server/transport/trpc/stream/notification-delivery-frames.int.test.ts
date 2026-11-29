// What the `notifications` room hands a recipient for each delivery they chose: a toast kind arrives flagged `toast`, an
// inbox-only kind arrives unflagged, a muted kind arrives not at all, and a resume replays an unmuted row without a toast.
// Entry: a real `stream.connect` over TCP, the room attached through `stream.attach`, and rows raised by recording through the
// root's notifications service and publishing the returned view on its live bus. Layer: server integration, because the frame, the
// settings read and the bus are three owners and only the socket shows their agreement. Red: `liveFrame` ignoring the choice
// (the muted row arrives, the toast kind arrives unflagged), or the replay yielding `toast: true`.
// @subject packages/server/src/transport/trpc/stream/sources/notifications.ts

import { AUTH_FALLBACK_KEY, AUTH_MODE_KEY, CSRF_HEADER } from "@orb/contracts/identity";
import type { NotificationEvent } from "@orb/contracts/notifications";
import { streamConnectInputSchema } from "@orb/contracts/stream";
import { ID_PREFIX } from "@orb/kit/ids";
import { decodeStreamChunk } from "@orb/testkit/iso";
import { expect, test } from "@orb/testkit/node";
import type { ServerTestHarness } from "@orb/testkit/node/composed";
import { createServerHarness } from "@orb/testkit/node/composed";
import { vi } from "vitest";

/** The owner's `notifications` room over a real socket: the bytes read so far, and a read that waits for one more. */
interface Room {
  readonly bytes: () => string;
  readonly readThrough: (needle: string) => Promise<void>;
}

/** Attach the owner's room on a new socket. `sinceSeq` asks for the replay a reconnect asks for. */
async function attachOwnerRoom(harness: ServerTestHarness, stop: AbortController, sinceSeq?: number): Promise<Room> {
  const owner = await harness.internalCallerFor(harness.ownerId);
  const { socketId } = streamConnectInputSchema.parse({ socketId: harness.ids.uuid() });
  const { address: host, port } = await harness.listen();
  const url = new URL(`http://${host}:${port}/api/trpc/stream.connect`);
  url.searchParams.set("input", JSON.stringify({ socketId }));
  const response = await fetch(url, { headers: { accept: "text/event-stream", [CSRF_HEADER]: "1" }, signal: stop.signal });
  const reader = response.body?.getReader();
  if (reader === undefined) {
    throw new Error("the socket omitted its stream");
  }
  const decoder = new TextDecoder();
  let bytes = "";
  const readThrough = async (needle: string): Promise<void> => {
    while (!bytes.includes(needle)) {
      const next = await reader.read();
      if (next.done) {
        throw new Error("the socket ended before its delivery barrier");
      }
      bytes += decodeStreamChunk(decoder, next.value);
    }
  };
  await readThrough("connected");
  await owner.stream.attach({ socketId, ref: { channel: "notifications" }, ...(sinceSeq === undefined ? {} : { sinceSeq }) });
  return { bytes: (): string => bytes, readThrough };
}

/** The `data:` line of the socket's event stream that names `id`. */
function frameNaming(bytes: string, id: string): string {
  const line = bytes.split("\n").find((candidate) => candidate.startsWith("data:") && candidate.includes(id));
  if (line === undefined) {
    throw new Error(`no frame named ${id}`);
  }
  return line;
}

function ownerRoot(): ReturnType<typeof createServerHarness> {
  return createServerHarness({ physicalPeer: () => "127.0.0.1", env: { [AUTH_MODE_KEY]: "local", [AUTH_FALLBACK_KEY]: "owner" } });
}

test("a toast kind arrives flagged, an inbox-only kind unflagged, and a muted kind never arrives", async () => {
  await using harness = await ownerRoot();
  const owner = await harness.internalCallerFor(harness.ownerId);
  await owner.settings.updateUserSettingsSection({
    section: "notifications",
    patch: { delivery: { "handoff-accepted": "toast", kicked: "mute", "plugin-disabled": "inbox" } },
  });
  const chatId = harness.idSource.typeId(ID_PREFIX.chat);
  // The two steps the compose op takes: the durable record, then the publication of the view it returned.
  const deliver = async (event: NotificationEvent): Promise<void> => {
    harness.app.liveBuses.notifications.publishNotification(await harness.services.notifications.record({ event }));
  };
  const toasted: NotificationEvent = {
    type: "handoff-accepted",
    recipientUserId: harness.ownerId,
    chatId,
    newHostHandle: (await harness.principalFor(harness.ownerId)).handle,
  };
  const muted: NotificationEvent = { type: "kicked", recipientUserId: harness.ownerId, chatId };
  const quiet: NotificationEvent = { type: "plugin-disabled", recipientUserId: harness.ownerId, pluginId: harness.idSource.typeId(ID_PREFIX.plugin) };

  // The bus listener attaches inside `subscribeNotifications`, so a rise in its call count is the barrier that no row below is published to nobody.
  const subscribe = harness.app.liveBuses.notifications.subscribeNotifications;
  const subscriptions = vi
    .spyOn(harness.app.liveBuses.notifications, "subscribeNotifications")
    .mockImplementation((userId, signal): ReturnType<typeof subscribe> => subscribe.call(harness.app.liveBuses.notifications, userId, signal));
  const stop = new AbortController();
  try {
    const room = await attachOwnerRoom(harness, stop);
    await expect.poll(() => subscriptions.mock.calls.length).toBe(1);
    await deliver(muted);
    await deliver(toasted);
    await deliver(quiet);
    const rows = (await harness.services.notifications.list({ principal: await harness.principalFor(harness.ownerId) })).items;
    const toastedRow = rows.find((row) => row.type === "handoff-accepted");
    const quietRow = rows.find((row) => row.type === "plugin-disabled");
    if (toastedRow === undefined || quietRow === undefined) {
      throw new Error("the unmuted kinds were not recorded");
    }
    await room.readThrough(quietRow.id);

    expect(frameNaming(room.bytes(), toastedRow.id)).toContain('"toast":true');
    expect(frameNaming(room.bytes(), quietRow.id)).toContain('"toast":false');
    expect(room.bytes()).not.toContain('"type":"kicked"');
  } finally {
    stop.abort();
  }
});

test("with nothing chosen, an invitation arrives flagged toast and a removal arrives unflagged", async () => {
  await using harness = await ownerRoot();
  const chatId = harness.idSource.typeId(ID_PREFIX.chat);
  const handle = (await harness.principalFor(harness.ownerId)).handle;
  const invited = await harness.services.notifications.record({
    event: { type: "invite", recipientUserId: harness.ownerId, chatId, inviteId: harness.idSource.typeId(ID_PREFIX.chatInvite), invitedByHandle: handle },
  });
  const removed = await harness.services.notifications.record({ event: { type: "kicked", recipientUserId: harness.ownerId, chatId } });
  const subscribe = harness.app.liveBuses.notifications.subscribeNotifications;
  const subscriptions = vi
    .spyOn(harness.app.liveBuses.notifications, "subscribeNotifications")
    .mockImplementation((userId, signal): ReturnType<typeof subscribe> => subscribe.call(harness.app.liveBuses.notifications, userId, signal));
  const stop = new AbortController();
  try {
    const room = await attachOwnerRoom(harness, stop);
    await expect.poll(() => subscriptions.mock.calls.length).toBe(1);
    harness.app.liveBuses.notifications.publishNotification(invited);
    harness.app.liveBuses.notifications.publishNotification(removed);
    await room.readThrough(removed.id);

    expect(frameNaming(room.bytes(), invited.id)).toContain('"toast":true');
    expect(frameNaming(room.bytes(), removed.id)).toContain('"toast":false');
  } finally {
    stop.abort();
  }
});

test("a standing ask set to toast toasts once when raised, never when its count is corrected or it is retracted", async () => {
  await using harness = await ownerRoot();
  const owner = await harness.internalCallerFor(harness.ownerId);
  await owner.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery: { "plugins-awaiting-consent": "toast" } } });
  const { notifications } = harness.services;
  const { publishNotification, subscribeNotifications } = harness.app.liveBuses.notifications;
  const standing = (pendingCount: number): NotificationEvent => ({ type: "plugins-awaiting-consent", recipientUserId: harness.ownerId, pendingCount });
  const subscribe = subscribeNotifications;
  const subscriptions = vi
    .spyOn(harness.app.liveBuses.notifications, "subscribeNotifications")
    .mockImplementation((userId, signal): ReturnType<typeof subscribe> => subscribe.call(harness.app.liveBuses.notifications, userId, signal));
  const stop = new AbortController();
  try {
    const room = await attachOwnerRoom(harness, stop);
    await expect.poll(() => subscriptions.mock.calls.length).toBe(1);
    const raised = await notifications.record({ event: standing(3) });
    publishNotification(raised);
    for (const corrected of await notifications.refreshStanding({ event: standing(2) })) {
      publishNotification(corrected, true);
    }
    for (const settled of await notifications.retract({ recipientUserId: harness.ownerId, type: "plugins-awaiting-consent" })) {
      publishNotification(settled, true);
    }
    // A later frame on the same room orders every frame above it into the bytes read.
    const sentinel = await notifications.record({
      event: { type: "plugin-disabled", recipientUserId: harness.ownerId, pluginId: harness.idSource.typeId(ID_PREFIX.plugin) },
    });
    publishNotification(sentinel);
    await room.readThrough(sentinel.id);

    const frames = room
      .bytes()
      .split("\n")
      .filter((line) => line.startsWith("data:") && line.includes(raised.id));
    expect(frames.map((frame) => frame.includes('"toast":true'))).toEqual([true, false, false]);
  } finally {
    stop.abort();
  }
});

test("a resume replays an unmuted row without a toast and withholds a muted one", async () => {
  await using harness = await ownerRoot();
  const owner = await harness.internalCallerFor(harness.ownerId);
  await owner.settings.updateUserSettingsSection({ section: "notifications", patch: { delivery: { "handoff-accepted": "toast", kicked: "mute" } } });
  const chatId = harness.idSource.typeId(ID_PREFIX.chat);
  const handle = (await harness.principalFor(harness.ownerId)).handle;
  const mutedRow = await harness.services.notifications.record({ event: { type: "kicked", recipientUserId: harness.ownerId, chatId } });
  const toastKindRow = await harness.services.notifications.record({
    event: { type: "handoff-accepted", recipientUserId: harness.ownerId, chatId, newHostHandle: handle },
  });
  const stop = new AbortController();
  try {
    const room = await attachOwnerRoom(harness, stop, 0);
    await room.readThrough(toastKindRow.id);

    expect(frameNaming(room.bytes(), toastKindRow.id)).toContain('"toast":false');
    expect(room.bytes()).not.toContain(mutedRow.id);
  } finally {
    stop.abort();
  }
});
