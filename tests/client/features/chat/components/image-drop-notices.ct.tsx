// The count, size and feature notices a picture raises in its room. The room bus carries a warning to every seat and the
// client raises it without asking who owns the picture; a member's side of delivery is the server replay in
// tests/server/domain/imagery/verbs/generation-policy.int.test.ts. A picture whose wire dropped both its ratio and its
// seed arrives as one warning naming both, so the room shows one notice.

import type { ChatWarning } from "@orb/contracts/chat";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { StreamFrame } from "@orb/contracts/stream";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
import { seedShellState } from "@orb/testkit/browser/spec";
import {
  createShellAmbientReads,
  noticeToast,
  ROOM_PROCEDURES,
  routeAuthConfig,
  routeOrbSocket,
  routeTrpc,
  SECTION_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { createCorpusHarness } from "@orb/testkit/node/composed";
import { warningNotice } from "#client/features/chat/lib/warning-notice.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
// Past any sequence the corpus room holds, so the scripted frames land as new live events.
const FIRST_SEQ = 1_000_000;

interface Scenario {
  readonly title: string;
  /** What the room's bus carries for one picture, in order. */
  readonly warnings: readonly ChatWarning[];
  /** What the room shows of the values the bus carried, read off the screen and not off the mapper under test. */
  readonly shown?: readonly string[];
}

const SCENARIOS: readonly Scenario[] = [
  {
    title: "a dropped image count and size each raise a notice in a shared room",
    warnings: [{ code: WARNING_CODE.imageCountDropped }, { code: WARNING_CODE.imageSizeDropped }],
  },
  {
    title: "a picture that lost its ratio and its seed raises one notice that names both settings and carries what was asked",
    warnings: [{ code: WARNING_CODE.imageFeatureDropped, aspectRatio: "21:9", seed: 4242 }],
    shown: ["21:9", "4242"],
  },
];

for (const scenario of SCENARIOS) {
  test(scenario.title, async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness();
    const memberId = corpus.memberIdentities?.sharedMember.viewer.userId;
    const room = corpus.reads["chat.getChat"].find(({ output }) => output.participants.some((person) => person.userId === memberId))?.output;
    if (room === undefined) {
      throw new Error("The corpus has no shared human room");
    }
    const chatId = typeIdSchema(ID_PREFIX.chat).parse(room.id);
    const caller = await root.internalCallerFor(root.ownerId);
    const frames = scenario.warnings.map(
      (warning, index): StreamFrame => ({ channel: "chat", chatId, seq: FIRST_SEQ + index, event: { type: "warning", chatId, ...warning } }),
    );
    await seedShellState(page, { activeSection: "chats" });
    await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "notifications.presence", "rpg.getGame", "rpg.listTurnToolCalls"]),
      "stream.attach": ({ ref }) => (ref.channel === "chat" && ref.chatId === chatId ? null : trpcError({ code: "NOT_FOUND" })),
      "stream.detach": ({ ref }) => (ref.channel === "chat" && ref.chatId === chatId ? null : trpcError({ code: "NOT_FOUND" })),
    });
    const socket = await routeOrbSocket(page, { awaitRooms: [{ channel: "chat", chatId }], frames });
    await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
    // The notices' deadline starts once the frames are on the wire: the shell's boot and the room's attach are not the subject.
    await socket.served();
    await expect(page.locator('[data-slot="toast-root"]')).toHaveCount(scenario.warnings.length);
    // Each warning raises its own notice: the copy production maps that warning to, so one notice standing in for several fails.
    for (const warning of scenario.warnings) {
      await expect(noticeToast(page, warningNotice(warning))).toBeVisible();
    }
    // The title scans in one line, so a value the notice carries sits in its description and never in its title.
    for (const value of scenario.shown ?? []) {
      await expect(page.locator('[data-slot="toast-root"]')).toContainText(value);
      await expect(page.locator('[data-slot="toast-title"]').filter({ hasText: value })).toHaveCount(0);
    }
  });
}
