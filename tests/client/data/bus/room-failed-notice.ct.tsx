// Entry: the app root's `useOrbSocket` + `useUserBus` (the story's `CtUserBus`), fed a `roomFailed` control frame by the
// stubbed socket. Layer: Playwright CT. Red: `roomRegistry.failed` dropping the frame's code (a mapped code then toasts
// the server's sentence), `roomFailureNotice` losing a branch, or two codes' wording swapped: each code is read against its
// own notice, never against what the function under test answers.

import type { StreamErrorCode } from "@orb/contracts/stream";
import { routeOrbSocket, routeTrpc, trpcError } from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { roomForbiddenNotice, roomNotFoundNotice, roomRateLimitedNotice, roomUnavailableNotice } from "#client/data/stream/room-failure-notice.ts";
import type { RoomFailedStory } from "./_room-failed-stories.tsx";

const SERVER_SENTENCE = "The server's own sentence for this room.";

// The four codes the room hook words itself, each toasted as its own notice for the room that failed instead of the server's sentence.
const WORDED = [
  { code: "FORBIDDEN", notice: roomForbiddenNotice },
  { code: "NOT_FOUND", notice: roomNotFoundNotice },
  { code: "SERVICE_UNAVAILABLE", notice: roomUnavailableNotice },
  { code: "TOO_MANY_REQUESTS", notice: roomRateLimitedNotice },
] as const satisfies readonly { readonly code: StreamErrorCode; readonly notice: (channel: "user") => string }[];

for (const { code, notice } of WORDED) {
  test(`a roomFailed ${code} frame toasts its own notice for the room, and no other code's`, async ({ page, mount }) => {
    await routeTrpc(page, {
      "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
      "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    });
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "user" }],
      frames: [{ channel: "control", type: "roomFailed", ref: { channel: "user" }, code, message: SERVER_SENTENCE }],
    });
    await mount<typeof RoomFailedStory>("tests/client/data/bus/_room-failed-stories/RoomFailedStory", {});
    await socket.served();
    await expect(page.getByText(notice("user"), { exact: true })).toBeVisible();
    await expect(page.getByText(SERVER_SENTENCE, { exact: true })).toHaveCount(0);
    for (const other of WORDED.filter((entry) => entry.code !== code)) {
      await expect(page.getByText(other.notice("user"), { exact: true })).toHaveCount(0);
    }
  });
}

test("a roomFailed code the hook does not word toasts the server's sentence", async ({ page, mount }) => {
  await routeTrpc(page, {
    "stream.attach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
    "stream.detach": ({ ref }) => (ref.channel === "user" ? null : trpcError({ code: "NOT_FOUND" })),
  });
  const socket = await routeOrbSocket(page, {
    awaitRooms: [{ channel: "user" }],
    frames: [{ channel: "control", type: "roomFailed", ref: { channel: "user" }, code: "PRECONDITION_FAILED", message: SERVER_SENTENCE }],
  });
  await mount<typeof RoomFailedStory>("tests/client/data/bus/_room-failed-stories/RoomFailedStory", {});
  await socket.served();
  await expect(page.getByText(SERVER_SENTENCE, { exact: true })).toBeVisible();
});
