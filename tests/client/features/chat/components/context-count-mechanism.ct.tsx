// @subject packages/client/src/features/chat/lib/context-room.ts
// The chat's two context readouts say how their figures were counted: the transcript divider's budget line and the host's
// Preview tab. The server's own answer is served with each mechanism in turn at the narrowest phone and at a desktop width,
// so a readout that printed one fixed word, or none, fails on the mechanism the other case serves. The room, the shell and
// the Preview tab are the production ones over a corpus root.

import { TOKEN_COUNT_WORDS } from "@orb/client/lib";
import { TOKEN_COUNT_MECHANISMS } from "@orb/kit/tokens";
import { seedShellState } from "@orb/testkit/browser/spec";
import {
  createShellAmbientReads,
  ROOM_PROCEDURES,
  routeAuthConfig,
  routeOrbSocket,
  routeTrpc,
  SECTION_PROCEDURES,
  serveCorpusProcedures,
  trpcError,
} from "@orb/testkit/ct";
import { expect, test } from "@orb/testkit/ct-corpus";
import { finiteReplies, nonEmpty } from "@orb/testkit/iso";
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_STRUCTURED_REPLIES,
  CORPUS_TEXT_MODEL,
  createCorpusHarness,
  createCorpusProviderExecution,
} from "@orb/testkit/node/composed";
import type { AssemblyPreviewTabStory } from "./_assembly-preview-stories.tsx";
import type { TurnDropsRoomStory } from "./_turn-drops-notice-stories.tsx";
import { findHostedRoom } from "./hosted-room.fixtures.ts";

const PREVIEW_STORY = "tests/client/features/chat/components/_assembly-preview-stories/AssemblyPreviewTabStory";
const ROOM_STORY = "tests/client/features/chat/components/_turn-drops-notice-stories/TurnDropsRoomStory";
const PREVIEW_PROCEDURES = [
  "sessions.me",
  "settings.getUserSettings",
  "chat.getChat",
  "chat.listMessages",
  "chat.previewAssembly",
  "chat.getShapeTrace",
  "plugin.listMacros",
] as const;
const WIDTHS = [
  { label: "phone", viewport: { width: 390, height: 844 }, touch: true },
  { label: "desktop", viewport: { width: 1280, height: 1000 }, touch: false },
] as const;

/** A corpus root whose embed edge answers, so a room's read does not fail on its index; no case here starts a reply. */
async function corpusRoot(plan: { take: () => string }): Promise<Awaited<ReturnType<typeof createCorpusHarness>>> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused finite reply fallback",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
    completion: () => ({ text: plan.take(), toolCalls: [], usage: { promptTokens: 4, completionTokens: 2 } }),
  });
  return await createCorpusHarness(undefined, { providerFetch: provider.execute });
}

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`the context readouts at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    for (const mechanism of TOKEN_COUNT_MECHANISMS) {
      const other = TOKEN_COUNT_MECHANISMS.find((candidate) => candidate !== mechanism);
      if (other === undefined) {
        throw new Error("the count mechanisms are a single one");
      }

      test(`the Preview tab says its counts are ${TOKEN_COUNT_WORDS[mechanism].label}`, async ({ mount, page }) => {
        using plan = finiteReplies("context-count-preview", []);
        await using root = await corpusRoot(plan);
        const caller = await root.internalCallerFor(root.ownerId);
        const chatId = await findHostedRoom(caller);
        const counted = {
          chat: {
            previewAssembly: async (input: Parameters<typeof caller.chat.previewAssembly>[0]) => {
              const preview = await caller.chat.previewAssembly(input);
              return { ...preview, budget: { ...preview.budget, countMechanism: mechanism } };
            },
          },
        };
        await routeTrpc(page, { ...serveCorpusProcedures(caller, PREVIEW_PROCEDURES), ...serveCorpusProcedures(counted, ["chat.previewAssembly"]) });
        await mount<typeof AssemblyPreviewTabStory>(PREVIEW_STORY, { chatId });

        const gloss = page.getByText(TOKEN_COUNT_WORDS[mechanism].gloss, { exact: true });
        await expect(gloss).toBeVisible();
        await expect(page.getByText(TOKEN_COUNT_WORDS[other].gloss, { exact: true })).toHaveCount(0);
        // Nothing else on the tab names the other mechanism's count: the footer once said its counts were estimated
        // beside a gloss that said the tokenizer measured them.
        await expect(page.getByText(TOKEN_COUNT_WORDS[other].label)).toHaveCount(0);
        const box = await gloss.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
      });

      test(`the transcript divider budget line says its count is ${TOKEN_COUNT_WORDS[mechanism].label}`, async ({ corpus, mount, page }) => {
        using plan = finiteReplies("context-count-divider", []);
        await using root = await corpusRoot(plan);
        const host = await root.internalCallerFor(root.ownerId);
        const chatId = await findHostedRoom(host);
        const { messages } = await host.chat.listMessages({ chatId });
        const first = messages.at(0);
        if (first === undefined) {
          throw new Error("the hosted room holds no message to draw the divider above");
        }
        const counted = {
          chat: {
            previewContextFit: async (input: Parameters<typeof host.chat.previewContextFit>[0]) => {
              const fit = await host.chat.previewContextFit(input);
              if ("unbound" in fit) {
                throw new Error("the corpus room has no chat connection bound, so it has no fit to count");
              }
              return { ...fit, boundaryMessageId: first.id, countMechanism: mechanism };
            },
          },
        };
        await seedShellState(page, { activeSection: "chats" });
        await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
        await routeTrpc(page, {
          ...createShellAmbientReads(corpus, root.ownerId),
          ...serveCorpusProcedures(host, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "notifications.presence", "rpg.getGame", "rpg.listTurnToolCalls"]),
          ...serveCorpusProcedures(counted, ["chat.previewContextFit"]),
          "stream.attach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
          "stream.detach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
        });
        await routeOrbSocket(page, { awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }], frames: () => Promise.resolve([]) });
        await mount<typeof TurnDropsRoomStory>(ROOM_STORY, { chatId });

        const divider = page.locator('[data-slot="context-boundary-divider"]');
        await expect(divider).toContainText(TOKEN_COUNT_WORDS[mechanism].label);
        await expect(divider).not.toContainText(TOKEN_COUNT_WORDS[other].label);
        const box = await divider.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
        // A narrow line breaks between the budget's segments, never inside one: each segment is one line box.
        const segments = divider.locator("span");
        expect(await segments.count()).toBeGreaterThan(1);
        const linesOfEach = await segments.evaluateAll((runs) => runs.map((run) => run.getClientRects().length));
        expect(nonEmpty(linesOfEach).filter((lines) => lines !== 1)).toEqual([]);
      });
    }
  });
}
