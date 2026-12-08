// @subject packages/client/src/features/chat/lib/context-room.ts
// A preset's Max context over a guessed window is the window the turn runs, and the chat's two context readouts say so:
// the Preview tab's room line and the transcript divider name the preset's Max context tokens beside the preset's own
// figure, at the narrowest phone and at a desktop width. The control is the same room on a connection that states its
// own window, where neither readout names the preset.
// The server's own answers are served over a corpus root; the room's chat binding and its preset are set through the
// product's verbs.

import { MAX_CONTEXT_NAME } from "@orb/client/lib";
import { CUSTOM_OPENAI_PROVIDER_ID } from "@orb/contracts/inference";
import { groupThousands } from "@orb/kit/strings";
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
import {
  CORPUS_EMBED_MODEL,
  CORPUS_EMBEDDING_VECTOR,
  CORPUS_PROVIDER_ENDPOINT,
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
// The preset's Max context, small enough to sit below any window the corpus model states.
const PRESET_CONTEXT = 1024;
const PRESET_REPLY = 128;
// The knob's name beside the preset's own number: a readout that names it beside the room's smaller figure fails.
const PRESET_FIGURE = `${groupThousands(PRESET_CONTEXT)} ${MAX_CONTEXT_NAME}`;

type Harness = Awaited<ReturnType<typeof createCorpusHarness>>;
type Caller = Awaited<ReturnType<Harness["internalCallerFor"]>>;

async function corpusRoot(): Promise<Harness> {
  const provider = createCorpusProviderExecution({
    modelIds: [CORPUS_EMBED_MODEL, CORPUS_TEXT_MODEL],
    embedding: CORPUS_EMBEDDING_VECTOR,
    chatText: "unused",
    structuredReplies: CORPUS_STRUCTURED_REPLIES,
    images: [],
  });
  return await createCorpusHarness(undefined, { providerFetch: provider.execute });
}

/** Bind the host's chat to a proxy whose server states no limits; `window` is the user's own statement, when given. Then
 *  give the host's default preset a Max context, so the room's turns run under it. */
async function presetOverProxy(host: Caller, window: number | null): Promise<void> {
  const connection = await host.connection.create({
    providerId: CUSTOM_OPENAI_PROVIDER_ID,
    credentialId: null,
    baseUrl: CORPUS_PROVIDER_ENDPOINT,
    model: CORPUS_TEXT_MODEL,
    label: "Proxy",
    declared: { kind: "generation", server: { detectServer: false }, ...(window === null ? {} : { generation: { context: { window } } }) },
  });
  await host.connection.setBinding({ task: "chat", connectionId: connection.id });
  const { defaultPresetId } = (await host.settings.getUserSettings()).config.seeds;
  if (defaultPresetId === null) {
    throw new Error("the corpus owner has no default preset to set a Max context on");
  }
  const preset = await host.preset.get({ id: defaultPresetId });
  await host.preset.update({
    id: defaultPresetId,
    config: { ...preset.config, params: { ...preset.config.params, maxContextTokens: PRESET_CONTEXT, maxOutputTokens: PRESET_REPLY } },
  });
}

const CASES = [
  { name: "a preset's Max context over a guessed window", window: null, named: true },
  { name: "a window the connection states", window: PRESET_CONTEXT, named: false },
] as const;

for (const { label, viewport, touch } of WIDTHS) {
  test.describe(`the context readouts at ${label} width`, () => {
    test.use({ viewport, isMobile: touch, hasTouch: touch });

    for (const { name, window, named } of CASES) {
      test(`the Preview tab ${named ? "names" : "does not name"} the preset window under ${name}`, async ({ mount, page }) => {
        await using root = await corpusRoot();
        const host = await root.internalCallerFor(root.ownerId);
        const chatId = await findHostedRoom(host);
        await presetOverProxy(host, window);
        // The premise, from the server: the window the fit runs against is the preset's, won by the source the case names.
        const fit = await host.chat.previewContextFit({ chatId });
        expect("unbound" in fit ? null : fit.limit).toMatchObject({ kind: "window", tokens: PRESET_CONTEXT, source: named ? "preset-window" : "declared" });
        await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
        await routeTrpc(page, serveCorpusProcedures(host, PREVIEW_PROCEDURES));
        await mount<typeof AssemblyPreviewTabStory>(PREVIEW_STORY, { chatId });

        const room = page.getByText(/^Room for prompt and history/u);
        await expect(room).toBeVisible();
        await expect(room.filter({ hasText: PRESET_FIGURE })).toHaveCount(named ? 1 : 0);
        const box = await room.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
      });

      test(`the transcript divider ${named ? "names" : "does not name"} the preset window under ${name}`, async ({ corpus, mount, page }) => {
        await using root = await corpusRoot();
        const host = await root.internalCallerFor(root.ownerId);
        const chatId = await findHostedRoom(host);
        await presetOverProxy(host, window);
        const first = (await host.chat.listMessages({ chatId })).messages.at(0);
        if (first === undefined) {
          throw new Error("the hosted room holds no message to draw the divider above");
        }
        // The divider draws only above a dropped row; the room's short history fits, so the served fit places the
        // boundary at the first row. The limit and its source are the server's own answer.
        const bounded = {
          chat: {
            previewContextFit: async (input: Parameters<typeof host.chat.previewContextFit>[0]) => {
              const fit = await host.chat.previewContextFit(input);
              if ("unbound" in fit) {
                throw new Error("the room lost its chat binding");
              }
              return { ...fit, boundaryMessageId: first.id };
            },
          },
        };
        await seedShellState(page, { activeSection: "chats" });
        await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
        await routeTrpc(page, {
          ...createShellAmbientReads(corpus, root.ownerId),
          ...serveCorpusProcedures(host, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "notifications.presence", "rpg.getGame", "rpg.listTurnToolCalls"]),
          ...serveCorpusProcedures(bounded, ["chat.previewContextFit"]),
          "stream.attach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
          "stream.detach": ({ ref }) => (ref.channel === "user" || (ref.channel === "chat" && ref.chatId === chatId) ? null : trpcError({ code: "NOT_FOUND" })),
        });
        await routeOrbSocket(page, { awaitRooms: [{ channel: "chat", chatId }, { channel: "user" }], frames: () => Promise.resolve([]) });
        await mount<typeof TurnDropsRoomStory>(ROOM_STORY, { chatId });

        const divider = page.locator('[data-slot="context-boundary-divider"]');
        await expect(divider).toBeVisible();
        await expect(divider.filter({ hasText: PRESET_FIGURE })).toHaveCount(named ? 1 : 0);
        const box = await divider.boundingBox();
        expect(box).not.toBeNull();
        expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(viewport.width);
      });
    }
  });
}
