// @subject packages/client/src/features/chat/lib/turn-warning-surface.ts
// Turn notices whose states the wrap-up review's stage did not hold, each raised over the room's scripted socket as the
// server sends it and read as its own toast: an earlier reply's media left out of a turn, a context size clamped to the
// model's window, and a turn served on a tier priced at the standard rate.

import type { ChatWarning } from "@orb/contracts/chat";
import { SETTINGS_ADJUSTED_CODE } from "@orb/contracts/chat";
import type { ProviderId } from "@orb/contracts/inference";
import { WARNING_CODE } from "@orb/contracts/inference";
import type { StreamFrame } from "@orb/contracts/stream";
import { castId, ID_PREFIX } from "@orb/kit/ids";
import { groupThousands } from "@orb/kit/strings";
import { AA_NORMAL_RATIO } from "@orb/kit/theme-derivation";
import { pixelContrast, seedShellState } from "@orb/testkit/browser/spec";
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
import { TOAST_CLOSE_NAME } from "#ui/primitives/toast/toast-names.ts";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { findHostedRoom } from "./hosted-room.fixtures.ts";

const STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
const FIRST_SEQ = 1_000_000;
const RECONNECTS_UNTIL_CLOSED = 1000;
const MODEL = "vendor/first";
const PRIOR_REPLY_MEDIA: ChatWarning = { code: "prior_reply_media_dropped" };
const ASKED_WINDOW = 5_000_000;
const APPLIED_WINDOW = 200_000;
const CONTEXT_CLAMPED: ChatWarning = {
  code: SETTINGS_ADJUSTED_CODE,
  adjustment: WARNING_CODE.contextWindowClamped,
  askedWindow: ASKED_WINDOW,
  appliedWindow: APPLIED_WINDOW,
};
// The numbers a clamp notice states, in the order a reader takes them: what was asked, then what the model's window allowed.
const CLAMP_FACT = `from ${groupThousands(ASKED_WINDOW)} to ${groupThousands(APPLIED_WINDOW)}`;
const TIER_PRICED: ChatWarning = { code: WARNING_CODE.serviceTierPricedStandard };
const LIGHT_THEME_NAME = "Light";
// What each notice must tell the reader beyond its own title: the clamp's two windows, which are data and not copy.
const NOTICES: readonly { readonly warning: ChatWarning; readonly facts: readonly string[] }[] = [
  { warning: PRIOR_REPLY_MEDIA, facts: [] },
  { warning: CONTEXT_CLAMPED, facts: [CLAMP_FACT] },
  { warning: TIER_PRICED, facts: [] },
];

test.use({ viewport: { width: 1280, height: 1000 }, isMobile: false, hasTouch: false });

for (const theme of ["dark", "light"] as const) {
  test(`an earlier reply's media, a clamped context size and a standard-rate tier each raise their own notice, legible in the ${theme} theme`, async ({
    corpus,
    mount,
    page,
  }) => {
    await using root = await createCorpusHarness();
    const host = await root.internalCallerFor(root.ownerId);
    const chatId = await findHostedRoom(host);
    const phases = NOTICES.map(({ warning }, index): readonly StreamFrame[] => {
      const from = FIRST_SEQ + index * 10;
      const turnId = root.idSource.typeId(ID_PREFIX.chatTurn);
      return [
        {
          channel: "chat",
          chatId,
          seq: from,
          event: {
            type: "turnStarted",
            chatId,
            turnId,
            intent: "send",
            api: null,
            provider: castId<ProviderId>("anthropic"),
            model: `${MODEL}-${String(index)}`,
            speakerCharacterId: null,
            targetMessageId: null,
          },
        },
        { channel: "chat", chatId, seq: from + 1, event: { type: "warning", chatId, ...warning } },
        { channel: "chat", chatId, seq: from + 2, event: { type: "turnCompleted", chatId, turnId, intent: "send", messageId: null } },
      ];
    });
    let phase = 0;
    await seedShellState(page, { activeSection: "chats" });
    await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
    const light = (await host.settings.listThemes()).find((entry) => entry.isSeed && entry.name === LIGHT_THEME_NAME);
    const [captured] = corpus.reads["settings.getUserSettings"];
    if (light === undefined || captured === undefined) {
      throw new Error("The corpus has no seeded Light theme or no settings capture");
    }
    const { settings } = { settings: captured.output };
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(host, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "notifications.presence", "rpg.getGame", "rpg.listTurnToolCalls"]),
      // The account's own appearance, with the Light seed theme selected for the light case.
      "settings.getUserSettings": () =>
        theme === "light" ? { ...settings, config: { ...settings.config, theme: { ...settings.config.theme, selectedThemeId: light.id } } } : settings,
      "stream.attach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
      "stream.detach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
    });
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }],
      dropConnectionCount: RECONNECTS_UNTIL_CLOSED,
      frames: (): Promise<readonly StreamFrame[]> => Promise.resolve(phases[phase] ?? []),
    });
    await mount<typeof TurnDropsRoomStory>(STORY, { chatId });
    await socket.served();
    for (const { warning, facts } of NOTICES) {
      const toast = noticeToast(page, warningNotice(warning));
      await expect(toast).toBeVisible();
      for (const fact of facts) {
        await expect(toast).toContainText(fact);
      }
      const { ratio, describe } = await pixelContrast(page, toast);
      expect(ratio, describe).toBeGreaterThanOrEqual(AA_NORMAL_RATIO);
      await toast.getByRole("button", { name: TOAST_CLOSE_NAME, exact: true }).click();
      await expect(toast).toHaveCount(0);
      phase += 1;
    }
  });
}
