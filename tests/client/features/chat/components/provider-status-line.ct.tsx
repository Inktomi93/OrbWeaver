// @subject packages/client/src/features/chat/components/ghost-message-row.tsx
// @subject packages/client/src/state/chat-stream.ts
// A pending reply names what holds its request on the typing dots' own line: the provider still starting, the runner
// compacting the context, retrying a failed request, or waiting out a rate limit. Each is the bus's `providerWait` frame,
// replaced by the next phase's words and gone when the first token arrives. A socket body lands whole, so each phase rides
// its own connection of the one page's socket (see `provider-wait-line.ct.tsx`).

import type { ProviderStatusPhase } from "@orb/contracts/chat";
import { CHAT_APIS, OPENROUTER_PROVIDER_ID, providerIdSchema } from "@orb/contracts/inference";
import type { StreamFrame } from "@orb/contracts/stream";
import { ID_PREFIX, typeIdSchema } from "@orb/kit/ids";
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
import { CORPUS_TEXT_MODEL, createCorpusHarness } from "@orb/testkit/node/composed";
import { CHAT_PROVIDER_WAIT_NOTES } from "#client/features/chat/lib/chat-surface-names.ts";
import type { ChatRoomShellStory } from "./_chat-room-shell-stories.tsx";

const STORY = "tests/client/features/chat/components/_chat-room-shell-stories/ChatRoomShellStory";
// Past any sequence the corpus room holds, so the scripted frames land as new live events.
const FIRST_SEQ = 1_000_000;
const FIRST_TOKEN = "The engine hums awake.";
// The first socket a StrictMode mount opens is thrown away, so a phase needs two to reach the page's live socket.
const SERVES_PER_PHASE = 2;
const DROPPED_CONNECTIONS = 16;
// Every phase that holds the row's note. The ghost row indexes the production notes by phase, so a phase with no note
// fails `tsc` there before it can be missing here.
const PHASES = ["waiting", "compacting", "retrying", "rateLimited"] as const satisfies readonly ProviderStatusPhase[];

for (const held of PHASES) {
  test(`the pending row says the request is ${held} on its typing line, and the first token replaces it`, async ({ corpus, mount, page }) => {
    await using root = await createCorpusHarness();
    const room = corpus.reads["chat.getChat"].at(0)?.output;
    if (room === undefined) {
      throw new Error("The corpus has no room");
    }
    const chatId = typeIdSchema(ID_PREFIX.chat).parse(room.id);
    const turnId = root.idSource.typeId(ID_PREFIX.chatTurn);
    const caller = await root.internalCallerFor(root.ownerId);
    const opened: readonly StreamFrame[] = [
      {
        channel: "chat",
        chatId,
        seq: FIRST_SEQ,
        event: { type: "turnAccepted", chatId, turnId, intent: "send", speakerCharacterId: null, targetMessageId: null },
      },
      {
        channel: "chat",
        chatId,
        seq: FIRST_SEQ + 1,
        event: {
          type: "turnStarted",
          chatId,
          turnId,
          intent: "send",
          api: CHAT_APIS[0],
          provider: providerIdSchema.parse(OPENROUTER_PROVIDER_ID),
          model: CORPUS_TEXT_MODEL,
          speakerCharacterId: null,
          targetMessageId: null,
        },
      },
    ];
    const holding: readonly StreamFrame[] = [{ channel: "chat", chatId, seq: null, event: { type: "providerWait", chatId, turnId, phase: held } }];
    const started: readonly StreamFrame[] = [
      { channel: "chat", chatId, seq: null, event: { type: "providerWait", chatId, turnId, phase: "started" } },
      {
        channel: "chat",
        chatId,
        seq: FIRST_SEQ + 2,
        event: { type: "delta", chatId, turnId, slotSeq: FIRST_SEQ, delta: { chatId, kind: "text", text: FIRST_TOKEN }, memberText: null },
      },
    ];
    // Each connection replays the turn as far as the current phase has gone.
    const phases = [opened, [...opened, ...holding], [...opened, ...holding, ...started]] as const;
    let phase = 0;
    let served = 0;
    let advanced = Promise.withResolvers<void>();
    const advance = (): void => {
      phase += 1;
      served = 0;
      const current = advanced;
      advanced = Promise.withResolvers<void>();
      current.resolve();
    };
    await seedShellState(page, { activeSection: "chats" });
    await routeAuthConfig(page, await (await root.http.request("/api/auth/config")).text());
    await routeTrpc(page, {
      ...createShellAmbientReads(corpus, root.ownerId),
      ...serveCorpusProcedures(caller, [...SECTION_PROCEDURES, ...ROOM_PROCEDURES, "notifications.presence", "rpg.getGame", "rpg.listTurnToolCalls"]),
      "stream.attach": ({ ref }) => (ref.channel === "chat" && ref.chatId === chatId ? null : trpcError({ code: "NOT_FOUND" })),
      "stream.detach": ({ ref }) => (ref.channel === "chat" && ref.chatId === chatId ? null : trpcError({ code: "NOT_FOUND" })),
    });
    const socket = await routeOrbSocket(page, {
      awaitRooms: [{ channel: "chat", chatId }],
      dropConnectionCount: DROPPED_CONNECTIONS,
      frames: async () => {
        while (served >= SERVES_PER_PHASE) {
          await advanced.promise;
        }
        served += 1;
        return phases[phase] ?? [];
      },
    });
    await mount<typeof ChatRoomShellStory>(STORY, { chatId, socket: true });
    await socket.served();

    const ghost = page.locator('[data-slot="ghost-message-row"]');
    const note = page.getByRole("status", { name: CHAT_PROVIDER_WAIT_NOTES[held], exact: true });
    await expect(ghost.locator('[data-slot="typing-dots"]')).toBeVisible();
    // The positive control for the absences: the pending row is up and names nothing yet.
    await expect(ghost.locator('[data-slot="typing-dots-note"]')).toHaveCount(0);

    advance();
    await expect(note).toBeVisible();
    // Only this phase's words show: no other phase's note is on the row.
    await expect(ghost.locator('[data-slot="typing-dots-note"]')).toHaveCount(1);

    advance();
    await expect(ghost.locator('[data-slot="ghost-stream-body"]')).toContainText(FIRST_TOKEN);
    await expect(note).toHaveCount(0);
  });
}
